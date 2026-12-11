import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { creaAmbiente } from "./setup";
import * as perm from "@/lib/permissions";
import type { Festa, Membro } from "@/lib/schemas";

// Agenda interna (docs/specs/calendario-interno.md §2 e §3.3): ogni riga della matrice dei permessi ha un caso qui.

let env: RulesTestEnvironment;
const t = Timestamp.now();
const audit = { createdAt: t, createdBy: "seed", updatedAt: t, updatedBy: "seed" };
const tra = (ore: number) => Timestamp.fromMillis(t.toMillis() + ore * 3_600_000);

// Festa f1 (stato variabile): admin, referente, membro, membro disattivato, admin disattivato.
// "adminA" è admin di f1 ma solo membro di f2; f3 non ha membri.
const membri: Record<string, Partial<Membro> & { festa: string }> = {
  admin: { festa: "f1", ruoloFesta: "admin", commissioni: {} },
  ref: { festa: "f1", ruoloFesta: "membro", commissioni: { c1: "referente" } },
  membro: { festa: "f1", ruoloFesta: "membro", commissioni: { c1: "componente" } },
  spento: { festa: "f1", ruoloFesta: "membro", commissioni: {}, attivo: false },
  spentoAdmin: { festa: "f1", ruoloFesta: "admin", commissioni: {}, attivo: false },
  adminA: { festa: "f1", ruoloFesta: "admin", commissioni: {} },
  adminB: { festa: "f2", ruoloFesta: "admin", commissioni: {} },
};

async function seed(statoF1: Festa["stato"] = "preparazione") {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const festa = (nome: string, stato: Festa["stato"]) => ({ nome, slug: nome, stato, categorieSpesa: ["Altro"], ...audit });
    await setDoc(doc(db, "feste/f1"), festa("f1", statoF1));
    await setDoc(doc(db, "feste/f2"), festa("f2", "preparazione"));
    await setDoc(doc(db, "feste/f3"), festa("f3", "preparazione"));
    await setDoc(doc(db, "sitoFeste/f1"), { nome: "f1", slug: "f1", modalitaFesta: false, inArchivioPubblico: true, paginaPubblica: { galleria: [] } });
    await setDoc(doc(db, "sito/config"), {
      chiSiamo: "x", comeArrivare: "x", indirizzo: "x", linkMappe: "", faq: [], festaInEvidenzaId: "f1", updatedAt: t, updatedBy: "seed",
    });
    await setDoc(doc(db, "feste/f1"), { ...festa("f1", statoF1), inArchivioPubblico: true });
    for (const f of ["f1", "f2", "f3"]) {
      await setDoc(doc(db, `feste/${f}/commissioni/c1`), {
        nome: "Musica", icona: "music", colore: "blu", ordine: 1, referentiUids: [], componentiUids: [], generale: false, ...audit,
      });
      await setDoc(doc(db, `feste/${f}/tasks/t1`), {
        titolo: "Montare il palco", commissioneId: "c1", responsabileUid: null, stato: "da_fare", priorita: "normale",
        checklist: [], link: [], eliminato: false, ...audit,
      });
      await setDoc(doc(db, `feste/${f}/appuntamenti/ap1`), appuntamento("seed"));
    }
    // Solo in f2 esiste un task con questo id: serve a provare che il taskId è cercato nella festa dell'appuntamento.
    await setDoc(doc(db, "feste/f2/tasks/soloF2"), {
      titolo: "Altro", commissioneId: "c1", responsabileUid: null, stato: "da_fare", priorita: "normale",
      checklist: [], link: [], eliminato: false, ...audit,
    });
    for (const [uid, m] of Object.entries(membri)) {
      const { festa: f, ...dati } = m;
      await setDoc(doc(db, `feste/${f}/membri/${uid}`), { uid, nomeVisualizzato: uid, telefono: "3330000000", attivo: true, ...dati, ...audit });
    }
    // adminA è solo membro in f2.
    await setDoc(doc(db, "feste/f2/membri/adminA"), {
      uid: "adminA", nomeVisualizzato: "adminA", telefono: "3330000000", attivo: true, ruoloFesta: "membro", commissioni: {}, ...audit,
    });
  });
}

