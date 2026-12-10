import { describe, expect, it } from "vitest";
import {
  fileIcs,
  cambioDaAvvisare,
  giornoPredefinito,
  giorniStriscia,
  linkMaps,
  nomeFileIcs,
  grigliaMese,
  perGiornoAgenda,
  prossimo,
  quandoInParole,
  quandoPerMessaggio,
  vociAgenda,
} from "@/lib/agenda";
import { momentoDaInput } from "@/lib/programma";
import { linkWhatsApp, testi } from "@/lib/whatsapp";
import { settimanaDopo } from "@/lib/scritture/appuntamenti";
import type { Appuntamento } from "@/lib/schemas";
import type { TaskConId } from "@/lib/tasks";

const ts = (d: Date) => ({ toDate: () => d, toMillis: () => d.getTime() });
const quando = (giorno: string, ora: string) => momentoDaInput(giorno, ora);

type App = Appuntamento & { id: string };
function app(id: string, giorno: string, ora: string | null, extra: Partial<Appuntamento> = {}): App {
  const inizio = ora ? quando(giorno, ora) : new Date(`${giorno}T12:00:00Z`);
  const a = ts(inizio);
  return {
    id, titolo: `Appuntamento ${id}`, tipo: "riunione", inizio: a, tuttoIlGiorno: ora === null, partecipantiUids: [], annullato: false,
    createdAt: a, createdBy: "u", updatedAt: a, updatedBy: "u", ...extra,
  };
}
const task = (id: string, giorno: string, extra: Partial<TaskConId> = {}): TaskConId =>
  ({
    id, titolo: `Task ${id}`, commissioneId: "c1", responsabileUid: "marco", stato: "da_fare", priorita: "normale", checklist: [], link: [],
    eliminato: false, scadenza: ts(new Date(`${giorno}T12:00:00Z`)), createdAt: ts(new Date()), createdBy: "u", updatedAt: ts(new Date()), updatedBy: "u",
    ...extra,
  }) as TaskConId;

// Giovedì 10 dicembre 2026, 18:00 italiane (UTC+1).
const ora = quando("2026-12-10", "18:00");
const q = (a: App, adesso = ora) => quandoInParole(a, adesso);

describe("quandoInParole", () => {
  it("adesso, durante l'appuntamento (con fine, e senza fine per un'ora)", () => {
    expect(q(app("a", "2026-12-10", "17:30", { fine: ts(quando("2026-12-10", "18:30")) }))).toBe("Adesso");
    expect(q(app("a", "2026-12-10", "17:30"))).toBe("Adesso");
    expect(q(app("a", "2026-12-10", "16:30"))).not.toBe("Adesso");
  });

  it("tra N minuti e tra N ore", () => {
    expect(q(app("a", "2026-12-10", "18:25"))).toBe("Tra 25 minuti");
    expect(q(app("a", "2026-12-10", "18:01"))).toBe("Tra 1 minuto");
    expect(q(app("a", "2026-12-10", "20:00"))).toBe("Tra 2 ore");
    expect(q(app("a", "2026-12-10", "19:00"))).toBe("Tra 1 ora");
  });

  it("oggi, domani, giorno della settimana, data lontana", () => {
    expect(q(app("a", "2026-12-10", "21:30"))).toBe("Oggi alle 21:30");
    expect(q(app("a", "2026-12-11", "09:00"))).toBe("Domani alle 09:00");
    expect(q(app("a", "2026-12-17", "21:00"))).toBe("Gio 17 dic alle 21:00"); // tra 7 giorni: oltre i 6, la data
    expect(q(app("a", "2026-12-16", "21:00"))).toBe("Mercoledì alle 21:00");
    expect(q(app("a", "2026-12-18", "21:00"))).toBe("Ven 18 dic alle 21:00");
  });

  it("giorni passati", () => {
    expect(q(app("a", "2026-12-09", "09:00"))).toBe("Ieri alle 09:00");
    expect(q(app("a", "2026-12-10", "09:00"))).toBe("Oggi alle 09:00");
  });

  it("tutto il giorno: niente orario", () => {
    expect(q(app("a", "2026-12-10", null))).toBe("Oggi");
    expect(q(app("a", "2026-12-11", null))).toBe("Domani");
    expect(q(app("a", "2026-12-14", null))).toBe("Lunedì");
    expect(q(app("a", "2026-12-16", null))).toBe("Mercoledì");
    expect(q(app("a", "2026-12-24", null))).toBe("Gio 24 dic");
  });
});

