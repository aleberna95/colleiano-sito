// Mette in produzione il server MCP in un colpo solo (vedi docs/specs/mcp-technical.md, Esito F5).
// Uso, dalla root della repo, sul ramo `mcp` aggiornato:
//   pnpm attiva-mcp --email tua@email --email altra@email
// Le email si passano solo da riga di comando: mai nel repo (è pubblico).
// Serve essere loggati: `gcloud auth login`, `gcloud auth application-default login`, `pnpm exec firebase login`.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

const PROGETTO = "colleiano";
const SA = `firebase-app-hosting-compute@${PROGETTO}.iam.gserviceaccount.com`;

const args = process.argv.slice(2);
const email = args.flatMap((a, i) =>
  a === "--email" && args[i + 1] ? [args[i + 1]] : [],
);
if (email.length === 0) {
  console.error("Passa almeno una --email (le persone da abilitare a Claude).");
  process.exit(1);
}

function esegui(passo: string, comando: string) {
  console.log(
    `\n▶ ${passo}\n  ${comando.replace(/--email \S+/g, "--email ***")}`,
  );
  const r = spawnSync(comando, { shell: true, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(
      `\n✖ Fallito: ${passo}. Correggi e rilancia: i passi già fatti si possono ripetere senza danni.`,
    );
    process.exit(r.status ?? 1);
  }
}

function controlla(cosa: string, comando: string) {
  const r = spawnSync(comando, { shell: true, encoding: "utf8" });
  if (r.status !== 0 || !r.stdout.trim()) {
    console.error(
      `✖ ${cosa}. Comando da lanciare prima: vedi in cima a scripts/attiva-mcp.ts`,
    );
    process.exit(1);
  }
}

controlla(
  "gcloud non è loggato",
  'gcloud auth list --filter=status:ACTIVE "--format=value(account)"',
);
const ramo = spawnSync("git rev-parse --abbrev-ref HEAD", {
  shell: true,
  encoding: "utf8",
}).stdout.trim();
if (ramo !== "mcp") {
  console.error(
    `✖ Sei sul ramo "${ramo}": passa a mcp (git checkout mcp && git pull).`,
  );
  process.exit(1);
}
if (
  spawnSync("git status --porcelain --untracked-files=no", {
    shell: true,
    encoding: "utf8",
  }).stdout.trim()
) {
  console.error("✖ Ci sono modifiche non salvate: fai commit o stash prima.");
  process.exit(1);
}

esegui(
  "Account di servizio del backend: esiste?",
  `gcloud iam service-accounts describe ${SA} --project ${PROGETTO} "--format=value(email)"`,
);
esegui(
  "IAM: firmare i custom token",
  `gcloud iam service-accounts add-iam-policy-binding ${SA} --project ${PROGETTO} --member serviceAccount:${SA} --role roles/iam.serviceAccountTokenCreator --condition=None --quiet`,
);
esegui(
  "IAM: Firestore dall'Admin SDK",
  `gcloud projects add-iam-policy-binding ${PROGETTO} --member serviceAccount:${SA} --role roles/datastore.user --condition=None --quiet`,
);
esegui(
  "Deploy di regole, indici e Functions",
  `pnpm exec firebase deploy --only firestore:rules,firestore:indexes,storage,functions --project prod --non-interactive`,
);
esegui(
  "Scadenza automatica dei log",
  `gcloud firestore fields ttls update scadeAt --collection-group=voci --enable-ttl --project ${PROGETTO} --quiet`,
);
for (const e of email)
  esegui(
    "Accesso a Claude",
    `pnpm accesso-claude --project ${PROGETTO} --email ${e} --on --profilo completo`,
  );

async function finale() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ok = (
    await rl.question(
      "\nUltimo passo: merge di `mcp` su `main` e push (App Hosting pubblica). Procedo? [s/N] ",
    )
  )
    .trim()
    .toLowerCase();
  rl.close();
  if (ok !== "s") {
    console.log(
      "Fermo qui. Per finire: git checkout main && git merge --ff-only mcp && git push",
    );
    process.exit(0);
  }
  esegui(
    "Merge su main",
    "git fetch origin main && git checkout main && git merge --ff-only origin/main && git merge --ff-only mcp",
  );
  esegui("Push su main (deploy dell'app)", "git push origin main");
  console.log(
    "\n✔ Fatto. Tra qualche minuto, in Claude: Aggiungi connettore personalizzato → https://colleiano.it/mcp",
  );
}

void finale();
