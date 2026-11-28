import "server-only";
import { deleteApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, getIdTokenResult, signInWithCustomToken } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, type Functions } from "firebase/functions";
import { creaCallable } from "@/lib/callable-base";
import { opzioniFirebase, REGION } from "@/lib/firebase-config";
import { conEmulatori, creaCustomToken, statoAccesso } from "@/lib/server/admin";

// Il ponte d'identità: per ogni utente collegato un'istanza dell'SDK *client* di Firebase dentro Node,
// con il login (custom token) di quell'utente. Da lì si legge e si scrive come farebbe il suo telefono,
// quindi valgono firestore.rules, i controlli delle callable e i trigger dello storico.

export type Sessione = {
  uid: string;
  superadmin: boolean;
  db: Firestore;
  functions: Functions;
  callable: ReturnType<typeof creaCallable>;
};

/** Errore con un codice stabile (`ACCESSO_REVOCATO`): il messaggio può arrivare al modello. */
export class ErroreIdentita extends Error {
  constructor(
    readonly codice: "ACCESSO_REVOCATO",
    messaggio: string,
  ) {
    super(messaggio);
  }
}

/** Minuti senza uso dopo i quali l'istanza si chiude. */
export const SCADENZA_SESSIONE_MS = 30 * 60 * 1000;

type Voce = { promessa: Promise<Sessione>; app?: FirebaseApp; timer?: ReturnType<typeof setTimeout> };
const cache = new Map<string, Voce>();

const nomeApp = (uid: string) => `mcp-${uid}`;

function host(variabile: string | undefined, predefinito: string): { host: string; porta: number } {
  const [h, p] = (variabile ?? predefinito).split(":");
  return { host: h || "127.0.0.1", porta: Number(p) };
}

async function apri(uid: string, voce: Voce): Promise<Sessione> {
  const emulatori = conEmulatori();
  const app = initializeApp(opzioniFirebase(emulatori), nomeApp(uid));
  voce.app = app;
  try {
    const auth = getAuth(app); // in Node la persistenza è in memoria
    if (emulatori) {
      const a = host(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
      connectAuthEmulator(auth, `http://${a.host}:${a.porta}`, { disableWarnings: true });
    }
    const db = getFirestore(app); // senza cache persistente
    const functions = getFunctions(app, REGION);
    if (emulatori) {
      const f = host(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
      connectFirestoreEmulator(db, f.host, f.porta);
      const fn = host(process.env.FUNCTIONS_EMULATOR_HOST, "127.0.0.1:5001");
      connectFunctionsEmulator(functions, fn.host, fn.porta);
    }
    const cred = await signInWithCustomToken(auth, await creaCustomToken(uid));
    const claims = (await getIdTokenResult(cred.user)).claims;
    return { uid, superadmin: claims.superadmin === true, db, functions, callable: creaCallable(functions) };
  } catch (err) {
    await deleteApp(app).catch(() => {});
    throw err;
  }
}

async function chiudi(uid: string): Promise<void> {
  const voce = cache.get(uid);
  if (!voce) return;
  cache.delete(uid);
  clearTimeout(voce.timer);
  await voce.promessa.catch(() => {});
  const app = voce.app ?? getApps().find((a) => a.name === nomeApp(uid));
  if (app) await deleteApp(app).catch(() => {});
}

/** Chiude la sessione di un utente (revoca dell'accesso, scollegamento). */
export const chiudiSessione = chiudi;

/** Chiude tutte le sessioni (test, spegnimento). */
export async function chiudiSessioni(): Promise<void> {
  await Promise.all([...cache.keys()].map(chiudi));
}

/** Quante sessioni sono aperte in questo momento (test e diagnostica). */
export const sessioniAperte = () => cache.size;

/**
 * La sessione Firebase dell'utente `uid`. A OGNI chiamata controlla che l'account sia ancora attivo e abilitato a Claude:
 * altrimenti `ACCESSO_REVOCATO` e la sessione in cache si chiude. Due richieste insieme condividono lo stesso login.
 */
export async function sessionePer(uid: string): Promise<Sessione> {
  const stato = await statoAccesso(uid);
  if (!stato.attivo || !stato.accessoClaude) {
    await chiudi(uid);
    throw new ErroreIdentita("ACCESSO_REVOCATO", "ACCESSO_REVOCATO: questo account non è (più) abilitato a usare Claude.");
  }

  let voce = cache.get(uid);
  if (!voce) {
    const nuova: Voce = { promessa: undefined as unknown as Promise<Sessione> };
    nuova.promessa = apri(uid, nuova);
    nuova.promessa.catch(() => {
      if (cache.get(uid) === nuova) cache.delete(uid); // un login fallito non resta in cache
    });
    cache.set(uid, nuova);
    voce = nuova;
  }
  // Scadenza: 30 minuti senza uso.
  clearTimeout(voce.timer);
  voce.timer = setTimeout(() => void chiudi(uid), SCADENZA_SESSIONE_MS);
  voce.timer.unref?.();
  return voce.promessa;
}
