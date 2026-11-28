/* eslint-disable @typescript-eslint/no-explicit-any -- risposte JSON dei tool */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLogLevel } from "firebase/firestore";
import { account, admin, chiudiClient, client, svuota } from "../functions/setup";
import { chiudiSessioni, sessionePer, type Sessione } from "@/lib/mcp/identita";
import { ALL_TOOLS } from "@/lib/mcp/tools/registry";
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
