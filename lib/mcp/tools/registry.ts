import type { AssistantTool } from "./types";
import { feste } from "./feste";

/** Tutti i tool del server MCP. Nessun tool di cancellazione. */
export const ALL_TOOLS: AssistantTool[] = [...feste];
