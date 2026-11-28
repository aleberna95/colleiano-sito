import { z } from "zod";
import { dataPerInput, formatOra } from "@/lib/format";
import { leggiAvvisi, leggiProgramma, leggiPunti, leggiSitoConfig } from "@/lib/letture";
import { puoModificarePaginaFesta, puoModificareProgramma, puoModificareSito } from "@/lib/permissions";
import { perGiorno } from "@/lib/programma";
import { faqSchema, testiSitoFormSchema, type EventoForm } from "@/lib/schemas";
import { aggiornaFestaSito, aggiornaEvento, creaAvviso, creaEvento, mostraAvviso, salvaSitoConfig } from "@/lib/scritture/sito";
import { defineTool, requireConfirm, ToolError, ymd } from "./define";
import { nonPermesso, risolviFesta, trovaPerNome } from "./contesto";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");
const ora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:mm");

export const listProgramma = defineTool({
  name: "list_programma",
  description: "The program of a festival: events grouped by day (YYYY-MM-DD) with start, end, place (name of the map point) and description.",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const [eventi, punti] = await Promise.all([leggiProgramma(sessione.db, c.festa.id), leggiPunti(sessione.db, c.festa.id)]);
    const conMillis = eventi.map((e) => ({ ...e, inizio: e.inizio.toMillis(), fine: e.fine?.toMillis() }));
    return perGiorno(conMillis).map((g) => ({
      giorno: g.giorno,
      eventi: g.eventi.map((e) => ({
        id: e.id,
        titolo: e.titolo,
        inizio: formatOra(new Date(e.inizio)),
        fine: e.fine ? formatOra(new Date(e.fine)) : null,
        luogo: punti.find((p) => p.id === e.puntoId)?.nome ?? null,
        descrizione: e.descrizione ?? null,
      })),
    }));
  },
});

export const getSito = defineTool({
  name: "get_sito",
  description:
    "Public website state for a festival: page text, festival mode, whether it is the featured festival, and the active notices. " +
    "Superadmins also get the general site texts (chi siamo, come arrivare, indirizzo, link mappe, FAQ).",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const [config, avvisi] = await Promise.all([leggiSitoConfig(sessione.db), leggiAvvisi(sessione.db, c.festa.id)]);
    return {
      paginaFesta: { testo: c.festa.paginaPubblica?.testo ?? "", fotoInGalleria: c.festa.paginaPubblica?.galleria.length ?? 0, haCopertina: !!c.festa.paginaPubblica?.copertina },
      modalitaFesta: c.festa.modalitaFesta === true,
      inEvidenza: config.festaInEvidenzaId === c.festa.id,
      inArchivioPubblico: c.festa.inArchivioPubblico === true,
      avvisiAttivi: avvisi.filter((a) => a.attivo).map((a) => ({ id: a.id, testo: a.testo, tipo: a.tipo })),
      avvisiNascosti: avvisi.filter((a) => !a.attivo).length,
      ...(sessione.superadmin
        ? { testiGenerali: { chiSiamo: config.chiSiamo, comeArrivare: config.comeArrivare, indirizzo: config.indirizzo, linkMappe: config.linkMappe, faq: config.faq } }
        : {}),
    };
  },
});

