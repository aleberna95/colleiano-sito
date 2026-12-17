import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineTool, plain, requireConfirm, ToolError } from "@/lib/mcp/tools/define";
import { ALL_TOOLS } from "@/lib/mcp/tools/registry";

describe("plain: da dati di Firestore a JSON per il modello", () => {
  it("date in ISO, centesimi in euro, undefined tolto", () => {
    const out = plain({ importoCents: 2550, scadenza: { toDate: () => new Date("2027-07-10T10:00:00Z") }, x: undefined, annidato: { totaleCents: 100 } });
    expect(out).toEqual({ importoEuro: 25.5, scadenza: "2027-07-10T10:00:00.000Z", annidato: { totaleEuro: 1 } });
  });
});

describe("requireConfirm", () => {
  it("senza confirm ritorna l'anteprima, con confirm niente", () => {
    expect(requireConfirm(undefined, { cosa: "x" })).toMatchObject({ confirmationRequired: true, preview: { cosa: "x" } });
    expect(requireConfirm(false, {})).not.toBeNull();
    expect(requireConfirm(true, {})).toBeNull();
  });
});

describe("defineTool", () => {
  const sessione = {} as never;
  const tool = defineTool({
    name: "prova",
    description: "Prova.",
    schema: z.object({ n: z.number() }),
    run: async ({ n }) => {
      if (n === 1) throw new ToolError("NON_PERMESSO: no");
      if (n === 2) throw Object.assign(new Error("x"), { code: "permission-denied" });
      if (n === 3) throw Object.assign(new Error("Non puoi."), { code: "functions/permission-denied" });
      if (n === 4) throw new Error("segreto");
      return { totaleCents: 150 };
    },
  });

  it("valida l'input e converte l'output", async () => {
    expect(await tool.handler({}, { sessione })).toMatchObject({ ok: false });
    expect(await tool.handler({ n: 0 }, { sessione })).toMatchObject({ ok: true, content: '{"totaleEuro":1.5}' });
  });

  it("un permesso negato (Firestore o callable) diventa NON_PERMESSO; gli altri errori non trapelano", async () => {
    expect(await tool.handler({ n: 1 }, { sessione })).toMatchObject({ ok: false, error: "NON_PERMESSO: no" });
    expect(await tool.handler({ n: 2 }, { sessione })).toMatchObject({ ok: false, error: expect.stringMatching(/^NON_PERMESSO:/) });
    expect(await tool.handler({ n: 3 }, { sessione })).toMatchObject({ error: expect.stringContaining("Non puoi.") });
    const generico = await tool.handler({ n: 4 }, { sessione });
    expect(generico).toMatchObject({ ok: false, error: "Unexpected error. Try again." });
  });
});

describe("registro dei tool", () => {
  it("nomi unici, descrizioni in inglese, nessun tool di cancellazione", () => {
    const nomi = ALL_TOOLS.map((t) => t.definition.name);
    expect(new Set(nomi).size).toBe(nomi.length);
    expect(nomi.filter((n) => /delete|remove|elimina|cancella/.test(n))).toEqual([]);
  });
});

