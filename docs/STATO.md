# Stato del lavoro

> Aggiornato: 18/12/2026. Specifica: `docs/SPEC.md`. Convenzioni e comandi: `CLAUDE.md`.

## Setup del repo (SPEC 8.0)
- [x] 1-5. Ramo `sito-2026` (Pages pubblica da lì, colleiano.it ok, confermato da Alessio), `main` ripulito in `legacy-site/`, spec in `docs/SPEC.md`.
- [x] 6. Produzione, progetto Firebase `colleiano` (alias `prod`): app web "Colleiano Hub" (appId `1:337081871782:web:829ff8d0f4e94854fe7367`), Firestore `eur3`, Blaze, Auth email/password, Storage, backend App Hosting (passi A-D fatti da Alessio il 21/10/2026). Passo E fatto il 21/10/2026: account creato da Alessio in console, claim e profilo aggiunti con `pnpm bootstrap:superadmin --project colleiano` (Cloud SDK portatile in `%LOCALAPPDATA%\gcloud-zip`, credenziali ADC di Alessio).
  Deploy del 21/10/2026: regole/indici + 6 Functions M2 in europe-west1.
  Indirizzo del gestionale: https://colleiano.it/gestione dalla F2.3 (prima e sempre valido: https://colleiano-hub--colleiano.europe-west4.hosted.app/gestione, backend in europe-west4).
  **Da fare da Alessio**: (1) prova di M1/M2/M3 in produzione con la checklist data in chat (Claude non ha la password del superadmin);
  (2) fatto il 21/10/2026: policy di pulizia delle immagini delle Functions:
  `pnpm exec firebase functions:artifacts:setpolicy --location europe-west1 --days 1 --project prod`.
  M4 pubblicata il 21/10/2026 (regole, Storage, 14 Functions). Regola: deploy di regole e Functions PRIMA del push su `main` (App Hosting pubblica la UI a ogni push).
  M3 pubblicata il 21/10/2026 (regole Firestore e Storage, Functions + trigger `storicoTask`). Permesso IAM per le regole di Storage che leggono Firestore aggiunto da Alessio il 22/10/2026 (`roles/firebaserules.firestoreServiceAgent` a `service-337081871782@gcp-sa-firebasestorage.iam.gserviceaccount.com`): senza, allegati e scontrini vengono rifiutati. La CLI non lo chiede nel deploy non interattivo.

## Fase 2: sito pubblico (avviata il 22/10/2026)
Decisione di Alessio: partire subito, senza mesi di prova; il sito 2026 su GitHub Pages non ha visitatori. Ordine della SPEC 10, diviso in milestone:
| Milestone | Cosa | Stato |
|---|---|---|
| F2.1 | Voce **"Sito"** nel gestionale: `sito/config` (testi, festa in evidenza, archivio; solo superadmin), dati pubblici della festa (`paginaPubblica`, `modalitaFesta`, `inArchivioPubblico`) copiati da una Function in `sitoFeste/{festaId}`; regole + test (pubblico legge solo `sito/config` e `sitoFeste` + i contenuti della festa in evidenza/archiviata) | ✅ pubblicata il 22/10/2026 |
| F2.2 | Sito pubblico: home (stato normale), `/info`, `/edizioni`, `/edizioni/[slug]`; inserire l'**edizione 2026** riprendendo testi, programma, artisti e foto da `legacy-site/`; stile del sito attuale (SPEC 9.2) | ✅ pubblicata il 22/10/2026; manca lo script in produzione (lo lancia Alessio) |
| F2.3 | **colleiano.it su App Hosting**: dominio personalizzato (record DNS li mette Alessio), domini autorizzati di Auth, testo dell'email con il nuovo indirizzo, disattivare GitHub Pages (il ramo `sito-2026` resta come archivio). Il gestionale passa a `colleiano.it/gestione` | ✅ in codice il 22/10/2026 (DNS in propagazione) |
| F2.4 | **Mappa**: editor nel gestionale (immagine + punti trascinabili, coordinate 0..1) e mappa pubblica con bottoni filtro enormi (Leaflet `CRS.Simple`); immagine segnaposto finché non c'è il disegno | ✅ pubblicata il 22/10/2026 |
| F2.5 | **Programma, avvisi, modalità festa, Wi-Fi** (`/programma`, `/wifi`, home in modalità festa) | ✅ 22/10/2026 |
| F2.6 | **PWA pubblica** con cache offline completa (SPEC 7.2), "Aggiornato alle…", prova in piazza | ✅ in codice il 22/10/2026; manca la prova in piazza (Alessio) |

