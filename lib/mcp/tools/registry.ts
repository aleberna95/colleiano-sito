import { TOOL_PROFILO_TASK, type ProfiloClaude } from "../profili";
import type { AssistantTool } from "./types";
import { agenda } from "./agenda";
import { feste } from "./feste";
import { sito } from "./sito";
import { spese } from "./spese";
import { tasks } from "./tasks";
import { verbali } from "./verbali";

/** Tutti i tool del server MCP. Nessun tool di cancellazione. */
export const ALL_TOOLS: AssistantTool[] = [...feste, ...tasks, ...spese, ...sito, ...agenda, ...verbali];

/** I tool che vede chi ha questo profilo. */
export function toolsPerProfilo(profilo: ProfiloClaude): AssistantTool[] {
  if (profilo === "completo") return ALL_TOOLS;
  const ammessi = new Set(TOOL_PROFILO_TASK);
  return ALL_TOOLS.filter((t) => ammessi.has(t.definition.name));
}
