import { SCOPE_COLLEIANO, SCOPE_OFFLINE, SUPPORTED_SCOPES } from "../constants";

export type ParsedScope =
  | { ok: true; scopes: string[]; offline: boolean }
  | { ok: false };

const SUPPORTED = new Set<string>(SUPPORTED_SCOPES);

/**
 * Scope separati da spazio → scope del grant. `offline_access` indica solo il
 * refresh token. Lo scope `colleiano` è sempre concesso (scope unico).
 */
export function parseScope(raw?: unknown): ParsedScope {
  if (raw !== undefined && raw !== null && typeof raw !== "string") return { ok: false };
  const parts = (raw ?? "").split(" ").map((s) => s.trim()).filter(Boolean);
  let offline = false;
  for (const p of parts) {
    if (p === SCOPE_OFFLINE) {
      offline = true;
      continue;
    }
    if (!SUPPORTED.has(p)) return { ok: false };
  }
  return { ok: true, scopes: [SCOPE_COLLEIANO], offline };
}

export function isSubset(requested: string[], granted: string[]): boolean {
  return requested.every((s) => granted.includes(s));
}

export function formatScope(scopes: string[]): string {
  return SUPPORTED_SCOPES.filter((s) => scopes.includes(s)).join(" ");
}
