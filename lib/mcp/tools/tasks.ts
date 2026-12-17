import { Timestamp } from "firebase/firestore";
import { z } from "zod";
import { dataPerInput, formatGiorno, giorniAlla } from "@/lib/format";
import { leggiCommenti, leggiStoricoTask, leggiTask, leggiTasks, type ConId } from "@/lib/letture";
import { assegnabili, creazioneTask, permessiTask, puoCommentare, scrivibile } from "@/lib/permissions";
import type { Task } from "@/lib/schemas";
import {
  descriviStoricoTask,
  destinatariRichiesta,
  filtraTask,
  modificheAzione,
  NOMI_STATO,
  ordinaPerScadenza,
  testoScadenza,
  type FiltroTask,
  type TaskConId,
} from "@/lib/tasks";
import { aggiornaTask, aggiungiCommento, creaTask, type Modifiche } from "@/lib/scritture/tasks";
import { testi } from "@/lib/whatsapp";
import { defineTool, ToolError, ymd } from "./define";
import { giornoValido, linkTask, nonPermesso, normalizza, proposta, risolviFesta, type Contesto, type Whatsapp } from "./contesto";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");
const MAX_TASK = 100;

/** Riga breve di un task, con il link alla pagina. */
export function riga(c: Contesto, t: ConId<Task>) {
  const giorni = t.scadenza ? giorniAlla(t.scadenza) : undefined;
  return {
    id: t.id,
    titolo: t.titolo,
    commissione: c.nomeCommissione(t.commissioneId),
    stato: t.stato,
    statoInParole: NOMI_STATO[t.stato],
    responsabile: t.responsabileUid ? c.nomeDi(t.responsabileUid) : null,
    scadenza: t.scadenza ? dataPerInput(t.scadenza) : null,
    scadenzaInParole: giorni === undefined || !["da_fare", "in_corso", "bloccato"].includes(t.stato) ? null : testoScadenza(giorni),
    priorita: t.priorita,
    link: linkTask(c, t.id),
  };
}

export const listTasks = defineTool({
  name: "list_tasks",
  description:
    "List tasks of a festival, sorted by due date (overdue first, then urgent), at most 100. " +
    "Filters: aperti (default: to do, in progress, blocked), scaduti (overdue), da_assegnare (unassigned), richieste (pending requests), chiusi (done or cancelled). " +
    "commissione and persona accept an id or a name; soloMiei limits to tasks assigned to the connected user.",
  schema: z.object({
    festa: festaParam,
    filtro: z.enum(["aperti", "scaduti", "da_assegnare", "richieste", "chiusi"]).optional(),
    commissione: z.string().optional(),
    persona: z.string().optional(),
    soloMiei: z.boolean().optional(),
  }),
  async run({ festa, filtro, commissione, persona, soloMiei }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const tasks = await leggiTasks(sessione.db, c.festa.id);
    const trovati = ordinaPerScadenza(
      filtraTask(tasks as TaskConId[], {
        filtro: (filtro ?? "aperti") as FiltroTask,
        commissioneId: commissione ? c.commissione(commissione).id : undefined,
        persona: soloMiei ? sessione.uid : persona ? c.persona(persona).uid : undefined,
      }),
    );
    return { totale: trovati.length, mostrati: Math.min(trovati.length, MAX_TASK), tasks: trovati.slice(0, MAX_TASK).map((t) => riga(c, t)) };
  },
});

