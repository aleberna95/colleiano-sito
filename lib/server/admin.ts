import "server-only";
import { profiloDa, type ProfiloClaude } from "@/lib/mcp/profili";
import { getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { PROGETTO_EMULATORI } from "@/lib/firebase-config";

// L'UNICO modulo che usa l'Admin SDK nell'app Next (SPEC MCP, regola 6).
// Serve solo a: OAuth (codici, grant, token), verificare l'ID token alla pagina di consenso,
// leggere `users/{uid}`, creare il custom token, log e rate limit del server MCP.
// Mai per leggere o scrivere i dati della festa: quelli passano dall'SDK client con i permessi dell'utente.

const NOME_APP = "colleiano-mcp-admin";

export const conEmulatori = () => !!process.env.FIRESTORE_EMULATOR_HOST || !!process.env.FIREBASE_AUTH_EMULATOR_HOST;

function app(): App {
  const esistente = getApps().find((a) => a.name === NOME_APP);
  if (esistente) return esistente;
  // In produzione credenziali di default (account di servizio di App Hosting); sugli emulatori il progetto finto.
  const projectId = conEmulatori() ? PROGETTO_EMULATORI : (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? process.env.GCLOUD_PROJECT);
  return initializeApp(projectId ? { projectId } : {}, NOME_APP);
}

/** ID token del client → uid (con controllo di revoca). Lancia se non è valido. */
export async function verificaIdToken(idToken: string): Promise<{ uid: string; proprietario: boolean }> {
  const t = await getAuth(app()).verifyIdToken(idToken, true);
  return { uid: t.uid, proprietario: t.superadmin === true && t.proprietario === true };
}

export type StatoAccesso = { attivo: boolean; accessoClaude: boolean; profiloClaude: ProfiloClaude; nomeVisualizzato: string };

/** Profilo `users/{uid}`: l'account è attivo e abilitato a Claude? Senza profilo: no. */
export async function statoAccesso(uid: string): Promise<StatoAccesso> {
  const d = (await getFirestore(app()).doc(`users/${uid}`).get()).data();
  return {
    attivo: d?.attivo === true,
    accessoClaude: d?.accessoClaude === true,
    profiloClaude: profiloDa(d),
    nomeVisualizzato: typeof d?.nomeVisualizzato === "string" ? d.nomeVisualizzato : "",
  };
}

/** Custom token con cui il server MCP entra come l'utente (le custom claims dell'account finiscono nell'ID token). */
export function creaCustomToken(uid: string): Promise<string> {
  return getAuth(app()).createCustomToken(uid);
}

/** Firestore Admin: solo per `lib/mcp/oauth/store.ts`, `lib/mcp/log.ts` e `lib/mcp/rate-limit.ts`. */
export function adminDb(): Firestore {
  return getFirestore(app());
}
