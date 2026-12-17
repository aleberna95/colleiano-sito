/* eslint-disable @typescript-eslint/no-explicit-any -- risposte JSON dei tool */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLogLevel } from "firebase/firestore";
import { account, admin, chiudiClient, client, svuota } from "../functions/setup";
import { chiudiSessioni, sessionePer, type Sessione } from "@/lib/mcp/identita";
import { ALL_TOOLS } from "@/lib/mcp/tools/registry";
import { giornoPiu } from "@/lib/agenda";
import { creaCommissione } from "@/lib/scritture/commissioni";

// I tool con i permessi dell'utente (SPEC MCP, F4.5): emulatori, quattro ruoli più il referente della seconda commissione.
setLogLevel("silent");

type Persona = { uid: string; sessione: Sessione };
let festaId: string;
let commA: string;
let commB: string;
let sa: Persona;
let anna: Persona; // admin della festa, non superadmin
let rita: Persona; // referente di A
let carlo: Persona; // componente di A
let dora: Persona; // componente di A
let bruno: Persona; // referente di B

async function persona(nome: string, ruoloFesta: "admin" | "membro", commissioni: Record<string, "referente" | "componente"> = {}): Promise<Persona> {
  const call = await client("alessio@test.it");
  const { uid } = await call<{ uid: string }>("creaPersona", {
    festaId, nome, cognome: "Test", email: `${nome}@test.it`, telefono: "333 1234567", ruoloFesta, commissioni,
  });
  await admin().db.doc(`users/${uid}`).update({ accessoClaude: true });
  return { uid, sessione: await sessionePer(uid) };
}

type Risposta = { ok: boolean; dati?: any; errore?: string };
async function chiama(p: Persona, nome: string, input: Record<string, unknown> = {}): Promise<Risposta> {
  const tool = ALL_TOOLS.find((t) => t.definition.name === nome);
  if (!tool) throw new Error(`tool ${nome} non registrato`);
  const r = await tool.handler(input, { sessione: p.sessione });
  return r.ok ? { ok: true, dati: JSON.parse(r.content) } : { ok: false, errore: r.error };
}

const docs = async (percorso: string) => (await admin().db.collection(percorso).get()).docs.map((d) => ({ id: d.id, ...(d.data() as any) }));

beforeEach(async () => {
  await svuota();
  const s = await account("alessio", { superadmin: true });
  await admin().db.doc(`users/${s.uid}`).update({ accessoClaude: true });
  const call = await client(s.email);
  ({ festaId } = await call<{ festaId: string }>("creaFesta", { nome: "Festa prova" }));
  sa = { uid: s.uid, sessione: await sessionePer(s.uid) };
  commA = await creaCommissione(sa.sessione.db, festaId, sa.uid, { nome: "Allestimento", colore: "giallo" }, 1);
  commB = await creaCommissione(sa.sessione.db, festaId, sa.uid, { nome: "Cucina", colore: "verde" }, 2);
  carlo = await persona("carlo", "membro", { [commA]: "componente" });
  dora = await persona("dora", "membro", { [commA]: "componente" });
  rita = await persona("rita", "membro", { [commA]: "referente" });
  bruno = await persona("bruno", "membro", { [commB]: "referente" });
  anna = await persona("anna", "admin");
});

afterEach(async () => {
  await chiudiSessioni();
  await chiudiClient();
});
afterAll(() => chiudiSessioni());

describe("letture", () => {
  it("list_feste, list_persone (senza telefono) e get_festa_overview", async () => {
    const feste = await chiama(carlo, "list_feste");
    expect(feste.dati).toHaveLength(1);
    expect(feste.dati[0]).toMatchObject({ nome: "Festa prova", ruolo: "membro" });

    const persone = await chiama(carlo, "list_persone");
    expect(persone.dati.map((p: any) => p.nome).sort()).toContain("carlo");
    expect(JSON.stringify(persone.dati)).not.toMatch(/333|telefono|@test\.it/);

    const ov = await chiama(carlo, "get_festa_overview");
    expect(ov.ok).toBe(true);
    expect(ov.dati.commissioni.map((c: any) => c.nome)).toEqual(expect.arrayContaining(["Allestimento", "Cucina"]));
  });
});

