# Spec: Calendario interno (Agenda) + tool MCP

> Destinazione nel repo: `docs/specs/calendario-interno.md`. Decisione di Alessio del 10/12/2026.
> Esecutore: Claude Sonnet in Claude Code, nel repo `aleberna95/colleiano-sito`.
> Prima di toccare codice leggi `CLAUDE.md`, `docs/STATO.md`, `docs/SPEC.md` (sez. 4, 6, 9, 11) e `docs/specs/mcp-technical.md`, `docs/specs/mcp-profili.md`.

---

## 0. Obiettivo in una frase

Un'**Agenda** interna del comitato, bellissima e chiarissima sul telefono: apri il gestionale e sai subito che **domani alle 09:00 c'è la riunione**. L'admin, con un tocco, **manda il promemoria al gruppo WhatsApp** (si apre WhatsApp col testo pronto, lui sceglie il gruppo). Claude, via MCP, legge e gestisce gli appuntamenti.

## 1. Perimetro (cosa SÌ, cosa NO)

**Sì**
- Nuova collezione `feste/{f}/appuntamenti/{id}` (interna, **mai pubblica**).
- Nuova voce **Agenda** nella barra in basso (diventa a 5 voci).
- Pagina Agenda: card "Prossimo", striscia dei giorni, vista mese a richiesta, elenco per giorno. Le **scadenze dei task** compaiono nell'agenda (in sola lettura, collegate al task).
- Pagina dettaglio appuntamento con **"Manda promemoria nel gruppo"** (solo admin), **"Salva nel mio calendario"** (file `.ics` generato nel browser, per tutti), "Apri in Maps", "Entra nella call".
- Form nuovo/modifica (solo admin), **Annulla appuntamento** (niente cancellazione), **"Ripeti la settimana dopo"** (duplica +7 giorni).
- Card **"Prossimi appuntamenti"** in cima a "Le mie cose".
- 2 tool MCP nuovi (`list_appuntamenti`, `upsert_appuntamento`) + `get_festa_overview` arricchito.
- Regole Firestore + test, parità in `lib/permissions.ts`, unit test, e2e a 375px.

**No (non farli, regola SPEC 0.1)**
- Niente ricorrenze automatiche, niente inviti/RSVP, niente notifiche push o email, niente invio automatico WhatsApp.
- Niente feed ICS sincronizzato/abbonamento (solo il file del singolo appuntamento).
- Niente cancellazione di appuntamenti (né in app né via MCP): si **annullano**.
- Niente integrazione con Google Calendar.
- Il **programma pubblico** (`feste/{f}/programma`) non si tocca e non si mescola: è un'altra cosa.

## 2. Permessi (decisione)

| Azione | Chi |
|---|---|
| Vedere agenda e appuntamenti | ogni membro attivo della festa + superadmin |
| Creare, modificare, annullare, ripetere | **admin della festa** (e superadmin), festa non archiviata (superadmin anche se archiviata, come altrove: usa `scrivibile`) |
| "Manda promemoria nel gruppo" | admin (il pulsante si vede solo a loro) |
| "Salva nel mio calendario", Maps, call | tutti |

**Principio (come nel resto del repo): le regole di Firestore sono la fonte di verità.** UI e server MCP controllano prima con `lib/permissions.ts` solo per mostrare i pulsanti giusti e dare messaggi chiari; se il controllo lato client sbaglia, le regole rifiutano comunque. Mai un permesso deciso solo nella UI.

Matrice completa (ogni riga ha un test, vedi §3.3, §7.5, §8):

| | Anonimo / non membro | Membro disattivato | Membro / referente | Admin della festa | Admin, festa archiviata | Superadmin |
|---|---|---|---|---|---|---|
| Legge appuntamenti | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Crea / modifica / annulla / ripristina / ripete | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ (anche archiviata) |
| Cancella | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Vede "Nuovo", "Modifica", promemoria, "Annulla" | – | – | no | sì | no | sì |
| `list_appuntamenti` (MCP) | – | `ACCESSO_REVOCATO` | solo se ha accesso a Claude (eccezione esplicita) | ✅ | ✅ | ✅ |
| `upsert_appuntamento` (MCP) | – | – | `NON_PERMESSO` | ✅ | `NON_PERMESSO` | ✅ |
| `promemoriaWhatsapp` nelle risposte MCP | – | – | `null` | link | `null` | link |

Attenzione al caso **admin in una festa, membro in un'altra**: il permesso si calcola **sempre sulla festa dell'appuntamento** (`c.io` di `risolviFesta`), mai "è admin da qualche parte". Il profilo MCP `task` dice solo *quali tool* vede la persona, non *cosa può fare*: ogni chiamata ricontrolla il ruolo nella festa.

In `lib/permissions.ts` aggiungi (sezione nuova `// ---- Agenda ----`):

```ts
/** Appuntamenti interni (agenda): li gestiscono gli admin della festa. */
export const puoGestireAppuntamenti = (io: Io, festa: Pick<Festa, "stato">) => scrivibile(io, festa) && isAdmin(io);
```

## 3. Modello dati

### 3.1 Schema Zod — nuovo file `lib/schemas/appuntamento.ts`

Ricorda: **niente alias `@/` dentro `lib/schemas/`** (li importa anche `functions/`). Esportalo da `lib/schemas/index.ts`.

