import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { momentoDaInput } from "../../lib/programma";
import { admin, controlla, creaFesta, creaUtente, esci, svuotaEmulatori } from "./helpers";

// Agenda interna (docs/specs/calendario-interno.md §8), a 375px.

test.beforeEach(async () => {
  await svuotaEmulatori();
});

const base = "/gestione/f/prova";
const giornoItalia = (giorni: number) => new Date(Date.now() + giorni * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const domani = () => giornoItalia(1);

const utente = (nome: string, extra: { superadmin?: boolean } = {}) =>
  creaUtente({ email: `${nome.toLowerCase()}@test.it`, password: "password-test", nome, devoCambiarePassword: false, ...extra });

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

/** Appuntamento di domani alle 09:00 scritto direttamente sull'emulatore. */
async function seedAppuntamento(festaId: string, autore: string, extra: Record<string, unknown> = {}) {
  const r = await admin().db.collection(`feste/${festaId}/appuntamenti`).add({
    titolo: "Riunione di team", tipo: "riunione", inizio: Timestamp.fromDate(momentoDaInput(domani(), "09:00")), tuttoIlGiorno: false,
    luogo: "Circolo", partecipantiUids: [], annullato: false,
    createdAt: FieldValue.serverTimestamp(), createdBy: autore, updatedAt: FieldValue.serverTimestamp(), updatedBy: autore, ...extra,
  });
  return r.id;
}

test("l'admin fissa una riunione e manda il promemoria; il membro la vede ma non la gestisce", async ({ page }) => {
  test.setTimeout(240_000);
  const { luca } = await festaConAdminEMembro();

  // --- Admin: agenda vuota → "Nuovo" → crea la riunione di domani alle 09:00 ---
  await entra(page, "anna@test.it");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
  await expect(page.getByText("Nessun appuntamento in arrivo.")).toBeVisible();
  await controlla(page, "agenda-vuota");
  await page.getByRole("link", { name: "Nuovo" }).click();
  await expect(page.getByRole("heading", { name: "Nuovo appuntamento", level: 1 })).toBeVisible();
  await page.getByLabel("Cosa", { exact: true }).fill("Riunione di team");
  await page.getByLabel("Giorno", { exact: true }).fill(domani());
  await page.getByLabel("Dalle").fill("09:00");
  await page.getByLabel("Dove").fill("Circolo");
  await controlla(page, "agenda-form");
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  await expect(page.getByText("Domani, ", { exact: false })).toBeVisible();
  await controlla(page, "agenda-dettaglio");

  // Torna all'agenda: la card "Prossimo" dice "Domani alle 09:00" e il promemoria apre WhatsApp senza destinatario.
  await page.getByRole("link", { name: "Indietro" }).click();
  const prossimo = page.getByRole("region", { name: "Prossimo appuntamento" });
  await expect(prossimo.getByText("Domani alle 09:00")).toBeVisible();
  const promemoria = prossimo.getByRole("link", { name: "Manda promemoria nel gruppo" });
  await expect(promemoria).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
  await expect(promemoria).toHaveAttribute("href", /Promemoria%3A%20Riunione%20di%20team/);
  await controlla(page, "agenda-con-appuntamento");

  // Mese e striscia: un tocco su un giorno porta all'elenco.
  await page.getByRole("button", { name: "Mese", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mese precedente" })).toBeVisible();
  await controlla(page, "agenda-mese");
  await page.getByRole("button", { name: "Mese", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mese precedente" })).toHaveCount(0);

  // Modifica l'ora: compare "Avvisa il gruppo del cambio"; poi "Ripeti la settimana dopo".
  await prossimo.getByRole("link", { name: /Riunione di team/ }).click();
  await page.getByRole("link", { name: "Modifica" }).click();
  await expect(page.getByRole("heading", { name: "Modifica appuntamento", level: 1 })).toBeVisible();
  await page.getByLabel("Dalle").fill("10:00");
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByRole("link", { name: "Avvisa il gruppo del cambio" })).toHaveAttribute("href", /Cambio%20di%20programma%3A%20Riunione%20di%20team/);
  await page.getByRole("link", { name: "Torna all'appuntamento" }).click();
  await expect(page.getByText("Domani, ", { exact: false })).toContainText("alle 10:00");
  await page.getByRole("button", { name: "Ripeti la settimana dopo" }).click();
  await expect(page.getByRole("status").getByText("Creato per", { exact: false })).toBeVisible();
  await esci(page);

  // --- Membro: vede, non gestisce, salva nel calendario ---
  await entra(page, "luca@test.it");
  await expect(page.getByRole("heading", { name: "In agenda" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Agenda.*appuntamento per te/ })).toBeVisible();
  await page.getByRole("link", { name: /Agenda/ }).first().click();
  await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nuovo" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manda promemoria nel gruppo" })).toHaveCount(0);
  const prossimoMembro = page.getByRole("region", { name: "Prossimo appuntamento" });
  await expect(prossimoMembro.getByText("Domani alle 10:00")).toBeVisible();
  await prossimoMembro.getByRole("link", { name: /Riunione di team/ }).click();
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Modifica" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manda promemoria nel gruppo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Annulla appuntamento" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ripeti la settimana dopo" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Apri in Maps" })).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=Circolo/);
  const scarico = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salva nel mio calendario" }).click();
  const file = await scarico;
  expect(file.suggestedFilename()).toBe("riunione-di-team.ics");
  const testo = await readFile((await file.path())!, "utf8");
  expect(testo.startsWith("BEGIN:VCALENDAR")).toBe(true);
  expect(testo).toContain("SUMMARY:Riunione di team");
  expect(luca).toBeTruthy();
  await controlla(page, "agenda-dettaglio-membro");
});

