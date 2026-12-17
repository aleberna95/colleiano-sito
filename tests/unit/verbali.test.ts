import { describe, expect, it } from "vitest";
import {
  bloccaMinuta,
  cercaDecisioni,
  cercaVerbali,
  datiCondivisione,
  decisioniRecenti,
  giornoVerbaleInParole,
  pulisciRighe,
  verbaleHaContenuto,
} from "@/lib/verbali";
import { testi } from "@/lib/whatsapp";
import { verbaleFormSchema, verbaleSchema, type Verbale } from "@/lib/schemas";

const ts = (giorno: string) => {
  const d = new Date(`${giorno}T12:00:00Z`);
  return { toDate: () => d, toMillis: () => d.getTime() };
};
const dec = (testo: string, id = testo) => ({ id, testo });

function verbale(id: string, giorno: string, extra: Partial<Verbale> = {}): Verbale & { id: string } {
  return {
    id,
    titolo: `Riunione ${id}`,
    giorno: ts(giorno),
    presentiUids: [],
    testo: "",
    decisioni: [],
    puntiAperti: [],
    eliminato: false,
    createdAt: ts(giorno),
    createdBy: "u",
    updatedAt: ts(giorno),
    updatedBy: "u",
    ...extra,
  };
}

describe("pulisciRighe", () => {
  it("scarta le righe vuote, rifila e rigenera gli id mancanti o doppi", () => {
    const r = pulisciRighe([{ id: "a", testo: "  Prima  " }, { testo: "   " }, { testo: "Seconda" }, { id: "a", testo: "Terza" }]);
    expect(r.map((x) => x.testo)).toEqual(["Prima", "Seconda", "Terza"]);
    expect(r[0].id).toBe("a");
    expect(new Set(r.map((x) => x.id)).size).toBe(3);
    expect(r.every((x) => x.id.length >= 1 && x.id.length <= 40)).toBe(true);
  });
});

describe("decisioniRecenti", () => {
  const v = [
    verbale("v1", "2026-12-01", { decisioni: [dec("A"), dec("B")] }),
    verbale("v2", "2026-12-17", { decisioni: [dec("C"), dec("D")] }),
    verbale("v3", "2026-12-20", { decisioni: [dec("E")], eliminato: true }),
  ];
  it("dal verbale più recente, ordine scritto dentro il verbale, senza eliminati", () => {
    expect(decisioniRecenti(v).map((d) => d.decisione.testo)).toEqual(["C", "D", "A", "B"]);
  });
  it("rispetta il massimo e riporta verbale e giorno", () => {
    const r = decisioniRecenti(v, 3);
    expect(r).toHaveLength(3);
    expect(r[0]).toMatchObject({ verbaleId: "v2", titoloVerbale: "Riunione v2" });
    expect(r[0].giorno.toISOString()).toBe("2026-12-17T12:00:00.000Z");
  });
});

describe("ricerca", () => {
  const v = [
    verbale("v1", "2026-12-01", { titolo: "Intrattenimento", testo: "Abbiamo parlato di PERCHÉ il palco", decisioni: [dec("Concerto ridimensionato")] }),
    verbale("v2", "2026-12-17", { titolo: "Cucina", puntiAperti: [dec("Parcheggi da definire")], altriPresenti: "Simone, Stefano" }),
    verbale("v3", "2026-12-18", { titolo: "Eliminato concerto", decisioni: [dec("Concerto")], eliminato: true }),
  ];
  it("query vuota: tutti i non eliminati, dal più recente", () => {
    expect(cercaVerbali(v, "").map((x) => x.id)).toEqual(["v2", "v1"]);
    expect(cercaVerbali(v, "   ").map((x) => x.id)).toEqual(["v2", "v1"]);
  });
  it("senza accenti e maiuscole", () => {
    expect(cercaVerbali(v, "perche").map((x) => x.id)).toEqual(["v1"]);
    expect(cercaVerbali(v, "PERCHÉ").map((x) => x.id)).toEqual(["v1"]);
  });
  it("trova per titolo, decisione, punto aperto e altri presenti", () => {
    expect(cercaVerbali(v, "intrattenimento").map((x) => x.id)).toEqual(["v1"]);
    expect(cercaVerbali(v, "ridimensionato").map((x) => x.id)).toEqual(["v1"]);
    expect(cercaVerbali(v, "parcheggi").map((x) => x.id)).toEqual(["v2"]);
    expect(cercaVerbali(v, "stefano").map((x) => x.id)).toEqual(["v2"]);
  });
  it("esclude i verbali eliminati", () => {
    expect(cercaVerbali(v, "concerto").map((x) => x.id)).toEqual(["v1"]);
    expect(cercaDecisioni(v, "concerto").map((d) => d.verbaleId)).toEqual(["v1"]);
  });
  it("cercaDecisioni cerca solo nelle decisioni", () => {
    expect(cercaDecisioni(v, "parcheggi")).toEqual([]);
    expect(cercaDecisioni(v, "").map((d) => d.decisione.testo)).toEqual(["Concerto ridimensionato"]);
  });
});

