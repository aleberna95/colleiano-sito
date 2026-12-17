import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { PROFILI_CLAUDE, TOOL_PROFILO_TASK, accessoDa, profiloDa } = await import("@/lib/mcp/profili");
const { ALL_TOOLS, toolsPerProfilo } = await import("@/lib/mcp/tools/registry");

const TASK_ATTESI = [
  "add_comment", "create_tasks", "decide_request", "get_cassa", "get_festa_overview", "get_task", "get_verbale",
  "list_appuntamenti", "list_commissioni", "list_feste", "list_persone", "list_spese", "list_tasks", "list_verbali", "save_verbale", "update_task", "upsert_appuntamento",
].sort();
const ESCLUSI = [
  "create_spesa", "decide_spese", "register_entrata", "list_programma", "get_sito", "upsert_evento",
  "publish_avviso", "set_avviso_visibile", "set_modalita_festa", "update_pagina_festa", "update_testi_sito",
];

describe("accessoDa", () => {
  it("true esplicito: accesso anche senza ruoli", () => {
    expect(accessoDa({ accessoClaude: true }, false)).toBe(true);
  });
  it("false esplicito batte superadmin e admin", () => {
    expect(accessoDa({ accessoClaude: false, superadmin: true }, true)).toBe(false);
    expect(accessoDa({ accessoClaude: false }, true)).toBe(false);
  });
  it("assente: automatico per superadmin e admin di una festa", () => {
    expect(accessoDa({ superadmin: true }, false)).toBe(true);
    expect(accessoDa({}, true)).toBe(true);
  });
  it("assente senza ruoli, o profilo mancante: nessun accesso", () => {
    expect(accessoDa({}, false)).toBe(false);
    expect(accessoDa(undefined, false)).toBe(false);
  });
});

describe("profiloDa", () => {
  it("il campo esplicito vince sul superadmin", () => {
    expect(profiloDa({ profiloClaude: "task", superadmin: true })).toBe("task");
    expect(profiloDa({ profiloClaude: "completo" })).toBe("completo");
  });
  it("campo assente o non valido: completo solo per il superadmin", () => {
    expect(profiloDa({ superadmin: true })).toBe("completo");
    expect(profiloDa({})).toBe("task");
    expect(profiloDa(undefined)).toBe("task");
    expect(profiloDa({ profiloClaude: "admin", superadmin: false })).toBe("task");
  });
  it("i profili noti sono due", () => {
    expect([...PROFILI_CLAUDE]).toEqual(["completo", "task"]);
  });
});

describe("toolsPerProfilo", () => {
  const nomi = ALL_TOOLS.map((t) => t.definition.name);

  it("ogni nome di TOOL_PROFILO_TASK esiste in ALL_TOOLS, senza doppioni", () => {
    for (const n of TOOL_PROFILO_TASK) expect(nomi).toContain(n);
    expect(new Set(TOOL_PROFILO_TASK).size).toBe(TOOL_PROFILO_TASK.length);
  });
  it("completo ha tutti i 28 tool", () => {
    expect(toolsPerProfilo("completo")).toHaveLength(ALL_TOOLS.length);
    expect(ALL_TOOLS).toHaveLength(28);
  });
  it("task ha esattamente i 17 tool della spec", () => {
    expect(toolsPerProfilo("task").map((t) => t.definition.name).sort()).toEqual(TASK_ATTESI);
  });
  it("nessun tool escluso è nel profilo task", () => {
    const task = toolsPerProfilo("task").map((t) => t.definition.name);
    for (const n of ESCLUSI) expect(task).not.toContain(n);
    for (const n of ESCLUSI) expect(nomi).toContain(n); // i nomi esclusi esistono davvero
  });
  it("i tool di scrittura del profilo task sono solo task, commenti, agenda e verbali", () => {
    const scrittura = toolsPerProfilo("task").filter((t) => t.write).map((t) => t.definition.name).sort();
    expect(scrittura).toEqual(["add_comment", "create_tasks", "decide_request", "save_verbale", "update_task", "upsert_appuntamento"]);
  });
});