test("l'admin annulla: riga barrata con il filtro Annullati, sparisce dal Prossimo, si può ripristinare", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const id = await seedAppuntamento(festaId, anna);

  await entra(page, "anna@test.it");
  await page.goto(`${base}/agenda/${id}`);
  await page.getByRole("button", { name: "Annulla appuntamento" }).click();
  await page.getByRole("button", { name: "Sì, annulla" }).click();
  await expect(page.getByRole("link", { name: "Avvisa il gruppo che è annullato" })).toHaveAttribute("href", /Annullato%3A%20Riunione%20di%20team/);
  await expect(page.getByRole("button", { name: "Ripristina" })).toBeVisible();
  await expect.poll(async () => (await admin().db.doc(`feste/${festaId}/appuntamenti/${id}`).get()).data()?.annullato).toBe(true);

  await page.getByRole("link", { name: "Indietro" }).click();
  await expect(page.getByText("Nessun appuntamento in arrivo.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Manda promemoria nel gruppo" })).toHaveCount(0);
  // Spento di default: la riga non c'è; con il filtro compare barrata e con l'etichetta.
  await expect(page.getByRole("link", { name: /Riunione di team/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Annullati" }).click();
  const riga = page.getByRole("link", { name: /Riunione di team/ });
  await expect(riga).toBeVisible();
  await expect(riga.getByText("Annullato")).toBeVisible();
  await expect(riga.locator(".line-through")).toBeVisible();

  await riga.click();
  await page.getByRole("button", { name: "Ripristina" }).click();
  await expect(page.getByRole("button", { name: "Annulla appuntamento" })).toBeVisible();
  await expect.poll(async () => (await admin().db.doc(`feste/${festaId}/appuntamenti/${id}`).get()).data()?.annullato).toBe(false);
});

test("il membro che apre a mano nuovo o modifica non vede il form; l'admin che perde il ruolo riceve un messaggio chiaro", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const id = await seedAppuntamento(festaId, anna);

  // Membro
  await entra(page, "luca@test.it");
  for (const percorso of [`${base}/agenda/nuovo`, `${base}/agenda/${id}/modifica`]) {
    await page.goto(percorso);
    await expect(page.getByText("Solo gli admin della festa possono gestire l'agenda")).toBeVisible();
    await expect(page.getByRole("link", { name: "Torna all'agenda" })).toHaveAttribute("href", `${base}/agenda`);
    await expect(page.getByRole("button", { name: "Salva" })).toHaveCount(0);
    await expect(page.getByLabel("Cosa", { exact: true })).toHaveCount(0);
  }
  await controlla(page, "agenda-solo-admin");
  await esci(page);

  // Admin con il form aperto: nel frattempo perde il ruolo, le regole rifiutano il salvataggio.
  await entra(page, "anna@test.it");
  await page.goto(`${base}/agenda/nuovo`);
  await page.getByLabel("Cosa", { exact: true }).fill("Riunione dopo il declassamento");
  await page.getByLabel("Giorno", { exact: true }).fill(domani());
  await page.getByLabel("Dalle").fill("11:00");
  await admin().db.doc(`feste/${festaId}/membri/${anna}`).update({ ruoloFesta: "membro" });
  await page.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Non hai più il permesso di modificare l'agenda.")).toBeVisible();
  const salvati = await admin().db.collection(`feste/${festaId}/appuntamenti`).get();
  expect(salvati.size).toBe(1);
});