export const upsertEvento = defineTool({
  name: "upsert_evento",
  description:
    "Create an event in the festival program, or update one when eventoId is given (omitted fields stay as they are; null removes fine, luogo or descrizione). " +
    "giorno is YYYY-MM-DD, inizio/fine are HH:mm (an end earlier than the start means after midnight). luogo is the name of a map point. " +
    "The program is public when the festival is featured. Only admins of the festival.",
  schema: z.object({
    festa: festaParam,
    eventoId: z.string().optional(),
    titolo: z.string().trim().min(1).max(120).optional(),
    giorno: ymd.optional(),
    inizio: ora.optional(),
    fine: ora.nullable().optional(),
    luogo: z.string().nullable().optional(),
    descrizione: z.string().trim().max(2000).nullable().optional(),
  }),
  write: true,
  async run(i, { sessione }) {
    const c = await risolviFesta(sessione, i.festa);
    if (!puoModificareProgramma(c.io, c.festa)) throw nonPermesso("solo un admin della festa modifica il programma.");
    const [eventi, punti] = await Promise.all([leggiProgramma(sessione.db, c.festa.id), leggiPunti(sessione.db, c.festa.id)]);
    const esistente = i.eventoId ? eventi.find((e) => e.id === i.eventoId) : undefined;
    if (i.eventoId && !esistente) throw new ToolError("NON_TROVATO: evento inesistente.");
    let puntoId = esistente?.puntoId ?? "";
    if (i.luogo === null) puntoId = "";
    else if (i.luogo !== undefined) puntoId = trovaPerNome(punti, i.luogo, (p) => p.id, (p) => p.nome, "punto della mappa").id;
    const form: EventoForm = {
      titolo: i.titolo ?? esistente?.titolo ?? "",
      giorno: i.giorno ?? (esistente ? dataPerInput(esistente.inizio) : ""),
      inizio: i.inizio ?? (esistente ? formatOra(esistente.inizio) : ""),
      fine: i.fine === null ? "" : (i.fine ?? (esistente?.fine ? formatOra(esistente.fine) : "")),
      puntoId,
      descrizione: i.descrizione === null ? "" : (i.descrizione ?? esistente?.descrizione ?? ""),
    };
    if (!form.titolo || !form.giorno || !form.inizio) throw new ToolError("DATI_MANCANTI: per un nuovo evento servono titolo, giorno e inizio.");
    if (esistente) {
      await aggiornaEvento(sessione.db, c.festa.id, esistente.id, sessione.uid, form);
      return { aggiornato: true, id: esistente.id };
    }
    const id = await creaEvento(sessione.db, c.festa.id, sessione.uid, form, eventi.length);
    return { creato: true, id };
  },
});

export const publishAvviso = defineTool({
  name: "publish_avviso",
  description:
    "Publish a notice (avviso) on the PUBLIC website of the festival (max 500 characters, tipo info or importante). Only admins of the festival. " +
    "Without confirm: true it only returns a preview and writes nothing; ask the user to confirm because everybody will read it.",
  schema: z.object({ festa: festaParam, testo: z.string().trim().min(1).max(500), tipo: z.enum(["info", "importante"]), confirm: z.boolean().optional() }),
  write: true,
  async run({ festa, testo, tipo, confirm }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    if (!puoModificareProgramma(c.io, c.festa)) throw nonPermesso("solo un admin della festa pubblica gli avvisi.");
    const config = await leggiSitoConfig(sessione.db);
    const visibile = config.festaInEvidenzaId === c.festa.id || c.festa.inArchivioPubblico === true;
    const anteprima = requireConfirm(confirm, {
      azione: "pubblicare un avviso sul sito pubblico",
      festa: c.festa.nome,
      testo,
      tipo,
      ...(visibile ? {} : { avvertenza: "Questa festa non è in evidenza né nell'archivio pubblico: l'avviso non si vedrà sul sito finché non lo diventa." }),
    });
    if (anteprima) return anteprima;
    const id = await creaAvviso(sessione.db, c.festa.id, sessione.uid, { testo, tipo });
    return { pubblicato: true, id, visibileAlPubblico: visibile };
  },
});

export const setAvvisoVisibile = defineTool({
  name: "set_avviso_visibile",
  description: "Show or hide a notice on the public website (hiding is safe, no confirmation needed). Only admins of the festival.",
  schema: z.object({ festa: festaParam, avvisoId: z.string().min(1), visibile: z.boolean() }),
  write: true,
  async run({ festa, avvisoId, visibile }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    if (!puoModificareProgramma(c.io, c.festa)) throw nonPermesso("solo un admin della festa modifica gli avvisi.");
    const avvisi = await leggiAvvisi(sessione.db, c.festa.id);
    if (!avvisi.some((a) => a.id === avvisoId)) throw new ToolError("NON_TROVATO: avviso inesistente.");
    await mostraAvviso(sessione.db, c.festa.id, avvisoId, sessione.uid, visibile);
    return { id: avvisoId, visibile };
  },
});