const contesto = (uid: string | null) =>
  uid === null ? env.unauthenticatedContext() : uid === "super" ? env.authenticatedContext("super", { superadmin: true }) : env.authenticatedContext(uid);
const db = (uid: string | null) => contesto(uid).firestore();
const upd = (uid: string) => ({ updatedAt: serverTimestamp(), updatedBy: uid });

function appuntamento(uid: string, extra: Record<string, unknown> = {}) {
  const base = { titolo: "Riunione di team", tipo: "riunione", inizio: tra(24), tuttoIlGiorno: false, partecipantiUids: [], annullato: false };
  return uid === "seed" ? { ...base, ...audit, ...extra } : { ...base, createdAt: serverTimestamp(), createdBy: uid, ...upd(uid), ...extra };
}
const crea = (uid: string, extra: Record<string, unknown> = {}, festa = "f1") =>
  addDoc(collection(db(uid), `feste/${festa}/appuntamenti`), appuntamento(uid, extra));
const modifica = (uid: string, campi: Record<string, unknown>, festa = "f1") =>
  updateDoc(doc(db(uid), `feste/${festa}/appuntamenti/ap1`), { ...campi, ...upd(uid) });

beforeAll(async () => {
  env = await creaAmbiente();
});
beforeEach(() => seed());
afterAll(() => env.cleanup());

describe("lettura", () => {
  it("ogni membro attivo e il superadmin leggono", async () => {
    for (const uid of ["admin", "ref", "membro", "super"]) {
      await assertSucceeds(getDoc(doc(db(uid), "feste/f1/appuntamenti/ap1")));
      await assertSucceeds(getDocs(collection(db(uid), "feste/f1/appuntamenti")));
    }
  });

  it("non membri, anonimi e membri disattivati non leggono", async () => {
    for (const uid of [null, "adminB", "spento", "spentoAdmin"]) {
      await assertFails(getDoc(doc(db(uid), "feste/f1/appuntamenti/ap1")));
      await assertFails(getDocs(collection(db(uid), "feste/f1/appuntamenti")));
    }
  });

  it("l'anonimo non legge nemmeno se la festa è in evidenza e in archivio pubblico (non ereditano pubblica())", async () => {
    // La festa f1 è in evidenza e in archivio: il programma sarebbe pubblico, l'agenda no.
    await assertSucceeds(getDoc(doc(db(null), "sitoFeste/f1")));
    await assertFails(getDoc(doc(db(null), "feste/f1/appuntamenti/ap1")));
    await assertFails(getDocs(collection(db(null), "feste/f1/appuntamenti")));
  });
});