export const getTask = defineTool({
  name: "get_task",
  description:
    "Full detail of one task: fields, checklist, links, comments, history in words and what the connected user is allowed to do on it.",
  schema: z.object({ festa: festaParam, taskId: z.string().min(1) }),
  async run({ festa, taskId }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const t = await leggiTask(sessione.db, c.festa.id, taskId);
    if (!t) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    const [commenti, storico] = await Promise.all([leggiCommenti(sessione.db, c.festa.id, t.id), leggiStoricoTask(sessione.db, c.festa.id, t.id)]);
    const p = permessiTask(c.io, c.festa, t);
    const ass = assegnabili(c.io, c.membri, t.commissioneId);
    return {
      ...riga(c, t),
      descrizione: t.descrizione ?? null,
      richiestoDa: t.richiestoDa ? c.nomeDi(t.richiestoDa) : null,
      motivoBlocco: t.motivoBlocco ?? null,
      motivoRifiuto: t.motivoRifiuto ?? null,
      checklist: t.checklist,
      linkAllegati: t.link,
      commenti: commenti.map((k) => ({ id: k.id, autore: c.nomeDi(k.autoreUid), testo: k.testo, quando: k.createdAt })),
      storico: storico.map((v) => ({ quando: v.at, chi: c.nomeDi(v.attoreUid), cosa: descriviStoricoTask(v, c.nomeDi, c.nomeCommissione) })),
      cosaPosso: {
        gestire: p.gestisce,
        portareNeglStati: p.stati,
        modificareTitoloDescrizioneScadenza: p.dati,
        modificareChecklist: p.lavoro,
        commentare: puoCommentare(c.io, c.festa),
        assegnareA: p.gestisce ? ass.persone.map((m) => m.nomeVisualizzato) : [],
      },
    };
  },
});

export const nuovoTask = z.object({
  titolo: z.string().trim().min(1).max(200),
  commissione: z.string().min(1).describe("Committee id or name."),
  responsabile: z.string().optional().describe("Person id (uid) or name. Omit to leave unassigned, where allowed."),
  scadenza: ymd.optional(),
  urgente: z.boolean().optional(),
  descrizione: z.string().trim().max(2000).optional(),
});
export type NuovoTaskInput = z.infer<typeof nuovoTask>;

export type EsitoTask = { titolo: string } & (
  | { esito: "creato"; id: string; tipo: "task" | "richiesta"; link: string; whatsapp: Whatsapp[] }
  | { esito: "errore"; errore: string }
);

/**
 * Crea un solo task con tutti i controlli di `create_tasks` (permessi, richieste, assegnabili) e le proposte WhatsApp.
 * Lo usano `create_tasks` e `save_verbale` (con `verbaleId`): la logica sta qui, una volta sola.
 * Gli errori previsti (`ToolError`, permission-denied) diventano un esito "errore" per quella voce.
 */
export async function creaUnTask(c: Contesto, sessione: Contesto["sessione"], t: NuovoTaskInput, opz: { verbaleId?: string } = {}): Promise<EsitoTask> {
  try {
    const comm = c.commissione(t.commissione);
    const tipo = creazioneTask(c.io, c.festa, comm.id);
    if (!tipo) throw nonPermesso(`non puoi creare task nella commissione ${comm.nome}.`);
    const scadenza = t.scadenza ? giornoValido(t.scadenza) : undefined;
    let responsabileUid: string | null = null;
    if (tipo === "task") {
      const ass = assegnabili(c.io, c.membri, comm.id);
      if (t.responsabile) {
        const p = c.persona(t.responsabile);
        if (!ass.persone.some((m) => m.uid === p.uid)) {
          throw nonPermesso(`non puoi assegnare task a ${p.nomeVisualizzato} nella commissione ${comm.nome}.`);
        }
        responsabileUid = p.uid;
      } else if (!ass.daAssegnare) {
        throw new ToolError(`RESPONSABILE_RICHIESTO: nella commissione ${comm.nome} il task va assegnato a qualcuno.`);
      }
    }
    const id = await creaTask(sessione.db, c.festa.id, sessione.uid, {
      titolo: t.titolo,
      commissioneId: comm.id,
      responsabileUid,
      priorita: t.urgente ? "urgente" : "normale",
      descrizione: t.descrizione || undefined,
      scadenza,
      richiesta: tipo === "richiesta",
      verbaleId: opz.verbaleId,
    });
    const link = linkTask(c, id);
    const quando = scadenza ? formatGiorno(scadenza) : undefined;
    const whatsapp: Whatsapp[] =
      tipo === "richiesta"
        ? destinatariRichiesta(c.membri, comm.id)
            .filter((m) => m.uid !== sessione.uid)
            .map((m) => proposta(m, testi.richiestaInviata({ nome: m.nomeVisualizzato, commissione: comm.nome, titolo: t.titolo, link })))
        : (() => {
            const r = c.membri.find((m) => m.uid === responsabileUid);
            return r && r.uid !== sessione.uid ? [proposta(r, testi.taskAssegnato({ nome: r.nomeVisualizzato, titolo: t.titolo, scadenza: quando, link }))] : [];
          })();
    return { titolo: t.titolo, esito: "creato", id, tipo, link, whatsapp };
  } catch (err) {
    if (err instanceof ToolError) return { titolo: t.titolo, esito: "errore", errore: err.message };
    if (/permission-denied/.test(String((err as { code?: unknown })?.code))) {
      return { titolo: t.titolo, esito: "errore", errore: "NON_PERMESSO: il tuo ruolo nella festa non permette questa azione." };
    }
    throw err;
  }
}