describe("condivisione", () => {
  const base = verbale("v1", "2026-12-17", { titolo: "Riunione intrattenimento", puntiAperti: [dec("x"), dec("y")] });
  it("dati: giorno in parole, decisioni, numero di punti aperti", () => {
    const d = datiCondivisione({ ...base, decisioni: [dec("Festa sabato 3 luglio")] }, "https://colleiano.it/v");
    expect(d).toEqual({
      titolo: "Riunione intrattenimento",
      giorno: "17 dicembre 2026",
      decisioni: ["Festa sabato 3 luglio"],
      puntiAperti: 2,
      link: "https://colleiano.it/v",
    });
    expect(giornoVerbaleInParole(ts("2026-12-17"))).toBe("17 dicembre 2026");
  });
  it("testo con decisioni", () => {
    const t = testi.verbaleCondiviso({ titolo: "T", giorno: "17 dicembre 2026", decisioni: ["Uno", "Due"], puntiAperti: 2, link: "L" });
    expect(t).toBe("📋 Verbale: T (17 dicembre 2026)\n\nDecisioni:\n• Uno\n• Due\n\nPunti aperti: 2\nLeggi tutto: L");
  });
  it("senza decisioni niente blocco Decisioni", () => {
    const t = testi.verbaleCondiviso({ titolo: "T", giorno: "g", decisioni: [], puntiAperti: 0, link: "L" });
    expect(t).not.toContain("Decisioni");
    expect(t).toBe("📋 Verbale: T (g)\n\nPunti aperti: 0\nLeggi tutto: L");
  });
  it("massimo 10 decisioni, poi «…e altre N»", () => {
    const decisioni = Array.from({ length: 13 }, (_, i) => `D${i + 1}`);
    const t = testi.verbaleCondiviso({ titolo: "T", giorno: "g", decisioni, puntiAperti: 1, link: "L" });
    expect(t).toContain("• D10");
    expect(t).not.toContain("• D11");
    expect(t).toContain("…e altre 3");
  });
});

describe("coerenza e minuta", () => {
  it("serve almeno minuta, decisione o punto aperto", () => {
    expect(verbaleHaContenuto({ testo: "  ", decisioni: [], puntiAperti: [] })).toBe(false);
    expect(verbaleHaContenuto({ testo: "x", decisioni: [], puntiAperti: [] })).toBe(true);
    expect(verbaleHaContenuto({ testo: "", decisioni: [dec("a")], puntiAperti: [] })).toBe(true);
    expect(verbaleHaContenuto({ testo: "", decisioni: [], puntiAperti: [dec("a")] })).toBe(true);
  });
  it("bloccaMinuta: paragrafi ed elenchi", () => {
    expect(bloccaMinuta("Intro\nsecondo rigo\n\n* uno\n- due\n\nFine")).toEqual([
      { tipo: "paragrafo", testo: "Intro\nsecondo rigo" },
      { tipo: "elenco", voci: ["uno", "due"] },
      { tipo: "paragrafo", testo: "Fine" },
    ]);
    expect(bloccaMinuta("")).toEqual([]);
    expect(bloccaMinuta("a*b - c")).toEqual([{ tipo: "paragrafo", testo: "a*b - c" }]);
  });
});

describe("schemi", () => {
  it("il verbale valido passa, il titolo vuoto e le decisioni oltre 50 no", () => {
    expect(verbaleSchema.safeParse(verbale("v", "2026-12-17")).success).toBe(true);
    expect(verbaleSchema.safeParse({ ...verbale("v", "2026-12-17"), titolo: " " }).success).toBe(false);
    const troppe = Array.from({ length: 51 }, (_, i) => dec(`d${i}`));
    expect(verbaleSchema.safeParse({ ...verbale("v", "2026-12-17"), decisioni: troppe }).success).toBe(false);
  });
  it("il form chiede titolo e giorno", () => {
    const ok = { titolo: "T", giorno: "2026-12-17", commissioneId: "", presentiUids: [], altriPresenti: "", testo: "", decisioni: [], puntiAperti: [], appuntamentoId: "" };
    expect(verbaleFormSchema.safeParse(ok).success).toBe(true);
    expect(verbaleFormSchema.safeParse({ ...ok, titolo: "" }).success).toBe(false);
    expect(verbaleFormSchema.safeParse({ ...ok, giorno: "" }).success).toBe(false);
  });
});
