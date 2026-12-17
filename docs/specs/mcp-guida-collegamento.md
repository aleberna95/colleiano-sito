# Pagina "Collegamenti a Claude": indirizzo da copiare + guide di collegamento

> Spec di implementazione, 05/12/2026. Richiesta di Alessio: chi è abilitato a Claude deve potersi collegare **da solo**,
> senza chiedere niente: indirizzo del connettore da copiare con un tocco e una guida passo passo per ogni client che il
> server accetta. Leggi prima `CLAUDE.md` (sezione "Server MCP" e regole 1, 6, 7) e `docs/specs/mcp-profili.md`.

## 0. Dove
Un solo file di UI: `app/gestione/(protetta)/f/[festaSlug]/claude/page.tsx` (pagina già esistente, client component).
La voce di menu esiste già in `altro/page.tsx` ed è visibile solo con `profilo.accessoClaude`: non toccarla.
Nessuna modifica a regole, Functions, server MCP, OAuth, API.

## 1. Client supportati (sono quelli in `ALLOWED_CLIENTS` di `lib/mcp/constants.ts`)
Il server accetta **solo** questi due. Le guide sono esattamente due, niente altre AI (ChatGPT, Gemini ecc. non funzionano: non scriverle).
1. **Claude** (claude.ai sul browser, app Claude per computer, app Claude per telefono)
2. **Claude Code** (terminale)

## 2. Struttura della pagina (quando `profilo.accessoClaude === true`)
Ordine dall'alto in basso. Mobile first, 375px, testo base 17px, pulsanti alti ≥ 48px con testo **e** icona, contrasto AA,
italiano semplice per persone non tecniche. Usa i componenti già presenti (`Card`, `CardContent`, `Button` da `components/ui`,
`Avviso`, icone `lucide-react`). Niente librerie nuove.

### 2.1 Card "Indirizzo del connettore"
- Testo: "Per collegare Claude al gestionale serve questo indirizzo:"
- L'indirizzo `https://colleiano.it/mcp` in un riquadro monospazio, selezionabile (`select-all`, `break-all`).
  `lib/mcp/constants.ts` è un modulo puro (verificato: nessun import server), quindi importalo nel client:
  `const INDIRIZZO_MCP = MCP_BASE_URL_DEFAULT + MCP_RESOURCE_PATH;` (= `https://colleiano.it/mcp`). Non importare
  `lib/mcp/config.ts` né `urls.ts` (sono `server-only` o leggono env del server).
- Pulsante **"Copia indirizzo"** (icona `Copy`). Al tocco: `navigator.clipboard.writeText(INDIRIZZO_MCP)`;
  se riesce, per 2 secondi il pulsante diventa **"Copiato"** con icona `Check`; se fallisce (permesso negato, browser vecchio)
  mostra `Avviso` informativo: "Non riesco a copiare: tieni premuto sull'indirizzo e scegli Copia." Annuncio accessibile:
  `aria-live="polite"` sullo stato.
- Riga sotto: "Accederai con la stessa email e password del gestionale."

### 2.2 Card "Cosa puoi fare da Claude"
Dipende dal profilo, calcolato sul client con `profiloDa({ profiloClaude: profilo.profiloClaude, superadmin })`
(`profiloDa` da `@/lib/mcp/profili`, modulo puro; `superadmin` da `useUtente()`).
- `task`: "Puoi leggere, creare e assegnare task, cambiarne lo stato, accettare o rifiutare le richieste e commentare. Puoi anche consultare l'agenda e i verbali delle riunioni (gli admin li possono scrivere).
  Le spese e la cassa le puoi solo consultare. Per segnare o approvare spese e per il sito pubblico usa il gestionale."
- `completo`: "Hai l'accesso completo: task, agenda, verbali, spese (anche approvazioni ed entrate) e sito pubblico."
- In entrambi: "Claude agisce con i tuoi permessi: non può fare niente che tu non possa fare nel gestionale.
  Prima di scrivere ti chiede conferma. I messaggi WhatsApp te li propone, non li manda mai da solo."