### F2.1
- Dati (`lib/schemas/sito.ts`, `festa.ts`): `sito/config` { festaInEvidenzaId?, chiSiamo, comeArrivare, indirizzo, linkMappe, faq[], immagineCopertina? }; sulla festa `modalitaFesta`, `inArchivioPubblico`, `paginaPubblica` { testo?, copertina?, galleria[] } (immagini = download URL di Storage); `feste/{f}/programma/{id}` { titolo, inizio, fine?, puntoId?, descrizione?, ordine } (regole già pronte, editor in F2.5).
- Trigger `sitoFesta` (`functions/src/sito.ts`): a ogni scrittura di `feste/{f}` riscrive `sitoFeste/{f}` con `datiPubbliciFesta` (niente budget, categorie, stato); la cancella se la festa sparisce. Le feste nate prima del deploy hanno la copia solo dopo una modifica: scegliendo la festa in evidenza la pagina la "tocca" apposta.
- Regole: `sito/config` lettura libera, scrittura superadmin (festa in evidenza deve esistere, link http/https); `sitoFeste` letto da chiunque se in archivio o in evidenza, dai membri sempre (anteprima), scritto solo dalla Function; sulla festa l'admin cambia `paginaPubblica`/`modalitaFesta` (non se archiviata), solo il superadmin `inArchivioPubblico`; `programma` letto da chiunque se la festa è pubblica (`pubblica()` = in evidenza o in archivio), scritto dagli admin. Storage: `sito/feste/{f}/*` (admin della festa) e `sito/generale/*` (superadmin), solo immagini < 10 MB, lettura libera. Test `tests/rules/sito.test.ts` con parità (`puoModificareSito`, `puoModificarePaginaFesta`, `puoModificareProgramma`).
- UI: Altro → **Sito** (per admin e superadmin): dove compare la festa, "Apri il sito"; **Pagina di questa festa** (testo, copertina, galleria fino a 30; le foto si riducono a 1600 px WebP nel browser, `lib/data/sito.ts`); per il superadmin **Festa in evidenza e archivio** e **Testi del sito** (foto della home, chi siamo, come arrivare, FAQ).

### F2.2
- Pagine in `app/(pubblico)/`: home (copertina con la foto di `sito/config`, prossima edizione = festa in evidenza con data, luogo, "Mancano N giorni" e testo della sua pagina; altrimenti "In preparazione"; chi siamo; link a info ed edizioni), `/info` (indirizzo, "Apri in Google Maps", come arrivare, FAQ a fisarmonica), `/edizioni` (card), `/edizioni/[slug]` (copertina, testo, programma, galleria). `error.tsx` con "Riprova", `app/not-found.tsx` in italiano. Pezzi condivisi in `components/pubblico.tsx` (servono anche per l'anteprima e la modalità festa).
- Dati: `lib/sito-pubblico.ts` legge Firestore **dal server con l'API REST, senza login** (valgono le regole del visitatore; al telefono non arriva l'SDK di Firebase). Funzioni con `"use cache"` + `cacheLife` (30 s stale, 60 s revalidate; sugli emulatori 1 s per i test), chiamate dopo `await connection()` dentro `<Suspense>`: niente lettura a build time. Date passate come millisecondi.
- Stile: utility `grana` e `vetro` in `app/globals.css`, Playfair per i titoli.
- `scripts/edizione-2026.ts` (`pnpm edizione-2026 --emulator` oppure `--project colleiano`): crea `feste/edizione-2026` "Festa del Paese 2026" (17/05/2026, archiviata, in archivio pubblico, slug `festa-2026`) con Generale, testo e citazione del Piano Folk Trio, i 7 eventi del programma con gli artisti; se `sito/config` non c'è lo crea con chi siamo, come arrivare, indirizzo, link Maps e le 4 FAQ del sito 2026. Idempotente. Nel sito 2026 non c'erano foto (solo i video del drone nel ramo `sito-2026`): copertina e galleria si caricano dal gestionale.
- e2e `tests/e2e/sito.spec.ts`: il superadmin scrive testi, pagina, evidenza e archivio; il visitatore vede home, info, edizione col programma; 404. `controlla()` (axe + 375px) spostato in `tests/e2e/helpers.ts`; pagine pubbliche vuote in `accessibilita.spec.ts`. Suite completa verde (8 test).
- Nota: `pnpm test:e2e -- <filtro>` non funziona (l'argomento va a firebase); per un solo file, dopo la build: `pnpm exec cross-env FUNCTIONS_DISCOVERY_TIMEOUT=60 firebase emulators:exec --only auth,firestore,functions --project demo-colleiano "playwright test sito"`.

**Da fare da Alessio dopo la F2.2**: `pnpm edizione-2026 --project colleiano` (la sessione di Claude non ha il permesso di scrivere dati in produzione); poi controllare indirizzo ("Colleiano, 63093 Roccafluvione (AP)", ricavato dal CAP del sito 2026) e testi da Altro → Sito → Testi del sito; scegliere la festa in evidenza (Altro → Sito → Festa in evidenza e archivio); caricare qualche foto.

### F2.3
- 22/10/2026: Alessio ha aggiunto in App Hosting i domini `colleiano.it` e `www.colleiano.it` e su Aruba (DNS `technorail`/`arubadns`) i record A `35.219.200.105`, TXT `fah-claim` e CNAME `_acme-challenge_…`; tolti i 4 A di GitHub (`185.199.108-111.153`), record `mx` lasciati com'erano. Propagazione in corso (i 4 name server di Aruba si allineano con calma).
- GitHub Pages disattivato da Claude (`gh api -X DELETE repos/aleberna95/colleiano-sito/pages`; prima: ramo `sito-2026`, cname `colleiano.it`). Il ramo resta come archivio.
- `NEXT_PUBLIC_SITO_URL=https://colleiano.it` in `apphosting.yaml`: i link nei messaggi WhatsApp (`lib/whatsapp.ts`) puntano sempre a colleiano.it, anche aprendo il gestionale da `*.hosted.app`; `metadataBase` nel layout. Sugli emulatori/e2e resta l'origine della pagina.
- **Da fare da Alessio** (console): Authentication → Impostazioni → Domini autorizzati → `colleiano.it` (e `www.colleiano.it`); se il testo dell'email di reset password (Authentication → Modelli) cita l'indirizzo `hosted.app`, sostituirlo con `colleiano.it/gestione`; in App Hosting impostare `www.colleiano.it` come reindirizzamento a `colleiano.it` se la console lo offre. Quando il dominio è "Connesso", provare dal telefono `colleiano.it` e `colleiano.it/gestione`.
- Non messo di proposito: `continueUrl` nell'email di reset (serve prima il dominio autorizzato in Auth, altrimenti l'invio fallisce).

