import { z } from "zod";
import type { AssistantTool, ToolContext } from "./types";

/**
 * Errore "previsto" di un tool: il messaggio arriva al modello così com'è.
 * (Per questo non deve contenere dati sensibili: solo codice e spiegazione.)
 */
export class ToolError extends Error {}

/** Converte Timestamp/Date in stringa ISO e `xxxCents` in `xxxEuro`, ricorsivamente. */
export function plain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.toDate === "function") return (o as { toDate: () => Date }).toDate().toISOString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue;
      if (k.endsWith("Cents") && typeof v === "number") {
        out[`${k.slice(0, -5)}Euro`] = v / 100;
      } else {
        out[k] = plain(v);
      }
    }
    return out;
  }
  return value;
}

interface DefineArgs<S extends z.ZodObject> {
  name: string;
  /** Descrizione in inglese: è ciò che legge il modello. */
  description: string;
  schema: S;
  write?: boolean;
  /** Ritorna i dati (JSON-izzabili) o lancia `ToolError`. */
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}

/** Un `permission-denied` di Firestore o di una callable diventa un errore che il modello sa spiegare. */
export function traduciErrore(err: unknown): ToolError | null {
  if (err instanceof ToolError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /permission-denied$/.test(code)) {
    const msg = err instanceof Error && code.startsWith("functions/") ? ` ${err.message}` : "";
    return new ToolError(`NON_PERMESSO: il tuo ruolo nella festa non permette questa azione.${msg}`);
  }
  if (typeof code === "string" && /^functions\/(failed-precondition|invalid-argument|not-found)$/.test(code) && err instanceof Error) {
    return new ToolError(`NON_POSSIBILE: ${err.message}`);
  }
  return null;
}

/**
 * Costruisce un `AssistantTool` da uno schema zod: JSON schema per il client MCP,
 * validazione dell'input, conversione dell'output e gestione degli errori in un punto solo.
 */
export function defineTool<S extends z.ZodObject>(a: DefineArgs<S>): AssistantTool {
  const json = z.toJSONSchema(a.schema, { io: "input" }) as Record<string, unknown>;
  delete json.$schema;
  return {
    write: a.write,
    definition: {
      name: a.name,
      description: a.description,
      inputSchema: json as AssistantTool["definition"]["inputSchema"],
    },
    async handler(rawInput, ctx) {
      const parsed = a.schema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        const detail = parsed.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
          .join("; ");
        return { ok: false, error: `Invalid input. ${detail}`, summary: `${a.name}: input non valido` };
      }
      try {
        const data = plain(await a.run(parsed.data, ctx));
        return { ok: true, content: JSON.stringify(data), summary: a.name };
      } catch (err) {
        const previsto = traduciErrore(err);
        if (previsto) return { ok: false, error: previsto.message, summary: `${a.name}: ${previsto.message.slice(0, 60)}` };
        console.error(`[mcp] tool "${a.name}" fallito`, err instanceof Error ? err.name : "errore");
        return { ok: false, error: "Unexpected error. Try again.", summary: `${a.name}: errore` };
      }
    },
  };
}

/** Data `YYYY-MM-DD`. */
export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");

/**
 * Regola `confirm`: senza `confirm: true` ritorna un'anteprima (e il tool NON agisce),
 * con `confirm: true` ritorna null e il chiamante procede.
 */
export function requireConfirm(
  confirm: boolean | undefined,
  preview: Record<string, unknown>,
): { confirmationRequired: true; preview: Record<string, unknown>; message: string } | null {
  if (confirm === true) return null;
  return {
    confirmationRequired: true,
    preview,
    message: "Nothing was done. Ask the user to confirm explicitly, then call again with confirm: true.",
  };
}
