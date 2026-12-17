import { Timestamp } from "firebase/firestore";
import { z } from "zod";
import { quandoInParole } from "@/lib/agenda";
import { formatData } from "@/lib/format";
import { leggiAppuntamento, leggiTask, leggiTasksDelVerbale, leggiVerbale, leggiVerbali, type ConId } from "@/lib/letture";
import { puoGestireVerbali, scrivibile } from "@/lib/permissions";
import { MESSAGGIO_VERBALE_VUOTO, type Verbale } from "@/lib/schemas";
import { aggiornaVerbale, collegaTaskAlVerbale, creaVerbale, type ModificheVerbale } from "@/lib/scritture/verbali";
import { cercaDecisioni, cercaVerbali, datiCondivisione, giornoVerbaleInParole, pulisciRighe, verbaleHaContenuto } from "@/lib/verbali";
import { linkWhatsApp, testi } from "@/lib/whatsapp";
import { defineTool, ToolError, ymd } from "./define";
import { giornoItaliano, giornoValido, linkAppuntamento, linkTask, linkVerbale, nonPermesso, risolviFesta, type Contesto } from "./contesto";
import { creaUnTask, nuovoTask, type EsitoTask } from "./tasks";
import { NOMI_STATO } from "@/lib/tasks";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");
const MAX_VERBALI = 50;
const MAX_DECISIONI_RECENTI = 10;

/** Un verbale in elenco: numeri al posto dei testi lunghi. */
function voceElenco(c: Contesto, v: ConId<Verbale>) {
  return {
    id: v.id,
    titolo: v.titolo,
    giorno: giornoItaliano(v.giorno.toDate()),
    giornoInParole: formatData(v.giorno),
    commissione: v.commissioneId ? c.nomeCommissione(v.commissioneId) : "Tutto il comitato",
    decisioni: v.decisioni.length,
    puntiAperti: v.puntiAperti.length,
    link: linkVerbale(c, v.id),
  };
}

export const listVerbali = defineTool({
  name: "list_verbali",
  description:
    "List the meeting minutes (verbali) of a festival, newest first, at most 50: title, day, committee, number of decisions and open points, link. " +
    "Optional filters: commissione (id or name), cerca (text search in title, minutes, decisions and open points). " +
    "Also returns the latest decisions across all minutes.",
  schema: z.object({
    festa: festaParam,
    commissione: z.string().optional().describe("Committee id or name."),
    cerca: z.string().trim().max(200).optional().describe("Search text (case and accents are ignored)."),
  }),
  async run({ festa, commissione, cerca }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const commId = commissione ? c.commissione(commissione).id : undefined;
    const tutti = (await leggiVerbali(sessione.db, c.festa.id)).filter((v) => !commId || v.commissioneId === commId);
    const trovati = cercaVerbali(tutti, cerca ?? "");
    const decisioni = cercaDecisioni(tutti, cerca ?? "").slice(0, MAX_DECISIONI_RECENTI);
    return {
      totale: trovati.length,
      verbali: trovati.slice(0, MAX_VERBALI).map((v) => voceElenco(c, v)),
      decisioniRecenti: decisioni.map((d) => ({
        testo: d.decisione.testo,
        giorno: giornoItaliano(d.giorno),
        verbale: d.titoloVerbale,
        link: linkVerbale(c, d.verbaleId),
      })),
    };
  },
});

