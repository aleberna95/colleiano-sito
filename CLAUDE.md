# Colleiano Hub

Gestionale (Fase 1) e futuro sito pubblico (Fase 2) delle feste del comitato di Colleiano.
Specifica completa: `docs/SPEC.md`. Stato del lavoro: `docs/STATO.md`. Leggili prima di iniziare.

@AGENTS.md

## Regole (SPEC 0)
1. **Semplicità.** Se una funzione non è nella spec non si fa. Tra due strade si sceglie quella con meno schermate, passaggi e pezzi in movimento.
2. **Una fase alla volta.** La Fase 1 (gestionale) è chiusa e in produzione. **Ora si fa la Fase 2** (sito pubblico, SPEC 7.1-7.3 e roadmap in SPEC 10), avviata da Alessio il 22/10/2026 senza aspettare: si sistema strada facendo. La parte cibo (SPEC 7.4) resta rimandata: `menu`, `tavoli`, `ordini`, `comande`, `pagamenti`, `prenotazioni` non si creano.
3. **Permessi = cuore della Fase 1.** Ogni funzione si consegna con Firestore Security Rules **e** test delle regole sull'emulatore (`tests/rules/`). `lib/permissions.ts` replica `firestore.rules` per la UI e un test verifica che coincidano.
4. **Il sistema nasce vuoto.** In produzione esiste solo il superadmin creato da `scripts/bootstrap-superadmin.ts`. Dati finti solo sull'emulatore.
5. **Niente email transazionali.** Le comunicazioni passano da WhatsApp con link `wa.me` precompilati; i testi stanno tutti in `lib/whatsapp.ts`. Unica email: il reset password nativo di Firebase Auth (usato anche per far scegliere la password alle persone nuove).
6. **Lingua.** Interfaccia in italiano semplice. Codice in inglese, ma i nomi di dominio restano in italiano (`festa`, `commissione`, `referente`, `movimento`, `rimborso`, `punto`...).
7. **Utenti non tecnici.** Mobile first, testo base 17px, pulsanti alti almeno 48px con testo e icona, contrasto AA, una cosa principale per schermata, stati vuoti che spiegano cosa fare.
8. **Grafica.** Palette e token in `app/globals.css` (classi `colleiano-*`, es. `bg-colleiano-forest`, `text-colleiano-rust/60`). `legacy-site/` è solo riferimento: non modificarlo. Dal 22/10/2026 colleiano.it è servito da App Hosting (questo progetto, gestionale su `/gestione`); GitHub Pages è disattivato e il ramo `sito-2026` resta solo come archivio: nessun commit lì.
9. **Mai** password, chiavi o segreti nel codice, nel repo o nei log.
10. **Stato del lavoro.** Aggiorna `docs/STATO.md` a fine milestone e prima di ogni pausa: deve bastare da solo per riprendere.
11. **Contesto pieno.** Quando la conversazione si allunga molto (stai per compattare o perdi dettagli) non iniziare nuovi passi: chiudi il passo, fai commit, aggiorna `docs/STATO.md`, poi scrivi ad Alessio in un blocco di codice il prompt per una chat nuova (cosa leggere: `CLAUDE.md`, `docs/STATO.md`, `docs/SPEC.md`; milestone e passo da cui ripartire; decisioni e problemi aperti).

**Definition of done:** tipi Zod condivisi, regole + test, UI provata a 375px, stati di caricamento/vuoto/errore gestiti, testi in italiano semplice.

## Stack
Next.js 16 (App Router, TS strict) · Tailwind 4 + shadcn/ui (radix) + lucide-react · Zod 4 + React Hook Form · Firebase (Auth, Firestore `eur3`, Storage, Functions v2 `europe-west1`, App Hosting) · date-fns con fuso Europe/Rome · Vitest, `@firebase/rules-unit-testing`, Playwright (dal primo e2e) · pnpm.

Next 16 ha API diverse da quelle note: leggere `node_modules/next/dist/docs/` prima di usare funzioni di Next.