export const createTasks = defineTool({
  name: "create_tasks",
  description:
    "Create 1-20 tasks in one call (for example from meeting minutes). Each item is handled on its own: the result lists, per item, created or error. " +
    "In a committee where the user has no role the item becomes a request (richiesta) that the committee must accept. " +
    "Returns links and WhatsApp proposals (never sent automatically). " +
    "With more than one item, first show the list to the user and ask for confirmation.",
  schema: z.object({ festa: festaParam, tasks: z.array(nuovoTask).min(1).max(20) }),
  write: true,
  async run({ festa, tasks }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const esiti: EsitoTask[] = [];
    for (const t of tasks) esiti.push(await creaUnTask(c, sessione, t));
    return { creati: esiti.filter((e) => e.esito === "creato").length, errori: esiti.filter((e) => e.esito === "errore").length, esiti };
  },
});

/** Trova una voce di checklist per id o per testo. */
function voce(task: Task, richiesta: string) {
  const r = normalizza(richiesta);
  const v = task.checklist.find((x) => x.id === richiesta) ?? task.checklist.find((x) => normalizza(x.testo) === r) ?? task.checklist.find((x) => normalizza(x.testo).includes(r));
  if (!v) throw new ToolError(`NON_TROVATO: nessuna voce della checklist "${richiesta}". Voci: ${task.checklist.map((x) => x.testo).join("; ") || "nessuna"}.`);
  return v;
}