test("festa archiviata: agenda in sola lettura, nessun pulsante di modifica né promemoria", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const id = await seedAppuntamento(festaId, anna);
  await admin().db.doc(`feste/${festaId}`).update({ stato: "archiviata" });

  await entra(page, "anna@test.it");
  await page.goto(`${base}/agenda`);
  await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
  await expect(page.getByText("Domani alle 09:00")).toBeVisible();
  await expect(page.getByRole("link", { name: "Nuovo" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manda promemoria nel gruppo" })).toHaveCount(0);
  await page.goto(`${base}/agenda/${id}`);
  await expect(page.getByRole("heading", { name: "Riunione di team", level: 1 })).toBeVisible();
  for (const nome of ["Modifica", "Manda promemoria nel gruppo"]) await expect(page.getByRole("link", { name: nome })).toHaveCount(0);
  for (const nome of ["Annulla appuntamento", "Ripeti la settimana dopo"]) await expect(page.getByRole("button", { name: nome })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Salva nel mio calendario" })).toBeVisible();
  await controlla(page, "agenda-archiviata");

  // Le regole rifiutano anche se si prova a forzare la pagina del form.
  await page.goto(`${base}/agenda/nuovo`);
  await expect(page.getByText("Solo gli admin della festa possono gestire l'agenda")).toBeVisible();
});

test("scadenze dei task in agenda e link 'Fissa un appuntamento' dal task", async ({ page }) => {
  test.setTimeout(180_000);
  const { anna, festaId } = await festaConAdminEMembro();
  const task = await admin().db.collection(`feste/${festaId}/tasks`).add({
    titolo: "Prenotare il palco", commissioneId: "m", responsabileUid: anna, stato: "da_fare", priorita: "urgente",
    scadenza: Timestamp.fromDate(new Date(`${domani()}T12:00:00Z`)), checklist: [], link: [], eliminato: false,
    createdAt: FieldValue.serverTimestamp(), createdBy: anna, updatedAt: FieldValue.serverTimestamp(), updatedBy: anna,
  });

  await entra(page, "anna@test.it");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const scadenza = page.getByRole("link", { name: /Scadenza: Prenotare il palco/ });
  await expect(scadenza).toBeVisible();
  await expect(scadenza.getByText("Urgente")).toBeVisible();
  await page.getByRole("button", { name: "Scadenze dei task" }).click();
  await expect(scadenza).toHaveCount(0);
  await page.getByRole("button", { name: "Scadenze dei task" }).click();

  await scadenza.click();
  await page.getByRole("link", { name: "Fissa un appuntamento" }).click();
  await expect(page.getByRole("heading", { name: "Nuovo appuntamento", level: 1 })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Task collegato (facoltativo)" })).toHaveValue(task.id);
  await expect(page.getByRole("combobox", { name: "Commissione", exact: true })).toHaveValue("m");
});
