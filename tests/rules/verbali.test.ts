import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { creaAmbiente } from "./setup";
import * as perm from "@/lib/permissions";
import type { Festa, Membro } from "@/lib/schemas";

// Verbali delle riunioni (docs/specs/verbali.md §2 e §3.4): ogni riga della matrice dei permessi ha un caso qui.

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
      await setDoc(doc(db, `feste/${f}/appuntamenti/ap1`), {
        titolo: "Riunione", tipo: "riunione", inizio: tra(-24), tuttoIlGiorno: false, partecipantiUids: [], annullato: false, ...audit,
      });
      await setDoc(doc(db, `feste/${f}/verbali/v1`), verbale("seed"));
    }
    // Solo in f2 esistono questi documenti: servono a provare che commissione e appuntamento sono cercati nella festa del verbale.
    await setDoc(doc(db, "feste/f2/appuntamenti/soloF2"), {
      titolo: "Altro", tipo: "riunione", inizio: tra(-24), tuttoIlGiorno: false, partecipantiUids: [], annullato: false, ...audit,
    });
    await setDoc(doc(db, "feste/f2/commissioni/soloF2"), {
      nome: "Altra", icona: "music", colore: "blu", ordine: 2, referentiUids: [], componentiUids: [], generale: false, ...audit,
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
const righe = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, testo: `Riga ${i}` }));

function verbale(uid: string, extra: Record<string, unknown> = {}) {
  const base = {
    titolo: "Riunione intrattenimento", giorno: Timestamp.fromMillis(Date.UTC(2026, 11, 17, 12)), presentiUids: ["membro"],
    testo: "Minuta", decisioni: [{ id: "d1", testo: "Festa sabato 3 luglio" }], puntiAperti: [{ id: "p1", testo: "Parcheggi" }], eliminato: false,
  };
  return uid === "seed" ? { ...base, ...audit, ...extra } : { ...base, createdAt: serverTimestamp(), createdBy: uid, ...upd(uid), ...extra };
}
const crea = (uid: string, extra: Record<string, unknown> = {}, festa = "f1") =>
  addDoc(collection(db(uid), `feste/${festa}/verbali`), verbale(uid, extra));
const modifica = (uid: string, campi: Record<string, unknown>, festa = "f1") =>
  updateDoc(doc(db(uid), `feste/${festa}/verbali/v1`), { ...campi, ...upd(uid) });
const leggibile = (uid: string | null, festa = "f1") => getDoc(doc(db(uid), `feste/${festa}/verbali/v1`));

beforeAll(async () => {
  env = await creaAmbiente();
});
beforeEach(() => seed());
afterAll(() => env.cleanup());

describe("lettura", () => {
  it("ogni membro attivo e il superadmin leggono", async () => {
    for (const uid of ["admin", "ref", "membro", "super"]) {
      await assertSucceeds(leggibile(uid));
      await assertSucceeds(getDocs(collection(db(uid), "feste/f1/verbali")));
    }
  });

  it("non membri, anonimi e membri disattivati non leggono", async () => {
    for (const uid of [null, "adminB", "spento", "spentoAdmin"]) {
      await assertFails(leggibile(uid));
      await assertFails(getDocs(collection(db(uid), "feste/f1/verbali")));
    }
  });

  it("l'anonimo non legge nemmeno se la festa è in evidenza e in archivio pubblico", async () => {
    await assertSucceeds(getDoc(doc(db(null), "sitoFeste/f1")));
    await assertFails(leggibile(null));
    await assertFails(getDocs(collection(db(null), "feste/f1/verbali")));
  });
});