export const updateTask = defineTool({
  name: "update_task",
  description:
    "Change a task: state (with motivoBlocco when blocked), responsabile (name/uid, or null to leave unassigned), scadenza (YYYY-MM-DD or null), urgente, titolo, descrizione, " +
    "and checklist edits (aggiungi: texts to add, spunta: items to tick, togli: items to remove, by text or id). " +
    "Every field is checked against the connected user's permissions before writing. Use decide_request for pending requests.",
  schema: z.object({
    festa: festaParam,
    taskId: z.string().min(1),
    stato: z.enum(["da_fare", "in_corso", "bloccato", "fatto", "annullato"]).optional(),
    motivoBlocco: z.string().trim().max(500).optional(),
    responsabile: z.string().nullable().optional(),
    scadenza: ymd.nullable().optional(),
    urgente: z.boolean().optional(),
    titolo: z.string().trim().min(1).max(200).optional(),
    descrizione: z.string().trim().max(2000).nullable().optional(),
    checklist: z
      .object({ aggiungi: z.array(z.string().trim().min(1).max(200)).max(30).optional(), spunta: z.array(z.string()).max(30).optional(), togli: z.array(z.string()).max(30).optional() })
      .optional(),
  }),
  write: true,
  async run(i, { sessione }) {
    const c = await risolviFesta(sessione, i.festa);
    const t = await leggiTask(sessione.db, c.festa.id, i.taskId);
    if (!t) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    if (!scrivibile(c.io, c.festa)) throw nonPermesso("la festa è archiviata.");
    if (t.stato === "richiesta") throw new ToolError("NON_POSSIBILE: è una richiesta in attesa. Usa decide_request per accettarla o rifiutarla.");
    const p = permessiTask(c.io, c.festa, t);
    let modifiche: Modifiche = {};
    const fatto: string[] = [];
    let nuovoResponsabile: string | null | undefined;

    if (i.stato !== undefined && i.stato !== t.stato) {
      if (!p.stati.includes(i.stato)) throw nonPermesso(`non puoi portare questo task nello stato "${NOMI_STATO[i.stato]}".`);
      try {
        modifiche = { ...modifiche, ...modificheAzione(t, { tipo: "stato", stato: i.stato, motivoBlocco: i.motivoBlocco }) };
      } catch (e) {
        throw new ToolError(`NON_POSSIBILE: ${(e as Error).message}`);
      }
      fatto.push("stato");
    }
    if (i.responsabile !== undefined) {
      if (!p.gestisce) throw nonPermesso("solo un admin o il referente della commissione può assegnare il task.");
      const ass = assegnabili(c.io, c.membri, t.commissioneId);
      let uid: string | null = null;
      if (i.responsabile === null) {
        if (!ass.daAssegnare) throw nonPermesso("in questa commissione il task deve avere un responsabile.");
      } else {
        const persona = c.persona(i.responsabile);
        if (!ass.persone.some((m) => m.uid === persona.uid)) throw nonPermesso(`non puoi assegnare il task a ${persona.nomeVisualizzato}.`);
        uid = persona.uid;
      }
      if (uid !== t.responsabileUid) {
        // Se lo stato cambia nella stessa chiamata, vince quello chiesto.
        modifiche = { ...modificheAzione(t, { tipo: "assegna", responsabileUid: uid }), ...modifiche };
        nuovoResponsabile = uid;
        fatto.push("responsabile");
      }
    }
    const datiCambiati = i.scadenza !== undefined || i.urgente !== undefined || i.titolo !== undefined || i.descrizione !== undefined;
    if (datiCambiati) {
      if (!p.dati) throw nonPermesso("non puoi modificare titolo, descrizione, scadenza o urgenza di questo task.");
      if (i.titolo !== undefined) modifiche.titolo = i.titolo;
      if (i.descrizione !== undefined) modifiche.descrizione = i.descrizione || undefined;
      if (i.scadenza !== undefined) modifiche.scadenza = i.scadenza ? Timestamp.fromDate(giornoValido(i.scadenza)) : undefined;
      if (i.urgente !== undefined) modifiche.priorita = i.urgente ? "urgente" : "normale";
      fatto.push(...(["titolo", "descrizione", "scadenza", "urgente"] as const).filter((k) => i[k] !== undefined));
    }
    if (i.checklist) {
      if (!p.lavoro) throw nonPermesso("non puoi modificare la checklist di questo task.");
      const { aggiungi = [], spunta = [], togli = [] } = i.checklist;
      const daSpuntare = new Set(spunta.map((s) => voce(t, s).id));
      const daTogliere = new Set(togli.map((s) => voce(t, s).id));
      modifiche.checklist = [
        ...t.checklist.filter((v) => !daTogliere.has(v.id)).map((v) => (daSpuntare.has(v.id) ? { ...v, fatto: true } : v)),
        ...aggiungi.map((testo) => ({ id: crypto.randomUUID().slice(0, 8), testo, fatto: false })),
      ];
      fatto.push("checklist");
    }
    if (!fatto.length) return { modificato: false, messaggio: "Nessuna modifica: i valori chiesti sono già quelli attuali.", link: linkTask(c, t.id) };

    await aggiornaTask(sessione.db, c.festa.id, t.id, sessione.uid, modifiche);
    const dopo = (await leggiTask(sessione.db, c.festa.id, t.id)) ?? t;
    const r = nuovoResponsabile ? c.membri.find((m) => m.uid === nuovoResponsabile) : undefined;
    const link = linkTask(c, t.id);
    return {
      modificato: true,
      campi: fatto,
      task: riga(c, dopo),
      whatsapp:
        r && r.uid !== sessione.uid
          ? [proposta(r, testi.taskAssegnato({ nome: r.nomeVisualizzato, titolo: dopo.titolo, scadenza: dopo.scadenza ? formatGiorno(dopo.scadenza) : undefined, link }))]
          : [],
    };
  },
});