export const setModalitaFesta = defineTool({
  name: "set_modalita_festa",
  description:
    "Turn the festival mode of the public home on or off (on the festival day the home shows what is happening now, notices, program, map, Wi-Fi). " +
    "Works only when the festival is featured. Without confirm: true it only returns a preview.",
  schema: z.object({ festa: festaParam, attiva: z.boolean(), confirm: z.boolean().optional() }),
  write: true,
  async run({ festa, attiva, confirm }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    if (!puoModificarePaginaFesta(c.io, c.festa)) throw nonPermesso("solo un admin della festa cambia la modalità festa.");
    const config = await leggiSitoConfig(sessione.db);
    const anteprima = requireConfirm(confirm, {
      azione: attiva ? "accendere la modalità festa" : "spegnere la modalità festa",
      festa: c.festa.nome,
      adesso: c.festa.modalitaFesta === true ? "accesa" : "spenta",
      ...(config.festaInEvidenzaId === c.festa.id ? {} : { avvertenza: "Questa festa non è in evidenza: il sito non cambierà finché non lo è." }),
    });
    if (anteprima) return anteprima;
    await aggiornaFestaSito(sessione.db, c.festa.id, sessione.uid, { modalitaFesta: attiva });
    return { modalitaFesta: attiva };
  },
});

export const updatePaginaFesta = defineTool({
  name: "update_pagina_festa",
  description:
    "Replace the text of the public page of the festival (max 5000 characters; cover and gallery stay as they are). Only admins of the festival. " +
    "Without confirm: true it only returns a preview with the current and the new text.",
  schema: z.object({ festa: festaParam, testo: z.string().trim().max(5000), confirm: z.boolean().optional() }),
  write: true,
  async run({ festa, testo, confirm }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    if (!puoModificarePaginaFesta(c.io, c.festa)) throw nonPermesso("solo un admin della festa modifica la pagina pubblica.");
    const attuale = c.festa.paginaPubblica;
    const anteprima = requireConfirm(confirm, { azione: "sostituire il testo della pagina pubblica", festa: c.festa.nome, testoAttuale: attuale?.testo ?? "", testoNuovo: testo });
    if (anteprima) return anteprima;
    await aggiornaFestaSito(sessione.db, c.festa.id, sessione.uid, {
      paginaPubblica: { testo: testo || undefined, copertina: attuale?.copertina, galleria: attuale?.galleria ?? [] },
    });
    return { aggiornata: true };
  },
});

export const updateTestiSito = defineTool({
  name: "update_testi_sito",
  description:
    "Change the general texts of the public website: chiSiamo, comeArrivare, indirizzo, linkMappe, faq (a list of {domanda, risposta} that REPLACES all existing ones). " +
    "Fields not passed stay as they are. Superadmin only. Without confirm: true it only returns a preview.",
  schema: z.object({
    chiSiamo: z.string().trim().max(5000).optional(),
    comeArrivare: z.string().trim().max(5000).optional(),
    indirizzo: z.string().trim().max(200).optional(),
    linkMappe: z.string().trim().max(1000).optional(),
    faq: z.array(faqSchema).max(30).optional(),
    confirm: z.boolean().optional(),
  }),
  write: true,
  async run({ confirm, ...cambi }, { sessione }) {
    if (!puoModificareSito({ uid: sessione.uid, superadmin: sessione.superadmin })) throw nonPermesso("i testi generali del sito li modifica solo il superadmin.");
    const config = await leggiSitoConfig(sessione.db);
    const passati = Object.fromEntries(Object.entries(cambi).filter(([, v]) => v !== undefined));
    if (!Object.keys(passati).length) throw new ToolError("DATI_MANCANTI: indica almeno un campo da cambiare.");
    const testi = testiSitoFormSchema.safeParse({
      chiSiamo: config.chiSiamo, comeArrivare: config.comeArrivare, indirizzo: config.indirizzo, linkMappe: config.linkMappe, faq: config.faq, ...passati,
    });
    if (!testi.success) throw new ToolError(`NON_VALIDO: ${testi.error.issues[0]?.message ?? "dati non validi"}`);
    const anteprima = requireConfirm(confirm, { azione: "cambiare i testi generali del sito pubblico", campi: Object.keys(passati), nuovi: passati });
    if (anteprima) return anteprima;
    await salvaSitoConfig(sessione.db, sessione.uid, { ...config, ...testi.data });
    return { aggiornati: Object.keys(passati) };
  },
});

export const sito = [listProgramma, getSito, upsertEvento, publishAvviso, setAvvisoVisibile, setModalitaFesta, updatePaginaFesta, updateTestiSito];
