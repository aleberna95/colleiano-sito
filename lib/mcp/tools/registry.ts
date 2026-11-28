import type { AssistantTool } from "./types";
import { feste } from "./feste";
import { sito } from "./sito";
import { spese } from "./spese";
import { tasks } from "./tasks";

/** Tutti i tool del server MCP. Nessun tool di cancellazione. */
export const ALL_TOOLS: AssistantTool[] = [...feste, ...tasks, ...spese, ...sito];