export const decideRequest = defineTool({
  name: "decide_request",
  description:
    "Accept or refuse a pending task request (richiesta). Accepting needs a responsabile (name/uid) unless the user may leave it unassigned; refusing needs a motivo. " +
    "Only admins and referenti of the committee can decide. Returns WhatsApp proposals for the requester.",
  schema: z.object({
    festa: festaParam,
    taskId: z.string().min(1),
    decisione: z.enum(["accetta", "rifiuta"]),
    responsabile: z.string().optional(),
    motivo: z.string().trim().max(500).optional(),
  }),
  write: true,
  async run({ festa, taskId, decisione, responsabile, motivo }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const t = await leggiTask(sessione.db, c.festa.id, taskId);
    if (!t) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    if (t.stato !== "richiesta") throw new ToolError("NON_POSSIBILE: il task non è una richiesta in attesa.");
    if (!permessiTask(c.io, c.festa, t).gestisce) throw nonPermesso("solo un admin o il referente della commissione decide sulle richieste.");
    const richiedente = c.membri.find((m) => m.uid === t.richiestoDa && m.attivo && m.uid !== sessione.uid);
    const link = linkTask(c, t.id);
    if (decisione === "rifiuta") {
      if (!motivo?.trim()) throw new ToolError("MOTIVO_RICHIESTO: per rifiutare una richiesta serve il motivo.");
      await aggiornaTask(sessione.db, c.festa.id, t.id, sessione.uid, modificheAzione(t, { tipo: "rifiuta", motivo }));
      return {
        esito: "rifiutata",
        link,
        whatsapp: richiedente ? [proposta(richiedente, testi.richiestaRifiutata({ nome: richiedente.nomeVisualizzato, titolo: t.titolo, motivo: motivo.trim(), link }))] : [],
      };
    }
    const ass = assegnabili(c.io, c.membri, t.commissioneId);
    let uid: string | null = null;
    if (responsabile) {
      const p = c.persona(responsabile);
      if (!ass.persone.some((m) => m.uid === p.uid)) throw nonPermesso(`non puoi assegnare il task a ${p.nomeVisualizzato}.`);
      uid = p.uid;
    } else if (!ass.daAssegnare) {
      throw new ToolError("RESPONSABILE_RICHIESTO: indica chi se ne occupa.");
    }
    await aggiornaTask(sessione.db, c.festa.id, t.id, sessione.uid, modificheAzione(t, { tipo: "accetta", responsabileUid: uid }));
    const r = uid ? c.membri.find((m) => m.uid === uid) : undefined;
    const whatsapp: Whatsapp[] = [];
    if (richiedente) {
      whatsapp.push(proposta(richiedente, testi.richiestaAccettata({ nome: richiedente.nomeVisualizzato, titolo: t.titolo, responsabile: r ? r.nomeVisualizzato : "la commissione", link })));
    }
    if (r && r.uid !== sessione.uid) {
      whatsapp.push(proposta(r, testi.taskAssegnato({ nome: r.nomeVisualizzato, titolo: t.titolo, scadenza: t.scadenza ? formatGiorno(t.scadenza) : undefined, link })));
    }
    return { esito: "accettata", responsabile: r?.nomeVisualizzato ?? null, link, whatsapp };
  },
});

export const addComment = defineTool({
  name: "add_comment",
  description: "Add a comment to a task (max 2000 characters). Allowed to every active member of the festival.",
  schema: z.object({ festa: festaParam, taskId: z.string().min(1), testo: z.string().trim().min(1).max(2000) }),
  write: true,
  async run({ festa, taskId, testo }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const t = await leggiTask(sessione.db, c.festa.id, taskId);
    if (!t) throw new ToolError("NON_TROVATO: task inesistente o eliminato.");
    if (!puoCommentare(c.io, c.festa)) throw nonPermesso("non puoi commentare in questa festa.");
    await aggiungiCommento(sessione.db, c.festa.id, t.id, sessione.uid, testo);
    return { aggiunto: true, link: linkTask(c, t.id) };
  },
});

export const tasks = [listTasks, getTask, createTasks, updateTask, decideRequest, addComment];
