import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { Timestamp } from "firebase/firestore";
import { z } from "zod";
import {
  fineAppuntamento,
  messaggioAnnullato,
  messaggioPromemoria,
  messaggioSpostato,
  partecipo,
  cambioDaAvvisare,
  giornoPiu,
  quandoInParole,
  vociAgenda,
} from "@/lib/agenda";
import { FUSO, formatOra } from "@/lib/format";
import { leggiAppuntamenti, leggiAppuntamento, leggiTask, leggiTasks, type ConId } from "@/lib/letture";
import { puoGestireAppuntamenti, scrivibile } from "@/lib/permissions";
import { orariDaInput } from "@/lib/programma";
import { tipoAppuntamentoSchema, type Appuntamento } from "@/lib/schemas";
import { aggiornaAppuntamento, creaAppuntamento, type ModificheAppuntamento } from "@/lib/scritture/appuntamenti";
import { linkWhatsApp } from "@/lib/whatsapp";
import { defineTool, ToolError, ymd } from "./define";
import { giornoItaliano, giornoValido, linkAppuntamento, linkTask, nonPermesso, risolviFesta, type Contesto, type Whatsapp } from "./contesto";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");
const MAX_VOCI = 200;
const MAX_GIORNI = 120;
const ORA = z.string().regex(/^\d{2}:\d{2}$/, "use HH:mm");

/** "2026-12-11T09:00" in ora italiana (non ISO UTC). Per "tutto il giorno" solo il giorno. */
const quandoItaliano = (d: Date) => format(new TZDate(d, FUSO), "yyyy-MM-dd'T'HH:mm");

function controllaOra(ora: string) {
  const [h, m] = ora.split(":").map(Number);
  if (h > 23 || m > 59) throw new ToolError(`ORA_NON_VALIDA: "${ora}" non esiste. Usa HH:mm (00:00-23:59).`);
}

type Opzioni = { note: boolean; titoliTask: Map<string, string> };

/** Un appuntamento come lo vede il modello: date in ora italiana, nomi al posto degli id, link e (solo per chi gestisce) il promemoria. */
export function voceAppuntamento(c: Contesto, a: ConId<Appuntamento>, ora: Date, { note, titoliTask }: Opzioni) {
  const link = linkAppuntamento(c, a.id);
  const nomi = a.partecipantiUids.map((uid) => (c.membri.find((m) => m.uid === uid)?.attivo ? c.nomeDi(uid) : "Ex membro"));
  return {
    tipo: "appuntamento" as const,
    id: a.id,
    titolo: a.titolo,
    tipoAppuntamento: a.tipo,
    inizio: a.tuttoIlGiorno ? giornoItaliano(a.inizio.toDate()) : quandoItaliano(a.inizio.toDate()),
    fine: a.fine && !a.tuttoIlGiorno ? quandoItaliano(a.fine.toDate()) : null,
    tuttoIlGiorno: a.tuttoIlGiorno,
    quandoInParole: quandoInParole(a, ora),
    luogo: a.luogo ?? null,
    linkCall: a.linkCall ?? null,
    commissione: a.commissioneId ? c.nomeCommissione(a.commissioneId) : null,
    partecipanti: nomi.length ? nomi : ["Tutti"],
    task: a.taskId ? { id: a.taskId, titolo: titoliTask.get(a.taskId) ?? null } : null,
    ...(note && { note: a.note ?? null }),
    annullato: a.annullato,
    link,
    // Solo per chi può gestire l'agenda: senza destinatario, si sceglie il gruppo. Mai inviato da noi.
    promemoriaWhatsapp: puoGestireAppuntamenti(c.io, c.festa) && !a.annullato ? linkWhatsApp(messaggioPromemoria(a, link, ora)) : null,
  };
}