### 2.3 Sezione "Come collegarsi" — due guide a fisarmonica
Usa `<details>`/`<summary>` nativi (accessibili, zero JS) con lo stile già usato per le FAQ pubbliche
(cerca la fisarmonica di `/info` in `components/pubblico.tsx` o `app/(pubblico)/info`: riusa le stesse classi; se non è riusabile
così com'è, `<details>` dentro una `Card` con `summary` alto ≥ 48px, cursore pointer, icona `ChevronDown` che ruota con `group-open:rotate-180`).
Una sola aperta alla volta non serve: lasciale indipendenti. Ogni guida è una lista numerata `<ol>`.

**Guida 1 — "Claude (sito, app per computer e telefono)"**
1. Apri **claude.ai** dal browser del computer ed entra con il tuo account Claude. (Il collegamento si aggiunge dal sito o dall'app per computer; poi funziona anche sull'app del telefono.)
2. Vai in **Personalizza → Connettori** (in inglese *Customize → Connectors*). Link diretto: `https://claude.ai/customize/connectors` (link vero, `target="_blank" rel="noopener noreferrer"`).
3. Tocca **+ Aggiungi** e scegli **Aggiungi connettore personalizzato** (*Add custom connector*).
4. Come nome scrivi **Colleiano**. Come indirizzo incolla quello copiato sopra (`https://colleiano.it/mcp`), poi **Continua** e **Aggiungi**.
5. Tocca **Collega** (*Connect*): si apre la pagina di Colleiano. Entra con email e password del gestionale e conferma.
6. In una chat nuova attiva il connettore Colleiano dal pulsante **+** → Connettori, e chiedi per esempio: "Quali task ho in scadenza questa settimana?"
Nota in piccolo sotto la lista (testo `text-muted-foreground`):
- "Con il piano gratuito di Claude puoi aggiungere un solo connettore personalizzato."
- "Se usi Claude con un account aziendale (piano Team o Enterprise), il connettore lo deve aggiungere l'amministratore della tua azienda: chiedi a lui, o usa un account personale."
- "Le voci dei menu possono cambiare leggermente con gli aggiornamenti di Claude."

**Guida 2 — "Claude Code (terminale)"**
1. Nel terminale lancia (blocco di codice con il suo pulsante "Copia comando", stesso comportamento del §2.1):
   `claude mcp add --transport http colleiano https://colleiano.it/mcp`
2. Apri Claude Code e scrivi `/mcp`, scegli **colleiano** e poi **Authenticate**: si apre il browser con la pagina di Colleiano. Entra con email e password del gestionale e conferma.
3. Torna nel terminale: il connettore è collegato. Prova con "Elenca i task aperti della festa".

### 2.4 Sezione "Collegamenti attivi" (quella che c'è già)
- Sposta l'elenco esistente (card `miei` + "Collegamenti delle altre persone") **sotto** le guide, con un titolo `h2`
  "I tuoi collegamenti" (stile come l'h2 già presente: `font-heading text-xl text-colleiano-forest`).
- Stato vuoto attuale ("Nessun collegamento. Per collegare Claude aggiungi un connettore…"): sostituiscilo con
  "Nessun collegamento ancora. Segui una delle guide qui sopra." — il resto della logica (caricamento, errori, scollega) invariato.

### 2.5 Utente non abilitato
Invariato (`Avviso` di errore). Non mostrare indirizzo né guide a chi non è abilitato.

## 3. Componentizzazione
Il file di pagina non deve superare ~250 righe: se serve, crea `components/claude-guida.tsx` con i pezzi
`IndirizzoDaCopiare` (riusato per indirizzo e comando, prop `testo`, `etichetta`), `CosaPuoiFare`, `GuideCollegamento`.
Client component (`"use client"`). Nessun dato sensibile (email, uid) nella pagina oltre a quanto già presente.

## 4. Test
- `tests/e2e/mcp.spec.ts` esiste già: leggilo. Aggiungi un caso: una persona abilitata apre "Collegamenti a Claude",
  vede `https://colleiano.it/mcp`, il pulsante "Copia indirizzo", le due guide (apre la prima e vede il link a claude.ai),
  e il testo del suo profilo; `controlla()` (axe + 375px) da `tests/e2e/helpers.ts` sulla pagina. Persona non abilitata: vede l'avviso
  e **non** vede l'indirizzo. Per abilitare la persona nel seed/test usa lo stesso meccanismo già usato in `mcp.spec.ts`.
- Se il caso clipboard è fragile in Playwright, concedi il permesso (`context.grantPermissions(["clipboard-read","clipboard-write"])`)
  e verifica il testo "Copiato"; se proprio non è affidabile nel sandbox, verifica solo che il pulsante esista.

## 5. Verifica
```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm test:e2e     # se gli emulatori non partono col proxy: env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy pnpm test:e2e
```
Se l'e2e non si può eseguire nel sandbox, dillo con l'errore: non inventare esiti. Lint, typecheck e unit devono passare.

## 6. Documentazione
- `CLAUDE.md`, sezione Server MCP, riga della pagina "Collegamenti a Claude": aggiungi "con indirizzo da copiare e guide per Claude e Claude Code".
- `docs/STATO.md`: voce "Guida collegamento Claude (05/12/2026)".

## 7. Git
Branch `mcp-profili` (stesso del lavoro precedente). Un commit: "Collegamenti a Claude: indirizzo da copiare e guide".
Messaggio che termina con `Co-Authored-By: Claude Sonnet <noreply@anthropic.com>`. **Non** fare push né merge.

## 8. Report
File toccati, esito di ogni comando del §5, scostamenti dalla spec con motivo.