describe("creazione", () => {
  it("l'admin crea un appuntamento valido, il superadmin pure", async () => {
    await assertSucceeds(crea("admin"));
    await assertSucceeds(crea("super"));
  });

  it("accetta tutti i campi facoltativi validi", async () => {
    await assertSucceeds(crea("admin", {
      fine: tra(26), luogo: "Circolo", linkCall: "https://meet.google.com/abc", commissioneId: "c1",
      partecipantiUids: ["membro"], taskId: "t1", note: "Portare il verbale", tipo: "call",
    }));
    await assertSucceeds(crea("admin", { tuttoIlGiorno: true, tipo: "scadenza" }));
  });

  it("un membro, anche referente, non crea", async () => {
    for (const uid of ["membro", "ref"]) await assertFails(crea(uid));
  });

  it("anonimo, non membro e disattivati (anche admin disattivato) non creano", async () => {
    for (const uid of ["adminB", "spento", "spentoAdmin"]) await assertFails(crea(uid));
    await assertFails(addDoc(collection(db(null), "feste/f1/appuntamenti"), appuntamento("seed")));
    await assertFails(updateDoc(doc(db(null), "feste/f1/appuntamenti/ap1"), { titolo: "x" }));
  });

  it("rifiuta chiavi sconosciute, fine prima dell'inizio, tipo non valido, titolo vuoto o troppo lungo", async () => {
    await assertFails(crea("admin", { chiaveStrana: 1 }));
    await assertFails(crea("admin", { fine: tra(23) }));
    await assertFails(crea("admin", { tipo: "festa" }));
    await assertFails(crea("admin", { titolo: "" }));
    await assertFails(crea("admin", { titolo: "x".repeat(121) }));
    await assertSucceeds(crea("admin", { titolo: "x".repeat(120) }));
    await assertFails(crea("admin", { inizio: "domani" }));
    await assertFails(crea("admin", { tuttoIlGiorno: "no" }));
    await assertFails(crea("admin", { annullato: "no" }));
    await assertFails(crea("admin", { luogo: "x".repeat(201) }));
    await assertFails(crea("admin", { note: "x".repeat(2001) }));
  });

  it("rifiuta un campo obbligatorio mancante", async () => {
    const { titolo, ...senza } = appuntamento("admin") as Record<string, unknown>;
    void titolo;
    await assertFails(addDoc(collection(db("admin"), "feste/f1/appuntamenti"), senza));
  });

  it("rifiuta partecipantiUids oltre 40", async () => {
    await assertFails(crea("admin", { partecipantiUids: Array.from({ length: 41 }, (_, i) => `u${i}`) }));
    await assertSucceeds(crea("admin", { partecipantiUids: Array.from({ length: 40 }, (_, i) => `u${i}`) }));
  });

  it("linkCall solo https", async () => {
    await assertFails(crea("admin", { linkCall: "http://meet.example.com/x" }));
    await assertFails(crea("admin", { linkCall: "ftp://x.it/a" }));
    await assertFails(crea("admin", { linkCall: "meet.google.com" }));
    await assertSucceeds(crea("admin", { linkCall: "https://meet.example.com/x" }));
  });

  it("commissioneId deve esistere nella festa", async () => {
    await assertFails(crea("admin", { commissioneId: "inesistente" }));
    await assertSucceeds(crea("admin", { commissioneId: "c1" }));
  });

  it("taskId deve esistere, e nella stessa festa", async () => {
    await assertFails(crea("admin", { taskId: "inesistente" }));
    await assertFails(crea("admin", { taskId: "soloF2" })); // esiste solo in f2
    await assertSucceeds(crea("admin", { taskId: "t1" }));
  });

  it("l'audit deve essere vero: createdBy e updatedAt", async () => {
    await assertFails(crea("admin", { createdBy: "ref" }));
    await assertFails(crea("admin", { updatedBy: "ref" }));
    await assertFails(crea("admin", { updatedAt: t }));
    await assertFails(crea("admin", { createdAt: t }));
  });
});

describe("modifica e annullamento", () => {
  it("l'admin e il superadmin modificano", async () => {
    await assertSucceeds(modifica("admin", { titolo: "Nuovo titolo", luogo: "Piazza" }));
    await assertSucceeds(modifica("super", { titolo: "Ancora" }));
  });

  it("annullare e ripristinare: admin sì, membro no", async () => {
    await assertSucceeds(modifica("admin", { annullato: true }));
    await assertSucceeds(modifica("admin", { annullato: false }));
    await assertFails(modifica("membro", { annullato: true }));
    await assertFails(modifica("ref", { annullato: true }));
    await assertFails(modifica("spentoAdmin", { annullato: true }));
    await assertFails(modifica("adminB", { annullato: true }));
  });

  it("non si cambiano createdAt e createdBy", async () => {
    await assertFails(modifica("admin", { createdBy: "admin" }));
    await assertFails(modifica("admin", { createdAt: serverTimestamp() }));
  });

  it("l'audit dell'update deve essere vero", async () => {
    await assertFails(updateDoc(doc(db("admin"), "feste/f1/appuntamenti/ap1"), { titolo: "x", updatedBy: "ref", updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db("admin"), "feste/f1/appuntamenti/ap1"), { titolo: "x", updatedBy: "admin", updatedAt: t }));
  });

  it("un update non può rendere il documento non valido", async () => {
    await assertFails(modifica("admin", { fine: tra(1) }));
    await assertFails(modifica("admin", { linkCall: "http://x.it" }));
    await assertFails(modifica("admin", { taskId: "soloF2" }));
    await assertFails(modifica("admin", { tipo: "festa" }));
  });
});

