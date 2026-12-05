import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLogLevel } from "firebase/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { chiudiClient, client, account, admin, svuota } from "../functions/setup";
import { chiudiSessioni, sessionePer, sessioniAperte, type Sessione } from "@/lib/mcp/identita";
import { creaCommissione } from "@/lib/scritture/commissioni";
import { inviaSpesa } from "@/lib/scritture/spese";
import { creaTask } from "@/lib/scritture/tasks";
import { cambiaStatoFesta } from "@/lib/scritture/festa";
import { leggiFesta } from "@/lib/letture";

// La prova del nove (SPEC MCP, F2): il server entra come l'utente e valgono regole e Functions.
setLogLevel("silent");

type Persona = { uid: string; sessione: Sessione };
let sa: Persona;
let festaId: string;
let commA: string;
let carlo: Persona; // componente di A
let dora: Persona; // componente di A
let rita: Persona; // referente di A
let anna: Persona; // admin della festa (non superadmin)

/** Crea la persona nella festa (come farebbe un admin), la abilita a Claude e apre la sua sessione. */
async function persona(nome: string, ruoloFesta: "admin" | "membro", commissioni: Record<string, "referente" | "componente"> = {}): Promise<Persona> {
  const call = await client("alessio@test.it");
  const { uid } = await call<{ uid: string }>("creaPersona", {
    festaId, nome, cognome: "Test", email: `${nome}@test.it`, telefono: "333 1234567", ruoloFesta, commissioni,
  });
  await admin().db.doc(`users/${uid}`).update({ accessoClaude: true });
  return { uid, sessione: await sessionePer(uid) };
}

const rifiutato = async (p: Promise<unknown>, codice: RegExp = /permission-denied/) =>
  expect(p).rejects.toMatchObject({ code: expect.stringMatching(codice) });

beforeEach(async () => {
  await svuota();
  const s = await account("alessio", { superadmin: true });
  await admin().db.doc(`users/${s.uid}`).update({ accessoClaude: true });
  const call = await client(s.email);
  ({ festaId } = await call<{ festaId: string }>("creaFesta", { nome: "Festa prova" }));
  sa = { uid: s.uid, sessione: await sessionePer(s.uid) };
  commA = await creaCommissione(sa.sessione.db, festaId, sa.uid, { nome: "Allestimento", colore: "giallo" }, 1);
  await creaCommissione(sa.sessione.db, festaId, sa.uid, { nome: "Cucina", colore: "verde" }, 2);
  carlo = await persona("carlo", "membro", { [commA]: "componente" });
  dora = await persona("dora", "membro", { [commA]: "componente" });
  rita = await persona("rita", "membro", { [commA]: "referente" });
  anna = await persona("anna", "admin");
});

afterEach(async () => {
  await chiudiSessioni();
  await chiudiClient();
});
afterAll(() => chiudiSessioni());

const nuovoTask = (commissioneId: string, responsabileUid: string | null) => ({
  titolo: "Montare i tavoli", commissioneId, responsabileUid, priorita: "normale" as const, richiesta: false,
});

