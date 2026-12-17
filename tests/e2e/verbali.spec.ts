import { expect, test, type Page } from "@playwright/test";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { momentoDaInput } from "../../lib/programma";
import { admin, controlla, creaFesta, creaUtente, esci, svuotaEmulatori } from "./helpers";

// Verbali delle riunioni (docs/specs/verbali.md §7), a 375px.

test.beforeEach(async () => {
  await svuotaEmulatori();
});

const base = "/gestione/f/prova";
const giornoItalia = (giorni: number) => new Date(Date.now() + giorni * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const ieri = () => giornoItalia(-1);

const utente = (nome: string) => creaUtente({ email: `${nome.toLowerCase()}@test.it`, password: "password-test", nome, devoCambiarePassword: false });

async function entra(page: Page, email: string) {
  await page.goto("/gestione/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password-test");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/gestione\/f\/prova$/);
}

async function festaConAdminEMembro() {
  const anna = await utente("Anna");
  const luca = await utente("Luca");
  const festaId = await creaFesta("prova", [
    { uid: anna, nome: "Anna", admin: true },
    { uid: luca, nome: "Luca", commissioni: { m: "componente" } },
  ]);
  return { anna, luca, festaId };
}

const audit = (uid: string) => ({ createdAt: FieldValue.serverTimestamp(), createdBy: uid, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });

/** Riunione di ieri sera scritta direttamente sull'emulatore. */
async function seedRiunione(festaId: string, autore: string, extra: Record<string, unknown> = {}) {
  const r = await admin().db.collection(`feste/${festaId}/appuntamenti`).add({
    titolo: "Riunione di team", tipo: "riunione", inizio: Timestamp.fromDate(momentoDaInput(ieri(), "21:00")), tuttoIlGiorno: false,
    commissioneId: "m", partecipantiUids: [], annullato: false, ...audit(autore), ...extra,
  });
  return r.id;
}

async function seedVerbale(festaId: string, autore: string, extra: Record<string, unknown> = {}) {
  const r = await admin().db.collection(`feste/${festaId}/verbali`).add({
    titolo: "Riunione intrattenimento", giorno: Timestamp.fromDate(new Date(`${ieri()}T12:00:00Z`)), presentiUids: [autore], altriPresenti: "Simone",
    testo: "Si è parlato del concerto.\n\n* sponsor\n* parcheggi", decisioni: [{ id: "d1", testo: "Il concerto si ridimensiona in base agli sponsor" }],
    puntiAperti: [{ id: "p1", testo: "Parcheggi" }], eliminato: false, ...audit(autore), ...extra,
  });
  return r.id;
}