describe("task", () => {
  it("create_tasks del componente: creato, errore sul singolo elemento, richiesta in un'altra commissione", async () => {
    const r = await chiama(carlo, "create_tasks", {
      tasks: [
        { titolo: "Montare i tavoli", commissione: "allestimento", responsabile: "dora", scadenza: "2027-07-01" },
        { titolo: "Chiedere il camion", commissione: "Allestimento", responsabile: "rita" },
        { titolo: "Comprare la birra", commissione: "Cucina" },
      ],
    });
    expect(r.ok).toBe(true);
    const [uno, due, tre] = r.dati.esiti;
    expect(uno).toMatchObject({ esito: "creato", tipo: "task" });
    expect(uno.whatsapp).toHaveLength(1);
    expect(uno.whatsapp[0].a).toBe("dora");
    expect(uno.link).toMatch(/^https:\/\/colleiano\.it\/gestione\/f\/.+\/task\//);
    expect(due).toMatchObject({ esito: "errore" });
    expect(due.errore).toMatch(/^NON_PERMESSO/);
    expect(tre).toMatchObject({ esito: "creato", tipo: "richiesta" });
    expect(tre.whatsapp[0].a).toBe("bruno");
    expect(r.dati).toMatchObject({ creati: 2, errori: 1 });

    const salvati = await docs(`feste/${festaId}/tasks`);
    expect(salvati).toHaveLength(2);
    expect(salvati.find((t) => t.titolo === "Comprare la birra")).toMatchObject({ stato: "richiesta", responsabileUid: null, richiestoDa: carlo.uid });
  });

  it("senza responsabile un componente riceve un errore sull'elemento", async () => {
    const r = await chiama(carlo, "create_tasks", { tasks: [{ titolo: "Senza nome", commissione: "Allestimento" }] });
    expect(r.dati.esiti[0].errore).toMatch(/^RESPONSABILE_RICHIESTO/);
    expect(await docs(`feste/${festaId}/tasks`)).toHaveLength(0);
  });

  it("nome ambiguo o inesistente: errore con i candidati", async () => {
    const r = await chiama(carlo, "create_tasks", { tasks: [{ titolo: "X", commissione: "Cantina", responsabile: "dora" }] });
    expect(r.dati.esiti[0].errore).toMatch(/NON_TROVATO.*Allestimento, Cucina/s);
  });

  it("update_task: il responsabile chiude, un altro componente non cambia il titolo", async () => {
    const c = await chiama(rita, "create_tasks", { tasks: [{ titolo: "Appendere le luci", commissione: "Allestimento", responsabile: "dora" }] });
    const id = c.dati.esiti[0].id;

    const fatto = await chiama(dora, "update_task", { taskId: id, stato: "fatto" });
    expect(fatto.ok).toBe(true);
    expect((await docs(`feste/${festaId}/tasks`))[0]).toMatchObject({ stato: "fatto" });

    const titolo = await chiama(carlo, "update_task", { taskId: id, titolo: "Altro titolo" });
    expect(titolo.ok).toBe(false);
    expect(titolo.errore).toMatch(/^NON_PERMESSO/);
    expect((await docs(`feste/${festaId}/tasks`))[0].titolo).toBe("Appendere le luci");

    const bloccato = await chiama(rita, "update_task", { taskId: id, stato: "bloccato" });
    expect(bloccato.errore).toMatch(/motivo/);
  });

  it("update_task: la checklist e il responsabile (referente)", async () => {
    const c = await chiama(rita, "create_tasks", { tasks: [{ titolo: "Pulizie", commissione: "Allestimento", responsabile: "dora" }] });
    const id = c.dati.esiti[0].id;
    const a = await chiama(rita, "update_task", { taskId: id, checklist: { aggiungi: ["Scope", "Sacchi"] }, scadenza: "2027-07-02", urgente: true });
    expect(a.ok).toBe(true);
    const b = await chiama(dora, "update_task", { taskId: id, checklist: { spunta: ["scope"] } });
    expect(b.ok).toBe(true);
    const t = (await docs(`feste/${festaId}/tasks`))[0];
    expect(t.checklist.map((v: any) => [v.testo, v.fatto])).toEqual([["Scope", true], ["Sacchi", false]]);
    expect(t).toMatchObject({ priorita: "urgente" });

    const ass = await chiama(rita, "update_task", { taskId: id, responsabile: "carlo" });
    expect(ass.dati.whatsapp[0].a).toBe("carlo");
    const nonRef = await chiama(dora, "update_task", { taskId: id, responsabile: "dora" });
    expect(nonRef.errore).toMatch(/^NON_PERMESSO/);

    const g = await chiama(dora, "get_task", { taskId: id });
    expect(g.dati.cosaPosso).toMatchObject({ gestire: false, commentare: true });
    expect(g.dati.checklist).toHaveLength(2);
    expect(g.dati.storico.length).toBeGreaterThanOrEqual(0);
  });

  it("decide_request: il referente di B accetta, quello di A non può", async () => {
    const c = await chiama(carlo, "create_tasks", { tasks: [{ titolo: "Comprare la birra", commissione: "Cucina" }] });
    const id = c.dati.esiti[0].id;

    const no = await chiama(rita, "decide_request", { taskId: id, decisione: "accetta", responsabile: "bruno" });
    expect(no.errore).toMatch(/^NON_PERMESSO/);

    const manca = await chiama(bruno, "decide_request", { taskId: id, decisione: "rifiuta" });
    expect(manca.errore).toMatch(/^MOTIVO_RICHIESTO/);

    const ok = await chiama(bruno, "decide_request", { taskId: id, decisione: "accetta", responsabile: "bruno" });
    expect(ok.ok).toBe(true);
    expect(ok.dati.whatsapp.map((w: any) => w.a)).toContain("carlo");
    expect((await docs(`feste/${festaId}/tasks`))[0]).toMatchObject({ stato: "da_fare", responsabileUid: bruno.uid });
  });

  it("add_comment e list_tasks con filtri", async () => {
    const c = await chiama(rita, "create_tasks", {
      tasks: [
        { titolo: "Uno", commissione: "Allestimento", responsabile: "dora", scadenza: "2020-01-01" },
        { titolo: "Due", commissione: "Allestimento", scadenza: "2030-01-01" },
      ],
    });
    const id = c.dati.esiti[0].id;
    expect((await chiama(carlo, "add_comment", { taskId: id, testo: "Ci penso io a portare le scale" })).ok).toBe(true);
    expect(await docs(`feste/${festaId}/tasks/${id}/commenti`)).toHaveLength(1);

    const scaduti = await chiama(carlo, "list_tasks", { filtro: "scaduti" });
    expect(scaduti.dati.tasks.map((t: any) => t.titolo)).toEqual(["Uno"]);
    const daAss = await chiama(carlo, "list_tasks", { filtro: "da_assegnare" });
    expect(daAss.dati.tasks.map((t: any) => t.titolo)).toEqual(["Due"]);
    const miei = await chiama(dora, "list_tasks", { soloMiei: true });
    expect(miei.dati.tasks.map((t: any) => t.titolo)).toEqual(["Uno"]);
  });
});

describe("spese", () => {
  const spesa = { commissione: "Allestimento", descrizione: "Corde", importo: 12.5, pagatoDa: "io" };

  it("create_spesa: categoria sbagliata → errore con l'elenco; giusta → in attesa", async () => {
    const sbagliata = await chiama(carlo, "create_spesa", { ...spesa, categoria: "Fuochi" });
    expect(sbagliata.errore).toMatch(/^CATEGORIA_NON_VALIDA.*Categorie: /);
    expect(await docs(`feste/${festaId}/movimenti`)).toHaveLength(0);

    const giusta = await chiama(carlo, "create_spesa", { ...spesa, categoria: "altro" });
    expect(giusta.ok).toBe(true);
    expect(giusta.dati).toMatchObject({ stato: "in_attesa", importoEuro: 12.5 });
    expect(giusta.dati.whatsapp.map((w: any) => w.a)).toContain("anna");
    const [m] = await docs(`feste/${festaId}/movimenti`);
    expect(m).toMatchObject({ importoCents: 1250, stato: "in_attesa", categoria: "Altro", pagatoDa: { tipo: "anticipata", beneficiarioUid: carlo.uid } });
  });

  it("decide_spese: il componente no; l'admin prima vede l'anteprima, poi approva con confirm", async () => {
    const c = await chiama(carlo, "create_spesa", { ...spesa, categoria: "Altro" });
    const id = c.dati.id;

    const no = await chiama(carlo, "decide_spese", { spese: [id], decisione: "approva", confirm: true });
    expect(no.errore).toMatch(/^NON_PERMESSO/);

    const anteprima = await chiama(anna, "decide_spese", { spese: [id], decisione: "approva" });
    expect(anteprima.dati).toMatchObject({ confirmationRequired: true });
    expect(anteprima.dati.preview.daDecidere[0]).toMatchObject({ id, descrizione: "Corde", importoEuro: 12.5 });
    expect((await docs(`feste/${festaId}/movimenti`))[0].stato).toBe("in_attesa");

    const ok = await chiama(anna, "decide_spese", { spese: [id], decisione: "approva", confirm: true });
    expect(ok.dati).toMatchObject({ decise: 1, esito: "approvate" });
    expect(ok.dati.whatsapp.map((w: any) => w.a)).toEqual(["carlo"]);
    expect((await docs(`feste/${festaId}/movimenti`))[0].stato).toBe("approvata");

    const cassa = await chiama(anna, "get_cassa");
    expect(cassa.dati).toMatchObject({ approvatoEuro: 12.5 });
    expect(cassa.dati.chiDeveRicevere[0]).toMatchObject({ nome: "carlo", daRimborsareEuro: 12.5 });
  });

  it("decide_spese: la propria spesa di un admin non si decide; rifiuto senza motivo", async () => {
    const c = await chiama(anna, "create_spesa", { ...spesa, categoria: "Altro" });
    const mia = await chiama(anna, "decide_spese", { spese: [c.dati.id], decisione: "approva", confirm: true });
    expect(mia.errore).toMatch(/^NON_PERMESSO.*tua spesa/);
    const senza = await chiama(sa, "decide_spese", { spese: [c.dati.id], decisione: "rifiuta" });
    expect(senza.errore).toMatch(/^MOTIVO_RICHIESTO/);
  });

  it("register_entrata: solo admin, con confirm", async () => {
    const input = { descrizione: "Sponsor bar", importo: 300 };
    expect((await chiama(carlo, "register_entrata", { ...input, confirm: true })).errore).toMatch(/^NON_PERMESSO/);
    const anteprima = await chiama(anna, "register_entrata", input);
    expect(anteprima.dati).toMatchObject({ confirmationRequired: true });
    expect(await docs(`feste/${festaId}/movimenti`)).toHaveLength(0);
    const ok = await chiama(anna, "register_entrata", { ...input, confirm: true });
    expect(ok.ok).toBe(true);
    expect((await docs(`feste/${festaId}/movimenti`))[0]).toMatchObject({ tipo: "entrata", importoCents: 30000, stato: "approvata" });
    expect((await chiama(carlo, "get_cassa")).dati).toMatchObject({ entrateEuro: 300 });
  });
});

describe("sito", () => {
  it("publish_avviso: anteprima senza confirm, poi pubblicato; il componente no", async () => {
    const input = { testo: "Si balla anche con la pioggia", tipo: "info" };
    expect((await chiama(carlo, "publish_avviso", { ...input, confirm: true })).errore).toMatch(/^NON_PERMESSO/);
    const anteprima = await chiama(anna, "publish_avviso", input);
    expect(anteprima.dati).toMatchObject({ confirmationRequired: true });
    expect(anteprima.dati.preview.avvertenza).toMatch(/non è in evidenza/);
    expect(await docs(`feste/${festaId}/avvisi`)).toHaveLength(0);

    const ok = await chiama(anna, "publish_avviso", { ...input, confirm: true });
    expect(ok.dati).toMatchObject({ pubblicato: true });
    expect(await docs(`feste/${festaId}/avvisi`)).toHaveLength(1);

    const nasc = await chiama(anna, "set_avviso_visibile", { avvisoId: ok.dati.id, visibile: false });
    expect(nasc.ok).toBe(true);
    expect((await chiama(carlo, "get_sito")).dati).toMatchObject({ avvisiAttivi: [], avvisiNascosti: 1 });
  });

  it("update_testi_sito: l'admin non superadmin no, il superadmin sì (campi non passati restano)", async () => {
    expect((await chiama(anna, "update_testi_sito", { chiSiamo: "Ciao", confirm: true })).errore).toMatch(/^NON_PERMESSO/);

    const anteprima = await chiama(sa, "update_testi_sito", { chiSiamo: "Siamo il comitato" });
    expect(anteprima.dati).toMatchObject({ confirmationRequired: true });
    expect((await admin().db.doc("sito/config").get()).exists).toBe(false);

    await chiama(sa, "update_testi_sito", { indirizzo: "Piazza 1", confirm: true });
    const ok = await chiama(sa, "update_testi_sito", { chiSiamo: "Siamo il comitato", faq: [{ domanda: "Si paga?", risposta: "No" }], confirm: true });
    expect(ok.ok).toBe(true);
    expect((await admin().db.doc("sito/config").get()).data()).toMatchObject({ chiSiamo: "Siamo il comitato", indirizzo: "Piazza 1", faq: [{ domanda: "Si paga?", risposta: "No" }] });
    expect((await chiama(carlo, "get_sito")).dati.testiGenerali).toBeUndefined();
    expect((await chiama(sa, "get_sito")).dati.testiGenerali).toMatchObject({ indirizzo: "Piazza 1" });
  });

  it("update_pagina_festa e set_modalita_festa: anteprima, poi scrittura", async () => {
    expect((await chiama(anna, "update_pagina_festa", { testo: "Benvenuti" })).dati).toMatchObject({ confirmationRequired: true });
    expect((await admin().db.doc(`feste/${festaId}`).get()).data()!.paginaPubblica?.testo).toBeUndefined();
    expect((await chiama(anna, "update_pagina_festa", { testo: "Benvenuti", confirm: true })).ok).toBe(true);
    expect((await admin().db.doc(`feste/${festaId}`).get()).data()!.paginaPubblica).toMatchObject({ testo: "Benvenuti", galleria: [] });

    expect((await chiama(anna, "set_modalita_festa", { attiva: true })).dati).toMatchObject({ confirmationRequired: true });
    expect((await chiama(anna, "set_modalita_festa", { attiva: true, confirm: true })).ok).toBe(true);
    expect((await admin().db.doc(`feste/${festaId}`).get()).data()!.modalitaFesta).toBe(true);
    expect((await chiama(carlo, "set_modalita_festa", { attiva: false, confirm: true })).errore).toMatch(/^NON_PERMESSO/);
  });

  it("upsert_evento: crea, aggiorna con i campi omessi invariati, dopo mezzanotte; list_programma", async () => {
    expect((await chiama(carlo, "upsert_evento", { titolo: "Musica", giorno: "2027-07-10", inizio: "21:00" })).errore).toMatch(/^NON_PERMESSO/);
    const c = await chiama(anna, "upsert_evento", { titolo: "Musica dal vivo", giorno: "2027-07-10", inizio: "21:00", fine: "01:00" });
    expect(c.dati).toMatchObject({ creato: true });
    const dopo = await chiama(anna, "upsert_evento", { eventoId: c.dati.id, titolo: "Concerto" });
    expect(dopo.dati).toMatchObject({ aggiornato: true });
    const luogo = await chiama(anna, "upsert_evento", { eventoId: c.dati.id, luogo: "Palco" });
    expect(luogo.errore).toMatch(/^NON_TROVATO/);

    const p = await chiama(carlo, "list_programma");
    expect(p.dati).toEqual([{ giorno: "2027-07-10", eventi: [expect.objectContaining({ titolo: "Concerto", inizio: "21:00", fine: "01:00", luogo: null })] }]);
  });
});

describe("agenda", () => {
  const domani = () => giornoPiu(new Date(), 1);
  const ap = (festa = festaId) => docs(`feste/${festa}/appuntamenti`);
  /** Numeri di telefono, email e id lunghi non devono comparire nelle risposte. */
  const senzaDatiPrivati = (dati: unknown) => {
    const testo = JSON.stringify(dati).replace(/[A-Za-z0-9]{15,}/g, "ID");
    expect(testo).not.toMatch(/\d{8,}/);
    expect(testo).not.toContain("@");
  };

  const slugA = async () => (await chiama(sa, "list_feste")).dati.find((f: any) => f.id === festaId).slug as string;

  /** Seconda festa: anna è solo membro, ugo esiste solo lì. */
  async function festaAltra() {
    const call = await client("alessio@test.it");
    const { festaId: id } = await call<{ festaId: string }>("creaFesta", { nome: "Festa altra" });
    await call("creaPersona", { festaId: id, nome: "anna", cognome: "Test", email: "anna@test.it", telefono: "333 1234567", ruoloFesta: "membro", commissioni: {} });
    await call("creaPersona", { festaId: id, nome: "ugo", cognome: "Test", email: "ugo@test.it", telefono: "333 7654321", ruoloFesta: "membro", commissioni: {} });
    const slug = (await chiama(sa, "list_feste")).dati.find((f: any) => f.id === id).slug as string;
    return { id, slug };
  }

  it("flusso: l'admin crea, lista, sposta, annulla; la lista nasconde gli annullati; il membro legge ma non scrive", async () => {
    const giorno = domani();
    const c = await chiama(anna, "upsert_appuntamento", { titolo: "Riunione di team", giorno, ora: "09:00", luogo: "Circolo", note: "Portare il verbale" });
    expect(c.ok, c.errore).toBe(true);
    expect(c.dati.esito).toBe("creato");
    expect(c.dati.appuntamento).toMatchObject({ titolo: "Riunione di team", tipoAppuntamento: "riunione", inizio: `${giorno}T09:00`, fine: null, tuttoIlGiorno: false, quandoInParole: expect.stringMatching(/^Domani alle 09:00$|^Tra /), luogo: "Circolo", partecipanti: ["Tutti"], annullato: false });
    expect(c.dati.appuntamento.link).toMatch(/^https:\/\/colleiano\.it\/gestione\/f\/.+\/agenda\/.+/);
    expect(c.dati.appuntamento.promemoriaWhatsapp).toMatch(/^https:\/\/wa\.me\/\?text=Promemoria%3A%20Riunione%20di%20team/);
    expect(c.dati.whatsapp).toEqual([{ a: "Gruppo", link: expect.stringMatching(/^https:\/\/wa\.me\/\?text=/) }]);
    const id = c.dati.appuntamento.id;
    expect(await ap()).toHaveLength(1);
    expect((await ap())[0]).toMatchObject({ annullato: false, createdBy: anna.uid, tuttoIlGiorno: false });

    const l = await chiama(anna, "list_appuntamenti");
    expect(l.dati).toMatchObject({ totale: 1, mostrati: 1 });
    expect(l.dati.voci[0]).toMatchObject({ tipo: "appuntamento", id, note: "Portare il verbale" });

    // Sposta di orario: proposta "cambio di programma", stesso giorno.
    const s = await chiama(anna, "upsert_appuntamento", { id, ora: "10:30" });
    expect(s.dati.esito).toBe("modificato");
    expect(s.dati.appuntamento.inizio).toBe(`${giorno}T10:30`);
    expect(decodeURIComponent(s.dati.whatsapp[0].link)).toContain("Cambio di programma: Riunione di team");
    // Un cambio che non riguarda giorno, ora o luogo non propone nulla; nessuna modifica = nessuna scrittura.
    const t = await chiama(anna, "upsert_appuntamento", { id, titolo: "Riunione del comitato" });
    expect(t.dati).toMatchObject({ esito: "modificato", whatsapp: [] });
    const n = await chiama(anna, "upsert_appuntamento", { id, titolo: "Riunione del comitato" });
    expect(n.dati).toMatchObject({ esito: "nessuna_modifica", whatsapp: [] });

    // Il membro semplice legge, ma niente promemoria e nessuna scrittura.
    const m = await chiama(carlo, "list_appuntamenti");
    expect(m.ok).toBe(true);
    expect(m.dati.voci).toHaveLength(1);
    for (const v of m.dati.voci) expect(v.promemoriaWhatsapp).toBeNull();
    const no = await chiama(carlo, "upsert_appuntamento", { id, titolo: "Hackerato" });
    expect(no.errore).toMatch(/^NON_PERMESSO/);
    const noNuovo = await chiama(rita, "upsert_appuntamento", { titolo: "Altro", giorno });
    expect(noNuovo.errore).toMatch(/^NON_PERMESSO/);
    expect((await ap())[0].titolo).toBe("Riunione del comitato");

    // Annulla: avviso al gruppo, sparisce dalla lista, torna con includiAnnullati; ripristina.
    const a = await chiama(anna, "upsert_appuntamento", { id, annullato: true });
    expect(a.dati.esito).toBe("annullato");
    expect(a.dati.appuntamento).toMatchObject({ annullato: true, promemoriaWhatsapp: null });
    expect(decodeURIComponent(a.dati.whatsapp[0].link)).toContain("Annullato: Riunione del comitato");
    expect((await chiama(anna, "list_appuntamenti")).dati.totale).toBe(0);
    expect((await chiama(anna, "list_appuntamenti", { includiAnnullati: true })).dati.voci[0]).toMatchObject({ id, annullato: true });
    expect((await ap())[0].annullato).toBe(true); // nessuna cancellazione
    const r = await chiama(anna, "upsert_appuntamento", { id, annullato: false });
    expect(r.dati.esito).toBe("ripristinato");
    expect(decodeURIComponent(r.dati.whatsapp[0].link)).toContain("Promemoria: Riunione del comitato");
    expect(await ap()).toHaveLength(1);
  });

  it("le date sono in ora italiana (estate: 09:00 locali, non 07:00 UTC) e il tutto-il-giorno non ha orario", async () => {
    const c = await chiama(anna, "upsert_appuntamento", { titolo: "Sopralluogo", tipo: "sopralluogo", giorno: "2027-07-10", ora: "09:00", oraFine: "10:30" });
    expect(c.dati.appuntamento).toMatchObject({ inizio: "2027-07-10T09:00", fine: "2027-07-10T10:30" });
    const [salvato] = await ap();
    expect(salvato.inizio.toDate().toISOString()).toBe("2027-07-10T07:00:00.000Z");

    const g = await chiama(anna, "upsert_appuntamento", { titolo: "Ferragosto", giorno: "2027-08-15" });
    expect(g.dati.appuntamento).toMatchObject({ inizio: "2027-08-15", fine: null, tuttoIlGiorno: true });

    // Solo il giorno cambia: ora e durata restano.
    const spostato = await chiama(anna, "upsert_appuntamento", { id: c.dati.appuntamento.id, giorno: "2027-07-11" });
    expect(spostato.dati.appuntamento).toMatchObject({ inizio: "2027-07-11T09:00", fine: "2027-07-11T10:30" });
    // oraFine: null toglie la fine; ora: null lo rende "tutto il giorno".
    expect((await chiama(anna, "upsert_appuntamento", { id: c.dati.appuntamento.id, oraFine: null })).dati.appuntamento.fine).toBeNull();
    expect((await chiama(anna, "upsert_appuntamento", { id: c.dati.appuntamento.id, ora: null })).dati.appuntamento).toMatchObject({ inizio: "2027-07-11", tuttoIlGiorno: true });

    const lista = await chiama(carlo, "list_appuntamenti", { dal: "2027-07-01", al: "2027-08-31" });
    expect(lista.dati.voci.map((v: any) => v.titolo)).toEqual(["Sopralluogo", "Ferragosto"]);
    expect((await chiama(carlo, "list_appuntamenti", { dal: "2027-07-01", al: "2027-12-31" })).errore).toMatch(/^INTERVALLO_TROPPO_LUNGO/);
    expect((await chiama(carlo, "list_appuntamenti", { dal: "2027-07-10", al: "2027-07-01" })).errore).toMatch(/^INTERVALLO_NON_VALIDO/);
    expect((await chiama(anna, "upsert_appuntamento", { titolo: "X", giorno: "2027-02-30" })).errore).toMatch(/^DATA_NON_VALIDA/);
    expect((await chiama(anna, "upsert_appuntamento", { titolo: "X", giorno: "2027-02-10", ora: "25:00" })).errore).toMatch(/^ORA_NON_VALIDA/);
    expect((await chiama(anna, "upsert_appuntamento", { giorno: "2027-02-10" })).errore).toMatch(/^DATI_MANCANTI/);
    expect((await chiama(anna, "upsert_appuntamento", { id: "inesistente", titolo: "X" })).errore).toMatch(/^NON_TROVATO/);
  });

  it("admin della festa A e solo membro in B: in B niente scrittura, in A sì (il permesso è sulla festa dell'appuntamento)", async () => {
    const b = await festaAltra();
    const no = await chiama(anna, "upsert_appuntamento", { festa: b.slug, titolo: "Non qui", giorno: domani(), ora: "09:00" });
    expect(no.ok).toBe(false);
    expect(no.errore).toMatch(/^NON_PERMESSO/);
    expect(await ap(b.id)).toHaveLength(0);
    // In B legge, ma senza promemoria.
    await admin().db.collection(`feste/${b.id}/appuntamenti`).add({
      titolo: "Riunione B", tipo: "riunione", inizio: new Date(Date.now() + 86_400_000), tuttoIlGiorno: false, partecipantiUids: [], annullato: false,
      createdAt: new Date(), createdBy: sa.uid, updatedAt: new Date(), updatedBy: sa.uid,
    });
    const l = await chiama(anna, "list_appuntamenti", { festa: b.slug });
    expect(l.dati.voci).toHaveLength(1);
    expect(l.dati.voci[0].promemoriaWhatsapp).toBeNull();
    // In A scrive.
    expect((await chiama(anna, "upsert_appuntamento", { festa: await slugA(), titolo: "Qui sì", giorno: domani(), ora: "09:00" })).ok).toBe(true);
    expect(await ap()).toHaveLength(1);
    // Anche il superadmin scrive in B.
    expect((await chiama(sa, "upsert_appuntamento", { festa: b.slug, titolo: "Dal superadmin", giorno: domani() })).ok).toBe(true);
    expect(await ap(b.id)).toHaveLength(2);
  });

  it("festa archiviata: l'admin riceve NON_PERMESSO e non scrive, il superadmin sì; la lettura resta", async () => {
    const giorno = domani();
    const c = await chiama(anna, "upsert_appuntamento", { titolo: "Prima dell'archivio", giorno, ora: "09:00" });
    const id = c.dati.appuntamento.id;
    await admin().db.doc(`feste/${festaId}`).update({ stato: "archiviata" });
    const slug = (await chiama(sa, "list_feste")).dati[0].slug as string;

    const no = await chiama(anna, "upsert_appuntamento", { festa: slug, titolo: "Dopo l'archivio", giorno });
    expect(no.errore).toMatch(/^NON_PERMESSO.*archiviata/);
    const noMod = await chiama(anna, "upsert_appuntamento", { festa: slug, id, annullato: true });
    expect(noMod.errore).toMatch(/^NON_PERMESSO/);
    expect(await ap()).toHaveLength(1);
    expect((await ap())[0].annullato).toBe(false);

    const l = await chiama(anna, "list_appuntamenti", { festa: slug });
    expect(l.dati.voci).toHaveLength(1);
    expect(l.dati.voci[0].promemoriaWhatsapp).toBeNull();

    const ok = await chiama(sa, "upsert_appuntamento", { festa: slug, titolo: "Dal superadmin", giorno });
    expect(ok.ok, ok.errore).toBe(true);
    expect(await ap()).toHaveLength(2);
    expect((await chiama(sa, "list_appuntamenti", { festa: slug })).dati.voci[0].promemoriaWhatsapp).toMatch(/^https:\/\/wa\.me\//);
  });

  it("partecipanti, commissione e task devono esistere nella festa (e le persone essere attive)", async () => {
    const giorno = domani();
    await festaAltra(); // ugo esiste solo nell'altra festa
    const festa = await slugA();
    await admin().db.doc(`feste/${festaId}/membri/${dora.uid}`).update({ attivo: false });

    const disattivata = await chiama(anna, "upsert_appuntamento", { festa, titolo: "Con Dora", giorno, partecipanti: ["dora"] });
    expect(disattivata.errore).toMatch(/^NON_TROVATO/);
    const altraFesta = await chiama(anna, "upsert_appuntamento", { festa, titolo: "Con Ugo", giorno, partecipanti: ["ugo"] });
    expect(altraFesta.errore).toMatch(/^NON_TROVATO/);
    const task = await chiama(anna, "upsert_appuntamento", { festa, titolo: "Task fantasma", giorno, taskId: "inesistente" });
    expect(task.errore).toMatch(/^NON_TROVATO/);
    const comm = await chiama(anna, "upsert_appuntamento", { festa, titolo: "Commissione fantasma", giorno, commissione: "Pirotecnica" });
    expect(comm.errore).toMatch(/^NON_TROVATO/);
    expect(await ap()).toHaveLength(0);

    const t = await chiama(rita, "create_tasks", { festa, tasks: [{ titolo: "Pulizie", commissione: "Allestimento", responsabile: "carlo" }] });
    const ok = await chiama(anna, "upsert_appuntamento", {
      festa, titolo: "Con Carlo e Rita", giorno, ora: "18:00", partecipanti: ["carlo", "rita", "carlo"], commissione: "Allestimento", taskId: t.dati.esiti[0].id, tipo: "call", linkCall: "https://meet.example.com/abc",
    });
    expect(ok.ok, ok.errore).toBe(true);
    expect(ok.dati.appuntamento).toMatchObject({
      partecipanti: ["carlo", "rita"], commissione: "Allestimento", task: { id: t.dati.esiti[0].id, titolo: "Pulizie" }, linkCall: "https://meet.example.com/abc", tipoAppuntamento: "call",
    });
    expect((await ap())[0].partecipantiUids.sort()).toEqual([carlo.uid, rita.uid].sort());
    // Tutti: null azzera, commissione null = tutto il comitato.
    const tutti = await chiama(anna, "upsert_appuntamento", { festa, id: ok.dati.appuntamento.id, partecipanti: null, commissione: null, taskId: null, linkCall: null });
    expect(tutti.dati.appuntamento).toMatchObject({ partecipanti: ["Tutti"], commissione: null, task: null, linkCall: null });
    const salvato = (await ap())[0];
    expect(salvato.commissioneId).toBeUndefined();
    expect(salvato.taskId).toBeUndefined();
    expect(salvato.linkCall).toBeUndefined();
  });

  it("linkCall http è un input non valido e non scrive nulla", async () => {
    const r = await chiama(anna, "upsert_appuntamento", { titolo: "Call", giorno: domani(), ora: "09:00", linkCall: "http://meet.example.com/x" });
    expect(r.ok).toBe(false);
    expect(r.errore).toMatch(/^Invalid input/);
    expect(await ap()).toHaveLength(0);
  });

  it("filtri di list_appuntamenti e scadenze dei task (aperti sì, fatti no); get_festa_overview", async () => {
    const giorno = domani();
    await chiama(anna, "upsert_appuntamento", { titolo: "Per tutti", giorno, ora: "09:00" });
    await chiama(anna, "upsert_appuntamento", { titolo: "Solo Carlo", giorno, ora: "10:00", partecipanti: ["carlo"], commissione: "Allestimento" });
    await chiama(anna, "upsert_appuntamento", { titolo: "Solo Bruno", giorno, ora: "11:00", partecipanti: ["bruno"], commissione: "Cucina" });
    await chiama(anna, "upsert_appuntamento", { titolo: "Quarto", giorno: giornoPiu(new Date(), 3), ora: "12:00" });
    const nomi = (r: Risposta) => r.dati.voci.map((v: any) => v.titolo);

    expect(nomi(await chiama(carlo, "list_appuntamenti"))).toEqual(["Per tutti", "Solo Carlo", "Solo Bruno", "Quarto"]);
    expect(nomi(await chiama(carlo, "list_appuntamenti", { soloMiei: true }))).toEqual(["Per tutti", "Solo Carlo", "Quarto"]);
    expect(nomi(await chiama(carlo, "list_appuntamenti", { persona: "bruno" }))).toEqual(["Per tutti", "Solo Bruno", "Quarto"]);
    expect(nomi(await chiama(carlo, "list_appuntamenti", { commissione: "Cucina" }))).toEqual(["Solo Bruno"]);
    expect(nomi(await chiama(carlo, "list_appuntamenti", { periodo: "domani" }))).toEqual(["Per tutti", "Solo Carlo", "Solo Bruno"]);
    expect(nomi(await chiama(carlo, "list_appuntamenti", { periodo: "oggi" }))).toEqual([]);

    const aperto = await chiama(rita, "create_tasks", { tasks: [{ titolo: "Da chiudere", commissione: "Allestimento", responsabile: "carlo", scadenza: giorno }] });
    const fatto = await chiama(rita, "create_tasks", { tasks: [{ titolo: "Già fatto", commissione: "Allestimento", responsabile: "carlo", scadenza: giorno }] });
    await chiama(rita, "update_task", { taskId: fatto.dati.esiti[0].id, stato: "fatto" });
    const con = await chiama(carlo, "list_appuntamenti", { includiScadenze: true, periodo: "domani" });
    expect(con.dati.voci.filter((v: any) => v.tipo === "scadenzaTask")).toEqual([
      expect.objectContaining({ taskId: aperto.dati.esiti[0].id, titolo: "Da chiudere", giorno, commissione: "Allestimento", responsabile: "carlo", urgente: false }),
    ]);
    expect((await chiama(carlo, "list_appuntamenti", { periodo: "domani" })).dati.voci.some((v: any) => v.tipo === "scadenzaTask")).toBe(false);

    const ov = await chiama(carlo, "get_festa_overview");
    expect(ov.dati.prossimiAppuntamenti.map((v: any) => v.titolo)).toEqual(["Per tutti", "Solo Carlo", "Solo Bruno"]);
    expect(ov.dati.prossimiAppuntamenti[0]).not.toHaveProperty("note");
    expect(ov.dati.prossimiAppuntamenti[0].promemoriaWhatsapp).toBeNull();
    expect((await chiama(anna, "get_festa_overview")).dati.prossimiAppuntamenti[0].promemoriaWhatsapp).toMatch(/^https:\/\/wa\.me\//);
  });

  it("nessuna risposta contiene telefoni o email", async () => {
    const giorno = domani();
    const c = await chiama(anna, "upsert_appuntamento", { titolo: "Riunione", giorno, ora: "09:00", partecipanti: ["carlo", "dora"], note: "Si parla di tutto" });
    senzaDatiPrivati(c.dati);
    for (const [p, nome] of [[anna, "list_appuntamenti"], [carlo, "list_appuntamenti"], [carlo, "get_festa_overview"]] as const) {
      const r = await chiama(p, nome, nome === "list_appuntamenti" ? { includiScadenze: true } : {});
      senzaDatiPrivati(r.dati);
    }
  });
});

describe("verbali", () => {
  const vb = () => docs(`feste/${festaId}/verbali`);
  const tk = () => docs(`feste/${festaId}/tasks`);

  /** Un task già esistente (creato dall'admin) da collegare. */
  async function taskEsistente(titolo = "Lista sponsor") {
    const r = await chiama(anna, "create_tasks", { tasks: [{ titolo, commissione: "Allestimento", responsabile: "dora" }] });
    return r.dati.esiti[0].id as string;
  }

  it("flusso: l'admin salva con 2 nuove task e 1 collegata; get_verbale le restituisce tutte e 3", async () => {
    const esistente = await taskEsistente();
    const r = await chiama(anna, "save_verbale", {
      titolo: "Riunione intrattenimento",
      giorno: "2026-12-17",
      commissione: "Allestimento",
      presenti: ["carlo", "Simone"],
      altriPresenti: "Stefano",
      testo: "Minuta\n* uno\n* due",
      decisioni: ["Festa sabato 3 luglio 2027", "  ", "Il concerto si ridimensiona in base agli sponsor"],
      puntiAperti: ["Parcheggi", "Piano di sicurezza"],
      nuoveTasks: [
        { titolo: "Trekking", commissione: "Allestimento", responsabile: "dora" },
        { titolo: "Lancio della scopa", commissione: "Allestimento", responsabile: "carlo", scadenza: "2027-05-01" },
      ],
      collegaTasks: [esistente],
    });
    expect(r.ok, r.errore).toBe(true);
    expect(r.dati.verbale).toMatchObject({ creato: true, titolo: "Riunione intrattenimento", giorno: "2026-12-17", decisioni: 2, puntiAperti: 2 });
    expect(r.dati.verbale.link).toMatch(/^https:\/\/colleiano\.it\/gestione\/f\/.+\/verbali\/.+/);
    expect(r.dati.tasks).toMatchObject({ create: 2, collegate: 1, errori: 0 });
    expect(r.dati.whatsapp.condividi).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(decodeURIComponent(r.dati.whatsapp.condividi)).toContain("Festa sabato 3 luglio 2027");

    const id = r.dati.verbale.id;
    const [salvato] = await vb();
    expect(salvato).toMatchObject({ id, titolo: "Riunione intrattenimento", eliminato: false, altriPresenti: "Stefano, Simone", commissioneId: commA });
    expect(salvato.presentiUids).toEqual([carlo.uid]);
    expect(salvato.decisioni.map((d: any) => d.testo)).toEqual(["Festa sabato 3 luglio 2027", "Il concerto si ridimensiona in base agli sponsor"]);
    expect(salvato.decisioni.every((d: any) => d.id.length >= 1)).toBe(true);
    expect((await tk()).filter((t) => t.verbaleId === id)).toHaveLength(3);

    const g = await chiama(carlo, "get_verbale", { verbaleId: id });
    expect(g.ok, g.errore).toBe(true);
    expect(g.dati).toMatchObject({ id, titolo: "Riunione intrattenimento", commissione: "Allestimento", presenti: ["carlo"], altriPresenti: "Stefano, Simone", appuntamento: null });
    expect(g.dati.testo).toContain("* uno");
    expect(g.dati.tasks.map((t: any) => t.titolo).sort()).toEqual(["Lancio della scopa", "Lista sponsor", "Trekking"]);
    expect(g.dati.tasks[0]).toMatchObject({ statoInParole: expect.any(String), link: expect.stringMatching(/\/task\//) });
  });

  it("aggiornamento con verbaleId: cambia solo i campi passati; decisioni sostituisce l'elenco", async () => {
    const c = await chiama(anna, "save_verbale", { titolo: "Prima", giorno: "2026-12-17", testo: "Testo", decisioni: ["A", "B"], puntiAperti: ["P"] });
    const id = c.dati.verbale.id;
    const u = await chiama(anna, "save_verbale", { verbaleId: id, titolo: "Dopo", decisioni: ["C"] });
    expect(u.ok, u.errore).toBe(true);
    expect(u.dati.verbale).toMatchObject({ id, creato: false, titolo: "Dopo", decisioni: 1, puntiAperti: 1 });
    const [v] = await vb();
    expect(v).toMatchObject({ titolo: "Dopo", testo: "Testo", giorno: expect.anything() });
    expect(v.decisioni.map((d: any) => d.testo)).toEqual(["C"]);
    expect(v.puntiAperti.map((d: any) => d.testo)).toEqual(["P"]);
    expect(v.updatedBy).toBe(anna.uid);
    expect(v.createdBy).toBe(anna.uid);

    // commissione: null la toglie; una commissione la rimette
    await chiama(anna, "save_verbale", { verbaleId: id, commissione: "Cucina" });
    expect((await vb())[0].commissioneId).toBe(commB);
    await chiama(anna, "save_verbale", { verbaleId: id, commissione: null });
    expect((await vb())[0].commissioneId).toBeUndefined();

    // senza contenuto non si salva
    const vuoto = await chiama(anna, "save_verbale", { verbaleId: id, testo: "", decisioni: [], puntiAperti: [] });
    expect(vuoto.errore).toMatch(/^DATI_NON_VALIDI.*almeno la minuta o una decisione/);
    const inesistente = await chiama(anna, "save_verbale", { verbaleId: "nonesiste", titolo: "x" });
    expect(inesistente.errore).toMatch(/^NON_TROVATO/);
  });

  it("creazione senza titolo o giorno: DATI_MANCANTI", async () => {
    expect((await chiama(anna, "save_verbale", { giorno: "2026-12-17", testo: "x" })).errore).toMatch(/^DATI_MANCANTI/);
    expect((await chiama(anna, "save_verbale", { titolo: "x", testo: "x" })).errore).toMatch(/^DATI_MANCANTI/);
    expect(await vb()).toHaveLength(0);
  });

  it("collegaTasks: errore sul singolo, task di un altro verbale spostato e segnalato", async () => {
    const t = await taskEsistente("Spostami");
    const v1 = await chiama(anna, "save_verbale", { titolo: "Primo", giorno: "2026-12-10", decisioni: ["x"], collegaTasks: [t] });
    expect(v1.dati.tasks.esiti[0]).toMatchObject({ esito: "collegato" });
    const v2 = await chiama(anna, "save_verbale", { titolo: "Secondo", giorno: "2026-12-17", decisioni: ["y"], collegaTasks: [t, "inesistente"] });
    expect(v2.dati.tasks).toMatchObject({ collegate: 1, errori: 1 });
    expect(v2.dati.tasks.esiti[0].nota).toMatch(/^spostato dal verbale del 10 dicembre 2026 \(Primo\)/);
    expect(v2.dati.tasks.esiti[1].errore).toMatch(/^NON_TROVATO/);
    expect((await tk()).find((x) => x.id === t)!.verbaleId).toBe(v2.dati.verbale.id);
    const g1 = await chiama(anna, "get_verbale", { verbaleId: v1.dati.verbale.id });
    expect(g1.dati.tasks).toHaveLength(0);
  });

  it("nuoveTasks: gli errori sono per voce (commissione inesistente) e il verbale resta salvato", async () => {
    const r = await chiama(anna, "save_verbale", {
      titolo: "Con errori", giorno: "2026-12-17", decisioni: ["x"],
      nuoveTasks: [{ titolo: "Buono", commissione: "Cucina", responsabile: "bruno" }, { titolo: "Cattivo", commissione: "Cantina" }],
    });
    expect(r.ok).toBe(true);
    expect(r.dati.tasks).toMatchObject({ create: 1, errori: 1 });
    expect(r.dati.tasks.esiti[1].errore).toMatch(/^NON_TROVATO/);
    expect(await vb()).toHaveLength(1);
  });

  it("presenti: nome o uid riconosciuti, i nomi sconosciuti vanno in altriPresenti senza duplicati", async () => {
    const r = await chiama(anna, "save_verbale", { titolo: "Presenti", giorno: "2026-12-17", testo: "x", presenti: ["dora", carlo.uid, "Simone"], altriPresenti: "Stefano" });
    expect(r.ok, r.errore).toBe(true);
    const [v] = await vb();
    expect([...v.presentiUids].sort()).toEqual([carlo.uid, dora.uid].sort());
    expect(v.altriPresenti).toBe("Stefano, Simone");
    // aggiornando di nuovo con gli stessi nomi non si duplicano
    await chiama(anna, "save_verbale", { verbaleId: v.id, presenti: ["dora", "Simone"] });
    expect((await vb())[0].altriPresenti).toBe("Stefano, Simone");
    expect((await vb())[0].presentiUids).toEqual([dora.uid]);
  });

  it("appuntamentoId deve esistere; con un appuntamento valido lo collega", async () => {
    expect((await chiama(anna, "save_verbale", { titolo: "x", giorno: "2026-12-17", testo: "x", appuntamentoId: "nonesiste" })).errore).toMatch(/^NON_TROVATO/);
    const a = await chiama(anna, "upsert_appuntamento", { titolo: "Riunione", giorno: "2026-12-17", ora: "21:00" });
    const r = await chiama(anna, "save_verbale", { titolo: "Con agenda", giorno: "2026-12-17", testo: "x", appuntamentoId: a.dati.appuntamento.id });
    expect(r.ok, r.errore).toBe(true);
    const g = await chiama(carlo, "get_verbale", { verbaleId: r.dati.verbale.id });
    expect(g.dati.appuntamento).toMatchObject({ id: a.dati.appuntamento.id, titolo: "Riunione", link: expect.stringMatching(/\/agenda\//) });
  });

  it("permessi: il membro (anche referente) riceve NON_PERMESSO e non scrive; la festa archiviata blocca l'admin ma non il superadmin", async () => {
    for (const p of [carlo, rita]) {
      const no = await chiama(p, "save_verbale", { titolo: "Hackerato", giorno: "2026-12-17", testo: "x" });
      expect(no.ok).toBe(false);
      expect(no.errore).toMatch(/^NON_PERMESSO/);
    }
    expect(await vb()).toHaveLength(0);

    const slug = (await chiama(sa, "list_feste")).dati.find((f: any) => f.id === festaId).slug as string;
    await admin().db.doc(`feste/${festaId}`).update({ stato: "archiviata" });
    const archiviata = await chiama(anna, "save_verbale", { festa: slug, titolo: "Dopo", giorno: "2026-12-17", testo: "x" });
    expect(archiviata.errore).toMatch(/^NON_PERMESSO.*archiviata/);
    expect(await vb()).toHaveLength(0);
    const sup = await chiama(sa, "save_verbale", { festa: slug, titolo: "Dopo, superadmin", giorno: "2026-12-17", testo: "x" });
    expect(sup.ok, sup.errore).toBe(true);
    expect((await chiama(anna, "list_verbali", { festa: slug })).dati.totale).toBe(1); // la lettura resta
  });

  it("list_verbali: cerca trova una decisione senza accenti, filtra per commissione, non mostra i verbali eliminati", async () => {
    const a = await chiama(anna, "save_verbale", { titolo: "Intrattenimento", giorno: "2026-12-17", commissione: "Allestimento", decisioni: ["Il concerto si ridimensiona"], puntiAperti: ["Perché i parcheggi?"] });
    await chiama(anna, "save_verbale", { titolo: "Cucina", giorno: "2026-12-01", commissione: "Cucina", decisioni: ["Menu fisso"] });
    const eliminato = await chiama(anna, "save_verbale", { titolo: "Vecchio concerto", giorno: "2026-11-01", decisioni: ["Concerto cancellato"] });
    await admin().db.doc(`feste/${festaId}/verbali/${eliminato.dati.verbale.id}`).update({ eliminato: true });

    const tutti = await chiama(carlo, "list_verbali");
    expect(tutti.ok, tutti.errore).toBe(true);
    expect(tutti.dati.totale).toBe(2);
    expect(tutti.dati.verbali.map((v: any) => v.titolo)).toEqual(["Intrattenimento", "Cucina"]);
    expect(tutti.dati.verbali[0]).toMatchObject({ id: a.dati.verbale.id, giorno: "2026-12-17", commissione: "Allestimento", decisioni: 1, puntiAperti: 1 });
    expect(tutti.dati.decisioniRecenti.map((d: any) => d.testo)).toEqual(["Il concerto si ridimensiona", "Menu fisso"]);

    const cerca = await chiama(carlo, "list_verbali", { cerca: "CONCERTO" });
    expect(cerca.dati.verbali.map((v: any) => v.titolo)).toEqual(["Intrattenimento"]);
    expect(cerca.dati.decisioniRecenti.map((d: any) => d.testo)).toEqual(["Il concerto si ridimensiona"]);
    expect((await chiama(carlo, "list_verbali", { cerca: "perche" })).dati.totale).toBe(1);
    expect((await chiama(carlo, "list_verbali", { commissione: "cucina" })).dati.verbali.map((v: any) => v.titolo)).toEqual(["Cucina"]);

    const g = await chiama(carlo, "get_verbale", { verbaleId: eliminato.dati.verbale.id });
    expect(g.ok).toBe(false);
    expect(g.errore).toMatch(/^NON_TROVATO/);
  });

  it("le risposte non contengono telefoni né email", async () => {
    await chiama(anna, "save_verbale", { titolo: "Privacy", giorno: "2026-12-17", presenti: ["carlo"], decisioni: ["x"], nuoveTasks: [{ titolo: "T", commissione: "Allestimento", responsabile: "dora" }] });
    const l = await chiama(carlo, "list_verbali");
    const g = await chiama(carlo, "get_verbale", { verbaleId: l.dati.verbali[0].id });
    const testo = JSON.stringify([l.dati, g.dati]).replace(/[A-Za-z0-9]{15,}/g, "ID");
    expect(testo).not.toMatch(/\d{8,}/);
    expect(testo).not.toContain("@");
  });
});
