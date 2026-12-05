import "server-only";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { adminDb, statoAccesso } from "@/lib/server/admin";
import { SCOPE_COLLEIANO, SCOPE_OFFLINE } from "./constants";
import { BASE_URL, EMULATOR, URLS } from "./config";
import { nowMs, ts } from "./oauth/store";
import { hashToken, isOpaque, shortId } from "./oauth/tokens";
import { checkBurst, consumeDaily } from "./rate-limit";
import { type ProfiloClaude } from "./profili";
import { buildServer } from "./server";
import { toolsPerProfilo } from "./tools/registry";

const BASE_HOST = new URL(BASE_URL).host;
/** I browser non devono chiamare questo endpoint (DNS rebinding). Solo MCP Inspector, solo in locale. */
const ALLOWED_ORIGINS = EMULATOR ? ["http://localhost:6274", "http://127.0.0.1:6274"] : [];
/** `lastUsedAt` del grant si aggiorna al massimo ogni 5 minuti (lo mostra la pagina Connessioni). */
const LAST_USED_WRITE_EVERY_MS = 5 * 60 * 1000;

interface VerifiedToken {
  uid: string;
  grantId: string;
  clientId: string;
  scopes: string[];
  lastUsedAtMs: number;
}

/** La sfida 401 annuncia anche `offline_access`, così Claude chiede il refresh token. */
export function challenge(withError: boolean): string {
  const err = withError ? 'error="invalid_token", error_description="Sign in to Colleiano Hub", ' : "";
  return `Bearer ${err}resource_metadata="${URLS.resourceMetadata}", scope="${SCOPE_COLLEIANO} ${SCOPE_OFFLINE}"`;
}

export function hostAllowed(headers: Headers): boolean {
  const fwd = (headers.get("x-forwarded-host") ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  const host = (headers.get("host") ?? "").toLowerCase();
  const ok = (h: string) =>
    h === BASE_HOST ||
    h.endsWith(".a.run.app") ||
    h.endsWith(".hosted.app") ||
    (EMULATOR && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h));
  return fwd ? ok(fwd) : ok(host);
}

/** Access token → dati verificati, o null. Nessuna cache: la revoca è immediata. */
export async function verifyAccessToken(token: string): Promise<VerifiedToken | null> {
  if (!isOpaque(token, "coll_at_")) return null;
  const snap = await adminDb().doc(`oauthTokens/${hashToken(token)}`).get();
  const t = snap.data();
  if (!t || t.kind !== "access" || t.expiresAt.toMillis() <= nowMs() || t.resource !== URLS.resource) return null;
  // Il grant deve esistere ancora: un token orfano di una revoca smette di funzionare subito.
  const grant = await adminDb().doc(`oauthGrants/${t.grantId}`).get();
  const g = grant.data();
  if (!g || g.expiresAt.toMillis() <= nowMs() || g.uid !== t.uid) return null;
  return {
    uid: t.uid,
    grantId: t.grantId,
    clientId: t.clientId,
    scopes: Array.isArray(t.scopes) ? t.scopes : [],
    lastUsedAtMs: typeof g.lastUsedAt?.toMillis === "function" ? g.lastUsedAt.toMillis() : 0,
  };
}

async function touchGrant(v: VerifiedToken): Promise<void> {
  const now = nowMs();
  if (now - v.lastUsedAtMs < LAST_USED_WRITE_EVERY_MS) return;
  try {
    await adminDb().doc(`oauthGrants/${v.grantId}`).update({ lastUsedAt: ts(now) });
  } catch {
    console.warn("[mcp] lastUsedAt non scritto", { grant: shortId(v.grantId) });
  }
}

const mcp = createMcpHandler(
  (ctx) => {
    const extra = ctx.authInfo?.extra as { uid?: string; grantId?: string; profilo?: ProfiloClaude } | undefined;
    if (!extra?.uid || !extra.grantId || !extra.profilo) throw new Error("mcp: missing auth context"); // mai: il controllo viene prima
    return buildServer({ uid: extra.uid, grantId: extra.grantId, profilo: extra.profilo }, toolsPerProfilo(extra.profilo));
  },
  {
    legacy: "stateless",
    responseMode: "json",
    onerror: () => console.warn("[mcp] errore dell'SDK"),
  },
);

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Authorization", ...headers },
  });

function countToolCalls(body: unknown): number {
  const m = body as { method?: unknown } | null;
  return m && typeof m === "object" && m.method === "tools/call" ? 1 : 0;
}

/**
 * POST /mcp. La pipeline gira PRIMA dell'SDK: un 401 deve essere un vero HTTP 401,
 * altrimenti Claude non avvia mai l'accesso.
 */
export async function handleMcpRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, { Allow: "POST" });
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json(403, { error: "forbidden_origin" });
  if (!hostAllowed(req.headers)) return json(421, { error: "misdirected_request" });
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json(415, { error: "unsupported_media_type" });
  }

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return json(400, { error: "invalid_json" });
  }
  // I batch JSON-RPC non fanno più parte di MCP e moltiplicherebbero il costo di una richiesta.
  if (Array.isArray(body)) return json(400, { error: "batch_not_supported" });

  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const auth = token ? await verifyAccessToken(token) : null;
  if (!auth) {
    return json(
      401,
      { error: "invalid_token", error_description: "Sign in to Colleiano Hub" },
      { "WWW-Authenticate": challenge(!!token) },
    );
  }

  if (!checkBurst(auth.uid)) {
    return json(429, { error: "rate_limited", error_description: "Too many requests. Wait a few seconds." }, { "Retry-After": "10" });
  }
  if (!(await consumeDaily(auth.uid, countToolCalls(body)))) {
    return json(429, { error: "rate_limited", error_description: "Daily limit reached. Try again tomorrow." }, { "Retry-After": "3600" });
  }
  await touchGrant(auth);
  // Il profilo si rilegge a ogni richiesta (server stateless): un cambio vale dalla richiesta successiva.
  const { profiloClaude } = await statoAccesso(auth.uid);

  try {
    return await mcp.fetch(req, {
      parsedBody: body,
      authInfo: {
        token,
        clientId: auth.clientId,
        scopes: auth.scopes,
        extra: { uid: auth.uid, grantId: auth.grantId, profilo: profiloClaude },
      },
    });
  } catch {
    console.error("[mcp] richiesta fallita", { uid: shortId(auth.uid) });
    return json(500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
}