describe("quandoPerMessaggio", () => {
  it("è completo e assoluto", () => {
    expect(quandoPerMessaggio(app("a", "2026-12-11", "09:00"), ora)).toBe("Domani, venerdì 11 dicembre, alle 09:00");
    expect(quandoPerMessaggio(app("a", "2026-12-10", "21:00"), ora)).toBe("Oggi, giovedì 10 dicembre, alle 21:00");
    expect(quandoPerMessaggio(app("a", "2026-12-18", "21:00"), ora)).toBe("Venerdì 18 dicembre alle 21:00");
    expect(quandoPerMessaggio(app("a", "2026-12-11", "09:00", { fine: ts(quando("2026-12-11", "10:30")) }), ora)).toBe(
      "Domani, venerdì 11 dicembre, alle 09:00 (fino alle 10:30)",
    );
    expect(quandoPerMessaggio(app("a", "2026-12-18", null), ora)).toBe("Venerdì 18 dicembre");
    expect(quandoPerMessaggio(app("a", "2026-12-11", null), ora)).toBe("Domani, venerdì 11 dicembre");
  });
});

describe("prossimo", () => {
  it("salta annullati e finiti, prende quello in corso", () => {
    const finito = app("finito", "2026-12-10", "10:00", { fine: ts(quando("2026-12-10", "11:00")) });
    const annullato = app("annullato", "2026-12-10", "19:00", { annullato: true });
    const inCorso = app("incorso", "2026-12-10", "17:00", { fine: ts(quando("2026-12-10", "19:00")) });
    const dopo = app("dopo", "2026-12-11", "09:00");
    expect(prossimo([finito, annullato, dopo, inCorso], ora)?.id).toBe("incorso");
    expect(prossimo([finito, annullato, dopo], ora)?.id).toBe("dopo");
    expect(prossimo([finito, annullato], ora)).toBeUndefined();
    expect(prossimo([], ora)).toBeUndefined();
  });

  it("senza fine dura un'ora; tutto il giorno dura fino a mezzanotte italiana", () => {
    expect(prossimo([app("a", "2026-12-10", "17:30")], ora)?.id).toBe("a");
    expect(prossimo([app("a", "2026-12-10", "16:30")], ora)).toBeUndefined();
    expect(prossimo([app("t", "2026-12-10", null)], quando("2026-12-10", "23:59"))?.id).toBe("t");
    expect(prossimo([app("t", "2026-12-10", null)], quando("2026-12-11", "00:01"))).toBeUndefined();
  });
});