describe("creazione", () => {
  it("l'admin crea un verbale valido, il superadmin pure", async () => {
    await assertSucceeds(crea("admin"));
    await assertSucceeds(crea("super"));
  });

  it("accetta tutti i campi facoltativi validi", async () => {
    await assertSucceeds(crea("admin", { commissioneId: "c1", altriPresenti: "Simone, Stefano", appuntamentoId: "ap1" }));
    await assertSucceeds(crea("admin", { testo: "", decisioni: [], puntiAperti: [], presentiUids: [] }));
  });

  it("un membro, anche referente, non crea", async () => {
    for (const uid of ["membro", "ref"]) await assertFails(crea(uid));
  });

  it("anonimo, non membro e disattivati (anche admin disattivato) non creano", async () => {
    for (const uid of ["adminB", "spento", "spentoAdmin"]) await assertFails(crea(uid));
    await assertFails(addDoc(collection(db(null), "feste/f1/verbali"), verbale("seed")));
    await assertFails(updateDoc(doc(db(null), "feste/f1/verbali/v1"), { titolo: "x" }));
  });

  it("alla creazione eliminato deve essere false", async () => {
    await assertFails(crea("admin", { eliminato: true }));
  });

  it("rifiuta chiavi sconosciute, titolo vuoto o troppo lungo, giorno non valido", async () => {
    await assertFails(crea("admin", { chiaveStrana: 1 }));
    await assertFails(crea("admin", { titolo: "" }));
    await assertFails(crea("admin", { titolo: "x".repeat(121) }));
    await assertSucceeds(crea("admin", { titolo: "x".repeat(120) }));
    await assertFails(crea("admin", { giorno: "ieri" }));
    await assertFails(crea("admin", { eliminato: "no" }));
    await assertFails(crea("admin", { altriPresenti: "x".repeat(301) }));
    await assertSucceeds(crea("admin", { altriPresenti: "x".repeat(300) }));
  });

  it("rifiuta un campo obbligatorio mancante", async () => {
    for (const k of ["titolo", "giorno", "presentiUids", "testo", "decisioni", "puntiAperti", "eliminato"]) {
      const { [k]: _tolto, ...senza } = verbale("admin") as Record<string, unknown>;
      void _tolto;
      await assertFails(addDoc(collection(db("admin"), "feste/f1/verbali"), senza));
    }
  });

  it("testo fino a 20000 caratteri, oltre no", async () => {
    await assertSucceeds(crea("admin", { testo: "x".repeat(20000) }));
    await assertFails(crea("admin", { testo: "x".repeat(20001) }));
  });

  it("decisioni e punti aperti fino a 50 elementi, 51 no", async () => {
    await assertSucceeds(crea("admin", { decisioni: righe(50), puntiAperti: righe(50) }));
    await assertFails(crea("admin", { decisioni: righe(51) }));
    await assertFails(crea("admin", { puntiAperti: righe(51) }));
    await assertFails(crea("admin", { decisioni: "una" }));
  });

  it("presentiUids oltre 40 no", async () => {
    await assertSucceeds(crea("admin", { presentiUids: Array.from({ length: 40 }, (_, i) => `u${i}`) }));
    await assertFails(crea("admin", { presentiUids: Array.from({ length: 41 }, (_, i) => `u${i}`) }));
  });

  it("commissioneId deve esistere, e nella stessa festa", async () => {
    await assertFails(crea("admin", { commissioneId: "inesistente" }));
    await assertFails(crea("admin", { commissioneId: "soloF2" }));
    await assertSucceeds(crea("admin", { commissioneId: "c1" }));
  });

  it("appuntamentoId deve esistere, e nella stessa festa", async () => {
    await assertFails(crea("admin", { appuntamentoId: "inesistente" }));
    await assertFails(crea("admin", { appuntamentoId: "soloF2" }));
    await assertSucceeds(crea("admin", { appuntamentoId: "ap1" }));
  });

  it("l'audit deve essere vero: createdBy e updatedAt", async () => {
    await assertFails(crea("admin", { createdBy: "ref" }));
    await assertFails(crea("admin", { updatedBy: "ref" }));
    await assertFails(crea("admin", { updatedAt: t }));
    await assertFails(crea("admin", { createdAt: t }));
  });
});