describe("nessuno cancella", () => {
  it("delete negato ad admin e superadmin (e a tutti)", async () => {
    for (const uid of ["admin", "super", "membro", "ref"]) {
      await assertFails(deleteDoc(doc(db(uid), "feste/f1/appuntamenti/ap1")));
    }
    let esiste = false;
    await env.withSecurityRulesDisabled(async (c) => {
      esiste = (await getDoc(doc(c.firestore(), "feste/f1/appuntamenti/ap1"))).exists();
    });
    expect(esiste).toBe(true);
  });
});

describe("festa archiviata", () => {
  beforeEach(() => seed("archiviata"));

  it("l'admin non crea né modifica né annulla; tutti i membri leggono", async () => {
    await assertFails(crea("admin"));
    await assertFails(modifica("admin", { titolo: "x" }));
    await assertFails(modifica("admin", { annullato: true }));
    await assertSucceeds(getDoc(doc(db("admin"), "feste/f1/appuntamenti/ap1")));
    await assertSucceeds(getDoc(doc(db("membro"), "feste/f1/appuntamenti/ap1")));
  });

  it("il superadmin sì, anche se archiviata", async () => {
    await assertSucceeds(crea("super"));
    await assertSucceeds(modifica("super", { titolo: "x" }));
    await assertSucceeds(modifica("super", { annullato: true }));
  });

  it("nemmeno il superadmin cancella", async () => {
    await assertFails(deleteDoc(doc(db("super"), "feste/f1/appuntamenti/ap1")));
  });
});

describe("isolamento tra feste", () => {
  it("admin in f1 e solo membro in f2: in f2 legge ma non scrive", async () => {
    await assertSucceeds(getDoc(doc(db("adminA"), "feste/f2/appuntamenti/ap1")));
    await assertFails(crea("adminA", {}, "f2"));
    await assertFails(modifica("adminA", { titolo: "x" }, "f2"));
    await assertFails(modifica("adminA", { annullato: true }, "f2"));
    // in f1 scrive
    await assertSucceeds(crea("adminA", {}, "f1"));
  });

  it("admin di f1 dove non è membro (f3): nemmeno la lettura", async () => {
    await assertFails(getDoc(doc(db("adminA"), "feste/f3/appuntamenti/ap1")));
    await assertFails(getDocs(collection(db("adminA"), "feste/f3/appuntamenti")));
    await assertFails(crea("adminA", {}, "f3"));
    await assertFails(modifica("adminA", { titolo: "x" }, "f3"));
  });

  it("l'admin di f2 non tocca f1", async () => {
    await assertFails(crea("adminB", {}, "f1"));
    await assertFails(getDoc(doc(db("adminB"), "feste/f1/appuntamenti/ap1")));
  });
});

// lib/permissions.ts deve dare gli stessi risultati delle regole (SPEC 3).
describe("permissions.ts coincide con le regole", () => {
  async function esito(p: Promise<unknown>) {
    try {
      await p;
      return true;
    } catch {
      return false;
    }
  }

  for (const stato of ["preparazione", "archiviata"] as const) {
    it(`puoGestireAppuntamenti, festa in stato ${stato}`, async () => {
      await seed(stato);
      for (const uid of ["admin", "ref", "membro", "spento", "spentoAdmin", "adminA", "adminB", "altro", "super"]) {
        const m = membri[uid]?.festa === "f1" ? membri[uid] : undefined;
        const chi: perm.Io = {
          uid,
          superadmin: uid === "super",
          membro: m ? ({ uid, attivo: m.attivo ?? true, ...m } as Membro) : undefined,
        };
        const atteso = perm.puoGestireAppuntamenti(chi, { stato });
        expect(await esito(crea(uid)), `${uid}: crea`).toBe(atteso);
        expect(await esito(modifica(uid, { titolo: "x" })), `${uid}: modifica`).toBe(atteso);
        expect(await esito(modifica(uid, { annullato: true })), `${uid}: annulla`).toBe(atteso);
      }
    });
  }
});
