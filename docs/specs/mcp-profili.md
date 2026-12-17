# MCP — Profili di accesso a Claude (completo / task)

> Spec di implementazione, 05/12/2026. Decisione di Alessio: gli admin del comitato possono collegare Claude
> **solo per gestire task e assegnazioni**, con le **spese in sola lettura**. Alessio resta con l'accesso completo.
> Leggi prima `CLAUDE.md` (sezione "Server MCP") e `docs/specs/mcp-technical.md`.

## 0. Obiettivo in una frase
Oggi chi ha `users/{uid}.accessoClaude == true` riceve **tutti i 23 tool**. Dopo questo lavoro ogni persona abilitata ha un
**profilo** (`completo` oppure `task`) e il server MCP registra **solo i tool del suo profilo**: i tool esclusi non compaiono
in `tools/list` e una `tools/call` verso di loro fallisce (tool sconosciuto).

## 1. Regole da NON violare
1. Nessuna modifica a `firestore.rules`, `storage.rules`, `functions/`, `lib/permissions.ts`: i permessi dentro i tool restano quelli dell'app.
   (Così il deploy è solo un push su `main`, niente deploy di regole o Functions.)
2. L'Admin SDK resta **solo** in `lib/server/admin.ts`. Nessun file sotto `lib/mcp/tools/` lo importa (c'è già un test che lo controlla).
3. Nessun tool nuovo, nessun tool rimosso dal profilo completo, nessuna modifica alla logica interna dei tool esistenti.
4. Mai nei log email, token, importi, testi. Il profilo nei log va bene (è una parola).
5. Semplicità: niente UI nuova nel gestionale, niente pagine nuove. Si gestisce solo con lo script.
6. Codice in inglese, nomi di dominio e commenti in italiano, come nel resto del repo.

## 2. Definizione dei profili