export const listAppuntamenti = defineTool({
  name: "list_appuntamenti",
  description:
    "List the internal agenda of a festival (committee meetings, calls, site visits, appointments; never public), sorted by start. " +
    "Default range: today to 30 days ahead. Use periodo for quick ranges or dal/al (YYYY-MM-DD, Europe/Rome). " +
    "includiScadenze adds the due dates of open tasks. Each item has quandoInParole, link and, for admins, a WhatsApp reminder link to share in the group.",
  schema: z.object({
    festa: festaParam,
    periodo: z.enum(["oggi", "domani", "settimana", "mese"]).optional().describe("settimana = today + 6 days, mese = today + 30 days."),
    dal: ymd.optional(),
    al: ymd.optional().describe("At most 120 days after dal."),
    commissione: z.string().optional().describe("Committee id or name."),
    persona: z.string().optional().describe("Person id (uid) or name: appointments with them among the participants, or open to everyone."),
    soloMiei: z.boolean().optional(),
    includiScadenze: z.boolean().optional().describe("Default false."),
    includiAnnullati: z.boolean().optional().describe("Default false."),
  }),
  async run({ festa, periodo, dal, al, commissione, persona, soloMiei, includiScadenze, includiAnnullati }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const ora = new Date();
    const oggi = giornoPiu(ora);

    let da: string;
    let a: string;
    if (dal || al) {
      da = dal ?? oggi;
      a = al ?? giornoPiu(giornoValido(da), 30);
      giornoValido(da);
      giornoValido(a);
    } else {
      const piu = { oggi: [0, 0], domani: [1, 1], settimana: [0, 6], mese: [0, 30] }[periodo ?? "mese"];
      [da, a] = [giornoPiu(ora, piu[0]), giornoPiu(ora, piu[1])];
    }
    if (a < da) throw new ToolError(`INTERVALLO_NON_VALIDO: "al" (${a}) è prima di "dal" (${da}).`);
    const giorni = Math.round((giornoValido(a).getTime() - giornoValido(da).getTime()) / 86_400_000);
    if (giorni > MAX_GIORNI) throw new ToolError(`INTERVALLO_TROPPO_LUNGO: al massimo ${MAX_GIORNI} giorni tra dal e al (richiesti ${giorni}).`);

    const commId = commissione ? c.commissione(commissione).id : undefined;
    const uid = soloMiei ? sessione.uid : persona ? c.persona(persona).uid : undefined;
    const [app, tasks] = await Promise.all([leggiAppuntamenti(sessione.db, c.festa.id), leggiTasks(sessione.db, c.festa.id)]);

    const appFiltrati = app.filter((x) => (!commId || x.commissioneId === commId) && (!uid || partecipo(x, uid)));
    const taskFiltrati = tasks.filter((t) => (!commId || t.commissioneId === commId) && (!uid || t.responsabileUid === uid));
    const voci = vociAgenda(appFiltrati, taskFiltrati, sessione.uid, { scadenze: includiScadenze === true, annullati: includiAnnullati === true });
    const inRange = voci.filter((v) => {
      const g = giornoItaliano(v.tipo === "appuntamento" ? v.inizio : v.giorno);
      return g >= da && g <= a;
    });

    const perId = new Map(app.map((x) => [x.id, x]));
    const perTask = new Map(tasks.map((t) => [t.id, t]));
    const titoliTask = new Map(tasks.map((t) => [t.id, t.titolo]));
    const mostrate = inRange.slice(0, MAX_VOCI).map((v) => {
      if (v.tipo === "appuntamento") return voceAppuntamento(c, perId.get(v.id)!, ora, { note: true, titoliTask });
      const t = perTask.get(v.id)!;
      return {
        tipo: "scadenzaTask" as const,
        taskId: t.id,
        titolo: t.titolo,
        giorno: giornoItaliano(t.scadenza!.toDate()),
        commissione: c.nomeCommissione(t.commissioneId),
        responsabile: t.responsabileUid ? c.nomeDi(t.responsabileUid) : null,
        urgente: t.priorita === "urgente",
        link: linkTask(c, t.id),
      };
    });
    return { dal: da, al: a, totale: inRange.length, mostrati: mostrate.length, voci: mostrate };
  },
});