export const getVerbale = defineTool({
  name: "get_verbale",
  description:
    "Full detail of one meeting minutes record (verbale): title, day, committee, who was present, the minutes text, decisions, open points, " +
    "the agenda appointment if linked, and the tasks linked to it with their current state.",
  schema: z.object({ festa: festaParam, verbaleId: z.string().min(1) }),
  async run({ festa, verbaleId }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const v = await leggiVerbale(sessione.db, c.festa.id, verbaleId);
    if (!v) throw new ToolError("NON_TROVATO: verbale inesistente o eliminato.");
    const [tasks, app] = await Promise.all([
      leggiTasksDelVerbale(sessione.db, c.festa.id, v.id),
      v.appuntamentoId ? leggiAppuntamento(sessione.db, c.festa.id, v.appuntamentoId) : Promise.resolve(null),
    ]);
    return {
      id: v.id,
      titolo: v.titolo,
      giorno: giornoItaliano(v.giorno.toDate()),
      giornoInParole: formatData(v.giorno),
      commissione: v.commissioneId ? c.nomeCommissione(v.commissioneId) : "Tutto il comitato",
      presenti: v.presentiUids.map((uid) => (c.membri.find((m) => m.uid === uid)?.attivo ? c.nomeDi(uid) : "Ex membro")),
      altriPresenti: v.altriPresenti ?? null,
      testo: v.testo,
      decisioni: v.decisioni,
      puntiAperti: v.puntiAperti,
      appuntamento: app ? { id: app.id, titolo: app.titolo, quando: quandoInParole(app, new Date()), link: linkAppuntamento(c, app.id) } : null,
      tasks: tasks.map((t) => ({
        id: t.id,
        titolo: t.titolo,
        commissione: c.nomeCommissione(t.commissioneId),
        stato: t.stato,
        statoInParole: NOMI_STATO[t.stato],
        responsabile: t.responsabileUid ? c.nomeDi(t.responsabileUid) : null,
        scadenza: t.scadenza ? giornoItaliano(t.scadenza.toDate()) : null,
        link: linkTask(c, t.id),
      })),
      link: linkVerbale(c, v.id),
    };
  },
});

type EsitoCollega =
  | { esito: "collegato"; id: string; titolo: string; link: string; nota?: string }
  | { esito: "errore"; id: string; errore: string };

/** Collega un task esistente al verbale; se era di un altro verbale lo sposta e lo segnala. */
async function collegaUno(c: Contesto, verbaleId: string, taskId: string): Promise<EsitoCollega> {
  const { sessione } = c;
  try {
    const t = await leggiTask(sessione.db, c.festa.id, taskId);
    if (!t) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    let nota: string | undefined;
    if (t.verbaleId === verbaleId) {
      nota = "era già collegato a questo verbale";
    } else {
      if (t.verbaleId) {
        const vecchio = await leggiVerbale(sessione.db, c.festa.id, t.verbaleId);
        nota = vecchio ? `spostato dal verbale del ${giornoVerbaleInParole(vecchio.giorno)} (${vecchio.titolo})` : "spostato da un verbale che non esiste più";
      }
      await collegaTaskAlVerbale(sessione.db, c.festa.id, t.id, sessione.uid, verbaleId);
    }
    return { esito: "collegato", id: t.id, titolo: t.titolo, link: linkTask(c, t.id), ...(nota && { nota }) };
  } catch (err) {
    if (err instanceof ToolError) return { esito: "errore", id: taskId, errore: err.message };
    if (/permission-denied/.test(String((err as { code?: unknown })?.code))) {
      return { esito: "errore", id: taskId, errore: "NON_PERMESSO: il tuo ruolo nella festa non permette questa azione." };
    }
    throw err;
  }
}

/** Nomi o uid → uid delle persone della festa; i nomi che non esistono finiscono tra "altri presenti". Un nome ambiguo è un errore. */
function risolviPresenti(c: Contesto, presenti: string[]): { uids: string[]; altri: string[] } {
  const uids: string[] = [];
  const altri: string[] = [];
  for (const p of presenti) {
    try {
      const uid = c.persona(p).uid;
      if (!uids.includes(uid)) uids.push(uid);
    } catch (err) {
      if (err instanceof ToolError && err.message.startsWith("NON_TROVATO")) altri.push(p.trim());
      else throw err;
    }
  }
  return { uids, altri };
}

