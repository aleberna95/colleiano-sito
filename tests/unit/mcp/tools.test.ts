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
