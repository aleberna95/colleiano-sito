# MCP — Accesso automatico a Claude per gli admin

> Spec di implementazione, 05/12/2026. Decisione di Alessio: niente abilitazioni a mano persona per persona.
> **Chi è admin attivo di almeno una festa ha l'accesso a Claude con profilo `task` in automatico.**
> Il superadmin ha l'accesso con profilo `completo` in automatico. Lo script `accesso-claude` resta solo per le eccezioni.
> Leggi prima `CLAUDE.md`, `docs/specs/mcp-profili.md`, `docs/specs/mcp-guida-collegamento.md`.

## 1. Regola (unica fonte: funzione pura)
Campo `users/{uid}.accessoClaude` (già esistente, ora a TRE stati):
- `true`  → accesso (eccezione esplicita, es. un membro non admin)
- `false` → **bloccato** anche se admin (eccezione esplicita; lo scrive `--off`)
- assente → **automatico**: accesso se `superadmin === true` oppure se è admin attivo di almeno una festa.

Sempre richiesto anche `users/{uid}.attivo === true` (invariato).

Profilo: invariato (`profiloDa`): `profiloClaude` esplicito vince; altrimenti `completo` per il superadmin, `task` per gli altri.

In `lib/mcp/profili.ts` aggiungi la funzione pura:
```ts
/** Accesso a Claude: esplicito (true/false) vince; assente = automatico per superadmin e admin di una festa. */
export function accessoDa(d: { accessoClaude?: unknown; superadmin?: unknown } | undefined, adminDiUnaFesta: boolean): boolean {
  if (d?.accessoClaude === true) return true;
  if (d?.accessoClaude === false) return false;
  return d?.superadmin === true || adminDiUnaFesta;
}
```