test("l'admin scrive il verbale dalla riunione in agenda, crea una task, trova la decisione; il verbale compare nel task", async ({ page }) => {
  test.setTimeout(300_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const app = await seedRiunione(festaId, anna);

  await entra(page, "anna@test.it");

  // --- Dalla riunione passata: "Scrivi il verbale" → form precompilato ---
  await page.goto(`${base}/agenda/${app}`);
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Apri il verbale" })).toHaveCount(0);
  await page.getByRole("link", { name: "Scrivi il verbale" }).click();
  await expect(page.getByRole("heading", { name: "Nuovo verbale", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Titolo", { exact: true })).toHaveValue("Riunione di team");
  await expect(page.getByLabel("Giorno", { exact: true })).toHaveValue(ieri());
  await expect(page.getByRole("combobox", { name: "Commissione", exact: true })).toHaveValue("m");
  await expect(page.getByRole("combobox", { name: "Riunione in agenda" })).toHaveValue(app);

  // Senza contenuto non si salva.
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Scrivi almeno la minuta o una decisione")).toBeVisible();

  await page.getByRole("textbox", { name: "Decisioni 1", exact: true }).fill("Festa sabato 3 luglio 2027");
  await page.getByRole("button", { name: "Aggiungi una decisione" }).click();
  await page.getByRole("textbox", { name: "Decisioni 2", exact: true }).fill("Il concerto si ridimensiona in base agli sponsor");
  await page.getByRole("button", { name: "Aggiungi una decisione" }).click(); // riga lasciata vuota: si scarta
  await page.getByRole("textbox", { name: "Punti aperti 1", exact: true }).fill("Parcheggi");
  await page.getByLabel("Altri presenti (chi non è nel gestionale)").fill("Simone, Stefano");
  await page.getByRole("textbox", { name: "Minuta" }).fill("Si è parlato di tutto.\n\n* sponsor\n* bandi");
  await controlla(page, "verbale-form");
  await page.getByRole("button", { name: "Salva" }).click();

  // --- Dettaglio ---
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  const decisioni = page.getByRole("region", { name: "Decisioni" });
  await expect(decisioni.getByRole("listitem")).toHaveCount(2);
  await expect(decisioni.getByText("Festa sabato 3 luglio 2027")).toBeVisible();
  await expect(page.getByRole("region", { name: "Punti aperti" }).getByText("Parcheggi")).toBeVisible();
  await expect(page.getByText("Simone, Stefano")).toBeVisible();
  await expect(page.getByRole("link", { name: "Riunione in agenda" })).toBeVisible();
  await expect(page.getByText("Nessuna task collegata.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Minuta" }).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Condividi nel gruppo" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=.*Verbale%3A%20Riunione%20di%20team/);
  await controlla(page, "verbale-dettaglio");

  // --- Nuovo task da questo verbale ---
  await page.getByRole("link", { name: "Nuovo task da questo verbale" }).click();
  await expect(page.getByRole("heading", { name: "Nuovo task", level: 1 })).toBeVisible();
  await expect(page.getByText("Nasce dal verbale: Riunione di team")).toBeVisible();
  await page.getByLabel("Cosa c'è da fare").fill("Chiedere i preventivi degli sponsor");
  await page.getByRole("button", { name: "Crea il task" }).click();
  await expect(page.getByRole("heading", { name: "Task creato", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Apri il task" }).click();
  await expect(page.getByRole("heading", { name: "Chiedere i preventivi degli sponsor", level: 1 })).toBeVisible();
  const nato = page.getByRole("link", { name: /Nato dal verbale del \d{1,2}\/\d{1,2} · Riunione di team/ });
  await expect(nato).toBeVisible();
  await controlla(page, "task-nato-dal-verbale");

  // Dal task al verbale: ora mostra la task collegata.
  await nato.click();
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  await expect(page.getByText("1 task · 0 fatte")).toBeVisible();
  await expect(page.getByRole("link", { name: /Chiedere i preventivi degli sponsor/ })).toBeVisible();

  // --- Elenco: il riquadro Decisioni e la ricerca ---
  await page.getByRole("link", { name: "Altro", exact: true }).click();
  await page.getByRole("link", { name: "Verbali", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Verbali", level: 1 })).toBeVisible();
  const riquadro = page.getByRole("region", { name: "Decisioni" });
  await expect(riquadro.getByText("Il concerto si ridimensiona in base agli sponsor")).toBeVisible();
  await expect(page.getByRole("link", { name: /Riunione di team.*2 decisioni · 1 punto aperto/ })).toBeVisible();
  await controlla(page, "verbali-elenco");

  await page.getByRole("searchbox").fill("RIDIMENSIONA");
  await expect(page.getByRole("heading", { name: "Decisioni trovate" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Riunione di team.*decisioni/ })).toBeVisible();
  await page.getByRole("searchbox").fill("pàrcheggi"); // accenti ignorati, trova il punto aperto
  await expect(page.getByRole("link", { name: /Riunione di team.*decisioni/ })).toBeVisible();
  await page.getByRole("searchbox").fill("zzz");
  await expect(page.getByText("Nessun verbale contiene «zzz»")).toBeVisible();
  await page.getByRole("button", { name: "Svuota la ricerca" }).click();
  await expect(page.getByRole("link", { name: /Riunione di team.*decisioni/ })).toBeVisible();

  // Dall'agenda ora c'è "Apri il verbale"; niente più "Scrivi il verbale".
  await page.goto(`${base}/agenda/${app}`);
  await expect(page.getByRole("link", { name: "Apri il verbale" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Scrivi il verbale" })).toHaveCount(0);

  // --- Modifica ed eliminazione ---
  await page.getByRole("link", { name: "Apri il verbale" }).click();
  await page.getByRole("link", { name: "Modifica" }).click();
  await expect(page.getByRole("heading", { name: "Modifica verbale", level: 1 })).toBeVisible();
  await page.getByLabel("Titolo", { exact: true }).fill("Riunione intrattenimento");
  await page.getByRole("button", { name: "Togli decisioni 1" }).click();
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByRole("heading", { name: "Riunione intrattenimento", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Decisioni" }).getByRole("listitem")).toHaveCount(1);

  await page.getByRole("button", { name: "Elimina verbale" }).click();
  await expect(page.getByText("Il verbale sparisce dall'elenco. Le task collegate restano.")).toBeVisible();
  await page.getByRole("button", { name: "Sì, elimina" }).click();
  await expect(page.getByRole("heading", { name: "Verbali", level: 1 })).toBeVisible();
  await expect(page.getByText("Ancora nessun verbale. Dopo una riunione scrivi qui cosa avete deciso.")).toBeVisible();
  const salvati = await admin().db.collection(`feste/${festaId}/verbali`).get();
  expect(salvati.size).toBe(1); // eliminato con il flag, non cancellato
  expect(salvati.docs[0].data().eliminato).toBe(true);
  // La task resta, ma la riga "Nato dal verbale" non si mostra più.
  const task = (await admin().db.collection(`feste/${festaId}/tasks`).get()).docs[0];
  await page.goto(`${base}/task/${task.id}`);
  await expect(page.getByRole("heading", { name: "Chiedere i preventivi degli sponsor", level: 1 })).toBeVisible();
  await expect(page.getByText("Nato dal verbale")).toHaveCount(0);
});

test("il membro vede elenco e dettaglio ma non ha Nuovo, Modifica, Condividi, Elimina né Nuovo task", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, luca, festaId } = await festaConAdminEMembro();
  const app = await seedRiunione(festaId, anna);
  const verbale = await seedVerbale(festaId, anna, { appuntamentoId: app, commissioneId: "m" });
  await admin().db.collection(`feste/${festaId}/tasks`).add({
    titolo: "Chiamare gli sponsor", commissioneId: "m", responsabileUid: luca, stato: "da_fare", priorita: "normale",
    checklist: [], link: [], eliminato: false, verbaleId: verbale, ...audit(anna),
  });

  await entra(page, "luca@test.it");
  await page.goto(`${base}/verbali`);
  await expect(page.getByRole("heading", { name: "Verbali", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nuovo verbale" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Decisioni" }).getByText("Il concerto si ridimensiona in base agli sponsor")).toBeVisible();
  await controlla(page, "verbali-elenco-membro");
  await page.getByRole("link", { name: /Riunione intrattenimento/ }).first().click();

  await expect(page.getByRole("heading", { name: "Riunione intrattenimento", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Decisioni" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Chiamare gli sponsor/ })).toBeVisible();
  await expect(page.getByText("1 task · 0 fatte")).toBeVisible();
  for (const nome of ["Modifica", "Condividi nel gruppo", "Nuovo task da questo verbale"]) await expect(page.getByRole("link", { name: nome })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Elimina verbale" })).toHaveCount(0);
  await controlla(page, "verbale-dettaglio-membro");

  // Dall'agenda: "Apri il verbale" sì, "Scrivi il verbale" no.
  await page.goto(`${base}/agenda/${app}`);
  await expect(page.getByRole("link", { name: "Apri il verbale" })).toBeVisible();

  // Aprendo a mano le pagine di scrittura: messaggio chiaro, nessun form.
  for (const percorso of [`${base}/verbali/nuovo`, `${base}/verbali/${verbale}/modifica`]) {
    await page.goto(percorso);
    await expect(page.getByText("Solo gli admin della festa possono scrivere i verbali")).toBeVisible();
    await expect(page.getByRole("button", { name: "Salva" })).toHaveCount(0);
  }

  // Verbale inesistente.
  await page.goto(`${base}/verbali/nonesiste`);
  await expect(page.getByText("Questo verbale non c'è più")).toBeVisible();
  await esci(page);
});

test("festa archiviata: l'admin legge i verbali ma non scrive; nessun pulsante di modifica", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const verbale = await seedVerbale(festaId, anna);
  await admin().db.doc(`feste/${festaId}`).update({ stato: "archiviata" });

  await entra(page, "anna@test.it");
  await page.goto(`${base}/verbali`);
  await expect(page.getByRole("link", { name: "Nuovo verbale" })).toHaveCount(0);
  await page.goto(`${base}/verbali/${verbale}`);
  await expect(page.getByRole("heading", { name: "Riunione intrattenimento", level: 1 })).toBeVisible();
  for (const nome of ["Modifica", "Condividi nel gruppo", "Nuovo task da questo verbale"]) await expect(page.getByRole("link", { name: nome })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Elimina verbale" })).toHaveCount(0);
  await controlla(page, "verbale-archiviata");
});

test("l'admin che perde il ruolo con il form aperto riceve un messaggio chiaro", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();

  await entra(page, "anna@test.it");
  await page.goto(`${base}/verbali/nuovo`);
  await page.getByLabel("Titolo", { exact: true }).fill("Riunione dopo il declassamento");
  await page.getByRole("textbox", { name: "Minuta" }).fill("Testo");
  await admin().db.doc(`feste/${festaId}/membri/${anna}`).update({ ruoloFesta: "membro" });
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Non hai il permesso di scrivere verbali in questa festa.")).toBeVisible();
  expect((await admin().db.collection(`feste/${festaId}/verbali`).get()).size).toBe(0);
});