### F2.4
- Dati: `feste/{f}/mappa/config` { immagine: { url, larghezza, altezza } } e `feste/{f}/mappa/config/punti/{id}` { nome, categoria, x, y (0..1, y dall'alto), descrizione?, foto?, orari?, accessibile }. Regole: lettura se festa pubblica o membri, scrittura admin (non archiviata); coordinate 0..1, categorie chiuse. Test in `tests/rules/sito.test.ts`.
- Il disegno si riduce nel browser a 2560 px WebP (`caricaMappa` in `lib/data/sito.ts`) e va in `sito/feste/{f}/`: l'originale da 4000 px non si carica (limite 10 MB e peso sul telefono).
- `components/mappa.tsx`: Leaflet 1.9 caricato solo nel browser, `CRS.Simple`, disegno come `imageOverlay`, marker `divIcon` riempiti da React con `createPortal` (icona e colore da `lib/mappa.ts`), +/− da 48 px (CSS in `globals.css`). La vista si inquadra con un `ResizeObserver` quando il contenitore ha la misura vera (senza, partiva zoomata).
- Editor: Altro → Sito → **Mappa** (admin): carica/cambia il disegno, "Aggiungi un punto" (nasce al centro), trascina, scheda (nome, cosa c'è, descrizione, orari, accessibile, foto), togli. Elenco dei punti sotto.
- Pubblico `/mappa` (festa in evidenza): bottoni filtro enormi (Tutto + solo le categorie presenti, in ordine SPEC, anche "Accessibile"), punti filtrati che pulsano, scheda dal basso con foto, descrizione, orari, eventi del programma con quel `puntoId`; elenco dei punti sotto la mappa (accessibile anche senza mappa). Link "Mappa del paese" in home se la mappa c'è.
- Non fatto: "Come arrivo" (i punti non hanno coordinate GPS: servirebbe un campo in più) e "Sei qui" col GPS (facoltativo). Da decidere con Alessio se servono.

### F2.5
- Dati: `feste/{f}/avvisi/{id}` { testo (≤500), tipo `info`|`importante`, attivo } + audit; Wi-Fi in `feste/{f}/mappa/config.wifi` { nomeRete (≤32), password? (8-63, WPA), puntoId? } (SPEC 7.3). Ora `mappa/config` può avere solo il Wi-Fi senza disegno: `caricaMappa` e `salvaWifi` scrivono con `mergeFields` per non cancellarsi a vicenda. Regole: avvisi come il programma (lettura se festa pubblica o membri, scrittura admin, non archiviata); test in `tests/rules/sito.test.ts` + parità (avviso, Wi-Fi, modalità festa).
- `lib/programma.ts` (test `tests/unit/programma.test.ts`): `statoEvento` (in corso/finito/futuro; senza fine un evento dura fino al successivo, massimo 2 ore), `adessoEDopo`, `perGiorno`, `orariDaInput` (ora italiana; fine prima dell'inizio = dopo mezzanotte). `testoQrWifi` in `lib/mappa.ts`.
- Gestionale, Altro → Sito: card **Modalità festa** (accendi/spegni, admin; avvisa se la festa non è in evidenza), voci **Programma** (eventi per giorno, form: cosa, giorno, inizio, fine, punto della mappa, descrizione; tocca per cambiare o togliere), **Avvisi** (pubblica info/importante, nascondi/rimetti, elimina), **Wi-Fi** (rete predefinita `colleiano-wifi`, password, punto).
- Sito: home in modalità festa (festa in evidenza con `modalitaFesta`): in cima nome (h1), **Adesso/Dopo**, avvisi accesi (importanti in rosso), tre bottoni enormi Programma · Mappa · Wi-Fi; sotto la home normale. `/programma` (per giorno, in corso evidenziato con "Adesso", finiti attenuati, luogo → `/mappa?punto=<id>` che apre la scheda). `/wifi` (rete, password, dove si trova, QR SVG fatto sul server con `qrcode`). L'ora di "adesso" la calcola il telefono (`useOra` in `components/programma-pubblico.tsx`, ogni 30 s): serve per la cache e per l'offline della F2.6.
- e2e `tests/e2e/sito.spec.ts` "modalità festa": l'admin crea due eventi (uno in corso, uno dopo), un avviso, il Wi-Fi, accende la modalità; il visitatore vede home, programma, mappa dal luogo, Wi-Fi. `/programma` e `/wifi` vuote in `accessibilita.spec.ts`.

### F2.6
- **Un solo service worker** (SPEC 7.3): `sw/sw.ts` → `public/sw.js` (ignorato da git), scope `/`, registrato da `RegistraServiceWorker` (sito e gestionale) che toglie il vecchio `/gestione/sw.js`. Strategie: gestionale come prima (NetworkFirst sulle pagine `/gestione`, solo app shell); pagine del sito NetworkFirst (4 s) con chiave senza parametri (`/mappa?punto=x` = `/mappa`); `/_next/static` CacheFirst; immagini di Firebase Storage CacheFirst (`sito-immagini`); altre risorse SWR. Le navigazioni interne del sito (RSC) non si salvano: offline falliscono e Next (senza `experimental.useOffline`) ricarica la pagina, che arriva dalla cache.
- Salvataggio: `SalvaOffline` (`components/offline-pubblico.tsx`, nel footer del layout pubblico) manda al service worker `{ tipo: "salva-sito", pagine, immagini }`: le pagine `/`, `/programma`, `/mappa`, `/wifi`, `/info` (non le edizioni), le risorse trovate nel loro HTML (`/_next/static/…`, `/_next/image?…`) e le immagini della festa in evidenza (copertine, disegno della mappa, foto dei punti; da Storage in CORS o, se manca, opache). Al massimo ogni 5 minuti con la rete; poi il footer dice "Salvato sul telefono: funziona anche senza segnale". Scarica anche il pezzo di Leaflet (`import("leaflet")`).
- "Aggiornato alle HH:mm" nel footer (`Aggiornato`): ora del server della pagina; offline resta quella della copia salvata.
- Manifest pubblico `public/manifest.webmanifest` (scope e start `/`, icone del gestionale); quello del gestionale resta `/gestione/manifest.webmanifest`.
- e2e "dopo la prima apertura il sito funziona senza segnale" (`context.setOffline`).
- **Da fare (Alessio, almeno un mese prima)**: prova in paese (SPEC 10): aprire colleiano.it in piazza sul Wi-Fi, aspettare "Salvato sul telefono", spegnere Wi-Fi e dati, girare il paese aprendo programma, mappa, Wi-Fi.
- Non fatto di proposito: tile della mappa (basta la versione ridotta a 2560 px), avviso "Sei offline" sul sito (c'è l'ora dell'aggiornamento).

Da tenere a mente: il sito pubblico non legge mai task, spese o persone.

## Fase 1
| Milestone | Stato |
|---|---|
| M0 Fondamenta | ✅ |
| M1 Accesso | ✅ in codice e test (manca la prova in produzione, dopo il punto 6) |
| M2 Feste, persone, commissioni | ✅ in codice e test (prova in produzione dopo il punto 6) |
| M3 Task | ✅ in codice e test, pubblicata (prova in produzione da fare) |
| M4 Spese e rimborsi | ✅ in codice e test, pubblicata (prova in produzione da fare) |
| M5 Rifinitura e deploy | ✅ in codice e test (manca la prova in produzione di Alessio) |

### M1
Login, "Password dimenticata?" (reset nativo, non rivela se l'email esiste), cambio password obbligato al primo accesso, area superadmin `/gestione/admin`, `scripts/bootstrap-superadmin.ts` (idempotente, provato sull'emulatore). e2e Playwright in `tests/e2e/accesso.spec.ts`.

### M2
- Functions (`functions/src/`): `creaFesta` (+ Generale + creatore admin), `creaPersona` (password temporanea `xxxx-xxxx-xxxx`; email già esistente → aggiunge alla festa / riattiva), `aggiornaRuoli` (superadmin tutto; admin non tocca admin; referente solo sue commissioni), `disattivaPersona` (festa o account intero; libera i task aperti), `nuovaPasswordTemporanea`, `impostaSuperadmin` (mai zero superadmin). Test: `tests/functions/persone.test.ts` (14 verdi).
- Regole: membri leggono tutto della festa; collection group `membri` per "le mie feste"; commissioni create/modificate da admin, referente solo descrizione; festa archiviata sola lettura. Test `tests/rules/feste.test.ts` incl. parità con `lib/permissions.ts` (26 test regole verdi).
- UI: home con scelta festa / "Crea la prima festa"; `/gestione/f/[slug]` con selettore festa e barra in basso (Le mie cose · Task · Spese · Altro); Persone (elenco, nuova persona con credenziali su WhatsApp, scheda con ruoli, nuova password, togli dalla festa); Commissioni (card, nuova, scheda con modifica e persone); Impostazioni (dati festa, archivia/riapri per superadmin); admin (feste, account, superadmin, disattiva).
- e2e `tests/e2e/persone.spec.ts`: superadmin crea festa e admin, l'admin crea un membro (senza opzione admin) e lo mette referente di una commissione. Verde.

### M3
- Regole (`firestore.rules`): task creati e modificati direttamente dal client (niente callable). `puoAssegnare` = pari o sotto (admin chiunque attivo; referente referenti/componenti della commissione o "da assegnare"; componente solo componenti, mai "da assegnare"). Modifiche per ruolo: admin tutto (anche spostare), referente tutto tranne spostare, responsabile stato/checklist/link/motivo blocco (+ dati se il task se l'è dato da solo), creatore solo finché "Da fare", richiedente solo finché "Richiesta". Richieste: le manda chi non è nella commissione (non l'admin, che crea direttamente); accettare = `da_fare` + responsabile, rifiutare = `annullato` + `motivoRifiuto`, ritirare = `annullato`. Coerenza: richiesta senza responsabile, in corso/bloccato/fatto con responsabile.
- Commenti (autore entro 15 minuti, referenti/admin sempre) e allegati (`feste/{f}/tasks/{t}/allegati/{id}` + file in Storage allo stesso percorso, solo foto/PDF < 10 MB; responsabile, referenti, admin). `storage.rules` legge Firestore (`firestore.get`).
- Trigger `storicoTask` (`functions/src/tasks.ts`) con `vocePerTask` in `lib/schemas/storico.ts` (condiviso, test unitari).
- `lib/permissions.ts`: `assegnabili`, `creazioneTask`, `permessiTask`, `puoCommentare`, `puoModificareCommento`, `commissioniPerTask`; parità con le regole in `tests/rules/tasks.test.ts` (51 test regole verdi, anche Storage).
- UI: `/task` (filtri a bottoni Da chiudere/Scaduti/Da assegnare/Richieste/Fatti + commissione e persona), `/task/nuovo` (form corto; commissione non mia = richiesta), `/task/[taskId]` (azioni per stato: Inizio/Fatto/Sono bloccato/Riprendo/Riapri, assegna, accetta/rifiuta, annulla; modifica; checklist; link e allegati; commenti; storico; Condividi), "Le mie cose" (Da gestire, I miei task con Inizio/Fatto, Task dati ad altri, countdown), task aperti nella pagina della commissione. Testi WhatsApp in `lib/whatsapp.ts`.
- Dati: `lib/data/tasks.ts` (hook in tempo reale + scritture), `lib/tasks.ts` (stati, filtri, ordinamento, scadenze).
- e2e `tests/e2e/tasks.spec.ts` (festa scritta direttamente sull'emulatore da `creaFesta` in `tests/e2e/helpers.ts`). Verde.

### M4
- Regole (`firestore.rules`): il client crea solo spese `in_attesa` (mai `stato`, `motivo`, `approvatoDa`, `approvatoAt`, `autoApprovata`, `rimborsoId`), sulle sue commissioni o su Generale (admin ovunque); categoria tra `festa.categorieSpesa`; `pagatoDa` = cassa, oppure anticipata da un membro attivo (`beneficiarioUid`) o da un nome scritto a mano (`beneficiarioNome`). Modifica e ritiro (`eliminato`) solo in `in_attesa`/`rifiutata`, da autore, referenti della commissione, admin. `rimborsi` solo Functions. Scontrini in Storage `feste/{f}/movimenti/{id}/{file}` (carica chiunque della festa, solo foto/PDF < 10 MB; toglie autore o admin). Test `tests/rules/spese.test.ts` con parità (63 test regole verdi).
- Functions (`functions/src/spese.ts`): `decidiSpese` (approva/rifiuta anche più spese; mai la propria = autore o beneficiario; eccezione: un solo superadmin attivo e nessun altro admin nella festa → `autoApprovata: true`), `ripresentaSpesa` (rifiutata → in attesa), `annullaMovimento` (admin, motivo, approvata non rimborsata), `registraEntrata` (admin, già approvata), `registraRimborso` (admin, una persona, solo anticipate approvate, totale calcolato dal server), `annullaRimborso` (superadmin, motivo: le spese tornano approvate), trigger `storicoMovimento`. Test `tests/functions/spese.test.ts`.
- Calcoli in `lib/spese.ts`: riepilogo (saldo = entrate − spese approvate, comprese le rimborsate), `crediti` ("chi deve ricevere quanto", chiave `u:<uid>` o `n:<nome>` da `chiaveBeneficiario` in `lib/schemas/movimento.ts`), CSV (`;`, virgola decimale, BOM), storico in parole semplici. Test unitari.
- UI: `/spese` (riepilogo, filtri per stato e commissione, CSV; per l'admin Da approvare / Rimborsi / Registra un'entrata), `/spese/nuova` (foto → importo → cosa → commissione → chi ha pagato Cassa/Io/Un'altra persona → invia; poi "Avvisa" gli admin), `/spese/[movId]` (approva/rifiuta, modifica, ritira, ripresenta, annulla, scontrino, storico, Condividi), `/spese/da-approvare` (caselle + Approva/Rifiuta insieme), `/spese/entrata`, `/rimborsi` e `/rimborsi/[chiave]` (Rimborsa: spese, modalità, data; annulla rimborso per superadmin; CSV). "Le mie cose": spese da approvare in Da gestire, "I miei soldi" con "Devi ricevere". Pagina commissione: spese e totale approvato.
- e2e `tests/e2e/spese.spec.ts`: spesa anticipata → approvata → entrata → rimborsata, saldo giusto.
- Attenzione: le callable trasformano `undefined` in `null` e Zod lo rifiuta: i campi facoltativi vuoti non si mandano proprio.

### M5
- PWA del gestionale: `public/gestione/manifest.webmanifest` (scope `/gestione/`, icone in `public/gestione/` generate dal logo), metadata in `app/gestione/layout.tsx`. Service worker scritto con `serwist` (dalla F2.6 unico per sito e gestionale, `sw/sw.ts` → `public/sw.js`), compilato da `pnpm build:sw` (lo fanno già `pnpm build` e `pnpm test:e2e`): solo app shell (pagine `/gestione` NetworkFirst, `/_next/static` CacheFirst, risorse StaleWhileRevalidate); registrato solo in produzione da `RegistraServiceWorker`. Scartato `@serwist/turbopack`: la sua route usa `dynamic`/`revalidate`, non compatibili con Cache Components, e servirebbe da `/serwist/`, fuori scope.
- Offline: Firestore con `persistentLocalCache` (multi-tab) in `lib/firebase.ts`; avviso "Sei offline" (`AvvisoOffline`); "Esci" (`esci()` in `lib/firebase.ts`) cancella anche la copia locale.
- Istruzioni per installare (iPhone/Android, o pulsante "Installa" se il browser lo offre) in "Le mie cose" finché non si chiudono (`localStorage`).
- `scripts/seed-emulator.ts` (`pnpm seed`, con `pnpm emulators` acceso): svuota l'emulatore e crea festa, 6 persone (`<nome>@colleiano.test`, password `password-prova`), commissioni, task e spese. Funziona solo sugli emulatori.
- Accessibilità: `tests/e2e/accessibilita.spec.ts` apre 19 pagine a 375px, controlla axe (WCAG A/AA, nessun problema serio), niente scorrimento orizzontale, e salva le schermate in `test-results/schermate/`. Corretti i contrasti dei badge di stato e degli avvisi arancioni.

### Prossimo passo
Fase 2 completa in codice (F2.1-F2.6). Restano: la prova in piazza (F2.6), le scelte aperte della F2.4 ("Come arrivo", "Sei qui"), il disegno della mappa del comitato; poi raccogliere segnalazioni e correggere. Restano anche i passi in console di Alessio (sezione F2.3) e lo script dell'edizione 2026 (sezione F2.2).

Storico (Fase 1): Fase 1 completa e provata in produzione da Alessio il 22/10/2026 (task, allegati, spese con scontrino). Commissioni del comitato inserite nella "Festa di Luglio 2027" (le persone le aggiunge Alessio). Ora: test con 2-3 admin (Antonio da nominare secondo superadmin da Altro → Account e feste); raccogliere le segnalazioni e correggere. Resta: prova in produzione di Alessio (checklist in chat) e correzioni che ne escono. Poi, quando Alessio lo decide, la Fase 2 (SPEC 10).

## Decisioni prese durante lo sviluppo
- Proprietario (decisione di Alessio, 22/10/2026, SPEC 4.1/4.3 aggiornate): claim `proprietario` + `users.proprietario` dati da `pnpm bootstrap:superadmin --proprietario`. Solo il proprietario usa `impostaSuperadmin` e cambia la password di altri superadmin; il proprietario non si toglie da superadmin né dalla festa. In "Account e feste" i pulsanti superadmin compaiono solo a lui.
- Nuova persona (decisione di Alessio, 21/10/2026, SPEC 6.5 aggiornata): niente password temporanea; `creaPersona` crea l'account con password casuale invisibile e `devoCambiarePassword: false`, il client manda subito l'email nativa di Firebase (`sendPasswordResetEmail`) per scegliere la password, poi "Avvisa su WhatsApp" (`testi.invito`) e "Rimanda l'email". La password temporanea resta solo come aiuto dalla scheda persona (`nuovaPasswordTemporanea`). Negli e2e `scegliPasswordDaEmail` legge il codice dall'emulatore Auth.
- Pages: al PUT aggiunto `cname=colleiano.it`.
- Tailwind 4: token in `app/globals.css`, classi `colleiano-*`. shadcn: primary = forest, secondary = rust; pulsanti/campi 48px, testo 17px.
- Functions: pacchetto pnpm del workspace, bundle esbuild con `lib/schemas`; runtime Node 24; opzioni globali in `functions/src/setup.ts` importato per primo (altrimenti la regione resta us-central1).
- `lib/firebase.ts`: emulatori in sviluppo o con `NEXT_PUBLIC_USE_EMULATORS=true`; in produzione config da `NEXT_PUBLIC_FIREBASE_*` (in `apphosting.yaml`, è pubblica); senza config usa il progetto finto (build in CI).
- Next 16 + Cache Components: `useParams`/`usePathname` su rotte dinamiche sempre dentro `<Suspense>`.
- Profilo utente: il client può solo mettere `devoCambiarePassword=false` e `ultimaFestaId`; tutto il resto via Functions.
- "Nuova persona" chiede solo nome, cognome, telefono, email (+ ruolo admin se superadmin); i ruoli nelle commissioni si danno dalla scheda persona o dalla commissione.
- Disattivare in una festa = `membri.attivo=false` (ruoli conservati, tolta dalle card); riaggiungerla con "Nuova persona" la riattiva. Disattivare l'account (solo superadmin) blocca Auth.
- Conferme delle azioni importanti in due passi visibili (`ConfermaAzione`), niente popup.
- e2e: build di produzione collegata agli emulatori fatta PRIMA di avviarli (con 8 GB di RAM `next dev`/build insieme agli emulatori va in crash); attese a 20 s.

- Next 16 tiene montata (nascosta) la pagina precedente: negli e2e usare selettori per ruolo (`getByRole`), che ignorano gli elementi nascosti, invece di `getByLabel`.
- Regole: `request.auth.token.get("superadmin", false)` invece di `.superadmin`, per non avere errori nei log quando il claim manca.

## Server MCP (ramo `mcp`, 28/11/2026)
Specifica e esiti fase per fase: `docs/specs/mcp-technical.md`. Fatto sul ramo `mcp` (non su `main`, non in produzione): F0-F1 scritture e letture riusabili con `db` come argomento, F2 ponte d'identità (SDK client con custom token per utente), F3 OAuth/consenso/collegamenti, F4 i 23 tool, F5 documentazione. Tutti i test verdi nel sandbox (unit, rules, functions, mcp); gli e2e sono verdi tranne tre limiti dell'ambiente senza rete (vedi esiti della spec).
Passi manuali prima di usarlo in produzione (nell'ordine, comandi pronti in "Esito F5" della spec):
1. IAM: `roles/iam.serviceAccountTokenCreator` all'account di servizio del backend `colleiano-hub` su se stesso e `roles/datastore.user`.
2. Deploy di regole e Functions **prima** del merge su `main`.
3. Policy TTL su `scadeAt` per il gruppo di collezioni `voci` (`mcp/log/voci`).
4. `pnpm accesso-claude --project colleiano --email <email> --on --profilo completo|task` per Alessio e per Antonio.
5. In Claude: *Aggiungi connettore personalizzato* → `https://colleiano.it/mcp`, una volta per persona, con il proprio account.
6. Prova: "Che task sono scaduti?" e un `create_tasks` di prova, poi da annullare dall'app.
Deciso da Alessio: il rifiuto del consenso dice "Il tuo account non è abilitato a Claude. Chiedi a chi gestisce il gestionale." per tutti.

### MCP profili (05/12/2026)
Fatto sul ramo `mcp-profili`: profili `completo` (23 tool) e `task` (12 tool: task e assegnazioni, spese in sola lettura), campo `users/{uid}.profiloClaude`, `pnpm accesso-claude --on` richiede `--profilo`. Spec: `docs/specs/mcp-profili.md`. Il deploy è solo il push su `main` (nessuna regola o Function da pubblicare). Dopo il deploy, da lanciare da Alessio:
1. Facoltativo: `pnpm accesso-claude --project colleiano --email <sua email> --on --profilo completo`.
2. Per ogni admin: `pnpm accesso-claude --project colleiano --email <email admin> --on --profilo task`, poi l'admin collega Claude da `https://colleiano.it/mcp` con il suo account.
Nota: il comando del passo 4 di "Server MCP" qui sopra ora richiede `--profilo`.

### Guida collegamento Claude (05/12/2026)
Fatto sul ramo `mcp-profili`: la pagina "Collegamenti a Claude" mostra l'indirizzo `https://colleiano.it/mcp` con "Copia indirizzo", cosa si può fare in base al profilo e due guide (Claude, Claude Code); sotto, l'elenco dei collegamenti. Componenti in `components/claude-guida.tsx`, spec `docs/specs/mcp-guida-collegamento.md`. Solo UI: nessun deploy di regole o Function.

### Accesso automatico a Claude per gli admin (05/12/2026)
Fatto sul ramo `mcp-profili`: chi è admin attivo di una festa ha l'accesso a Claude (profilo `task`), il superadmin il profilo `completo`, senza lanciare `accesso-claude`. `accessoClaude` ha tre stati (`true` eccezione, `false` blocco, assente automatico); lo script ha il nuovo `--auto`. Dopo il deploy nessun comando da lanciare per gli admin. Spec: `docs/specs/mcp-accesso-automatico-admin.md`. Nessun cambio di regole Firestore né di indici.

## Agenda interna (10/12/2026)
Spec: `docs/specs/calendario-interno.md`. Stato: **pubblicata l'11/12/2026** (regole Firestore pubblicate, poi merge della PR #1 su `main`; CI verde, App Hosting online). Fatto: schema Zod e permesso `puoGestireAppuntamenti`; regole di `feste/{f}/appuntamenti/{id}` (lettura ai membri, scrittura ai soli admin, niente delete) con test della matrice e parità con `lib/permissions.ts`; `lib/scritture/appuntamenti.ts`, `lib/agenda.ts` (voci, striscia, mese, `.ics`) e testi WhatsApp di promemoria, annullamento e cambio; barra a 5 voci con pallino e pagina Agenda (Prossimo, striscia dei giorni, mese, elenco, filtri), dettaglio con `.ics`, form nuovo/modifica, link dal task, sezione "In agenda" nella home; tool MCP `list_appuntamenti` e `upsert_appuntamento` (profilo `task` a 14 tool, `completo` a 25) e `prossimiAppuntamenti` in `get_festa_overview`; e2e `tests/e2e/agenda.spec.ts`.
Da fare da Alessio: provare l'Agenda in produzione dal telefono; in Claude ricollegare il connettore Colleiano se `list_appuntamenti` e `upsert_appuntamento` non compaiono.

## Verbali (V1) (17-18/12/2026)
Spec: `docs/specs/verbali.md`. Stato: **pubblicato il 18/12/2026** (regole Firestore e indici pubblicati su `colleiano`, poi merge fast-forward di `verbali` su `main` e push: App Hosting pubblica UI e server MCP). Prima del deploy, sul PC di Alessio (Windows, Node 24.22, Java 21): `pnpm check` (lint, typecheck, 166 unit), `pnpm test:rules` 160 e `pnpm test:mcp` 49 tutti verdi. Decisione di Alessio del 17/12/2026.
Fatto (un commit per passo della spec §8):
1. Schemi Zod (`lib/schemas/verbale.ts`, `verbaleId` opzionale sul task), `lib/verbali.ts` (pulizia righe, decisioni recenti, ricerca senza accenti, dati per WhatsApp, resa della minuta), `testi.verbaleCondiviso`, permesso `puoGestireVerbali` (admin, festa non archiviata; superadmin sempre).
2. Regole Firestore: `feste/{f}/verbali/{id}` (lettura ai membri e al superadmin, scrittura solo admin, mai delete, `eliminato` come flag); `verbaleId` sui task (solo admin lo mettono alla creazione, `modificaReferente` non lo può cambiare; responsabile, creatore e richiedente erano già esclusi). Test `tests/rules/verbali.test.ts` (matrice §2 + parità con `puoGestireVerbali`) e casi `verbaleId` in `tests/rules/tasks.test.ts`.
3. `lib/scritture/verbali.ts` (creaVerbale, aggiornaVerbale, eliminaVerbale, collegaTaskAlVerbale), `lib/data/verbali.ts` (hook), `NuovoTask.verbaleId`.
4. UI: Altro → **Verbali** (la barra in basso resta a 5 voci), elenco con riquadro Decisioni, ricerca e chip per commissione; dettaglio (decisioni, punti aperti, task collegate con `TaskRiga`, minuta con elenchi `* `/`- `, Modifica, Condividi nel gruppo, Elimina); form nuovo/modifica (`components/verbale-form.tsx`).
5. Collegamenti: agenda → "Apri il verbale" / "Scrivi il verbale" (admin, riunione/call/incontro di oggi o passata, non annullata); task → "Nato dal verbale del …"; verbale → "Nuovo task da questo verbale" (`task/nuovo?verbale=<id>`, vale solo per gli admin).
6. MCP: `list_verbali`, `get_verbale`, `save_verbale` (`lib/mcp/tools/verbali.ts`); la logica di `create_tasks` è estratta in `creaUnTask` (`lib/mcp/tools/tasks.ts`) e condivisa. Profilo `task` = 17 tool, `completo` = 28; istruzioni del server aggiornate; documentazione (CLAUDE.md, `mcp-profili.md`, `mcp-technical.md`, `mcp-guida-collegamento.md`, `components/claude-guida.tsx`).
7. e2e `tests/e2e/verbali.spec.ts` (admin: da riunione passata a verbale, task nata dal verbale, decisione nel riquadro e nella ricerca, modifica, elimina; membro in sola lettura; festa archiviata; ruolo perso con il form aperto) e pagine vuote in `accessibilita.spec.ts`.
Nessun indice nuovo: `firestore.indexes.json` non è cambiato (verbali ordinati e filtrati nel client; task per `verbaleId` con una sola uguaglianza).
Scelte di dettaglio: `datiCondivisione(v, link)` (il link prima della commissione, che non serve al testo); minuta mostrata senza librerie (solo elenchi puntati e paragrafi); `save_verbale` non ha `confirm` (come da spec la conferma si chiede in chat); `testo` accetta solo testo (il riferimento a file `sha256:` del connettore non è gestito).
Test (sandbox Linux, Node 24.24, emulatori `demo-colleiano`, 18/12/2026): `pnpm lint` e `pnpm typecheck` puliti; `pnpm test` 166 verdi; `pnpm test:rules` 160 verdi (8 file, tra cui `verbali.test.ts`); `pnpm test:mcp` 49 verdi; `pnpm test:functions` 28 verdi; e2e Playwright 23 test: 4 verbali + tutti gli altri verdi, tranne 3 che falliscono uguali anche sul commit `814e420` (prima dei verbali) per limiti dell'ambiente senza rete/emulatori: `sito.spec.ts` "punti sulla mappa" e "senza segnale", `spese.spec.ts` rimborso (a Alessio in locale: verificare).
Nel sandbox gli e2e sono stati lanciati con Chrome di sistema (Chromium di Playwright e Google Fonts non scaricabili), `next build --webpack` e font simulati: non cambia nulla nel repo. In `tests/e2e/tasks.spec.ts` ho aggiunto l'attesa del titolo "Task" prima di cliccare "Nuovo task": con le pagine nuove il test prendeva il link della pagina precedente rimasta montata e nascosta (gara tra navigazione e click, non un errore dell'app).
**Da fare da Alessio** (nell'ordine; 1 e 2 fatti il 18/12/2026):
1. ✅ Dal ramo `verbali`: `pnpm exec firebase deploy --only firestore:rules,firestore:indexes --project prod` (le regole PRIMA di tutto: senza, il form dei verbali e il collegamento delle task falliscono. Gli indici non cambiano, il comando è innocuo).
2. ✅ Merge del ramo `verbali` in `main` e push: App Hosting pubblica la UI e il server MCP (nessuna Function da pubblicare).
3. In Claude ricollegare il connettore Colleiano se `list_verbali`, `get_verbale` e `save_verbale` non compaiono (la lista dei tool si aggiorna al nuovo collegamento).
4. Provare dal telefono: Altro → Verbali; da una riunione passata in Agenda "Scrivi il verbale"; "Nuovo task da questo verbale".
5. Poi (spec §9, non fatto qui) far salvare a Claude via MCP il verbale della riunione Intrattenimento del 17/12/2026 (festa `festa-di-luglio-2027`) con `save_verbale` e `collegaTasks` sulle task create quella sera.

## Problemi aperti
- PC con 8 GB di RAM (spesso <1 GB liberi): test lenti, a volte crash della build. Chiudere programmi pesanti prima di `pnpm test:e2e`.
- `gh` in `C:\Program Files\GitHub CLI\gh.exe`, non ancora nel PATH del terminale di VS Code (riavviare il PC).
- Le sessioni lunghe di Claude si sono interrotte durante comandi lunghi: lanciare e2e/functions test in background, uno alla volta (due `test:rules` insieme si pestano le porte).
- `pnpm test:functions` con poca RAM: a volte l'emulatore non avvia il processo di una Function ("socket hang up", "Failed to load function") e un test va in timeout. Non è il codice: rilanciare (la CI su GitHub è il riferimento).
- `pnpm test:rules` ora avvia due JVM (Firestore + Storage): con <1 GB libero l'emulatore a volte muore per memoria (`hs_err_pid*.log` nella root, da cancellare). Basta rilanciare. `JAVA_TOOL_OPTIONS` non si può usare: il messaggio "Picked up..." manda in errore le regole di Storage.

## Comandi
Vedi `CLAUDE.md`. Test: `pnpm test` (unit), `pnpm test:rules`, `pnpm test:functions`, `pnpm test:e2e`. Sviluppo: `pnpm emulators` + `pnpm dev`; superadmin locale: `pnpm bootstrap:superadmin --emulator --email ... --nome ... --cognome ... --telefono ...`.