```ts
import { z } from "zod";
import { auditSchema, timestampSchema, uidSchema } from "./common";

export const tipoAppuntamentoSchema = z.enum(["riunione", "call", "sopralluogo", "incontro", "scadenza", "altro"]);
export type TipoAppuntamento = z.infer<typeof tipoAppuntamentoSchema>;

// feste/{f}/appuntamenti/{id} — interno, mai pubblico.
export const appuntamentoSchema = auditSchema.extend({
  titolo: z.string().trim().min(1).max(120),
  tipo: tipoAppuntamentoSchema,
  inizio: timestampSchema,
  fine: timestampSchema.optional(),          // >= inizio; assente = durata non indicata
  tuttoIlGiorno: z.boolean(),                // true: si mostra senza orario (inizio = mezzogiorno UTC del giorno, come dataDaInput)
  luogo: z.string().trim().max(200).optional(),
  linkCall: z.url({ protocol: /^https$/ }).max(1000).optional(),
  commissioneId: z.string().min(1).optional(), // assente = tutto il comitato
  partecipantiUids: z.array(uidSchema).max(40), // [] = tutti
  taskId: z.string().min(1).optional(),
  note: z.string().trim().max(2000).optional(),
  annullato: z.boolean(),
});
export type Appuntamento = z.infer<typeof appuntamentoSchema>;

/** Form "Nuovo appuntamento" (scrittura diretta su Firestore, protetta dalle regole). */
export const appuntamentoFormSchema = z.object({
  titolo: z.string().trim().min(1, "Scrivi di cosa si tratta").max(120),
  tipo: tipoAppuntamentoSchema,
  giorno: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Scegli il giorno"),
  tuttoIlGiorno: z.boolean(),
  oraInizio: z.string(),   // "HH:mm" o "" se tuttoIlGiorno
  oraFine: z.string(),     // "HH:mm" o ""
  luogo: z.string().trim().max(200),
  linkCall: z.union([z.url({ protocol: /^https$/, error: "L'indirizzo deve iniziare con https://" }), z.literal("")]),
  commissioneId: z.string(), // "" = tutto il comitato
  partecipantiUids: z.array(z.string()),
  taskId: z.string(),        // "" = nessuno
  note: z.string().trim().max(2000),
}).refine((v) => v.tuttoIlGiorno || /^\d{2}:\d{2}$/.test(v.oraInizio), { path: ["oraInizio"], message: "Scegli l'ora" });
export type AppuntamentoForm = z.infer<typeof appuntamentoFormSchema>;

export const NOMI_TIPO_APPUNTAMENTO: Record<TipoAppuntamento, string> = {
  riunione: "Riunione", call: "Call", sopralluogo: "Sopralluogo", incontro: "Incontro", scadenza: "Scadenza", altro: "Altro",
};
```

