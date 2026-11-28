/**
 * Abilita o toglie l'accesso a Claude (server MCP) a una persona. Idempotente.
 *
 * Emulatore:   pnpm accesso-claude --emulator --email <email> --on
 * Produzione:  pnpm accesso-claude --project colleiano --email <email> --on|--off
 *              (credenziali via Application Default Credentials, mai nel repo)
 *
 * Con --off revoca anche i collegamenti a Claude di quella persona (grant e token OAuth).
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
  },
});

function esci(messaggio: string): never {
  console.error(`Errore: ${messaggio}`);
  process.exit(1);
}

if (!values.email) esci("serve --email");
if (values.on === values.off) esci("scegli --on oppure --off");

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

  await profilo.update({ accessoClaude: values.on === true, updatedAt: FieldValue.serverTimestamp(), updatedBy: "accesso-claude" });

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

  console.log(`fatto (${uid.slice(0, 6)})`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