| Profilo | Tool |
|---|---|
| `completo` | tutti i tool di `ALL_TOOLS` (28 dal 17/12/2026, 25 dal 10/12/2026, prima 23) |
| `task` | 17 tool (12 + i due dell'agenda, 10/12/2026, + i tre dei verbali, 17/12/2026), elencati sotto |

Profilo `task`, **esattamente** questi 17 (nessun altro):
- contesto (lettura): `list_feste`, `get_festa_overview`, `list_commissioni`, `list_persone`
- task (lettura + scrittura): `list_tasks`, `get_task`, `create_tasks`, `update_task`, `decide_request`, `add_comment`
- spese (solo lettura): `list_spese`, `get_cassa`
- agenda (lettura + scrittura, solo admin scrivono): `list_appuntamenti`, `upsert_appuntamento` (decisione di Alessio, 10/12/2026; spec `docs/specs/calendario-interno.md`)
- verbali (lettura + scrittura, solo admin scrivono): `list_verbali`, `get_verbale`, `save_verbale` (decisione di Alessio, 17/12/2026; spec `docs/specs/verbali.md`)

Esclusi dal profilo `task`: `create_spesa`, `decide_spese`, `register_entrata`, `list_programma`, `get_sito`, `upsert_evento`,
`publish_avviso`, `set_avviso_visibile`, `set_modalita_festa`, `update_pagina_festa`, `update_testi_sito`.

### Profilo quando il campo manca (retrocompatibilità)
Il campo `users/{uid}.profiloClaude` è opzionale. Regola (funzione pura, vedi §3.1):
- `profiloClaude === "completo"` → `completo`
- `profiloClaude === "task"` → `task`
- qualsiasi altro valore o campo assente → `completo` **se** `users/{uid}.superadmin === true`, altrimenti `task`.

Motivo: oggi l'unico abilitato è Alessio (superadmin) senza il campo, e deve continuare ad avere tutto senza migrazioni;
chiunque altro, in mancanza di indicazioni, prende il profilo più ristretto.

## 3. Modifiche, file per file

### 3.1 NUOVO `lib/mcp/profili.ts` (modulo puro, nessun import server, nessun `server-only`)
```ts
/** Profili di accesso a Claude: decidono quali tool vede la persona collegata. */
export const PROFILI_CLAUDE = ["completo", "task"] as const;
export type ProfiloClaude = (typeof PROFILI_CLAUDE)[number];

/** Tool del profilo "task": task e assegnazioni, spese in sola lettura (decisione di Alessio, 05/12/2026). */
export const TOOL_PROFILO_TASK: readonly string[] = [
  "list_feste", "get_festa_overview", "list_commissioni", "list_persone",
  "list_tasks", "get_task", "create_tasks", "update_task", "decide_request", "add_comment",
  "list_spese", "get_cassa",
];

/** Profilo effettivo dal profilo `users/{uid}`. Campo assente o non valido: completo per il superadmin, task per gli altri. */
export function profiloDa(d: { profiloClaude?: unknown; superadmin?: unknown } | undefined): ProfiloClaude {
  if (d?.profiloClaude === "completo" || d?.profiloClaude === "task") return d.profiloClaude;
  return d?.superadmin === true ? "completo" : "task";
}
```

### 3.2 `lib/mcp/tools/registry.ts`
Aggiungi, senza toccare `ALL_TOOLS`:
```ts
import { TOOL_PROFILO_TASK, type ProfiloClaude } from "../profili";

/** I tool che vede chi ha questo profilo. */
export function toolsPerProfilo(profilo: ProfiloClaude): AssistantTool[] {
  if (profilo === "completo") return ALL_TOOLS;
  const ammessi = new Set(TOOL_PROFILO_TASK);
  return ALL_TOOLS.filter((t) => ammessi.has(t.definition.name));
}
```
Nota: il test (§4.1) deve fallire se un nome in `TOOL_PROFILO_TASK` non esiste in `ALL_TOOLS` (refuso = tool sparito in silenzio).

### 3.3 `lib/server/admin.ts`
- Estendi `StatoAccesso` con `profiloClaude: ProfiloClaude` (import del tipo da `@/lib/mcp/profili`).
- In `statoAccesso(uid)` aggiungi `profiloClaude: profiloDa(d)`.
- Nient'altro. Aggiorna il commento in testa solo se serve (resta valido: legge `users/{uid}`).

### 3.4 `lib/mcp/handler.ts`
In `handleMcpRequest`, **dopo** `touchGrant(auth)` e **prima** di `mcp.fetch(...)`:
```ts
const { profiloClaude } = await statoAccesso(auth.uid);
```
(import `statoAccesso` da `@/lib/server/admin`, che è già importato per `adminDb`).
Passa il profilo nell'`extra`: `extra: { uid: auth.uid, grantId: auth.grantId, profilo: profiloClaude }`.

Nel factory di `createMcpHandler`:
```ts
const extra = ctx.authInfo?.extra as { uid?: string; grantId?: string; profilo?: ProfiloClaude } | undefined;
if (!extra?.uid || !extra.grantId || !extra.profilo) throw new Error("mcp: missing auth context");
return buildServer({ uid: extra.uid, grantId: extra.grantId, profilo: extra.profilo }, toolsPerProfilo(extra.profilo));
```
Il server è stateless e costruito a ogni richiesta: un cambio di profilo vale dalla richiesta successiva. **Non** serve un
controllo aggiuntivo dentro la callback del tool: un tool non registrato non è chiamabile.
Il controllo `attivo`/`accessoClaude` resta dov'è (`sessionePer` a ogni chiamata): non spostarlo, non duplicarlo.

### 3.5 `lib/mcp/server.ts`
- `McpAuth` diventa `{ uid: string; grantId: string; profilo: ProfiloClaude }`.
- Le istruzioni: lascia `INSTRUCTIONS` com'è ed esporta una funzione
  ```ts
  export function istruzioniPer(profilo: ProfiloClaude): string {
    if (profilo === "completo") return INSTRUCTIONS;
    return INSTRUCTIONS + " This connection is limited to tasks (reading, creating, assigning, updating, deciding requests, commenting) " +
      "and read-only expenses (list_spese, get_cassa). Recording, approving or refusing expenses, income and every change to the public website " +
      "are not available here: if the user asks, tell them to do it from the app.";
  }
  ```
  e in `buildServer` usa `{ instructions: istruzioniPer(auth.profilo) }`.
- Nel `console.info("[mcp] tool", ...)` aggiungi `profilo: auth.profilo`. **Non** cambiare `registraChiamata`.
- La firma `buildServer(auth, tools = ALL_TOOLS)` resta; il default va bene per i test esistenti, ma ogni chiamata
  esistente a `buildServer` deve passare ora un `auth` con `profilo` (cerca con `grep -rn buildServer`).

### 3.6 `lib/schemas/user.ts`
Sotto `accessoClaude` aggiungi:
```ts
/** Quali tool vede su Claude: "completo" o "task". Assente: completo per il superadmin, task per gli altri. Lo scrive solo `pnpm accesso-claude`. */
profiloClaude: z.enum(["completo", "task"]).optional(),
```
(Lo schema è condiviso con `functions/`: niente alias `@/`, usa `z.enum` con i letterali, non importare da `lib/mcp`.)

### 3.7 `scripts/accesso-claude.ts`
- Nuova opzione `profilo: { type: "string" }`.
- Con `--on`: `--profilo` **obbligatorio**, valori ammessi `completo` | `task` (altrimenti `esci("con --on serve --profilo completo oppure --profilo task")`).
- Con `--off`: `--profilo` vietato (`esci("--profilo si usa solo con --on")`).
- Con `--on` l'update scrive `{ accessoClaude: true, profiloClaude: values.profilo, updatedAt, updatedBy: "accesso-claude" }`.
- Con `--off` comportamento identico a oggi (il campo `profiloClaude` resta: non serve toglierlo).
- Cambiare profilo a una persona già abilitata = rilanciare `--on --profilo <nuovo>`. **Non** revocare grant/token in quel caso
  (il profilo vale dalla richiesta successiva).
- Output: `fatto (abc123, profilo task)` con `--on`, `fatto (abc123)` con `--off`. Niente email.
- Aggiorna il commento d'uso in testa con i nuovi esempi.

### 3.7-bis `scripts/attiva-mcp.ts`
Alla riga ~91 stampa il comando `pnpm accesso-claude --project ${PROGETTO} --email ${e} --on`: con il nuovo script fallirebbe.
Aggiungi `--profilo completo` (è il comando che Alessio usa per sé). Cerca anche altri punti del file che citano `accesso-claude`.

### 3.8 Documentazione
- `CLAUDE.md`, sezione "Server MCP": aggiungi un punto **Profili** (2-3 righe: completo/task, elenco dei 12, regola del campo assente,
  dove sta: `lib/mcp/profili.ts`) e aggiorna "Abilitare una persona" e la riga di `pnpm accesso-claude` nella tabella comandi con `--profilo`.
- `docs/specs/mcp-technical.md`: aggiungi in fondo una sezione "Profili (05/12/2026)" che rimanda a questo file.
- `docs/STATO.md`: aggiorna la data in testa e aggiungi una voce "MCP profili (05/12/2026)": cosa è fatto, che il deploy è solo
  push su `main` (nessuna regola/Function), e i comandi che deve lanciare Alessio dopo il deploy (§6).

## 4. Test

### 4.1 NUOVO `tests/unit/mcp/profili.test.ts` (unit, nessun emulatore)
- `profiloDa`: `{profiloClaude:"task", superadmin:true}` → task; `{profiloClaude:"completo"}` → completo;
  `{superadmin:true}` → completo; `{}` → task; `undefined` → task; `{profiloClaude:"admin", superadmin:false}` → task.
- Ogni nome di `TOOL_PROFILO_TASK` esiste in `ALL_TOOLS` e non ci sono doppioni.
- `toolsPerProfilo("completo")` ha la stessa lunghezza di `ALL_TOOLS` (23).
- `toolsPerProfilo("task")`: esattamente i 12 nomi del §2 (confronto con l'array ordinato scritto a mano nel test, non con `TOOL_PROFILO_TASK`,
  così un'aggiunta per sbaglio alla costante fa fallire il test).
- Nessuno dei tool esclusi (elenco del §2 scritto a mano) è in `toolsPerProfilo("task")`.
- Ogni tool `write: true` del profilo task è uno di: `create_tasks`, `update_task`, `decide_request`, `add_comment`.

### 4.2 `tests/unit/mcp/flow.test.ts`
- Aggiorna il mock di `statoAccesso` perché ritorni anche `profiloClaude`, usando `profiloDa` sui dati di `fake.store`
  (`users/{uid}` con eventuali `profiloClaude`/`superadmin`). Attenzione: `vi.mock` è hoisted, quindi **non** usare un import statico
  in cima al file dentro la factory: dentro `statoAccesso` fai `const { profiloDa } = await import("@/lib/mcp/profili");`
  (la funzione è già `async`). Estendi anche il tipo del cast di `u` con `profiloClaude?: string; superadmin?: boolean`.
- Il caso esistente (persona1 senza profilo e non superadmin) ora è `task`: verifica che i test esistenti di `tools/list` / `tools/call list_feste`
  passino ancora (list_feste è nel profilo task). Se un test esistente conta 23 tool, imposta su quella persona `profiloClaude: "completo"`.
- Nuovi casi:
  1. persona con `profiloClaude: "task"` → `tools/list` restituisce esattamente i 12 nomi.
  2. stessa persona → `tools/call` di `decide_spese` (argomenti qualsiasi validi o vuoti) → risposta di errore (JSON-RPC error
     oppure `isError: true`, verifica cosa fa davvero l'SDK 2.4.0 e asserisci quello) e il nome del tool non è stato eseguito.
  3. persona con `profiloClaude: "completo"` → `tools/list` restituisce 23 tool.
  4. la stessa persona passa da `completo` a `task` nel `fake.store` tra due richieste → la seconda `tools/list` ne ha 12 (niente cache del profilo).

### 4.3 `tests/rules/users.test.ts`
Nel describe "users: accesso a Claude" aggiungi: l'utente non può scriversi `profiloClaude` da solo (update del proprio profilo con
`profiloClaude: "completo"` → `assertFails`), e nemmeno crearlo con il campo. Le regole non vanno cambiate: `changedOnly` lo blocca già;
il test lo fissa.

### 4.4 Test MCP sugli emulatori (`tests/mcp/*.test.ts`)
Dove si fa `update({ accessoClaude: true })` non serve cambiare nulla se i test chiamano i tool direttamente con `sessionePer`.
Se qualche test passa da `buildServer`/`handleMcpRequest`, adegua `auth` con `profilo` (di solito `"completo"`).

## 5. Verifica (tutto deve passare prima del commit)
```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm test:rules      # emulatore Firestore (serve Java: c'è)
pnpm test:mcp        # emulatori auth, firestore, functions
```
Se gli emulatori non partono per problemi di rete/proxy del sandbox, prova senza proxy di sistema
(`env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy pnpm test:rules`, idem `test:mcp`). Se ancora non partono, NON
inventare risultati: annota nel report finale quali suite non è stato possibile eseguire e perché, con l'errore.
`grep -rn "buildServer\|statoAccesso" lib app tests scripts` alla fine: ogni uso deve essere coerente con le nuove firme.

## 6. Dopo il merge (li lancia Alessio, scriverli in `docs/STATO.md`)
1. Merge di `mcp-profili` su `main` → App Hosting pubblica (nessun deploy di regole o Functions).
2. Facoltativo ma consigliato, per rendere esplicito il suo profilo:
   `pnpm accesso-claude --project colleiano --email <sua email> --on --profilo completo`
3. Per ogni admin da abilitare:
   `pnpm accesso-claude --project colleiano --email <email admin> --on --profilo task`
   poi l'admin collega Claude da `https://colleiano.it/mcp` con il suo account.

## 7. Git
- Lavora sul branch `mcp-profili` creato da `main`. Commit piccoli e chiari in italiano (es. "MCP: profili completo/task").
- **Non** fare push e **non** fare merge: li gestisce chi ti ha dato il lavoro.
- Messaggi di commit terminano con:
  ```
  Co-Authored-By: Claude Sonnet <noreply@anthropic.com>
  ```

## 8. Report finale (da restituire)
- Elenco dei file toccati.
- Esito di ogni comando del §5 (passato / fallito / non eseguibile + motivo).
- Comportamento osservato al caso 4.2.2 (che errore restituisce l'SDK per un tool non registrato).
- Qualsiasi scostamento da questa spec, con il motivo.
