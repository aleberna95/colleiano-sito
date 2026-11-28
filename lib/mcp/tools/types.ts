import type { Sessione } from "../identita";

/** Contesto di ogni tool: la sessione Firebase dell'utente collegato (permessi suoi, non del server). */
export interface ToolContext {
  sessione: Sessione;
}

/**
 * Risultato di un handler.
 * - `content`: stringa (JSON compatto) restituita al modello.
 * - `summary`: breve descrizione per i log e i test.
 */
export type ToolHandlerResult =
  | { ok: true; content: string; summary: string }
  | { ok: false; error: string; summary: string };

/** Definizione di un tool: nome, descrizione (inglese) e JSON schema dell'input. */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface AssistantTool {
  definition: ToolDefinition;
  /** true: il tool può scrivere. Default: sola lettura. */
  write?: boolean;
  /** Esecuzione. Non deve MAI lanciare: cattura gli errori e ritorna ok:false. */
  handler: (input: unknown, ctx: ToolContext) => Promise<ToolHandlerResult>;
}