describe("vociAgenda", () => {
  const appuntamenti = [
    app("tutti", "2026-12-11", "09:00"),
    app("solo-io", "2026-12-11", "10:00", { partecipantiUids: ["marco"] }),
    app("solo-altri", "2026-12-11", "11:00", { partecipantiUids: ["luca"] }),
    app("annullato", "2026-12-12", "09:00", { annullato: true }),
    app("giornata", "2026-12-11", null),
  ];
  const tasks = [
    task("aperto", "2026-12-11"),
    task("fatto", "2026-12-11", { stato: "fatto" }),
    task("annullato", "2026-12-11", { stato: "annullato" }),
    task("senzaData", "2026-12-11", { scadenza: undefined }),
    task("altrui", "2026-12-11", { responsabileUid: "luca", priorita: "urgente" }),
    task("eliminato", "2026-12-11", { eliminato: true }),
  ];

  it("filtra i task chiusi e quelli senza scadenza; mio vale per partecipanti e responsabile", () => {
    const voci = vociAgenda(appuntamenti, tasks, "marco", { scadenze: true, annullati: false });
    expect(voci.map((v) => `${v.tipo}:${v.id}`).sort()).toEqual(
      ["appuntamento:giornata", "appuntamento:solo-altri", "appuntamento:solo-io", "appuntamento:tutti", "scadenza:altrui", "scadenza:aperto"].sort(),
    );
    const mio = Object.fromEntries(voci.map((v) => [v.id, v.mio]));
    expect(mio).toMatchObject({ tutti: true, "solo-io": true, "solo-altri": false, aperto: true, altrui: false });
    const altrui = voci.find((v) => v.id === "altrui");
    expect(altrui && altrui.tipo === "scadenza" && altrui.urgente).toBe(true);
  });

  it("senza scadenze e con gli annullati", () => {
    expect(vociAgenda(appuntamenti, tasks, "marco", { scadenze: false, annullati: false }).some((v) => v.tipo === "scadenza")).toBe(false);
    const con = vociAgenda(appuntamenti, tasks, "marco", { scadenze: false, annullati: true });
    expect(con.find((v) => v.id === "annullato")).toMatchObject({ annullato: true });
  });

  it("nel giorno: tutto il giorno, poi gli orari, poi le scadenze", () => {
    const voci = vociAgenda(appuntamenti, tasks, "marco", { scadenze: true, annullati: false });
    expect(voci.map((v) => v.id)).toEqual(["giornata", "tutti", "solo-io", "solo-altri", "altrui", "aperto"]);
  });

  it("perGiornoAgenda raggruppa per giorno italiano con le etichette", () => {
    const voci = vociAgenda(
      [...appuntamenti, app("notte", "2026-12-11", "23:30"), app("oggi", "2026-12-10", "21:00"), app("lontano", "2026-12-18", "21:00")],
      [],
      "marco",
      { scadenze: false, annullati: false },
    );
    const gruppi = perGiornoAgenda(voci, ora);
    expect(gruppi.map((g) => [g.giorno, g.etichetta, g.voci.length])).toEqual([
      ["2026-12-10", "Oggi", 1],
      ["2026-12-11", "Domani", 5],
      ["2026-12-18", "Ven 18 dic", 1],
    ]);
  });
});

describe("ora legale e solare", () => {
  it("la settimana dopo resta alla stessa ora italiana (fine ora legale, 25/10/2026)", () => {
    const prima = quando("2026-10-22", "21:00"); // CEST = 19:00Z
    const dopo = settimanaDopo(prima);
    expect(prima.toISOString()).toBe("2026-10-22T19:00:00.000Z");
    expect(dopo.toISOString()).toBe("2026-10-29T20:00:00.000Z"); // CET: sempre le 21:00 a Roma
  });

  it("la settimana dopo resta alla stessa ora italiana (inizio ora legale, 28/03/2027)", () => {
    const prima = quando("2027-03-25", "21:00"); // CET = 20:00Z
    const dopo = settimanaDopo(prima);
    expect(dopo.toISOString()).toBe("2027-04-01T19:00:00.000Z"); // CEST
    expect(settimanaDopo(quando("2027-03-22", "09:00")).toISOString()).toBe("2027-03-29T07:00:00.000Z");
  });

  it("la striscia ha 14 giorni consecutivi da lunedì anche col cambio d'ora", () => {
    const s = giorniStriscia([], quando("2026-10-21", "12:00"));
    expect(s).toHaveLength(14);
    expect(s[0]).toMatchObject({ giorno: "2026-10-19", nome: "lun", numero: "19" });
    expect(s.map((g) => g.giorno)).toEqual([
      "2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25",
      "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01",
    ]);
    expect(s.filter((g) => g.oggi).map((g) => g.giorno)).toEqual(["2026-10-21"]);

    const m = giorniStriscia([], quando("2027-03-24", "12:00"));
    expect(m.map((g) => g.giorno)).toEqual([
      "2027-03-22", "2027-03-23", "2027-03-24", "2027-03-25", "2027-03-26", "2027-03-27", "2027-03-28",
      "2027-03-29", "2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02", "2027-04-03", "2027-04-04",
    ]);
  });

  it("la striscia conta le voci per giorno (appuntamenti e scadenze a parte)", () => {
    const voci = vociAgenda([app("a", "2026-12-11", "09:00"), app("b", "2026-12-11", "10:00")], [task("t", "2026-12-11")], "marco", { scadenze: true, annullati: false });
    const venerdi = giorniStriscia(voci, ora).find((g) => g.giorno === "2026-12-11");
    expect(venerdi).toMatchObject({ quante: 3, appuntamenti: 2, scadenze: 1, nome: "ven" });
  });

  it("un appuntamento alle 00:30 italiane cade nel giorno italiano, non in quello UTC", () => {
    const voci = vociAgenda([app("a", "2026-12-12", "00:30")], [], "marco", { scadenze: false, annullati: false });
    expect(perGiornoAgenda(voci, ora)[0].giorno).toBe("2026-12-12");
  });

  it("la griglia del mese parte da lunedì e segna i giorni del mese", () => {
    const voci = vociAgenda([app("a", "2026-12-11", "09:00")], [], "marco", { scadenze: false, annullati: false });
    const g = grigliaMese(voci, 2026, 11, ora);
    expect(g.every((sett) => sett.length === 7)).toBe(true);
    expect(g[0][0].giorno).toBe("2026-11-30");
    expect(g[0][0].delMese).toBe(false);
    expect(g[0][1]).toMatchObject({ giorno: "2026-12-01", delMese: true });
    expect(g.at(-1)!.at(-1)!.giorno).toBe("2027-01-03");
    expect(g.flat().find((c) => c.giorno === "2026-12-11")).toMatchObject({ quante: 1, delMese: true });
    expect(g.flat().find((c) => c.giorno === "2026-12-10")).toMatchObject({ oggi: true });
    // Ottobre 2026 attraversa il cambio d'ora: 5 settimane consecutive
    const ott = grigliaMese([], 2026, 9, ora);
    expect(ott.flat().map((c) => c.giorno).slice(0, 3)).toEqual(["2026-09-28", "2026-09-29", "2026-09-30"]);
    expect(ott.flat().find((c) => c.giorno === "2026-10-26")).toBeDefined();
  });
});

