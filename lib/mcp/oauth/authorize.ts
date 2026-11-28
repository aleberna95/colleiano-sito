import "server-only";
import { adminDb } from "@/lib/server/admin";
import { AUTH_CODE_TTL_S } from "../constants";
import { EMULATOR, URLS } from "../config";
import { fetchClientMetadata } from "./cimd";
import { resolveClient, type ResolvedClient } from "./client";
import { validateAuthorizeParams, type AuthorizeOk } from "./authorize-request";
import { buildRedirect } from "./redirect";
import { nowMs, ts } from "./store";
import { hashToken, newOpaque, shortId } from "./tokens";

export type AuthorizeCheck =
  | { kind: "page_error"; code: "client_not_allowed" | "invalid_redirect" | "bad_request" }
  | { kind: "redirect"; url: string }
  | { kind: "ok"; client: ResolvedClient; params: AuthorizeOk };

/** Query string → oggetto di stringhe (limiti stretti: arriva da un URL pubblico). */
export function flattenQuery(
  raw: Record<string, string | string[] | undefined>,
): Record<string, string> | null {
  const entries = Object.entries(raw);
  if (entries.length > 30) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string" || k.length > 64 || v.length > 4096) return null;
    out[k] = v;
  }
  return out;
}

/** Client (allowlist + CIMD) e poi parametri. Non scrive nulla. */
export async function checkAuthorizeQuery(query: Record<string, string>): Promise<AuthorizeCheck> {
  const client = await resolveClient(query.client_id, fetchClientMetadata, { emulator: EMULATOR });
  if (!client.ok) {
    return {
      kind: "page_error",
      code: client.reason === "client_not_allowed" ? "client_not_allowed" : "bad_request",
    };
  }
  const v = validateAuthorizeParams(query, client.client, {
    issuer: URLS.issuer,
    resource: URLS.resource,
  });
  if (v.kind !== "ok") return v;
  return { kind: "ok", client: client.client, params: v.params };
}

/** URL di ritorno per un rifiuto dell'utente. */
export function denyRedirect(params: AuthorizeOk): string {
  return buildRedirect(params.redirectUri, {
    error: "access_denied",
    error_description: "The user denied access",
    state: params.state,
    iss: URLS.issuer,
  });
}

/** Crea il codice monouso (60 s) per l'utente `uid` e ritorna l'URL di ritorno al client. */
export async function approveRedirect(
  uid: string,
  client: ResolvedClient,
  params: AuthorizeOk,
): Promise<string> {
  const code = newOpaque("coll_ac_");
  const now = nowMs();
  await adminDb().doc(`oauthCodes/${hashToken(code)}`).set({
    uid,
    clientId: client.clientId,
    clientHost: client.host,
    clientName: client.displayName,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    scopes: params.scopes,
    offline: params.offline,
    resource: params.resource,
    createdAt: ts(now),
    expiresAt: ts(now + AUTH_CODE_TTL_S * 1000),
  });
  console.info("[mcp] consenso concesso", { uid: shortId(uid), client: client.displayName });
  return buildRedirect(params.redirectUri, { code, state: params.state, iss: URLS.issuer });
}