Conversione orari: **riusa `orariDaInput(giorno, inizio, fine)` di `lib/programma.ts`** (ora italiana, fine prima dell'inizio = dopo mezzanotte). Per `tuttoIlGiorno` usa `dataDaInput(giorno)` di `lib/format.ts` e nessuna `fine`.

### 3.2 Regole Firestore (`firestore.rules`, dentro `match /feste/{f}`, dopo gli avvisi)

```
      // ---- Agenda interna (docs/specs/calendario-interno.md): mai pubblica ----
      function appuntamentoValido(d) {
        return d.keys().hasOnly(["titolo", "tipo", "inizio", "fine", "tuttoIlGiorno", "luogo", "linkCall", "commissioneId",
               "partecipantiUids", "taskId", "note", "annullato", "createdAt", "createdBy", "updatedAt", "updatedBy"])
          && d.keys().hasAll(["titolo", "tipo", "inizio", "tuttoIlGiorno", "partecipantiUids", "annullato"])
          && d.titolo is string && d.titolo.size() >= 1 && d.titolo.size() <= 120
          && d.tipo in ["riunione", "call", "sopralluogo", "incontro", "scadenza", "altro"]
          && d.inizio is timestamp
          && (!("fine" in d) || (d.fine is timestamp && d.fine >= d.inizio))
          && d.tuttoIlGiorno is bool
          && optString(d, "luogo", 200)
          && (!("linkCall" in d) || (d.linkCall is string && d.linkCall.size() <= 1000 && d.linkCall.matches("https://.+")))
          && (!("commissioneId" in d) || (d.commissioneId is string && commissioneEsiste(d.commissioneId)))
          && d.partecipantiUids is list && d.partecipantiUids.size() <= 40
          && (!("taskId" in d) || (d.taskId is string && d.taskId.size() <= 100
            && exists(/databases/$(database)/documents/feste/$(f)/tasks/$(d.taskId))))
          && optString(d, "note", 2000)
          && d.annullato is bool;
      }
      match /appuntamenti/{id} {
        allow read: if isMembro(f) || isSuperadmin();
        allow create: if isAdmin(f) && scrivibile(f) && auditCreate() && appuntamentoValido(request.resource.data);
        allow update: if isAdmin(f) && scrivibile(f) && auditUpdate() && appuntamentoValido(request.resource.data)
          && !request.resource.data.diff(resource.data).affectedKeys().hasAny(["createdAt", "createdBy"]);
        allow delete: if false;
      }
```

Note:
- `linkCall` solo **https** (non http): è un link che i membri aprono dal telefono. Allinea anche lo Zod (`protocol: /^https$/`) e il form ("L'indirizzo deve iniziare con https://").
- `partecipantiUids`: le regole controllano solo la lunghezza (non si può iterare una lista). Il controllo che **ogni uid sia un membro attivo della festa** lo fanno il form (mostra solo i membri attivi) e il tool MCP (`c.persona(...)` + `attivo`), e c'è un test per entrambi. In lettura, un uid che non è più membro attivo si mostra come "Ex membro" e non conta per `mio`.
- `commissioneEsiste`, `urlOpt`, `optString`, `auditCreate`, `auditUpdate`, `scrivibile`, `isAdmin`, `isMembro` esistono già: **controlla che siano nello scope** in cui incolli il blocco (`commissioneEsiste` è definita dentro `match /feste/{f}` nella sezione task: se il blocco va dopo, è visibile; se non lo è, spostalo).
- **Nessuna** lettura pubblica (niente `pubblica()`), a differenza di programma/avvisi.
- Nessun indice nuovo: l'app legge tutta la collezione della festa e filtra sul telefono (sono pochi, SPEC 1.3), come i task.

### 3.3 Test delle regole — nuovo `tests/rules/appuntamenti.test.ts`

Segui lo stile di `tests/rules/sito.test.ts` / `tasks.test.ts` (setup in `tests/rules/setup.ts`). Casi minimi:
1. Membro attivo legge ✅; non membro legge ❌; anonimo legge ❌; membro **disattivato** legge ❌; superadmin legge ✅.
2. Admin crea appuntamento valido ✅; membro (anche referente) crea ❌.
3. Admin crea con chiave sconosciuta ❌; con `fine < inizio` ❌; `tipo` non valido ❌; `linkCall` non http(s) ❌; `commissioneId` inesistente ❌; titolo vuoto o > 120 ❌; `partecipantiUids` > 40 ❌.
4. Audit: `createdBy` diverso dall'utente ❌; `updatedAt` non `request.time` ❌.
5. Update da admin ✅; update che cambia `createdAt`/`createdBy` ❌.
6. Annullare (`annullato: true`) da admin ✅, da membro ❌.
7. Delete: admin ❌, superadmin ❌.
8. Festa archiviata: admin crea/modifica ❌; superadmin ✅.
9. `linkCall` `http://…` ❌, `https://…` ✅; `taskId` di un task che non esiste ❌; `taskId` di un task di **un'altra festa** ❌.
10. **Isolamento tra feste**: admin della festa A crea/modifica/legge appuntamenti della festa B (dove è solo membro) → crea/modifica ❌, legge ✅; dove non è membro → anche lettura ❌.
11. Admin **disattivato** (membro con `attivo: false` e `ruoloFesta: "admin"`) crea ❌.
12. Anonimo non legge gli appuntamenti **anche se la festa è in evidenza o nell'archivio pubblico** (non ereditano `pubblica()` come programma e avvisi).
13. **Parità** con `puoGestireAppuntamenti` (aggiungi il caso dove c'è il test di parità esistente, es. `tests/rules/permissions*.test.ts` o dove sono `puoModificareProgramma` & co.: cerca con `grep -rn "puoModificareProgramma" tests`).

## 4. Scritture e letture condivise (app + MCP)

### 4.1 `lib/scritture/appuntamenti.ts` (nuovo, senza `"use client"`, come `lib/scritture/tasks.ts`)

```ts
export type NuovoAppuntamento = {
  titolo: string; tipo: TipoAppuntamento; inizio: Date; fine?: Date; tuttoIlGiorno: boolean;
  luogo?: string; linkCall?: string; commissioneId?: string; partecipantiUids: string[]; taskId?: string; note?: string;
};
export async function creaAppuntamento(db, festaId, uid, a: NuovoAppuntamento): Promise<string>
// addDoc su feste/{festaId}/appuntamenti con annullato:false, campi opzionali solo se valorizzati, audit con serverTimestamp().

export type ModificheAppuntamento = { [K in keyof Appuntamento]?: Appuntamento[K] | FieldValue | null };
export function aggiornaAppuntamento(db, festaId, id, uid, modifiche: ModificheAppuntamento)
// come aggiornaTask: undefined → deleteField(); aggiunge updatedAt/updatedBy.

export function annullaAppuntamento(db, festaId, id, uid) // = aggiornaAppuntamento(..., { annullato: true })
export function ripristinaAppuntamento(db, festaId, id, uid) // { annullato: false }

export async function ripetiSettimanaDopo(db, festaId, uid, a: Appuntamento): Promise<string>
// crea una copia con inizio/fine +7 giorni (in ora italiana: usa addWeeks su TZDate Europe/Rome per non sbagliare col cambio ora), annullato:false.
```

### 4.2 `lib/letture.ts`

```ts
export async function leggiAppuntamenti(db: Firestore, festaId: string): Promise<ConId<Appuntamento>[]>
export async function leggiAppuntamento(db, festaId, id): Promise<ConId<Appuntamento> | null>
```
Stesso stile di `leggiProgramma`.

### 4.3 `lib/data/appuntamenti.ts` (client, `"use client"`)

```ts
export function useAppuntamenti(festaId: string) // useLista<Appuntamento>(["feste", festaId, "appuntamenti"]), ordinati per inizio
export function useAppuntamento(festaId: string, id: string)
export * from "@/lib/scritture/appuntamenti" (o wrapper col db del browser, come fa lib/data/tasks.ts)
```

### 4.4 `lib/agenda.ts` (nuovo, **funzioni pure**, con test `tests/unit/agenda.test.ts`)

Tutto in ora italiana (`FUSO`, `TZDate`, date-fns `it`). Riusa `lib/format.ts`.

```ts
export type VoceAgenda =
  | { tipo: "appuntamento"; id: string; inizio: Date; fine?: Date; tuttoIlGiorno: boolean; titolo: string;
      tipoAppuntamento: TipoAppuntamento; luogo?: string; commissioneId?: string; annullato: boolean; mio: boolean }
  | { tipo: "scadenza"; id: string /* taskId */; giorno: Date; titolo: string; commissioneId: string; mio: boolean };

/** Unisce appuntamenti e scadenze dei task aperti (STATI_APERTI) in un'unica lista ordinata. */
export function vociAgenda(app: ConId<Appuntamento>[], tasks: TaskConId[], uid: string, opz: { scadenze: boolean; annullati: boolean }): VoceAgenda[]
// mio = partecipantiUids vuoto OPPURE contiene uid OPPURE (per le scadenze) responsabileUid === uid.
// Scadenze: solo task in STATI_APERTI con scadenza; ordinate a fine giornata (dopo gli appuntamenti con orario di quel giorno).
// tuttoIlGiorno: prima degli appuntamenti con orario.

/** Raggruppa per giorno di calendario italiano: [{ giorno: "2026-12-11", etichetta: "Domani", voci }] */
export function perGiornoAgenda(voci: VoceAgenda[], ora: Date): { giorno: string; etichetta: string; voci: VoceAgenda[] }[]
// etichetta: "Oggi", "Domani", "Ieri", altrimenti "ven 18 dic" (formatGiorno con iniziale maiuscola).

/** Il prossimo appuntamento non annullato che non è ancora finito (in corso compreso). */
export function prossimo(app: ConId<Appuntamento>[], ora: Date): ConId<Appuntamento> | undefined
// "finito" = fine passata; senza fine = inizio + 1 ora; tuttoIlGiorno = fine del giorno italiano.

/** "Adesso", "Tra 25 minuti", "Tra 2 ore", "Oggi alle 18:30", "Domani alle 09:00", "Giovedì alle 21:00" (entro 6 giorni), "Ven 18 dic alle 21:00". */
export function quandoInParole(a: Pick<Appuntamento, "inizio" | "fine" | "tuttoIlGiorno">, ora: Date): string
// tuttoIlGiorno: "Oggi", "Domani", "Giovedì", "Ven 18 dic" (senza orario). In corso: "Adesso".

/** Giorni da mostrare nella striscia: 14 giorni da lunedì della settimana corrente; con conteggio voci per pallini. */
export function giorniStriscia(voci: VoceAgenda[], ora: Date, settimane = 2): { giorno: string; numero: string; nome: string; quante: number; oggi: boolean }[]

/** Griglia del mese (settimane da lunedì) con conteggio voci per giorno. */
export function grigliaMese(voci: VoceAgenda[], anno: number, mese0: number): { giorno: string; delMese: boolean; quante: number; oggi: boolean }[][]

/** File iCalendar di UN appuntamento (RFC 5545): VCALENDAR + VEVENT con UID `${id}@colleiano.it`,
 *  DTSTART/DTEND in UTC (Z) oppure DTSTART;VALUE=DATE per tuttoIlGiorno (DTEND = giorno dopo), SUMMARY, LOCATION,
 *  DESCRIPTION (note + linkCall + link al gestionale), URL, CRLF, escape di , ; \ e newline, righe piegate a 75 ottetti. */
export function fileIcs(a: ConId<Appuntamento>, link: string, adesso: Date): string
```

Test unitari minimi (`tests/unit/agenda.test.ts`): `quandoInParole` (adesso, tra minuti, oggi, domani, giorno settimana, data lontana, tutto il giorno), passaggio **ora legale/solare** (es. 29/03/2027 e 25/10/2026) in `ripetiSettimanaDopo` e `giorniStriscia`, `prossimo` (salta annullati e finiti, prende quello in corso), `vociAgenda` (filtra task chiusi, `mio`), `fileIcs` (escape, tuttoIlGiorno, CRLF).

## 5. WhatsApp — `lib/whatsapp.ts`

Aggiungi in `testi` (tutti i testi stanno qui, SPEC 6.6). Nessuna emoji, come il resto del file.

```ts
  promemoriaAppuntamento: (p: { titolo: string; quando: string; luogo?: string; linkCall?: string; note?: string; link: string }) =>
    `Promemoria: ${p.titolo}\n` +
    `${p.quando}` +
    (p.luogo ? `\nDove: ${p.luogo}` : "") +
    (p.linkCall ? `\nCall: ${p.linkCall}` : "") +
    (p.note ? `\n\n${p.note}` : "") +
    `\n\nDettagli: ${p.link}`,

  appuntamentoAnnullato: (p: { titolo: string; quando: string }) =>
    `Annullato: ${p.titolo} (${p.quando}).`,

  appuntamentoSpostato: (p: { titolo: string; quando: string; luogo?: string; link: string }) =>
    `Cambio di programma: ${p.titolo}\nOra è ${p.quando.charAt(0).toLowerCase() + p.quando.slice(1)}` +
    (p.luogo ? `\nDove: ${p.luogo}` : "") + `\n\nDettagli: ${p.link}`,
```

`quando` qui è una versione **completa e assoluta** (il messaggio si legge anche dopo): scrivi un helper `quandoPerMessaggio(a)` in `lib/agenda.ts` → `"Domani, giovedì 11 dicembre, alle 09:00"` / `"Oggi, mercoledì 10 dicembre, alle 21:00"` / `"Venerdì 18 dicembre alle 21:00"` / per tuttoIlGiorno senza orario. Se c'è `fine`: `"alle 09:00 (fino alle 10:30)"`.

Il pulsante usa il componente esistente `BottoneWhatsApp` di `components/comuni.tsx` **senza `telefono`**: genera `https://wa.me/?text=...` e WhatsApp fa scegliere a chi mandarlo (il gruppo). Etichetta: **"Manda promemoria nel gruppo"**.

## 6. Interfaccia (la parte che deve essere "super good" su mobile)

**Riferimento visivo approvato da Alessio (10/12/2026)**: mockup "Agenda Colleiano Hub" (https://claude.ai/artifact/GDJDJvbAj9ztxXcfZ7GDEz), schermate Agenda, Dettaglio e Le mie cose. Segui quello per gerarchia, colori e proporzioni; le misure qui sotto vincono in caso di dubbio.

Regole di casa (SPEC 9 / CLAUDE.md 7-8): mobile first, testo base 17px, tocchi ≥ 48px con testo e icona, contrasto AA, una cosa principale per schermata, stati vuoti che spiegano cosa fare, palette `colleiano-*` di `app/globals.css`, titoli col font heading. Prova tutto a **375px**. Icone lucide.

### 6.1 Navigazione — `app/gestione/(protetta)/f/[festaSlug]/layout.tsx`

- `VOCI` passa a 5: **Le mie cose · Task · Agenda · Spese · Altro**. Icona Agenda: `CalendarDays`.
- Griglia: `grid-cols-5` (togli il `1.25fr` della prima colonna). Etichetta "Le mie cose" deve stare su due righe senza tagliare: verifica a 375px (larghezza voce = 75px). Se non sta, riduci a `text-[0.85rem]` **solo** le etichette della barra.
- Su "Agenda" mostra un **pallino** (badge 8px `bg-colleiano-rust`) se c'è un appuntamento non annullato **oggi o domani** che mi riguarda (`mio`). Niente numero.
- Aggiorna SPEC 6.1 (vedi §10).

### 6.2 Pagina Agenda — `app/gestione/(protetta)/f/[festaSlug]/agenda/page.tsx`

Struttura dall'alto (una colonna, `max-w` come le altre pagine):

1. **Titolo** "Agenda" (`TitoloPagina`) + a destra, solo admin, pulsante primario **"Nuovo"** (`Plus`) → `/agenda/nuovo`.

2. **Card "Prossimo"** (la cosa principale della schermata). Se `prossimo()` esiste:
   - sfondo `bg-colleiano-forest` testo bianco, angoli `rounded-2xl`, padding generoso, leggera ombra;
   - riga piccola maiuscoletta: icona del tipo + nome tipo ("RIUNIONE");
   - **`quandoInParole` grande** (`text-3xl font-heading`): "Domani alle 09:00";
   - titolo (`text-xl`), poi luogo con `MapPin` e commissione come chip colorato (`COLORI_COMMISSIONE`, su sfondo scuro usa la variante chiara già esistente);
   - se in corso: badge "Adesso" che pulsa (`animate-pulse`, rispetta `prefers-reduced-motion`);
   - tutta la card è un link al dettaglio; sotto, per l'admin, il **pulsante WhatsApp "Manda promemoria nel gruppo"** direttamente nella card (pieno, bianco su verde WhatsApp `#1f7a4d` come `BottoneWhatsApp`), così il caso d'uso "riunione domani" è a **un tocco**.
   - Se non c'è nulla: card chiara "Nessun appuntamento in arrivo." + (admin) "Aggiungi il primo" / (membro) "Quando un admin fissa una riunione la trovi qui."

3. **Striscia dei giorni** (2 settimane, scroll orizzontale con `snap-x`, si apre centrata su oggi):
   - ogni giorno è una pillola 56×72px: nome breve ("gio"), numero grande, sotto **pallini** (max 3) per le voci di quel giorno (pallino pieno = appuntamento, cerchietto vuoto = scadenza task);
   - oggi: bordo `colleiano-rust`; giorno selezionato: sfondo `colleiano-forest` testo bianco;
   - tocco su un giorno = scorre l'elenco fino a quel giorno (non filtra: l'elenco resta continuo);
   - a destra della striscia, pulsante **"Mese"** (`CalendarRange`) che apre la vista mese.

4. **Vista mese** (pannello che si apre sotto la striscia, non una pagina nuova): griglia 7 colonne lun→dom, frecce ‹ › per cambiare mese (48px), giorni fuori mese attenuati, pallini come sopra, tocco su un giorno = chiude il pannello e scorre a quel giorno. Stato aperto/chiuso solo in memoria.

5. **Elenco per giorno** (`perGiornoAgenda`), da oggi in avanti (i giorni passati: link in fondo "Mostra quelli passati" che carica gli ultimi 30 giorni sopra):
   - intestazione di giorno sticky (`sticky top-0 bg-colleiano-surface/95 backdrop-blur`): "Oggi", "Domani", "Ven 18 dic";
   - **riga appuntamento**: colonna sinistra fissa 64px con l'ora grande (`text-xl tabular-nums`, sotto l'ora di fine piccola) oppure "Tutto il giorno"; a destra titolo, icona tipo + luogo, chip commissione; barretta verticale a sinistra col colore della commissione (grigio se tutto il comitato); se annullato: titolo barrato + etichetta "Annullato", opacità ridotta; se `mio` è falso: nessuna differenza visiva (tutti vedono tutto, `mio` serve solo al badge e alla home);
   - **riga scadenza task**: più leggera, icona `CheckSquare`, testo "Scadenza: {titolo task}", chip commissione, link alla pagina del task; urgenti con l'etichetta "Urgente" già usata nei task;
   - giorni senza voci **non** compaiono nell'elenco (compaiono solo nella striscia/mese).

6. **Filtri** (una riga di chip sopra l'elenco, toggle): "Solo i miei", "Scadenze dei task" (attivo di default), "Annullati" (spento di default). Stato in memoria (se vuoi ricordarlo, `localStorage` dentro try/catch).

Stati: caricamento (`Caricamento`), errore (`Avviso tipo="errore"` con "Riprova"), vuoto (vedi card). Tutto si aggiorna in tempo reale (onSnapshot via `useLista`).

### 6.3 Dettaglio — `agenda/[appuntamentoId]/page.tsx`

- Indietro all'agenda (link esistente in `comuni.tsx`).
- Testata come la card "Prossimo" (tipo, `quandoPerMessaggio` completo, titolo).
- Blocchi: Dove (con **"Apri in Maps"** → `https://www.google.com/maps/search/?api=1&query=` + luogo codificato), Call (pulsante **"Entra nella call"** se `linkCall`), Commissione, Partecipanti ("Tutto il comitato" oppure nomi), Task collegato (link), Note (testo con a capo).
- Azioni, in colonna, pulsanti pieni 48px+:
  1. (admin, non annullato, non finito) **"Manda promemoria nel gruppo"** — `BottoneWhatsApp` senza telefono, testo `promemoriaAppuntamento`.
  2. (tutti, non annullato) **"Salva nel mio calendario"** (`CalendarPlus`): crea `Blob` con `fileIcs`, tipo `text/calendar;charset=utf-8`, download `"{titolo-slug}.ics"`. Su iOS Safari il download di `.ics` apre "Aggiungi al calendario": va bene così.
  3. (admin) **"Modifica"** → `agenda/[id]/modifica`.
  4. (admin) **"Ripeti la settimana dopo"** → crea la copia e naviga al suo dettaglio con un messaggio "Creato per {data}".
  5. (admin) **"Annulla appuntamento"** con `ConfermaAzione` (due passi visibili, niente popup). Dopo l'annullamento mostra subito il `BottoneWhatsApp` con `appuntamentoAnnullato` ("Avvisa il gruppo che è annullato"). Se annullato: pulsante "Ripristina".
- Festa archiviata: nessuna azione di modifica (usa `puoGestireAppuntamenti`).

### 6.4 Form nuovo/modifica — `agenda/nuovo/page.tsx` e `agenda/[appuntamentoId]/modifica/page.tsx`

Un solo componente `components/appuntamento-form.tsx` (React Hook Form + `appuntamentoFormSchema`, stile di `task/nuovo`). Campi in ordine:
1. **Cosa** (titolo) — autofocus.
2. **Tipo** — chip grandi selezionabili in riga (Riunione · Call · Sopralluogo · Incontro · Scadenza · Altro) con icona; default "Riunione".
3. **Giorno** (`<input type="date">`, default domani se ora > 18:00, altrimenti oggi) + interruttore **"Tutto il giorno"**.
4. **Dalle / Alle** (`<input type="time">`, step 300), nascosti se tutto il giorno; "Alle" facoltativo.
5. **Dove** (testo, placeholder "Es. Circolo, piazza, a casa di Marco").
6. **Link della call** (solo se tipo = call o se compilato; placeholder "https://meet.google.com/...").
7. **Commissione** (`Selezione`): "Tutto il comitato" + le commissioni.
8. **Chi partecipa**: interruttore "Tutti" (default) / "Solo alcuni" → elenco di checkbox grandi con i membri attivi.
9. **Task collegato** (facoltativo): selezione tra i task aperti (filtrati per commissione se scelta).
10. **Note** (area di testo).
- Pulsante principale "Salva" (in fondo, largo). Dopo il salvataggio → dettaglio, dove c'è già il promemoria.
- In **modifica**: se cambiano giorno/ora/luogo di un appuntamento futuro, dopo il salvataggio mostra il `BottoneWhatsApp` con `appuntamentoSpostato` ("Avvisa il gruppo del cambio").
- Conversione: `orariDaInput` / `dataDaInput`; campi vuoti → assenti (non stringhe vuote) prima di scrivere.
- Collegamento dal task: nella pagina del task (`task/[taskId]/page.tsx`), per l'admin, aggiungi un link secondario **"Fissa un appuntamento"** → `agenda/nuovo?taskId=...&commissioneId=...` che precompila task e commissione. (Solo questo nel task, niente altro.)

### 6.5 Home "Le mie cose" — `app/gestione/(protetta)/f/[festaSlug]/page.tsx`

In **cima** (prima di "Da gestire"), sezione `h2` "In agenda":
- fino a **2** appuntamenti non annullati nei prossimi **7 giorni** che mi riguardano (`mio`), in versione compatta della card "Prossimo" (il primo in verde pieno se è oggi o domani, il secondo chiaro);
- per l'admin, sul primo, il pulsante "Manda promemoria nel gruppo";
- link "Vedi tutta l'agenda".
- Se non c'è nulla nei 7 giorni la sezione **non compare** (la home non deve allungarsi per niente).
- Aggiorna SPEC 6.2 (vedi §10).

## 7. Server MCP

Rispetta tutte le regole di `CLAUDE.md` › "Server MCP": `defineTool`, solo `sessione.db` + `lib/scritture` + `lib/letture` + `lib/permissions` + `lib/agenda` + `lib/whatsapp`; **niente Admin SDK** in `lib/mcp/tools/`; controllo permessi prima di scrivere con `nonPermesso(...)`; **nessun tool di cancellazione**; WhatsApp solo come link proposti. Nessun `confirm` necessario (non tocca soldi né sito pubblico).

Nuovo file `lib/mcp/tools/agenda.ts`, esporta `agenda = [listAppuntamenti, upsertAppuntamento]`, registralo in `tools/registry.ts` (`ALL_TOOLS = [...feste, ...tasks, ...spese, ...sito, ...agenda]`).

### 7.1 `list_appuntamenti` (lettura)

```ts
description:
  "List the internal agenda of a festival (committee meetings, calls, site visits, appointments; never public), sorted by start. " +
  "Default range: today to 30 days ahead. Use periodo for quick ranges or dal/al (YYYY-MM-DD, Europe/Rome). " +
  "includiScadenze adds the due dates of open tasks. Each item has quandoInParole, link and, for admins, a WhatsApp reminder link to share in the group.",
schema: z.object({
  festa: festaParam,
  periodo: z.enum(["oggi", "domani", "settimana", "mese"]).optional(), // settimana = oggi+6, mese = oggi+30
  dal: ymd.optional(),
  al: ymd.optional(),              // max 120 giorni tra dal e al, altrimenti ToolError INTERVALLO_TROPPO_LUNGO
  commissione: z.string().optional(),  // id o nome (c.commissione)
  persona: z.string().optional(),      // id o nome (c.persona): appuntamenti con lui tra i partecipanti o "tutti"
  soloMiei: z.boolean().optional(),
  includiScadenze: z.boolean().optional(),   // default false
  includiAnnullati: z.boolean().optional(),  // default false
}),
```
Output:
```ts
{
  dal, al, totale,
  voci: [
    { tipo: "appuntamento", id, titolo, tipoAppuntamento, inizio: "2026-12-11T09:00", fine: "…"|null, tuttoIlGiorno,
      quandoInParole, luogo|null, linkCall|null, commissione: nome|null, partecipanti: ["Tutti"] | [nomi], task: {id, titolo}|null,
      note|null, annullato, link, promemoriaWhatsapp: link|null /* solo se puoGestireAppuntamenti e non annullato */ },
    { tipo: "scadenzaTask", taskId, titolo, giorno: "2026-12-15", commissione, responsabile|null, urgente, link },
  ]
}
```
- Date in output in **ora italiana** `yyyy-MM-dd'T'HH:mm` (non ISO UTC), usando `TZDate`. Attenzione: `plain()` converte i Timestamp in ISO UTC: quindi **converti tu prima** di ritornare (ritorna stringhe, non Timestamp).
- Limite 200 voci, con `totale` e `mostrati` come `list_tasks`.
- `promemoriaWhatsapp` = `linkWhatsApp(testi.promemoriaAppuntamento(...))` **senza telefono** (non usare `proposta`, che richiede un membro). Link del dettaglio: `linkAssoluto(`/gestione/f/${slug}/agenda/${id}`)` (aggiungi `linkAppuntamento(c, id)` in `contesto.ts` accanto a `linkTask`).

### 7.2 `upsert_appuntamento` (scrittura)

```ts
description:
  "Create (no id) or change (with id) an internal agenda appointment. Only festival admins. " +
  "giorno YYYY-MM-DD and ora/oraFine HH:mm are Europe/Rome; omit ora for an all-day item. " +
  "annullato: true cancels it (nothing is ever deleted), false restores it. " +
  "Returns the link and WhatsApp proposals to share in the group (reminder, or change/cancellation notice); never sent automatically.",
schema: z.object({
  festa: festaParam,
  id: z.string().min(1).optional(),
  titolo: z.string().trim().min(1).max(120).optional(),       // obbligatorio in creazione
  tipo: tipoAppuntamentoSchema.optional(),                     // default "riunione" in creazione
  giorno: ymd.optional(),                                      // obbligatorio in creazione
  ora: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),     // null = tutto il giorno
  oraFine: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  luogo: z.string().trim().max(200).nullable().optional(),
  linkCall: z.url({ protocol: /^https$/ }).max(1000).nullable().optional(),
  commissione: z.string().nullable().optional(),               // id/nome; null = tutto il comitato
  partecipanti: z.array(z.string()).max(40).nullable().optional(), // id/nomi; null o [] = tutti
  taskId: z.string().nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  annullato: z.boolean().optional(),
}),
write: true,
```
Logica:
1. `risolviFesta`; `if (!puoGestireAppuntamenti(c.io, c.festa)) throw nonPermesso("solo gli admin della festa gestiscono l'agenda.")`.
2. Creazione: richiedi `titolo` e `giorno` (`ToolError("DATI_MANCANTI: ...")`). Modifica: `leggiAppuntamento`, `NON_TROVATO` se manca.
3. Valida giorno con `giornoValido`; calcola `inizio/fine` con `orariDaInput` (o `dataDaInput` se `ora` null/assente in creazione → tuttoIlGiorno). In modifica, se cambia solo `ora`, ricombina col giorno esistente (in ora italiana).
4. `commissione` → `c.commissione(...)`, `partecipanti` → `c.persona(...)` per ognuno, `taskId` → verifica che esista (`leggiTask`), altrimenti `NON_TROVATO`.
5. Scrivi con `creaAppuntamento` / `aggiornaAppuntamento`; per i `null` passa `undefined` (= `deleteField`).
6. Rileggi e ritorna `{ esito: "creato"|"modificato"|"annullato"|"ripristinato"|"nessuna_modifica", appuntamento: <voce come in list_appuntamenti>, whatsapp: [{ a: "Gruppo", link }] }`:
   - creato / ripristinato → `promemoriaAppuntamento`;
   - modificato con cambio di giorno/ora/luogo → `appuntamentoSpostato`;
   - annullato → `appuntamentoAnnullato`.

### 7.3 `get_festa_overview`

Aggiungi `prossimiAppuntamenti`: i primi 3 non annullati da adesso (stesso formato voce, senza `note`), e aggiorna la description: "...; the next 3 internal agenda appointments."

### 7.4 Profili — `lib/mcp/profili.ts`

Aggiungi `"list_appuntamenti", "upsert_appuntamento"` a `TOOL_PROFILO_TASK` (il profilo `task` è quello degli admin del comitato: devono poter fissare riunioni). Commento: `// Agenda (decisione di Alessio, 10/12/2026).`
Conteggi: profilo `completo` **25** tool, profilo `task` **14**.

### 7.5 Test MCP

- `tests/unit/mcp/profili.test.ts`: 23 → 25, 12 → 14, elenco esatto aggiornato.
- `tests/unit/mcp/flow.test.ts`: `toHaveLength(23)` → 25 (tutte le occorrenze; e i conteggi del profilo task se presenti).
- `tests/unit/mcp/tools.test.ts` (con `fake-admin.ts`): schema/description presenti, input non valido → `ok:false`.
- `tests/unit/mcp/contesto.test.ts`: deve continuare a passare (nessun import di Admin SDK in `tools/agenda.ts`).
- `tests/mcp/tools.test.ts` (emulatori), permessi: admin della festa A e semplice membro della festa B → `upsert_appuntamento` su B = `NON_PERMESSO` e nessun documento scritto; festa archiviata con admin = `NON_PERMESSO`, con superadmin = ok; `partecipanti` con il nome di una persona disattivata o di un'altra festa = `NON_TROVATO`; `taskId` inesistente = `NON_TROVATO`; `linkCall` http = input non valido; `list_appuntamenti` da membro non admin = `promemoriaWhatsapp: null` su ogni voce; nessuna risposta contiene numeri di telefono o email (assert su una regex di cifre ≥ 8 e `@`).
- `tests/mcp/tools.test.ts` (emulatori), flusso: admin crea → lista → modifica ora (whatsapp "spostato") → annulla → lista senza annullati / con annullati; membro non admin: `list` ok, `upsert` → `NON_PERMESSO`; `includiScadenze` mostra la scadenza di un task aperto e non di uno fatto; date in ora italiana (crea alle 09:00 del 11/12 e verifica `inizio: "…T09:00"`).
- Aggiorna `docs/specs/mcp-technical.md` (elenco tool) e `docs/specs/mcp-profili.md` (profilo task a 14) e la sezione MCP di `CLAUDE.md` (23 → 25, 12 → 14, elenco tool).

## 8. E2E — `tests/e2e/agenda.spec.ts` (Playwright, 375px, axe con `controlla()` di `helpers.ts`)

1. Admin: Agenda vuota → "Nuovo" → crea "Riunione di team" domani 09:00 al Circolo → torna, la card "Prossimo" dice "Domani alle 09:00" → il pulsante "Manda promemoria nel gruppo" ha `href` che inizia con `https://wa.me/?text=` e contiene "Promemoria%3A%20Riunione%20di%20team".
2. Membro: vede l'appuntamento, **non** vede "Nuovo", "Modifica", promemoria; vede "Salva nel mio calendario" (verifica che il download parta e il file inizi con `BEGIN:VCALENDAR`).
3. Home "Le mie cose" mostra "In agenda" con l'appuntamento; badge sulla voce Agenda presente.
4. Admin annulla → riga barrata con filtro "Annullati" attivo, sparisce dalla card "Prossimo".
5. Membro apre a mano `/agenda/nuovo` e `/agenda/{id}/modifica` → messaggio "Solo gli admin della festa possono gestire l'agenda" con link all'agenda (nessun form). Se un admin perde il ruolo mentre ha il form aperto, il salvataggio rifiutato dalle regole mostra "Non hai più il permesso di modificare l'agenda" (gestisci `permission-denied`, niente errore generico).
6. Festa archiviata: l'admin vede l'agenda in sola lettura, nessun pulsante di modifica né promemoria.
5. `controlla()` (axe + 375px) su agenda, dettaglio, form.

## 9. Ordine di lavoro (commit piccoli, uno per passo)

1. Schema Zod + export + `puoGestireAppuntamenti`.
2. Regole + `tests/rules/appuntamenti.test.ts` + parità → `pnpm test:rules` verde.
3. `lib/scritture/appuntamenti.ts`, `lib/letture.ts`, `lib/data/appuntamenti.ts`.
4. `lib/agenda.ts` + `tests/unit/agenda.test.ts` → `pnpm test` verde.
5. Testi in `lib/whatsapp.ts`.
6. UI: barra a 5 voci + pagina Agenda (card Prossimo, striscia, mese, elenco, filtri).
7. UI: dettaglio (+ .ics) e form nuovo/modifica, link dal task.
8. Home "In agenda" + badge.
9. MCP: `tools/agenda.ts`, registry, profili, overview, test → `pnpm test:mcp` verde.
10. E2E → `pnpm test:e2e` verde. `pnpm check` verde.
11. Documenti (§10) e `docs/STATO.md`.

Definition of done (CLAUDE.md): tipi Zod condivisi, regole + test, UI provata a 375px, stati caricamento/vuoto/errore, testi in italiano semplice. In più: nessun warning nuovo di lint/typecheck.

## 10. Documenti da aggiornare

- `docs/SPEC.md`:
  - 6.1: barra in basso a **5 voci**: Le mie cose · Task · **Agenda** · Spese · Altro.
  - 6.2: nuovo punto 0 "**In agenda**: fino a 2 appuntamenti dei prossimi 7 giorni" (in cima).
  - nuova sezione **6.8 Agenda interna** con 5-6 righe che rimandano a `docs/specs/calendario-interno.md`.
  - 5 (modello dati): `feste/{f}/appuntamenti/{id}` con i campi.
  - 11 (Decisioni): "10/12/2026 — Agenda interna: solo admin la gestiscono, tutti la vedono, mai pubblica; niente cancellazione (si annulla); promemoria via link WhatsApp da condividere nel gruppo; .ics del singolo appuntamento, niente feed sincronizzato."
- `CLAUDE.md`: sezione MCP (conteggi ed elenco tool), struttura se serve.
- `docs/STATO.md`: nuova milestone "Agenda interna" con stato, cosa è fatto, **cosa deve fare Alessio** (deploy: prima `firebase deploy --only firestore:rules --project prod`, poi push su `main` che pubblica UI e server MCP con App Hosting — regola del repo: regole PRIMA del push).
- Copia questo file in `docs/specs/calendario-interno.md`.

## 11. Deploy (lo fa Alessio, scrivilo a fine lavoro in un blocco di codice)

```
pnpm check && pnpm test:rules && pnpm test:mcp
pnpm exec firebase deploy --only firestore:rules --project prod
git push origin main   # App Hosting pubblica UI + /mcp
```
Dopo il deploy, in Claude: "Aggiorna/ricollega il connettore Colleiano" se i tool nuovi non compaiono (il client rilegge `tools/list` alla riconnessione).

## 12. Cose da NON fare (ripasso)

- Non usare `programma` per gli appuntamenti né viceversa; non renderli pubblici.
- Non aggiungere `delete` né in regole, né in app, né nel server MCP.
- Non inviare nulla in automatico; nessuna email, nessuna push.
- Non importare `firebase-admin` / `lib/server/admin.ts` in `lib/mcp/tools/`.
- Non usare alias `@/` dentro `lib/schemas/`.
- Non mettere numeri di telefono fuori dai link `wa.me` (qui comunque i promemoria sono senza destinatario).
- Non modificare `legacy-site/`.