export const upsertAppuntamento = defineTool({
  name: "upsert_appuntamento",
  description:
    "Create (no id) or change (with id) an internal agenda appointment. Only festival admins. " +
    "giorno YYYY-MM-DD and ora/oraFine HH:mm are Europe/Rome; omit ora for an all-day item. " +
    "annullato: true cancels it (nothing is ever deleted), false restores it. " +
    "Returns the link and WhatsApp proposals to share in the group (reminder, or change/cancellation notice); never sent automatically.",
  schema: z.object({
    festa: festaParam,
    id: z.string().min(1).optional().describe("Appointment id. Omit to create."),
    titolo: z.string().trim().min(1).max(120).optional().describe("Required when creating."),
    tipo: tipoAppuntamentoSchema.optional().describe("Default riunione when creating."),
    giorno: ymd.optional().describe("Required when creating."),
    ora: ORA.nullable().optional().describe("Start time. null = all day."),
    oraFine: ORA.nullable().optional(),
    luogo: z.string().trim().max(200).nullable().optional(),
    linkCall: z.url({ protocol: /^https$/ }).max(1000).nullable().optional().describe("https only."),
    commissione: z.string().nullable().optional().describe("Committee id or name; null = the whole committee."),
    partecipanti: z.array(z.string()).max(40).nullable().optional().describe("Person ids or names; null or [] = everyone."),
    taskId: z.string().nullable().optional(),
    note: z.string().trim().max(2000).nullable().optional(),
    annullato: z.boolean().optional(),
  }),
  write: true,
  async run(input, { sessione }) {
    const c = await risolviFesta(sessione, input.festa);
    if (!puoGestireAppuntamenti(c.io, c.festa)) {
      throw nonPermesso(scrivibile(c.io, c.festa) ? "solo gli admin della festa gestiscono l'agenda." : "la festa è archiviata: l'agenda si può solo consultare.");
    }
    const ora = new Date();
    const db = sessione.db;
    const vecchio = input.id ? await leggiAppuntamento(db, c.festa.id, input.id) : null;
    if (input.id && !vecchio) throw new ToolError("NON_TROVATO: appuntamento inesistente.");
    if (!vecchio && (!input.titolo || !input.giorno)) throw new ToolError("DATI_MANCANTI: per creare un appuntamento servono almeno titolo e giorno (YYYY-MM-DD).");
    if (!vecchio && input.annullato) throw new ToolError("DATI_NON_VALIDI: non si crea un appuntamento già annullato.");

    // Giorno e orari, sempre in ora italiana. Campi omessi = invariati.
    if (input.giorno) giornoValido(input.giorno);
    for (const o of [input.ora, input.oraFine]) if (o) controllaOra(o);
    const giorno = input.giorno ?? giornoItaliano(vecchio!.inizio.toDate());
    const oraVecchia = vecchio && !vecchio.tuttoIlGiorno ? formatOra(vecchio.inizio.toDate()) : undefined;
    const tuttoIlGiorno = input.ora === null ? true : input.ora === undefined ? (vecchio ? vecchio.tuttoIlGiorno : true) : false;
    let inizio: Date;
    let fine: Date | undefined;
    if (tuttoIlGiorno) {
      inizio = giornoValido(giorno);
    } else {
      const oraInizio = input.ora ?? oraVecchia!;
      if (input.oraFine) {
        ({ inizio, fine } = orariDaInput(giorno, oraInizio, input.oraFine));
      } else {
        ({ inizio } = orariDaInput(giorno, oraInizio, ""));
        // Senza una nuova fine si tiene la durata di prima (non su "oraFine: null", che la toglie).
        if (input.oraFine === undefined && vecchio?.fine && !vecchio.tuttoIlGiorno) {
          fine = new Date(inizio.getTime() + (vecchio.fine.toMillis() - vecchio.inizio.toMillis()));
        }
      }
    }

    // Commissione, partecipanti, task: devono esistere nella festa (partecipanti: solo membri attivi).
    const commissioneId = input.commissione === undefined ? vecchio?.commissioneId : input.commissione === null ? undefined : c.commissione(input.commissione).id;
    const partecipantiUids =
      input.partecipanti === undefined ? (vecchio?.partecipantiUids ?? []) : [...new Set((input.partecipanti ?? []).map((p) => c.persona(p).uid))];
    let taskId = vecchio?.taskId;
    if (input.taskId !== undefined) {
      taskId = input.taskId === null ? undefined : input.taskId;
      if (taskId && !(await leggiTask(db, c.festa.id, taskId))) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    }
    const luogo = input.luogo === undefined ? vecchio?.luogo : input.luogo || undefined;
    const linkCall = input.linkCall === undefined ? vecchio?.linkCall : (input.linkCall ?? undefined);
    const note = input.note === undefined ? vecchio?.note : input.note || undefined;

    let id: string;
    let esito: "creato" | "modificato" | "annullato" | "ripristinato" | "nessuna_modifica";
    if (!vecchio) {
      id = await creaAppuntamento(db, c.festa.id, sessione.uid, {
        titolo: input.titolo!,
        tipo: input.tipo ?? "riunione",
        inizio,
        fine,
        tuttoIlGiorno,
        luogo,
        linkCall,
        commissioneId,
        partecipantiUids,
        taskId,
        note,
      });
      esito = "creato";
    } else {
      id = vecchio.id;
      const nuovo = {
        titolo: input.titolo ?? vecchio.titolo,
        tipo: input.tipo ?? vecchio.tipo,
        inizio: Timestamp.fromDate(inizio),
        fine: fine ? Timestamp.fromDate(fine) : undefined,
        tuttoIlGiorno,
        luogo,
        linkCall,
        commissioneId,
        partecipantiUids,
        taskId,
        note,
        annullato: input.annullato ?? vecchio.annullato,
      };
      // Solo i campi che cambiano davvero; `undefined` = campo tolto (deleteField).
      const modifiche: ModificheAppuntamento = {};
      for (const k of Object.keys(nuovo) as (keyof typeof nuovo)[]) {
        const a = vecchio[k];
        const b = nuovo[k];
        const uguali = JSON.stringify(a && typeof a === "object" && "toMillis" in a ? a.toMillis() : a) === JSON.stringify(b && typeof b === "object" && "toMillis" in b ? b.toMillis() : b);
        if (!uguali) (modifiche as Record<string, unknown>)[k] = b;
      }
      if (Object.keys(modifiche).length === 0) {
        esito = "nessuna_modifica";
      } else {
        await aggiornaAppuntamento(db, c.festa.id, id, sessione.uid, modifiche);
        esito = nuovo.annullato !== vecchio.annullato ? (nuovo.annullato ? "annullato" : "ripristinato") : "modificato";
      }
    }

    const salvato = await leggiAppuntamento(db, c.festa.id, id);
    if (!salvato) throw new ToolError("NON_TROVATO: appuntamento non leggibile dopo il salvataggio.");
    const titoliTask = new Map<string, string>();
    if (salvato.taskId) {
      const t = await leggiTask(db, c.festa.id, salvato.taskId);
      if (t) titoliTask.set(t.id, t.titolo);
    }
    const link = linkAppuntamento(c, id);
    const whatsapp: Whatsapp[] = [];
    if (esito === "creato" || esito === "ripristinato") {
      whatsapp.push({ a: "Gruppo", link: linkWhatsApp(messaggioPromemoria(salvato, link, ora)) });
    } else if (esito === "annullato") {
      whatsapp.push({ a: "Gruppo", link: linkWhatsApp(messaggioAnnullato(salvato, ora)) });
    } else if (esito === "modificato" && vecchio && cambioDaAvvisare(vecchio, salvato) && fineAppuntamento(salvato).getTime() > ora.getTime()) {
      whatsapp.push({ a: "Gruppo", link: linkWhatsApp(messaggioSpostato(salvato, link, ora)) });
    }
    return { esito, appuntamento: voceAppuntamento(c, salvato, ora, { note: true, titoliTask }), whatsapp };
  },
});

export const agenda = [listAppuntamenti, upsertAppuntamento];