export const saveVerbale = defineTool({
  name: "save_verbale",
  description:
    "Create a meeting minutes record (verbale), or update one when verbaleId is given (omitted fields stay as they are). " +
    "In the same call it can create new tasks born from the meeting (nuoveTasks, same fields as create_tasks) and link existing tasks (collegaTasks: task ids). " +
    "Each task item is handled on its own and reported as created, linked or error. Only admins of the festival. " +
    "Before calling, show the user the proposed title, decisions, open points and the task list, and ask for confirmation. " +
    "Returns links and a WhatsApp proposal to share the decisions in the group (never sent automatically).",
  schema: z.object({
    festa: festaParam,
    verbaleId: z.string().min(1).optional().describe("Verbale id. Omit to create."),
    titolo: z.string().trim().min(1).max(120).optional().describe("Required when creating."),
    giorno: ymd.optional().describe("Day of the meeting, YYYY-MM-DD (Europe/Rome). Required when creating."),
    commissione: z.string().nullable().optional().describe("Committee id or name; null = the whole committee."),
    presenti: z
      .array(z.string())
      .max(40)
      .optional()
      .describe("People present, by name or uid. Names that are not in the app go to altriPresenti. When given on update, it replaces the list."),
    altriPresenti: z.string().trim().max(300).nullable().optional().describe("People present who are not in the app, free text. null removes it."),
    testo: z.string().max(20000).optional().describe("The minutes text as written, max 20000 characters. On update it replaces the text."),
    decisioni: z.array(z.string().max(500)).max(50).optional().describe("Decisions taken, one per item. On update it REPLACES the whole list."),
    puntiAperti: z.array(z.string().max(500)).max(50).optional().describe("Open points, one per item. On update it REPLACES the whole list."),
    appuntamentoId: z.string().nullable().optional().describe("Agenda appointment of the meeting; null = none."),
    nuoveTasks: z.array(nuovoTask).max(20).optional().describe("New tasks to create, linked to this verbale."),
    collegaTasks: z.array(z.string().min(1)).max(30).optional().describe("Ids of existing tasks to link to this verbale (moved if linked to another one)."),
  }),
  write: true,
  async run(i, { sessione }) {
    const c = await risolviFesta(sessione, i.festa);
    if (!puoGestireVerbali(c.io, c.festa)) {
      throw nonPermesso(scrivibile(c.io, c.festa) ? "solo gli admin della festa possono scrivere verbali." : "la festa è archiviata: i verbali si possono solo consultare.");
    }
    const db = sessione.db;
    const vecchio = i.verbaleId ? await leggiVerbale(db, c.festa.id, i.verbaleId) : null;
    if (i.verbaleId && !vecchio) throw new ToolError("NON_TROVATO: verbale inesistente o eliminato.");
    if (!vecchio && (!i.titolo || !i.giorno)) throw new ToolError("DATI_MANCANTI: per creare un verbale servono almeno titolo e giorno (YYYY-MM-DD).");
    if (i.giorno) giornoValido(i.giorno);

    const commissioneId = i.commissione === undefined ? vecchio?.commissioneId : i.commissione === null ? undefined : c.commissione(i.commissione).id;
    const presenti = i.presenti ? risolviPresenti(c, i.presenti) : undefined;
    const presentiUids = presenti ? presenti.uids : (vecchio?.presentiUids ?? []);
    const base = i.altriPresenti === undefined ? vecchio?.altriPresenti : (i.altriPresenti ?? undefined);
    // "Altri presenti" è un elenco di nomi separati da virgola: i nomi nuovi si aggiungono senza doppioni.
    const nomiAltri: string[] = [];
    for (const n of [...(base?.split(",") ?? []), ...(presenti?.altri ?? [])].map((x) => x.trim()).filter(Boolean)) {
      if (!nomiAltri.some((x) => x.toLowerCase() === n.toLowerCase())) nomiAltri.push(n);
    }
    const altriPresenti = nomiAltri.join(", ").slice(0, 300) || undefined;
    const testo = i.testo === undefined ? (vecchio?.testo ?? "") : i.testo.trim();
    const decisioni = i.decisioni ? pulisciRighe(i.decisioni.map((testo) => ({ testo }))) : (vecchio?.decisioni ?? []);
    const puntiAperti = i.puntiAperti ? pulisciRighe(i.puntiAperti.map((testo) => ({ testo }))) : (vecchio?.puntiAperti ?? []);
    if (!verbaleHaContenuto({ testo, decisioni, puntiAperti })) throw new ToolError(`DATI_NON_VALIDI: ${MESSAGGIO_VERBALE_VUOTO}.`);
    let appuntamentoId = vecchio?.appuntamentoId;
    if (i.appuntamentoId !== undefined) {
      appuntamentoId = i.appuntamentoId ?? undefined;
      if (appuntamentoId && !(await leggiAppuntamento(db, c.festa.id, appuntamentoId))) throw new ToolError("NON_TROVATO: appuntamento inesistente.");
    }

    let id: string;
    const creato = !vecchio;
    if (!vecchio) {
      id = await creaVerbale(db, c.festa.id, sessione.uid, {
        titolo: i.titolo!,
        giorno: giornoValido(i.giorno!),
        commissioneId,
        presentiUids,
        altriPresenti,
        testo,
        decisioni,
        puntiAperti,
        appuntamentoId,
      });
    } else {
      id = vecchio.id;
      // Solo i campi passati; `undefined` = campo tolto (deleteField).
      const modifiche: ModificheVerbale = {};
      if (i.titolo !== undefined) modifiche.titolo = i.titolo;
      if (i.giorno !== undefined) modifiche.giorno = Timestamp.fromDate(giornoValido(i.giorno));
      if (i.commissione !== undefined) modifiche.commissioneId = commissioneId;
      if (i.presenti !== undefined) modifiche.presentiUids = presentiUids;
      if (i.altriPresenti !== undefined || (presenti?.altri.length ?? 0) > 0) modifiche.altriPresenti = altriPresenti;
      if (i.testo !== undefined) modifiche.testo = testo;
      if (i.decisioni !== undefined) modifiche.decisioni = decisioni;
      if (i.puntiAperti !== undefined) modifiche.puntiAperti = puntiAperti;
      if (i.appuntamentoId !== undefined) modifiche.appuntamentoId = appuntamentoId;
      if (Object.keys(modifiche).length > 0) await aggiornaVerbale(db, c.festa.id, id, sessione.uid, modifiche);
    }

    const esiti: (EsitoTask | EsitoCollega)[] = [];
    for (const t of i.nuoveTasks ?? []) esiti.push(await creaUnTask(c, sessione, t, { verbaleId: id }));
    for (const taskId of [...new Set(i.collegaTasks ?? [])]) esiti.push(await collegaUno(c, id, taskId));

    const salvato = (await leggiVerbale(db, c.festa.id, id)) ?? vecchio;
    if (!salvato) throw new ToolError("NON_TROVATO: verbale non leggibile dopo il salvataggio.");
    const link = linkVerbale(c, id);
    return {
      verbale: { id, link, creato, titolo: salvato.titolo, giorno: giornoItaliano(salvato.giorno.toDate()), decisioni: salvato.decisioni.length, puntiAperti: salvato.puntiAperti.length },
      tasks: {
        create: esiti.filter((e) => e.esito === "creato").length,
        collegate: esiti.filter((e) => e.esito === "collegato").length,
        errori: esiti.filter((e) => e.esito === "errore").length,
        esiti,
      },
      whatsapp: { condividi: linkWhatsApp(testi.verbaleCondiviso(datiCondivisione(salvato, link))) },
    };
  },
});

export const verbali = [listVerbali, getVerbale, saveVerbale];