describe("fileIcs", () => {
  const adesso = new Date("2026-12-10T17:00:00Z");
  const link = "https://colleiano.it/gestione/f/festa/agenda/ap1";

  it("ha CRLF, UID, orari in UTC e i campi", () => {
    const a = app("ap1", "2026-12-11", "09:00", { fine: ts(quando("2026-12-11", "10:30")), luogo: "Circolo, piazza", note: "Portare il verbale; grazie", linkCall: "https://meet.example.com/x" });
    const ics = fileIcs(a, link, adesso);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics).toContain("UID:ap1@colleiano.it\r\n");
    expect(ics).toContain("DTSTAMP:20261210T170000Z\r\n");
    expect(ics).toContain("DTSTART:20261211T080000Z\r\n");
    expect(ics).toContain("DTEND:20261211T093000Z\r\n");
    expect(ics).toContain("SUMMARY:Appuntamento ap1\r\n");
    expect(ics).toContain("LOCATION:Circolo\\, piazza\r\n");
    expect(ics).toContain("Portare il verbale\; grazie");
    expect(ics).toContain("Call: https://meet.example.com/x");
    expect(ics).toContain(`URL:${link}\r\n`);
  });

  it("senza fine dura un'ora", () => {
    expect(fileIcs(app("ap1", "2026-12-11", "09:00"), link, adesso)).toContain("DTEND:20261211T090000Z\r\n");
  });

  it("escape di virgola, punto e virgola, backslash e a capo", () => {
    const a = app("ap1", "2026-12-11", "09:00", { titolo: "Riunione, cena; e \\ altro", note: "Riga uno\nRiga due\r\nRiga tre" });
    const ics = fileIcs(a, link, adesso);
    expect(ics).toContain("SUMMARY:Riunione\\, cena\; e \\\\ altro\r\n");
    expect(ics).toContain("Riga uno\\nRiga due\\nRiga tre");
  });

  it("tutto il giorno: DATE e fine il giorno dopo", () => {
    const ics = fileIcs(app("ap1", "2026-12-31", null), link, adesso);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).not.toContain("DTSTART:");
  });

  it("piega le righe lunghe a 75 ottetti senza spezzare i caratteri", () => {
    const a = app("ap1", "2026-12-11", "09:00", { titolo: "è".repeat(120), note: "x".repeat(300) });
    const ics = fileIcs(a, link, adesso);
    const encoder = new TextEncoder();
    for (const riga of ics.split("\r\n")) expect(encoder.encode(riga).length).toBeLessThanOrEqual(75);
    // ricomposto, il titolo è intero
    expect(ics.replace(/\r\n /g, "")).toContain(`SUMMARY:${"è".repeat(120)}\r\n`);
  });

  it("un appuntamento annullato è segnato come tale", () => {
    expect(fileIcs(app("ap1", "2026-12-11", "09:00", { annullato: true }), link, adesso)).toContain("STATUS:CANCELLED\r\n");
  });
});