## 2. Server (`lib/server/admin.ts`)
In `statoAccesso(uid)`:
- Se `d?.accessoClaude` è `true` o `false`, oppure `d?.superadmin === true`, **non** fare query (non serve).
- Altrimenti: `getFirestore(app()).collectionGroup("membri").where("uid", "==", uid).get()` e
  `adminDiUnaFesta = snap.docs.some(x => x.get("attivo") === true && x.get("ruoloFesta") === "admin")`.
  (L'indice collection-group su `membri.uid` esiste già in `firestore.indexes.json`: non aggiungere indici.)
- `accessoClaude: accessoDa(d, adminDiUnaFesta)`.
- Nota: se la festa di cui è admin è archiviata conta lo stesso (resta admin; le scritture le bloccano già i permessi). Va bene così.
- Aggiorna il commento in testa al file (letture consentite all'Admin SDK): aggiungi "leggere i propri `membri` (collection group per uid) per l'accesso automatico a Claude". Questo NON è "leggere dati della festa per i tool": è solo il ruolo, per decidere l'accesso. I tool restano senza Admin SDK.

Tutti i punti che usano `statoAccesso(...).accessoClaude` (`identita.ts`, `oauth/authorize/decisione/route.ts`, `oauth/token-endpoint.ts`) ereditano la regola senza modifiche. Verificalo con `grep -rn accessoClaude lib app`.

Costo: una query in più per richiesta MCP solo per gli admin senza campo esplicito (pochi utenti, 5-6 persone): accettabile. Non aggiungere cache.

## 3. Client (gestionale)
La voce "Collegamenti a Claude" in `app/gestione/(protetta)/f/[festaSlug]/altro/page.tsx` e la pagina `.../claude/page.tsx` oggi usano `profilo?.accessoClaude`.
Sostituisci con un helper unico, es. in `lib/mcp/profili.ts` o in un hook `useAccessoClaude()` in `lib/` :
`accessoDa(profilo, ioAdminQui)` dove `ioAdminQui` = l'utente è admin attivo della festa corrente (usa quello che già espone
`useFesta()` / `lib/permissions.ts` `isAdmin(io)` — leggi `lib/festa-context.tsx` per sapere cosa c'è). `superadmin` lo dà `useUtente()`:
passalo nell'oggetto come `superadmin`. Il profilo mostrato nella card "Cosa puoi fare" usa `profiloDa({ profiloClaude, superadmin })` come già fa.
(Un admin di un'altra festa che guarda una festa dove è solo membro non vedrà la voce in quella festa: va bene.)

Il messaggio per chi non ha accesso diventa: "Claude è disponibile per gli admin della festa. Se ti serve, chiedi a chi gestisce il gestionale."

## 4. Script `scripts/accesso-claude.ts`
- `--on --profilo X` invariato (accesso esplicito `true`).
- `--off` invariato (scrive `false` = blocco esplicito, revoca grant e token).
- NUOVO `--auto`: **rimuove** i campi `accessoClaude` e `profiloClaude` (`FieldValue.delete()`), tornando alla regola automatica. Non revoca nulla. Mutuamente esclusivo con `--on`/`--off`; `--profilo` vietato con `--auto`. Output `fatto (abc123, automatico)`.
- Aggiorna il commento d'uso in testa.
- `scripts/attiva-mcp.ts`: se stampa il comando di abilitazione per Alessio, non serve più (è superadmin, automatico): cambia la riga in un commento/stampa "Alessio è superadmin: accesso completo automatico" oppure lascia il comando con `--on --profilo completo` marcato come facoltativo. Scegli la forma più semplice e coerente col file.

## 5. Schema e regole
- `lib/schemas/user.ts`: aggiorna solo il commento di `accessoClaude` (tre stati). Nessun cambio di tipo.
- `firestore.rules`: NESSUNA modifica (l'utente continua a non poter scrivere `accessoClaude`/`profiloClaude`).

## 6. Test
- Unit `tests/unit/mcp/profili.test.ts`: `accessoDa` — true esplicito; false esplicito batte superadmin e admin; assente+superadmin → true; assente+admin → true; assente+nessuno → false; `undefined` → false.
- Unit `tests/unit/mcp/flow.test.ts`: il mock di `statoAccesso` deve applicare la stessa regola (usa `accessoDa` con import dinamico, come già fatto per `profiloDa`; per l'"admin di una festa" usa un campo finto nel `fake.store`, es. leggi `fake.store` per chiavi `feste/*/membri/<uid>` se il fake lo permette, altrimenti un flag di test documentato). Aggiungi: un admin senza campo si collega e vede 12 tool; con `accessoClaude:false` è rifiutato.
- Emulatori `tests/mcp/identita.test.ts` (o `oauth.test.ts`): aggiungi un caso con l'Admin SDK vero: persona admin di una festa SENZA `accessoClaude` → `sessionePer` funziona; stessa persona con `accessoClaude:false` → `ACCESSO_REVOCATO`; membro non admin senza campo → `ACCESSO_REVOCATO`. Adatta i test esistenti che danno per scontato "senza campo = niente accesso" (es. il caso 6 di identita, il 403 di oauth): fai in modo che usino una persona NON admin oppure `accessoClaude:false`, senza indebolire il senso del test.
- e2e `tests/e2e/mcp.spec.ts`: adegua il caso della pagina Collegamenti (admin senza campo vede la voce e le guide; membro non admin non la vede).

## 7. Verifica
`pnpm lint && pnpm typecheck && pnpm test`, poi `pnpm test:rules`, `pnpm test:mcp`, `pnpm test:e2e` (emulatori senza variabili proxy, come già fatto). Tutto verde; ciò che non è eseguibile va riportato con l'errore.

## 8. Documentazione
`CLAUDE.md` (sezione Server MCP: "Abilitare una persona" diventa "Accesso": regola automatica + eccezioni con lo script e `--auto`), `docs/specs/mcp-technical.md` (rimando), `docs/STATO.md` (voce del 05/12/2026; dopo il deploy nessun comando da lanciare per gli admin).

## 9. Git
Branch `mcp-profili`, un commit "MCP: accesso automatico per admin e superadmin", messaggio che termina con
`Co-Authored-By: Claude Sonnet <noreply@anthropic.com>`. NON push, NON merge. Report: file toccati, esito comandi, scostamenti.
