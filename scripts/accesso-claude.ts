/**
 * Eccezioni all'accesso a Claude (server MCP). Idempotente.
 * Regola di base (automatica): superadmin e admin attivi di una festa hanno accesso, senza lanciare nulla.
 * Questo script serve solo per le eccezioni: --on (accesso esplicito, es. un membro non admin),
 * --off (blocco esplicito, anche se admin), --auto (torna alla regola automatica).
 *
 * Emulatore:   pnpm accesso-claude --emulator --email <email> --on --profilo completo|task
 * Produzione:  pnpm accesso-claude --project colleiano --email <email> --on --profilo task
 *              pnpm accesso-claude --project colleiano --email <email> --off
 *              pnpm accesso-claude --project colleiano --email <email> --auto
 *
 * Con --on serve --profilo: "completo" (tutti i tool) o "task" (task e assegnazioni, spese in sola lettura).
 * Per cambiare profilo basta rilanciare --on con il profilo nuovo (vale dalla richiesta successiva, nessuna revoca).
 *              (credenziali via Application Default Credentials, mai nel repo)
 *
 * Con --auto rimuove accessoClaude e profiloClaude (torna alla regola automatica) senza revocare nulla;
 * non si combina con --on/--off e vieta --profilo.
 * Con --off scrive il blocco esplicito e revoca anche i collegamenti a Claude di quella persona (grant e token OAuth).
 * Stampa solo "fatto" e l'inizio dell'uid: niente email né altri dati.
 */
import { parseArgs } from "node:util";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    project: { type: "string" },
    emulator: { type: "boolean", default: false },
    on: { type: "boolean", default: false },
    off: { type: "boolean", default: false },
    auto: { type: "boolean", default: false },
    profilo: { type: "string" },
  },
});

function esci(messaggio: string): never {
  console.error(`Errore: ${messaggio}`);
  process.exit(1);
}

if (!values.email) esci("serve --email");
if ([values.on, values.off, values.auto].filter(Boolean).length !== 1) esci("scegli una sola opzione tra --on, --off e --auto");
if (values.on && values.profilo !== "completo" && values.profilo !== "task") {
  esci("con --on serve --profilo completo oppure --profilo task");
}
if (!values.on && values.profilo !== undefined) esci("--profilo si usa solo con --on");

let projectId: string;
if (values.emulator) {
  projectId = "demo-colleiano";
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
} else {
  if (!values.project) esci("indica --project (produzione) oppure --emulator");
  projectId = values.project;
}

async function main() {
  initializeApp({ projectId });
  const db = getFirestore();
  const uid = (await getAuth().getUserByEmail(values.email!)).uid;
  const profilo = db.doc(`users/${uid}`);
  if (!(await profilo.get()).exists) esci("questa persona non ha un profilo nel gestionale");

  await profilo.update({
    ...(values.auto
      ? { accessoClaude: FieldValue.delete(), profiloClaude: FieldValue.delete() }
      : { accessoClaude: values.on === true, ...(values.on ? { profiloClaude: values.profilo } : {}) }),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: "accesso-claude",
  });

  if (values.off) {
    // Scollega Claude: i grant di questa persona e i token collegati (collezioni chiuse alle regole, solo Admin SDK).
    const grants = await db.collection("oauthGrants").where("uid", "==", uid).get();
    for (const g of grants.docs) {
      const tokens = await db.collection("oauthTokens").where("grantId", "==", g.id).get();
      const batch = db.batch();
      tokens.docs.forEach((t) => batch.delete(t.ref));
      batch.delete(g.ref);
      await batch.commit();
    }
  }

  console.log(values.auto ? `fatto (${uid.slice(0, 6)}, automatico)` : values.on ? `fatto (${uid.slice(0, 6)}, profilo ${values.profilo})` : `fatto (${uid.slice(0, 6)})`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