describe("testi WhatsApp dell'agenda", () => {
  const a = app("ap1", "2026-12-11", "09:00", { fine: ts(quando("2026-12-11", "10:30")) });
  const quandoMsg = quandoPerMessaggio(a, ora);

  it("promemoria completo e senza emoji", () => {
    const t = testi.promemoriaAppuntamento({ titolo: "Riunione di team", quando: quandoMsg, luogo: "Circolo", linkCall: "https://meet.example.com/x", note: "Portare il verbale", link: "https://colleiano.it/x" });
    expect(t).toBe(
      "Promemoria: Riunione di team\nDomani, venerdì 11 dicembre, alle 09:00 (fino alle 10:30)\nDove: Circolo\nCall: https://meet.example.com/x\n\nPortare il verbale\n\nDettagli: https://colleiano.it/x",
    );
    expect(testi.promemoriaAppuntamento({ titolo: "T", quando: "Q", link: "L" })).toBe("Promemoria: T\nQ\n\nDettagli: L");
    expect(linkWhatsApp(t)).toMatch(/^https:\/\/wa\.me\/\?text=Promemoria%3A%20Riunione%20di%20team/);
    expect(/\p{Extended_Pictographic}/u.test(t)).toBe(false);
  });

  it("annullato e spostato", () => {
    expect(testi.appuntamentoAnnullato({ titolo: "Riunione", quando: "Domani, venerdì 11 dicembre, alle 09:00" })).toBe(
      "Annullato: Riunione (Domani, venerdì 11 dicembre, alle 09:00).",
    );
    expect(testi.appuntamentoSpostato({ titolo: "Riunione", quando: "Domani, venerdì 11 dicembre, alle 10:00", luogo: "Piazza", link: "L" })).toBe(
      "Cambio di programma: Riunione\nOra è domani, venerdì 11 dicembre, alle 10:00\nDove: Piazza\n\nDettagli: L",
    );
  });
});

describe("aiuti per le pagine", () => {
  it("nome del file .ics", () => {
    expect(nomeFileIcs("Riunione di team")).toBe("riunione-di-team.ics");
    expect(nomeFileIcs("Perché è già tardi?!")).toBe("perche-e-gia-tardi.ics");
    expect(nomeFileIcs("???")).toBe("appuntamento.ics");
  });

  it("link a Maps con il luogo codificato", () => {
    expect(linkMaps("Circolo & bar, piazza")).toBe("https://www.google.com/maps/search/?api=1&query=Circolo%20%26%20bar%2C%20piazza");
  });

  it("il giorno proposto è domani dopo le 18:00 italiane", () => {
    expect(giornoPredefinito(quando("2026-12-10", "17:59"))).toBe("2026-12-10");
    expect(giornoPredefinito(quando("2026-12-10", "18:00"))).toBe("2026-12-11");
    expect(giornoPredefinito(quando("2026-12-10", "23:30"))).toBe("2026-12-11");
  });

  it("avvisa il gruppo solo se cambiano giorno, ora o luogo", () => {
    const a = app("a", "2026-12-11", "09:00", { luogo: "Circolo" });
    expect(cambioDaAvvisare(a, { ...a })).toBe(false);
    const altroTitolo = { ...a, titolo: "Altro titolo" };
    expect(cambioDaAvvisare(a, altroTitolo)).toBe(false);
    expect(cambioDaAvvisare(a, { ...a, luogo: "Piazza" })).toBe(true);
    expect(cambioDaAvvisare(a, { ...a, luogo: undefined })).toBe(true);
    expect(cambioDaAvvisare(a, { ...a, inizio: ts(quando("2026-12-11", "10:00")) })).toBe(true);
    expect(cambioDaAvvisare(a, { ...a, fine: ts(quando("2026-12-11", "11:00")) })).toBe(true);
    expect(cambioDaAvvisare(a, { ...a, tuttoIlGiorno: true })).toBe(true);
  });
});