describe("il server entra come l'utente (SPEC MCP, F2.4)", () => {
  it("1. un componente crea un task nella sua commissione per un altro componente", async () => {
    const id = await creaTask(carlo.sessione.db, festaId, carlo.uid, nuovoTask(commA, dora.uid));
    const t = (await admin().db.doc(`feste/${festaId}/tasks/${id}`).get()).data()!;
    expect(t).toMatchObject({ responsabileUid: dora.uid, stato: "da_fare", createdBy: carlo.uid });
  });

  it("2. un componente non assegna un task a un referente: lo rifiutano le regole", async () => {
    await rifiutato(creaTask(carlo.sessione.db, festaId, carlo.uid, nuovoTask(commA, rita.uid)));
    const qui = await admin().db.collection(`feste/${festaId}/tasks`).get();
    expect(qui.size).toBe(0);
  });

  it("3. un componente non crea una spesa già approvata", async () => {
    const { setDoc, doc, serverTimestamp, Timestamp } = await import("firebase/firestore");
    const ora = serverTimestamp();
    await rifiutato(
      setDoc(doc(carlo.sessione.db, "feste", festaId, "movimenti", "m-finta"), {
        tipo: "spesa", commissioneId: commA, descrizione: "Corde", importoCents: 1000, categoria: "Altro",
        dataSpesa: Timestamp.now(), pagatoDa: { tipo: "cassa" }, stato: "approvata", scontrini: [], eliminato: false,
        createdAt: ora, createdBy: carlo.uid, updatedAt: ora, updatedBy: carlo.uid,
      }),
    );
  });

  it("4. un membro non può decidere le spese: lo rifiuta la Function", async () => {
    const festa = (await leggiFesta(carlo.sessione.db, festaId))!;
    const id = await inviaSpesa(carlo.sessione.db, festaId, carlo.uid, {
      commissioneId: commA, descrizione: "Corde", importoCents: 1500, categoria: festa.categorieSpesa[0]!, dataSpesa: new Date(), pagatoDa: { tipo: "cassa" },
    });
    await rifiutato(carlo.sessione.callable.decidiSpese({ festaId, movimentiIds: [id], azione: "approva" }), /permission-denied/);
    expect((await admin().db.doc(`feste/${festaId}/movimenti/${id}`).get()).data()!.stato).toBe("in_attesa");
  });

  it("5. un admin approva la spesa di un altro e lo storico registra lui come autore", async () => {
    const festa = (await leggiFesta(carlo.sessione.db, festaId))!;
    const id = await inviaSpesa(carlo.sessione.db, festaId, carlo.uid, {
      commissioneId: commA, descrizione: "Corde", importoCents: 1500, categoria: festa.categorieSpesa[0]!, dataSpesa: new Date(), pagatoDa: { tipo: "cassa" },
    });
    await anna.sessione.callable.decidiSpese({ festaId, movimentiIds: [id], azione: "approva" });
    expect((await admin().db.doc(`feste/${festaId}/movimenti/${id}`).get()).data()).toMatchObject({ stato: "approvata", approvatoDa: anna.uid });

    // Lo storico lo scrive un trigger: si aspetta che arrivi.
    let voci: { azione: string; attoreUid: string }[] = [];
    for (let i = 0; i < 40 && !voci.some((v) => v.azione === "stato"); i++) {
      const s = await admin().db.collection(`feste/${festaId}/storico`).where("entita", "==", "movimento").where("entitaId", "==", id).get();
      voci = s.docs.map((d) => d.data() as { azione: string; attoreUid: string });
      if (!voci.some((v) => v.azione === "stato")) await new Promise((r) => setTimeout(r, 250));
    }
    expect(voci.find((v) => v.azione === "stato")?.attoreUid).toBe(anna.uid);
    expect(voci.find((v) => v.azione === "creato")?.attoreUid).toBe(carlo.uid);
  });

  it("6. senza `accessoClaude` (o con l'account spento) è ACCESSO_REVOCATO, prima di toccare Firestore", async () => {
    await admin().db.doc(`users/${dora.uid}`).update({ accessoClaude: false });
    const prima = sessioniAperte();
    await expect(sessionePer(dora.uid)).rejects.toMatchObject({ codice: "ACCESSO_REVOCATO" });
    expect(sessioniAperte()).toBe(prima - 1); // la sessione in cache si chiude

    const nuova = await account("senzaclaude"); // profilo senza il campo
    await expect(sessionePer(nuova.uid)).rejects.toMatchObject({ codice: "ACCESSO_REVOCATO" });
    expect(sessioniAperte()).toBe(prima - 1); // e non se ne apre nessuna

    await admin().db.doc(`users/${nuova.uid}`).update({ accessoClaude: true, attivo: false });
    await expect(sessionePer(nuova.uid)).rejects.toMatchObject({ codice: "ACCESSO_REVOCATO" });
  });

  it("6-bis. accesso automatico: admin di una festa senza `accessoClaude` entra, con `false` no, un membro non admin no", async () => {
    await admin().db.doc(`users/${anna.uid}`).update({ accessoClaude: FieldValue.delete() });
    await admin().db.doc(`users/${rita.uid}`).update({ accessoClaude: FieldValue.delete() });
    await chiudiSessioni();
    await expect(sessionePer(anna.uid)).resolves.toBeTruthy(); // admin, campo assente: automatico

    await admin().db.doc(`users/${anna.uid}`).update({ accessoClaude: false }); // blocco esplicito
    await expect(sessionePer(anna.uid)).rejects.toMatchObject({ codice: "ACCESSO_REVOCATO" });

    await expect(sessionePer(rita.uid)).rejects.toMatchObject({ codice: "ACCESSO_REVOCATO" }); // membro, campo assente
  });

  it("7. festa archiviata: un admin non superadmin non scrive, il superadmin sì", async () => {
    await cambiaStatoFesta(sa.sessione.db, festaId, sa.uid, "archiviata");
    await rifiutato(creaTask(anna.sessione.db, festaId, anna.uid, nuovoTask(commA, dora.uid)));
    await rifiutato(creaCommissione(anna.sessione.db, festaId, anna.uid, { nome: "Musica", colore: "blu" }, 3));
    await expect(creaTask(sa.sessione.db, festaId, sa.uid, nuovoTask(commA, dora.uid))).resolves.toBeTruthy();
  });

  it("le custom claims arrivano nell'ID token e la sessione si riusa", async () => {
    expect(sa.sessione.superadmin).toBe(true);
    expect(anna.sessione.superadmin).toBe(false);
    const [a, b] = await Promise.all([sessionePer(carlo.uid), sessionePer(carlo.uid)]);
    expect(a).toBe(b);
    expect(a).toBe(carlo.sessione);
  });
});
