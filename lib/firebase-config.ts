// Configurazione web di Firebase (pubblica, non è un segreto) condivisa dal browser (lib/firebase.ts)
// e dal server MCP (lib/mcp/identita.ts). Senza "use client" e senza effetti: si può importare ovunque.
import type { FirebaseOptions } from "firebase/app";

export const REGION = "europe-west1";

/** Progetto finto per gli emulatori e per le build senza configurazione (CI). */
export const PROGETTO_EMULATORI = "demo-colleiano";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

/** Opzioni per `initializeApp`: quelle vere se ci sono (e non si usano gli emulatori), altrimenti il progetto finto. */
export function opzioniFirebase(emulatori: boolean): FirebaseOptions {
  if (emulatori || !config.apiKey) {
    return {
      apiKey: "demo-key",
      projectId: PROGETTO_EMULATORI,
      storageBucket: `${PROGETTO_EMULATORI}.appspot.com`,
    };
  }
  return config;
}