## Struttura
- `app/` pagine: `/gestione/...` gestionale; il sito pubblico (Fase 2) va in `app/(pubblico)/` (`/`, `/info`, `/edizioni`, `/programma`, `/mappa`, `/wifi`).
- `components/ui/` componenti shadcn (pulsanti già portati a 48px).
- `lib/schemas/` schemi Zod condivisi con le Functions (niente alias `@/` qui dentro: li importa anche `functions/`).
- `lib/agenda.ts` funzioni pure dell'agenda interna (voci, giorni, striscia, mese, `.ics`, testi dei promemoria); `lib/scritture/appuntamenti.ts` scritture condivise con i tool MCP. Agenda: `docs/specs/calendario-interno.md`.
- `lib/verbali.ts` funzioni pure dei verbali (decisioni recenti, ricerca senza accenti, riassunto WhatsApp, resa della minuta); `lib/scritture/verbali.ts` scritture condivise con i tool MCP. Verbali delle riunioni (`feste/{f}/verbali`, task con `verbaleId`): `docs/specs/verbali.md`.
- `lib/firebase.ts` client; in sviluppo si collega agli emulatori.
- `functions/` Cloud Functions (pacchetto pnpm del workspace, bundle con esbuild in `functions/lib/`).
- `firestore.rules`, `storage.rules`, `firestore.indexes.json`.
- `tests/unit/`, `tests/rules/` (emulatore), `tests/e2e/`.
- `scripts/` bootstrap superadmin e seed dell'emulatore.