describe("modifica ed eliminazione (flag)", () => {
  it("l'admin e il superadmin modificano", async () => {
    await assertSucceeds(modifica("admin", { titolo: "Nuovo titolo", testo: "Altro" }));
    await assertSucceeds(modifica("super", { titolo: "Ancora" }));
  });

  it("eliminare e ripristinare con il flag: admin sì, membro no", async () => {
    await assertSucceeds(modifica("admin", { eliminato: true }));
    await assertSucceeds(modifica("admin", { eliminato: false }));
    for (const uid of ["membro", "ref", "spentoAdmin", "adminB"]) await assertFails(modifica(uid, { eliminato: true }));
    await assertFails(updateDoc(doc(db(null), "feste/f1/verbali/v1"), { eliminato: true }));
  });

  it("non si cambiano createdAt e createdBy", async () => {
    await assertFails(modifica("admin", { createdBy: "admin" }));
    await assertFails(modifica("admin", { createdAt: serverTimestamp() }));
  });

  it("l'audit dell'update deve essere vero", async () => {
    await assertFails(updateDoc(doc(db("admin"), "feste/f1/verbali/v1"), { titolo: "x", updatedBy: "ref", updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db("admin"), "feste/f1/verbali/v1"), { titolo: "x", updatedBy: "admin", updatedAt: t }));
  });

  it("un update non può rendere il documento non valido", async () => {
    await assertFails(modifica("admin", { testo: "x".repeat(20001) }));
    await assertFails(modifica("admin", { decisioni: righe(51) }));
    await assertFails(modifica("admin", { appuntamentoId: "soloF2" }));
    await assertFails(modifica("admin", { commissioneId: "soloF2" }));
    await assertFails(modifica("admin", { chiaveStrana: 1 }));
  });
});

describe("nessuno cancella", () => {
  it("delete negato ad admin e superadmin (e a tutti)", async () => {
    for (const uid of ["admin", "super", "membro", "ref"]) await assertFails(deleteDoc(doc(db(uid), "feste/f1/verbali/v1")));
    let esiste = false;
    await env.withSecurityRulesDisabled(async (c) => {
      esiste = (await getDoc(doc(c.firestore(), "feste/f1/verbali/v1"))).exists();
    });
    expect(esiste).toBe(true);
  });
});

describe("festa archiviata", () => {
  beforeEach(() => seed("archiviata"));

  it("l'admin non crea né modifica né elimina; tutti i membri leggono", async () => {
    await assertFails(crea("admin"));
    await assertFails(modifica("admin", { titolo: "x" }));
    await assertFails(modifica("admin", { eliminato: true }));
    await assertSucceeds(leggibile("admin"));
    await assertSucceeds(leggibile("membro"));
  });

  it("il superadmin sì, anche se archiviata", async () => {
    await assertSucceeds(crea("super"));
    await assertSucceeds(modifica("super", { titolo: "x" }));
    await assertSucceeds(modifica("super", { eliminato: true }));
  });

  it("nemmeno il superadmin cancella", async () => {
    await assertFails(deleteDoc(doc(db("super"), "feste/f1/verbali/v1")));
  });
});

describe("isolamento tra feste", () => {
  it("admin in f1 e solo membro in f2: in f2 legge ma non scrive", async () => {
    await assertSucceeds(leggibile("adminA", "f2"));
    await assertFails(crea("adminA", {}, "f2"));
    await assertFails(modifica("adminA", { titolo: "x" }, "f2"));
    await assertSucceeds(crea("adminA", {}, "f1"));
  });

  it("admin di f1 dove non è membro (f3): nemmeno la lettura", async () => {
    await assertFails(leggibile("adminA", "f3"));
    await assertFails(getDocs(collection(db("adminA"), "feste/f3/verbali")));
    await assertFails(crea("adminA", {}, "f3"));
  });

  it("l'admin di f2 non tocca f1", async () => {
    await assertFails(crea("adminB", {}, "f1"));
    await assertFails(leggibile("adminB", "f1"));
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
    it(`puoGestireVerbali, festa in stato ${stato}`, async () => {
      await seed(stato);
      for (const uid of ["admin", "ref", "membro", "spento", "spentoAdmin", "adminA", "adminB", "altro", "super"]) {
        const m = membri[uid]?.festa === "f1" ? membri[uid] : undefined;
        const chi: perm.Io = {
          uid,
          superadmin: uid === "super",
          membro: m ? ({ uid, attivo: m.attivo ?? true, ...m } as Membro) : undefined,
        };
        const atteso = perm.puoGestireVerbali(chi, { stato });
        expect(await esito(crea(uid)), `${uid}: crea`).toBe(atteso);
        expect(await esito(modifica(uid, { titolo: "x" })), `${uid}: modifica`).toBe(atteso);
        expect(await esito(modifica(uid, { eliminato: true })), `${uid}: elimina`).toBe(atteso);
      }
    });
  }
});
