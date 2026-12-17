# Spec: Verbali delle riunioni + tool MCP

> Destinazione nel repo: `docs/specs/verbali.md`. Decisione di Alessio del 17/12/2026.
> Esecutore: Claude Sonnet in Claude Code, nel repo `aleberna95/colleiano-sito`.
> Prima di toccare codice leggi `CLAUDE.md`, `docs/STATO.md`, `docs/SPEC.md` (sez. 4, 6, 9, 11), `docs/specs/calendario-interno.md` (questa spec ne copia struttura e convenzioni), `docs/specs/mcp-technical.md`, `docs/specs/mcp-profili.md`.
> Next 16: prima di usare API di Next leggi `node_modules/next/dist/docs/`.

---

## 0. Obiettivo in una frase

Ogni riunione del comitato lascia un **verbale** che si ritrova in un posto solo: la pagina **Verbali**, con in cima le **decisioni prese** (cercabili). Ogni verbale è collegato alla riunione in agenda (se c'è) e alle **task nate da quella riunione**, con il loro stato aggiornato. Claude, via MCP, riceve la minuta incollata da Alessio e in un colpo solo salva il verbale, crea le task collegate e collega quelle già esistenti.

Perché: oggi le minute diventano task e commenti, ma le **decisioni** (es. «il concerto si ridimensiona in base agli sponsor») non hanno un posto e si perdono.

## 1. Perimetro (cosa SÌ, cosa NO)

**Sì**
- Nuova collezione `feste/{f}/verbali/{id}` (interna, **mai pubblica**).
- Campo nuovo facoltativo `verbaleId` sui task.
- Pagine: elenco **Verbali** (con riquadro "Decisioni" e ricerca), dettaglio, nuovo, modifica.
- Voce **Verbali** in **Altro** (la barra in basso resta a 5 voci, non si tocca).
- Collegamenti: dall'appuntamento in agenda ("Apri il verbale" / "Scrivi il verbale"), dal task ("Nato dal verbale del …"), dal verbale ai task.
- "Condividi nel gruppo" (link `wa.me` col riassunto delle decisioni), "Nuovo task da questo verbale".
- 3 tool MCP: `list_verbali`, `get_verbale`, `save_verbale`.
- Regole Firestore + test, parità in `lib/permissions.ts`, unit test, test MCP, e2e a 375px.

**No (SPEC 0.1: non farli)**
- Niente modifica a più mani in tempo reale, niente approvazione o firma del verbale, niente versioni/storico delle modifiche.
- Niente allegati o upload nel verbale (le foto/PDF restano nei task).
- Niente markdown renderizzato con librerie nuove: il testo si mostra così com'è (vedi §5.3).
- Niente cancellazione fisica: si "elimina" con un flag (`eliminato: true`), come i task.
- Niente notifiche: WhatsApp solo come link proposto.
- Niente collezione separata per le decisioni: stanno dentro il verbale.
- Niente contatori di task nell'elenco (servirebbe una query per verbale): il numero di task si vede nel dettaglio.

## 2. Permessi (decisione)

| Azione | Chi |
|---|---|
| Vedere elenco e verbali | ogni membro attivo della festa + superadmin |
| Creare, modificare, eliminare (flag) | **admin della festa** (e superadmin), festa non archiviata (superadmin anche se archiviata: usa `scrivibile`) |
| Collegare un task a un verbale (`verbaleId`) | solo admin (e superadmin) |
| "Condividi nel gruppo", "Nuovo task da questo verbale" | admin (i pulsanti si vedono solo a loro) |

**Le regole di Firestore sono la fonte di verità.** `lib/permissions.ts` serve solo a mostrare i pulsanti giusti e a dare messaggi chiari nei tool MCP.

Matrice (ogni riga ha un test, §3.4 e §7):

| | Anonimo / non membro | Membro disattivato | Membro / referente | Admin della festa | Admin, festa archiviata | Superadmin |
|---|---|---|---|---|---|---|
| Legge verbali | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Crea / modifica / elimina (flag) | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ (anche archiviata) |
| Cancella il documento | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Mette o toglie `verbaleId` su un task | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| `list_verbali`, `get_verbale` (MCP) | – | `ACCESSO_REVOCATO` | solo con accesso esplicito | ✅ | ✅ | ✅ |
| `save_verbale` (MCP) | – | – | `NON_PERMESSO` | ✅ | `NON_PERMESSO` | ✅ |

Il permesso si calcola **sempre sulla festa del verbale** (`c.io` di `risolviFesta`).

In `lib/permissions.ts`, sezione nuova `// ---- Verbali ----`:

```ts
/** Verbali delle riunioni: li scrivono gli admin della festa. */
export const puoGestireVerbali = (io: Io, festa: Pick<Festa, "stato">) => scrivibile(io, festa) && isAdmin(io);
```

Aggiungi la funzione al test di parità esistente (come `puoGestireAppuntamenti`).

## 3. Modello dati

### 3.1 Schema Zod — nuovo file `lib/schemas/verbale.ts`

Niente alias `@/` dentro `lib/schemas/`. Esportalo da `lib/schemas/index.ts`.

```ts
import { z } from "zod";
import { auditSchema, timestampSchema, uidSchema } from "./common";

export const decisioneSchema = z.object({
  id: z.string().min(1).max(40),          // id stabile generato nel client (es. crypto.randomUUID().slice(0, 8))
  testo: z.string().trim().min(1).max(500),
});
export type Decisione = z.infer<typeof decisioneSchema>;

export const puntoApertoSchema = decisioneSchema; // stessa forma: { id, testo }
export type PuntoAperto = Decisione;

// feste/{f}/verbali/{id} — interno, mai pubblico (docs/specs/verbali.md).
export const verbaleSchema = auditSchema.extend({
  titolo: z.string().trim().min(1).max(120),           // es. "Riunione commissione intrattenimento"
  giorno: timestampSchema,                              // mezzogiorno UTC del giorno, come dataDaInput
  commissioneId: z.string().min(1).optional(),          // assente = tutto il comitato
  presentiUids: z.array(uidSchema).max(40),             // persone del gestionale presenti
  altriPresenti: z.string().trim().max(300).optional(), // chi non è nel gestionale, es. "Simone, Stefano"
  testo: z.string().trim().max(20000),                  // la minuta così com'è ("" ammesso)
  decisioni: z.array(decisioneSchema).max(50),
  puntiAperti: z.array(puntoApertoSchema).max(50),
  appuntamentoId: z.string().min(1).optional(),         // la riunione in agenda, se c'è
  eliminato: z.boolean(),
});
export type Verbale = z.infer<typeof verbaleSchema>;

/** Form "Nuovo verbale" / "Modifica verbale" (scrittura diretta su Firestore, protetta dalle regole). */
export const verbaleFormSchema = z.object({
  titolo: z.string().trim().min(1, "Scrivi di che riunione si tratta").max(120),
  giorno: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Scegli il giorno"),
  commissioneId: z.string(),               // "" = tutto il comitato
  presentiUids: z.array(z.string()),
  altriPresenti: z.string().trim().max(300),
  testo: z.string().trim().max(20000, "Il testo è troppo lungo"),
  decisioni: z.array(z.object({ id: z.string(), testo: z.string().trim().max(500) })),
  puntiAperti: z.array(z.object({ id: z.string(), testo: z.string().trim().max(500) })),
  appuntamentoId: z.string(),              // "" = nessuno
});
export type VerbaleForm = z.infer<typeof verbaleFormSchema>;
```

Nel salvataggio le righe di decisioni e punti aperti **vuote si scartano** (l'utente lascia spesso una riga vuota in fondo).

Regola di coerenza (lato UI e MCP, non nelle regole): almeno uno tra `testo`, `decisioni`, `puntiAperti` non vuoto. Messaggio: "Scrivi almeno la minuta o una decisione".

### 3.2 Task: campo nuovo `verbaleId`

In `lib/schemas/task.ts` aggiungi a `taskSchema`:

```ts
verbaleId: z.string().min(1).optional(), // il verbale da cui è nato o a cui è collegato
```

Un task ha **al massimo un** verbale. Un verbale ha **molti** task (relazione salvata solo sul task: il verbale non tiene la lista).

`NuovoTask` in `lib/scritture/tasks.ts` accetta `verbaleId?: string` e lo scrive solo se valorizzato.

### 3.3 Scritture — nuovo file `lib/scritture/verbali.ts`

Stessa impostazione di `lib/scritture/appuntamenti.ts` (funzioni pure, nessun `"use client"`, le usano app e MCP):

```ts
export type NuovoVerbale = {
  titolo: string; giorno: Date; commissioneId?: string;
  presentiUids: string[]; altriPresenti?: string; testo: string;
  decisioni: Decisione[]; puntiAperti: PuntoAperto[]; appuntamentoId?: string;
};
export async function creaVerbale(db, festaId, uid, v: NuovoVerbale): Promise<string>   // eliminato: false + audit
export function aggiornaVerbale(db, festaId, id, uid, modifiche)                          // undefined = deleteField, come aggiornaAppuntamento
export const eliminaVerbale = (db, festaId, id, uid) => aggiornaVerbale(db, festaId, id, uid, { eliminato: true });
export function collegaTaskAlVerbale(db, festaId, taskId, uid, verbaleId: string | null)   // null = scollega (deleteField)
```

`collegaTaskAlVerbale` usa `aggiornaTask` di `lib/scritture/tasks.ts` (così l'audit resta uguale).

Lettura in `lib/data/verbali.ts` (client, come `lib/data/appuntamenti.ts`): hook/funzioni per elenco della festa (`orderBy("giorno", "desc")`, filtro `eliminato` **nel client** per non creare un indice composto), singolo verbale, task con `where("verbaleId", "==", id)` (filtra `eliminato` nel client).

### 3.4 Regole Firestore

Dentro `match /feste/{f}`, accanto ad `appuntamenti`:

```
// Verbali delle riunioni (docs/specs/verbali.md): interni, li scrivono gli admin.
// Le regole non hanno cicli: per le liste si controllano tipo e dimensione (come `checklist` dei task);
// la forma di ogni elemento ({ id, testo }) la garantisce Zod in app e nei tool MCP.
function listaIdTesto(l) { return l is list && l.size() <= 50; }
function verbaleValido(d) {
  return d.keys().hasOnly(["titolo", "giorno", "commissioneId", "presentiUids", "altriPresenti", "testo",
         "decisioni", "puntiAperti", "appuntamentoId", "eliminato", "createdAt", "createdBy", "updatedAt", "updatedBy"])
    && d.keys().hasAll(["titolo", "giorno", "presentiUids", "testo", "decisioni", "puntiAperti", "eliminato"])
    && d.titolo is string && d.titolo.size() >= 1 && d.titolo.size() <= 120
    && d.giorno is timestamp
    && (!("commissioneId" in d) || (d.commissioneId is string && commissioneEsiste(d.commissioneId)))
    && d.presentiUids is list && d.presentiUids.size() <= 40
    && optString(d, "altriPresenti", 300)
    && d.testo is string && d.testo.size() <= 20000
    && listaIdTesto(d.decisioni) && listaIdTesto(d.puntiAperti)
    && (!("appuntamentoId" in d) || (d.appuntamentoId is string && d.appuntamentoId.size() <= 100
      && exists(/databases/$(database)/documents/feste/$(f)/appuntamenti/$(d.appuntamentoId))))
    && d.eliminato is bool;
}
match /verbali/{id} {
  allow read: if isMembro(f) || isSuperadmin();
  allow create: if isAdmin(f) && scrivibile(f) && auditCreate() && verbaleValido(request.resource.data)
    && request.resource.data.eliminato == false;
  allow update: if isAdmin(f) && scrivibile(f) && auditUpdate() && verbaleValido(request.resource.data)
    && !request.resource.data.diff(resource.data).affectedKeys().hasAny(["createdAt", "createdBy"]);
  allow delete: if false;
}
```

`commissioneId` e `appuntamentoId` si controllano come fa `appuntamentoValido` con `commissioneId` e `taskId`.

**Task** (`taskValido` e `match /tasks/{t}`):
1. Aggiungi `"verbaleId"` a `hasOnly` di `taskValido` e `&& optString(d, "verbaleId", 100)`.
2. **Create**: `verbaleId` ammesso solo se `isAdmin(f)`: aggiungi `&& (!("verbaleId" in request.resource.data) || isAdmin(f))`.
3. **Update**: `modificaAdmin` resta com'è. `modificaResponsabile`, `modificaCreatore` e `modificaRichiedente` usano già `changedOnly([...])` senza `verbaleId`, quindi lo bloccano da sole (non toccarle). **`modificaReferente` invece non ha `changedOnly`**: aggiungi `&& !d.diff(o).affectedKeys().hasAny(["verbaleId"])`. Test: il referente modifica titolo ✅, cambia `verbaleId` ❌.

Indici: nessun indice composto nuovo (equality singola su `verbaleId`, ordinamento singolo su `giorno`). Se l'emulatore o la console chiedono un indice, aggiungilo a `firestore.indexes.json` e scrivilo in `STATO.md`.

Test in `tests/rules/verbali.test.ts` (nuovo) per tutta la matrice del §2, più in `tests/rules/tasks.test.ts`:
- admin crea task con `verbaleId` ✅; referente/membro crea task con `verbaleId` ❌;
- admin aggiunge/toglie `verbaleId` su task esistente ✅; responsabile del task che cambia `verbaleId` ❌, mentre cambia lo stato ✅ (regressione);
- campi sconosciuti nel verbale ❌; `testo` > 20000 ❌; `decisioni` con 51 elementi ❌; delete ❌ per tutti.

## 4. Funzioni pure — nuovo file `lib/verbali.ts`

Con unit test in `tests/unit/verbali.test.ts`:

```ts
/** Scarta righe vuote, rifila, rigenera id mancanti. */
export function pulisciRighe(righe: { id?: string; testo: string }[]): Decisione[]

/** Tutte le decisioni dei verbali non eliminati, dal verbale più recente; dentro lo stesso verbale nell'ordine scritto. */
export function decisioniRecenti(verbali: (Verbale & { id: string })[], max?: number):
  { verbaleId: string; titoloVerbale: string; giorno: Date; decisione: Decisione }[]

/** Ricerca senza accenti e maiuscole su titolo, testo, decisioni, punti aperti, altriPresenti. Query vuota = tutti. */
export function cercaVerbali(verbali, query: string)

/** Le decisioni che contengono la query (per il riquadro Decisioni quando si cerca). */
export function cercaDecisioni(verbali, query: string)

/** Riassunto per WhatsApp (testo in lib/whatsapp.ts, qui solo i dati). */
export function datiCondivisione(v, nomeCommissione?: string, link: string)
```

Normalizzazione della ricerca: `toLowerCase()` + `normalize("NFD").replace(/\p{Diacritic}/gu, "")`. Test con "perche"/"perché", maiuscole, query su una decisione, su un punto aperto, verbale eliminato escluso.

In `lib/whatsapp.ts` aggiungi:

```ts
verbaleCondiviso: (p: { titolo: string; giorno: string; decisioni: string[]; puntiAperti: number; link: string }) =>
  // "📋 Verbale: {titolo} ({giorno})\n\nDecisioni:\n• …\n• …\n\nPunti aperti: N\nLeggi tutto: {link}"
  // Senza decisioni: niente blocco "Decisioni". Massimo 10 decisioni, poi "…e altre N".
```

## 5. Interfaccia (mobile first, 375px, regole SPEC 0.7)

Rotte nuove sotto `app/gestione/(protetta)/f/[festaSlug]/verbali/`:
- `page.tsx` elenco
- `nuovo/page.tsx`
- `[verbaleId]/page.tsx` dettaglio
- `[verbaleId]/modifica/page.tsx`

### 5.1 Navigazione
- **Altro**: voce "Verbali" (icona `NotebookText` di lucide), **prima** di "Rimborsi", visibile a tutti i membri.
- **Dettaglio appuntamento** (`agenda/[appuntamentoId]/page.tsx`): carica il verbale con `appuntamentoId == a.id` (non eliminato; se più di uno, il più recente).
  - Se c'è: pulsante **"Apri il verbale"** per tutti.
  - Se non c'è, l'utente è admin, il tipo è `riunione`, `call` o `incontro` e l'appuntamento è di oggi o passato e non annullato: pulsante **"Scrivi il verbale"** → `verbali/nuovo?appuntamento={id}`.
- **Dettaglio task**: se `task.verbaleId` → riga "Nato dal verbale del 17/12 · {titolo}" che porta al verbale. Verbale eliminato o non trovato: la riga non si mostra.

### 5.2 Elenco Verbali
Dall'alto:
1. `TitoloPagina` "Verbali" + (admin) pulsante "Nuovo verbale".
2. Campo **Cerca** (placeholder "Cerca nei verbali e nelle decisioni"), alto 48px, con X per svuotare.
3. Filtro **commissione** a chip scorrevoli ("Tutte" + le commissioni che hanno almeno un verbale + "Tutto il comitato").
4. Riquadro **Decisioni** (card con bordo `colleiano-forest`): le ultime 5 decisioni (`decisioniRecenti`), ognuna con testo, sotto in piccolo "17/12 · Riunione intrattenimento" che porta al verbale. Pulsante "Vedi tutte le decisioni (N)" che espande in pagina. Con una ricerca attiva mostra `cercaDecisioni`; se nessuna decisione corrisponde il riquadro sparisce.
5. Elenco verbali (card): data grande a sinistra ("17 dic"), titolo, commissione (o "Tutto il comitato"), riga "3 decisioni · 2 punti aperti". Tutta la card è il link.
6. Stati: caricamento (scheletri come in agenda), errore con "Riprova", vuoto: "Ancora nessun verbale. Dopo una riunione scrivi qui cosa avete deciso." + (admin) "Nuovo verbale"; ricerca senza risultati: "Nessun verbale contiene «…»".

### 5.3 Dettaglio verbale
1. Indietro → Verbali.
2. Intestazione: titolo (Playfair come gli altri titoli), "Giovedì 17 dicembre 2026", commissione, **Presenti**: nomi delle persone + `altriPresenti`.
3. Se `appuntamentoId`: link "Riunione in agenda".
4. **Decisioni** (sezione in evidenza, elenco puntato, testo 17px). Vuota: la sezione non si mostra.
5. **Punti aperti** (elenco). Vuota: non si mostra.
6. **Task nate da questa riunione**: riusa `components/task-riga.tsx` (titolo, stato, responsabile, scadenza). In alto "N task · M fatte". (Admin) pulsante "Nuovo task da questo verbale" → `task/nuovo?verbale={id}`: il form task salva `verbaleId` (solo se l'utente è admin; altrimenti il parametro si ignora). Vuota: "Nessuna task collegata."
7. **Minuta**: il testo in `whitespace-pre-wrap break-words`, con una sola resa leggera, senza librerie: le righe che iniziano con `* ` o `- ` diventano elenco puntato, le righe vuote separano i paragrafi. Testo vuoto: la sezione non si mostra.
8. (Admin) azioni in fondo: **Modifica**, **Condividi nel gruppo** (apre `wa.me/?text=…` senza numero, come il promemoria dell'agenda), **Elimina verbale** (dialog di conferma: "Il verbale sparisce dall'elenco. Le task collegate restano." → `eliminato: true` → torna all'elenco).
9. Verbale eliminato o inesistente: "Questo verbale non c'è più" + link all'elenco.

### 5.4 Form nuovo / modifica (solo admin)
Una colonna, React Hook Form + `verbaleFormSchema`, campi nell'ordine:
- **Titolo** (precompilato da `?appuntamento`: titolo dell'appuntamento).
- **Giorno** (default oggi; da `?appuntamento`: giorno dell'appuntamento).
- **Commissione** (select, "Tutto il comitato" = ""; da appuntamento: la sua).
- **Presenti** (checkbox delle persone attive della festa; da appuntamento: i partecipanti, o nessuno se l'appuntamento è "tutti") + **Altri presenti** (testo libero, "Chi non è nel gestionale").
- **Decisioni**: elenco di righe di testo con "Aggiungi una decisione" e cestino per riga (pulsanti 48px).
- **Punti aperti**: uguale.
- **Minuta** (textarea alta, "Incolla qui il resoconto della riunione"), contatore caratteri solo sopra 18.000.
- **Riunione in agenda** (select degli appuntamenti degli ultimi 60 giorni + "Nessuna"; precompilato da `?appuntamento`).
- Salva → dettaglio. Errori sotto i campi, errore delle regole in un box: "Non hai il permesso di scrivere verbali in questa festa."

Accessibilità: label vere, focus visibile, contrasto AA (lo controlla `controlla()` di `tests/e2e/helpers.ts`).

## 6. Tool MCP — nuovo file `lib/mcp/tools/verbali.ts`

Scritti con `defineTool`, registrati in `registry.ts` (`ALL_TOOLS = [...feste, ...tasks, ...spese, ...sito, ...agenda, ...verbali]`). Solo `sessione.db` e funzioni di `lib/scritture`, `lib/permissions`, `lib/verbali`, `lib/whatsapp`. **Niente Admin SDK** (lo verifica già `contesto.test.ts`).

Link: aggiungi in `contesto.ts` `linkVerbale(c, id)` = `${c.base}/verbali/${id}`.

### 6.1 `list_verbali` (lettura)
- Descrizione: "List the meeting minutes (verbali) of a festival, newest first, at most 50: title, day, committee, number of decisions and open points, link. Optional filters: commissione (id or name), cerca (text search in title, minutes, decisions and open points). Also returns the latest decisions across all minutes."
- Input: `{ festa?, commissione?, cerca? }`.
- Output: `{ totale, verbali: [{ id, titolo, giorno, giornoInParole, commissione, decisioni: n, puntiAperti: n, link }], decisioniRecenti: [{ testo, giorno, verbale, link }] (max 10, filtrate da cerca) }`.

### 6.2 `get_verbale` (lettura)
- Input: `{ festa?, verbaleId }`.
- Output: tutto il verbale (`titolo, giorno, commissione, presenti (nomi), altriPresenti, testo, decisioni[], puntiAperti[]`), `appuntamento` (titolo, quando, link) se c'è, `tasks` collegate (`id, titolo, commissione, stato, statoInParole, responsabile, scadenza, link`), `link`.
- Eliminato o inesistente: `ToolError("NON_TROVATO: verbale inesistente o eliminato.")`.

### 6.3 `save_verbale` (scrittura)
- Descrizione: "Create a meeting minutes record (verbale), or update one when verbaleId is given (omitted fields stay as they are). In the same call it can create new tasks born from the meeting (nuoveTasks, same fields as create_tasks) and link existing tasks (collegaTasks: task ids). Each task item is handled on its own and reported as created, linked or error. Only admins of the festival. Before calling, show the user the proposed title, decisions, open points and the task list, and ask for confirmation. Returns links and a WhatsApp proposal to share the decisions in the group (never sent automatically)."
- Input:
  ```ts
  {
    festa?: string,
    verbaleId?: string,
    titolo?: string,               // obbligatorio in creazione
    giorno?: "YYYY-MM-DD",         // obbligatorio in creazione
    commissione?: string | null,   // id o nome; null = tutto il comitato
    presenti?: string[],           // nomi o uid delle persone; i nomi non trovati finiscono in altriPresenti
    altriPresenti?: string | null,
    testo?: string,                // minuta, max 20000 (accetta il riferimento a file sha256: del connettore)
    decisioni?: string[],          // max 50, ognuna max 500
    puntiAperti?: string[],        // max 50
    appuntamentoId?: string | null,
    nuoveTasks?: NuovoTaskInput[], // max 20, stesso schema di create_tasks
    collegaTasks?: string[],       // max 30 id di task esistenti
  }
  ```
- Flusso:
  1. `risolviFesta`; se `!puoGestireVerbali(c.io, c.festa)` → `nonPermesso("solo gli admin della festa possono scrivere verbali.")`.
  2. Valida (Zod + coerenza §3.1). Creazione senza titolo o giorno → `ToolError("DATI_MANCANTI: ...")`.
  3. Crea o aggiorna il verbale (le decisioni diventano `{ id, testo }`; in aggiornamento, se `decisioni` è passato, **sostituisce** l'elenco intero: dillo nella descrizione del parametro).
  4. `nuoveTasks`: riusa **la stessa logica di `create_tasks`** estraendola in una funzione condivisa in `lib/mcp/tools/tasks.ts` (es. `creaUnTask(c, sessione, t, { verbaleId })`), così permessi, richieste e proposte WhatsApp restano identici. Non duplicare il codice.
  5. `collegaTasks`: per ogni id, task inesistente/eliminato → errore per quella voce; task già collegato a un altro verbale → lo sposta e lo segnala ("spostato dal verbale del …"); altrimenti `collegaTaskAlVerbale`.
  6. Errori `permission-denied` per voce → `NON_PERMESSO` come in `create_tasks`.
- Output: `{ verbale: { id, link, creato: bool }, tasks: { create: n, collegate: n, errori: n, esiti: [...] }, whatsapp: { condividi: "https://wa.me/?text=..." } }`.

### 6.4 Profili e documentazione
- `TOOL_PROFILO_TASK` in `lib/mcp/profili.ts`: aggiungi `"list_verbali", "get_verbale", "save_verbale"` con commento `// Verbali (decisione di Alessio, 17/12/2026).` → profilo `task` = 17 tool, `completo` = 28.
- Aggiorna i numeri in `tests/unit/mcp/profili.test.ts` (25 → 28, 14 → 17) e l'elenco dei tool in `CLAUDE.md`, `docs/specs/mcp-profili.md`, `docs/specs/mcp-technical.md`, `docs/specs/mcp-guida-collegamento.md` e nella pagina "Collegamenti a Claude" / `components/claude-guida.tsx` se elencano i tool.
- Nelle istruzioni del server MCP (dove stanno le "instructions" in `lib/mcp/server.ts`) aggiungi una frase: "When the user pastes meeting minutes, prefer save_verbale over create_tasks: it saves the minutes and creates or links the tasks in one call."

## 7. Test (Definition of done del repo)

- `tests/rules/verbali.test.ts`: tutta la matrice del §2. `tests/rules/tasks.test.ts`: casi `verbaleId` del §3.4.
- Parità `puoGestireVerbali` nel test di parità esistente.
- `tests/unit/verbali.test.ts`: funzioni del §4 + `verbaleCondiviso` (con e senza decisioni, più di 10 decisioni).
- `tests/unit/mcp/`: schema dei 3 tool, conteggio profili.
- `tests/mcp/tools.test.ts` (emulatori):
  - admin: `save_verbale` con 2 `nuoveTasks` e 1 `collegaTasks` → verbale creato, 2 task con `verbaleId`, 1 collegato; `get_verbale` le restituisce tutte e 3;
  - aggiornamento con `verbaleId` cambia solo i campi passati;
  - membro non admin → `NON_PERMESSO`; admin in festa archiviata → `NON_PERMESSO`;
  - `list_verbali` con `cerca` trova una decisione, non trova verbali eliminati.
- `tests/e2e/verbali.spec.ts` a 375px con `controlla()`:
  - admin: da un appuntamento passato "Scrivi il verbale" → form precompilato → salva con 2 decisioni → dettaglio → "Nuovo task da questo verbale" → il task mostra "Nato dal verbale…" → l'elenco mostra la decisione nel riquadro → la ricerca la trova;
  - membro: vede elenco e dettaglio, non vede Nuovo/Modifica/Condividi/Elimina;
  - stati vuoti in `accessibilita.spec.ts`.
- `pnpm check`, `pnpm test:rules`, `pnpm test:mcp`, `pnpm test:e2e` verdi.

## 8. Ordine di lavoro (milestone V1, commit per passo)

1. Schemi (`verbale.ts`, `verbaleId` sul task) + `lib/verbali.ts` + unit test.
2. Regole (verbali + task) + test regole + parità.
3. `lib/scritture/verbali.ts`, `lib/data/verbali.ts`, `NuovoTask.verbaleId`.
4. UI: elenco, dettaglio, form, voce in Altro.
5. Collegamenti: agenda → verbale, task → verbale, "Nuovo task da questo verbale".
6. Tool MCP (con estrazione della logica condivisa di `create_tasks`) + profili + test MCP + documentazione.
7. e2e, poi aggiorna `docs/STATO.md` (sezione "Verbali (V1)") e `CLAUDE.md`.

**Deploy** (regola del repo): prima `firestore:rules` (e indici se servono) con `--project prod`, poi push su `main`. Lo fa Alessio da VS Code se la sessione non ha i permessi; scrivilo chiaro in `STATO.md`.

## 9. Dopo il deploy (lo fa Claude via MCP con Alessio)

Recuperare il verbale della **riunione della commissione Intrattenimento del 17/12/2026** (festa `festa-di-luglio-2027`): `save_verbale` con la minuta di Alessio, le decisioni ("Festa sabato 3 luglio 2027", "Priorità 1: bandi e finanziamenti, festa presentata come riqualificazione del territorio e rilancio del borgo", "Priorità 2: sponsor, anche per i premi dei giochi e il concerto", "Concerto serale: si tiene la visione e si ridimensiona in base agli sponsor"), i punti aperti (fondi, parcheggi, permessi, piano di sicurezza, corrente elettrica, karaoke) e `collegaTasks` con le 10 task create quella sera più trekking, lancio della scopa, finanziamenti e lista sponsor.