describe("tool dell'agenda", () => {
  const sessione = {} as never;
  const tool = (nome: string) => ALL_TOOLS.find((t) => t.definition.name === nome)!;

  it("sono registrati con descrizione in inglese e schema; solo upsert_appuntamento scrive", () => {
    for (const nome of ["list_appuntamenti", "upsert_appuntamento"]) {
      expect(tool(nome), nome).toBeDefined();
      expect(tool(nome).definition.description.length).toBeGreaterThan(40);
      expect(tool(nome).definition.description).toMatch(/agenda|appointment/i);
      expect(tool(nome).definition.inputSchema.type).toBe("object");
    }
    expect(tool("list_appuntamenti").write).toBeFalsy();
    expect(tool("upsert_appuntamento").write).toBe(true);
    expect(tool("get_festa_overview").definition.description).toMatch(/next 3 internal agenda appointments/);
  });

  it("input non valido: ok false, senza toccare Firestore", async () => {
    const non = async (nome: string, input: Record<string, unknown>) => {
      const r = await tool(nome).handler(input, { sessione });
      expect(r.ok, `${nome} ${JSON.stringify(input)}`).toBe(false);
      expect(r).toMatchObject({ error: expect.stringMatching(/^Invalid input/) });
    };
    await non("upsert_appuntamento", { titolo: "Riunione", giorno: "2026-12-11", linkCall: "http://meet.example.com/x" }); // solo https
    await non("upsert_appuntamento", { titolo: "Riunione", giorno: "11/12/2026" });
    await non("upsert_appuntamento", { titolo: "Riunione", giorno: "2026-12-11", ora: "9:00" });
    await non("upsert_appuntamento", { titolo: "", giorno: "2026-12-11" });
    await non("upsert_appuntamento", { titolo: "x".repeat(121), giorno: "2026-12-11" });
    await non("upsert_appuntamento", { titolo: "Riunione", giorno: "2026-12-11", tipo: "festa" });
    await non("upsert_appuntamento", { titolo: "Riunione", giorno: "2026-12-11", partecipanti: Array.from({ length: 41 }, (_, i) => `p${i}`) });
    await non("list_appuntamenti", { periodo: "anno" });
    await non("list_appuntamenti", { dal: "domani" });
    await non("list_appuntamenti", { includiScadenze: "sì" });
  });
});

describe("tool dei verbali", () => {
  const sessione = {} as never;
  const tool = (nome: string) => ALL_TOOLS.find((t) => t.definition.name === nome)!;

  it("sono registrati con descrizione in inglese e schema; solo save_verbale scrive", () => {
    for (const nome of ["list_verbali", "get_verbale", "save_verbale"]) {
      expect(tool(nome), nome).toBeDefined();
      expect(tool(nome).definition.description.length).toBeGreaterThan(40);
      expect(tool(nome).definition.description).toMatch(/minutes|verbal/i);
      expect(tool(nome).definition.inputSchema.type).toBe("object");
    }
    expect(tool("list_verbali").write).toBeFalsy();
    expect(tool("get_verbale").write).toBeFalsy();
    expect(tool("save_verbale").write).toBe(true);
  });

  it("input non valido: ok false, senza toccare Firestore", async () => {
    const non = async (nome: string, input: Record<string, unknown>) => {
      const r = await tool(nome).handler(input, { sessione });
      expect(r.ok, `${nome} ${JSON.stringify(input)}`).toBe(false);
      expect(r).toMatchObject({ error: expect.stringMatching(/^Invalid input/) });
    };
    await non("get_verbale", {});
    await non("save_verbale", { titolo: "x", giorno: "17/12/2026" });
    await non("save_verbale", { titolo: "", giorno: "2026-12-17" });
    await non("save_verbale", { titolo: "x".repeat(121), giorno: "2026-12-17" });
    await non("save_verbale", { titolo: "x", giorno: "2026-12-17", testo: "x".repeat(20001) });
    await non("save_verbale", { titolo: "x", giorno: "2026-12-17", decisioni: Array.from({ length: 51 }, () => "d") });
    await non("save_verbale", { titolo: "x", giorno: "2026-12-17", decisioni: ["x".repeat(501)] });
    await non("save_verbale", { titolo: "x", giorno: "2026-12-17", nuoveTasks: Array.from({ length: 21 }, () => ({ titolo: "t", commissione: "c" })) });
    await non("save_verbale", { titolo: "x", giorno: "2026-12-17", collegaTasks: Array.from({ length: 31 }, (_, i) => `t${i}`) });
    await non("save_verbale", { verbaleId: "v1", presenti: Array.from({ length: 41 }, (_, i) => `p${i}`) });
  });

  it("le istruzioni del server suggeriscono save_verbale per le minute incollate", async () => {
    const { INSTRUCTIONS, istruzioniPer } = await import("@/lib/mcp/server");
    expect(INSTRUCTIONS).toMatch(/prefer save_verbale over create_tasks/);
    expect(istruzioniPer("task")).toMatch(/meeting minutes/);
  });
});