## Server MCP (Claude si collega al gestionale)
Specifica: `docs/specs/mcp-technical.md`. Endpoint `https://colleiano.it/mcp` (rewrite di `POST /api/mcp`), server stateless `colleiano-hub`, in `lib/mcp/`.
- **Identità**: ogni persona collega il proprio account e il server agisce **con i suoi permessi**, mai da admin. `lib/mcp/identita.ts` (`sessionePer(uid)`) crea una `FirebaseApp` per utente (`mcp-<uid>`) con l'SDK **client** di Firebase in Node e `signInWithCustomToken`; il token lo crea l'Admin SDK, quindi i claim (`superadmin`) arrivano nell'ID token. Regole di Firestore e Functions valgono come nell'app. Sessioni in cache 30 minuti; a ogni chiamata si ricontrolla `users/{uid}.attivo` e `accessoClaude` (altrimenti `ACCESSO_REVOCATO`).
- **Admin SDK**: solo in `lib/server/admin.ts` (verifica ID token, custom token, OAuth, rate limit, log). **Mai sui dati della festa**: nessun file sotto `lib/mcp/tools/` può importarlo (lo controlla `tests/unit/mcp/contesto.test.ts`).
- **Accesso** (`accessoDa` in `lib/mcp/profili.ts`, unica regola; `statoAccesso` in `lib/server/admin.ts` la applica): `users/{uid}.accessoClaude` ha tre stati. `true` = accesso esplicito (eccezione, es. un membro non admin); `false` = bloccato anche se admin; **assente = automatico**: accesso per il superadmin (profilo `completo`) e per chi è admin attivo di almeno una festa (profilo `task`), nessun comando da lanciare. Eccezioni con `pnpm accesso-claude --project colleiano --email <email> --on --profilo completo|task` | `--off` (blocco, toglie anche grant e token) | `--auto` (rimuove `accessoClaude` e `profiloClaude`, torna all'automatico, non revoca nulla). Il gestionale mostra la voce "Collegamenti a Claude" con la stessa regola (admin della festa aperta o superadmin). Spec: `docs/specs/mcp-accesso-automatico-admin.md`.
- **Profili** (`lib/mcp/profili.ts`, `toolsPerProfilo` in `tools/registry.ts`): `completo` = tutti i 28 tool; `task` = 17 tool: `list_feste`, `get_festa_overview`, `list_commissioni`, `list_persone`, `list_tasks`, `get_task`, `create_tasks`, `update_task`, `decide_request`, `add_comment`, `list_spese`, `get_cassa`, `list_appuntamenti`, `upsert_appuntamento`, `list_verbali`, `get_verbale`, `save_verbale` (task, assegnazioni, agenda e verbali; spese in sola lettura). Il server registra solo i tool del profilo (gli altri non compaiono in `tools/list` e non sono chiamabili). Campo `users/{uid}.profiloClaude` assente o non valido: `completo` se superadmin, altrimenti `task`. Spec: `docs/specs/mcp-profili.md`.
- **OAuth** (copiato dal CRM): client CIMD in allowlist (Claude Code, Claude), PKCE S256, token opachi `coll_ac_`/`coll_at_`/`coll_rt_` salvati come hash in `oauthCodes`/`oauthGrants`/`oauthTokens` (regole `if false`), refresh con rotazione e rilevamento del riuso, scope `colleiano offline_access`. Pagina di consenso `/oauth/authorize` con login Firebase; pagina "Collegamenti a Claude" nel gestionale (`f/[festaSlug]/claude`, con indirizzo da copiare e guide per Claude e Claude Code). Il service worker non tocca `/oauth`, `/api`, `/mcp`, `/.well-known`.
- **Limiti e log**: 20 chiamate ogni 10 s (memoria) e 500 al giorno per persona (`mcp/uso/giorni/{data}`); log in `mcp/log/voci` con uid a 6 lettere, tool, esito, durata, `scadeAt` a 90 giorni. Mai nei log token, codici, email, telefoni, importi o testi.
- **Tool** (`lib/mcp/tools/`, scritti con `defineTool`, registrati in `registry.ts`): lettura `list_feste`, `get_festa_overview`, `list_commissioni`, `list_persone`, `list_tasks`, `get_task`, `list_spese`, `get_cassa`, `list_programma`, `get_sito`, `list_appuntamenti`, `list_verbali`, `get_verbale`; scrittura `create_tasks`, `update_task`, `decide_request`, `add_comment`, `create_spesa`, `decide_spese`, `register_entrata`, `upsert_evento`, `publish_avviso`, `set_avviso_visibile`, `set_modalita_festa`, `update_pagina_festa`, `update_testi_sito`, `upsert_appuntamento` (agenda interna: solo admin della festa, mai cancellazione, date in ora italiana), `save_verbale` (verbali delle riunioni: solo admin della festa, mai cancellazione; salva il verbale e in una chiamata crea le task collegate con `creaUnTask`, la stessa logica di `create_tasks`, e collega quelle esistenti; spec `docs/specs/verbali.md`).
- **Regole dei tool**: usano solo `sessione.db`, `sessione.callable` e le funzioni di `lib/scritture`, `lib/letture`, `lib/permissions`, `lib/tasks`, `lib/spese`, `lib/whatsapp`, `lib/agenda` (le stesse dell'app: se cambia una regola di scrittura si cambia lì). Prima di scrivere controllano `lib/permissions.ts` e rispondono `NON_PERMESSO: ...`. **Nessun tool di cancellazione, nessun upload.** Soldi e sito pubblico (`decide_spese`, `register_entrata`, `publish_avviso`, `set_modalita_festa`, `update_pagina_festa`, `update_testi_sito`) senza `confirm: true` ritornano solo un'anteprima. I messaggi WhatsApp sono link `wa.me` proposti, mai inviati; il telefono sta solo dentro il link. Un tool nuovo: `defineTool`, permessi, `confirm` se tocca soldi o il sito pubblico, test in `tests/unit/mcp/` e `tests/mcp/tools.test.ts`.
- Test: `pnpm test:mcp` (emulatori auth, firestore, functions con l'Admin SDK vero). Nel sandbox senza rete libera servono gli emulatori senza proxy di sistema.

## Comandi
| Comando | Cosa fa |
|---|---|
| `pnpm install` | installa tutto (root + functions) |
| `pnpm dev` | Next.js su http://localhost:3000 (usa gli emulatori) |
| `pnpm emulators` | compila le Functions e avvia gli emulatori (UI su http://localhost:4000) |
| `pnpm test` | test unitari |
| `pnpm test:rules` | test delle regole (avvia da solo l'emulatore Firestore) |
| `pnpm test:functions` | test delle Functions (emulatori auth, firestore, functions) |
| `pnpm test:mcp` | test del server MCP (identità, OAuth, tool) sugli emulatori |
| `pnpm accesso-claude` | abilita o toglie l'accesso a Claude di una persona (`--emulator` oppure `--project colleiano`, `--email`, `--on --profilo completo|task` oppure `--off`) |
| `pnpm test:e2e` | Playwright a 375px sulla build collegata agli emulatori |
| `pnpm bootstrap:superadmin` | crea il superadmin (`--emulator` oppure `--project colleiano`) |
| `pnpm lint` / `pnpm typecheck` | controlli |
| `pnpm check` | lint + typecheck + test unitari |

Progetti Firebase: `demo-colleiano` (predefinito, solo emulatori) e alias `prod` = `colleiano`. Per la produzione serve sempre `--project prod` esplicito.

Requisiti locali: Node 24, Java 21 (emulatori), pnpm 10.
