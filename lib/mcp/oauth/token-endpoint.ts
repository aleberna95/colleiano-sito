import "server-only";
import { adminDb, statoAccesso } from "@/lib/server/admin";
import {
  ACCESS_TOKEN_TTL_S,
  REFRESH_REUSE_GRACE_S,
  ROTATED_REFRESH_KEEP_S,
} from "../constants";
import { createGrant, issueTokens, nowMs, revokeGrant, ts } from "./store";
import { hashToken, shortId, verifyPkceS256 } from "./tokens";
import { redirectMatches } from "./redirect";
import { formatScope, isSubset } from "./scopes";
import {
  parseTokenRequest,
  tokenErrorStatus,
  type TokenError,
  type TokenRequest,
} from "./token-request";

type Req<G extends TokenRequest["grant"]> = Extract<TokenRequest, { grant: G }>;

/** Errore OAuth previsto; `revoke` indica il motivo per cui revocare il grant. */
class Fail extends Error {
  constructor(
    readonly error: TokenError,
    description: string,
    readonly revoke?: string,
    readonly revokeGrantId?: string,
  ) {
    super(description);
  }
}

interface Issued {
  access: string;
  refresh: string | null;
  scopes: string[];
}

async function exchangeCode(r: Req<"authorization_code">): Promise<Issued> {
  const codeHash = hashToken(r.code);
  try {
    const out = await adminDb().runTransaction(async (tx) => {
      const ref = adminDb().doc(`oauthCodes/${codeHash}`);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Fail("invalid_grant", "invalid or expired authorization code");
      const c = snap.data() as {
        uid: string; clientId: string; clientHost: string; clientName: string;
        redirectUri: string; codeChallenge: string; scopes: string[]; offline: boolean;
        resource: string; expiresAt: FirebaseFirestore.Timestamp;
        usedAt?: unknown; grantId?: string;
      };
      // Replay di un codice già scambiato: si revoca ciò che ha prodotto (RFC 6749 §4.1.2).
      if (c.usedAt) throw new Fail("invalid_grant", "authorization code already used", "code_replay", c.grantId);
      if (c.expiresAt.toMillis() < nowMs()) throw new Fail("invalid_grant", "authorization code expired");
      if (c.clientId !== r.clientId) throw new Fail("invalid_grant", "client mismatch");
      if (!redirectMatches(r.redirectUri, [c.redirectUri])) throw new Fail("invalid_grant", "redirect_uri mismatch");
      if (!verifyPkceS256(r.codeVerifier, c.codeChallenge)) throw new Fail("invalid_grant", "invalid code_verifier");
      if (r.resource !== undefined && r.resource !== c.resource) throw new Fail("invalid_target", "resource mismatch");
      const { grantId, expiresAtMs } = createGrant(tx, adminDb(), {
        uid: c.uid, clientId: c.clientId, clientHost: c.clientHost, clientName: c.clientName, scopes: c.scopes,
      });
      const t = issueTokens(tx, adminDb(), {
        grantId, uid: c.uid, clientId: c.clientId, scopes: c.scopes, resource: c.resource,
        withRefresh: c.offline === true, grantExpiresAtMs: expiresAtMs,
      });
      // Monouso: resta come "lapide" fino alla scadenza, così un replay si distingue da un codice ignoto.
      tx.update(ref, { usedAt: ts(nowMs()), grantId });
      return { ...t, scopes: c.scopes, grantId, uid: c.uid };
    });
    console.info("[mcp] collegato", { uid: shortId(out.uid), grant: shortId(out.grantId) });
    return out;
  } catch (err) {
    if (err instanceof Fail) {
      if (err.revokeGrantId) await revokeGrant(err.revokeGrantId, err.revoke ?? "code_replay");
      // Un codice che ha fallito la validazione è bruciato (un verifier sbagliato non si riprova).
      else await adminDb().doc(`oauthCodes/${codeHash}`).delete().catch(() => {});
    }
    throw err;
  }
}

/** La persona deve avere ancora l'account attivo e l'accesso a Claude (controllo a ogni refresh). */
async function assertStillAllowed(uid: string): Promise<void> {
  const stato = await statoAccesso(uid);
  if (!stato.attivo || !stato.accessoClaude) throw new Error("not allowed");
}

async function refresh(r: Req<"refresh_token">): Promise<Issued> {
  const ref = adminDb().doc(`oauthTokens/${hashToken(r.refreshToken)}`);
  const pre = await ref.get();
  if (!pre.exists || pre.data()?.kind !== "refresh") throw new Fail("invalid_grant", "invalid refresh token");
  const { uid, grantId } = pre.data() as { uid: string; grantId: string };
  try {
    await assertStillAllowed(uid);
  } catch {
    await revokeGrant(grantId, "user_gone");
    throw new Fail("invalid_grant", "account not available");
  }
  try {
    return await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Fail("invalid_grant", "invalid refresh token");
      const t = snap.data() as {
        clientId: string; scopes: string[]; resource: string; grantId: string; uid: string;
        expiresAt: FirebaseFirestore.Timestamp; rotatedAt?: FirebaseFirestore.Timestamp;
      };
      const now = nowMs();
      if (t.clientId !== r.clientId) throw new Fail("invalid_grant", "client mismatch");
      if (t.rotatedAt) {
        // Riuso di un refresh già ruotato: oltre la tolleranza si considera un furto.
        if (now - t.rotatedAt.toMillis() < REFRESH_REUSE_GRACE_S * 1000) {
          throw new Fail("invalid_grant", "refresh token already rotated");
        }
        throw new Fail("invalid_grant", "refresh token reused", "refresh_reuse");
      }
      if (t.expiresAt.toMillis() < now) throw new Fail("invalid_grant", "refresh token expired");
      if (r.resource !== undefined && r.resource !== t.resource) throw new Fail("invalid_target", "resource mismatch");
      const grantRef = adminDb().doc(`oauthGrants/${t.grantId}`);
      const grant = await tx.get(grantRef);
      const g = grant.data() as { scopes: string[]; expiresAt: FirebaseFirestore.Timestamp } | undefined;
      if (!g || g.expiresAt.toMillis() < now) throw new Fail("invalid_grant", "connection expired");
      const scopes = r.scopes ?? t.scopes;
      if (!isSubset(scopes, g.scopes)) throw new Fail("invalid_scope", "scope exceeds the granted scope");
      tx.update(ref, { rotatedAt: ts(now), expiresAt: ts(now + ROTATED_REFRESH_KEEP_S * 1000) });
      const out = issueTokens(tx, adminDb(), {
        grantId: t.grantId, uid: t.uid, clientId: t.clientId, scopes, resource: t.resource,
        withRefresh: true, grantExpiresAtMs: g.expiresAt.toMillis(),
      });
      tx.update(grantRef, { lastUsedAt: ts(now) });
      return { ...out, scopes };
    });
  } catch (err) {
    if (err instanceof Fail && err.revoke) {
      console.warn("[mcp] riuso del refresh token, grant revocato", { grant: shortId(grantId) });
      await revokeGrant(grantId, err.revoke);
    }
    throw err;
  }
}

export interface TokenResponse {
  status: number;
  body: Record<string, unknown>;
}

/** Cuore del token endpoint: body già decodificato → risposta OAuth. Non lancia mai. */
export async function handleTokenRequest(body: Record<string, unknown>): Promise<TokenResponse> {
  const parsed = parseTokenRequest(body);
  if (!parsed.ok) {
    return { status: tokenErrorStatus(parsed.error), body: { error: parsed.error, error_description: parsed.description } };
  }
  try {
    const out =
      parsed.req.grant === "authorization_code"
        ? await exchangeCode(parsed.req)
        : await refresh(parsed.req);
    return {
      status: 200,
      body: {
        access_token: out.access,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_S,
        ...(out.refresh ? { refresh_token: out.refresh } : {}),
        scope: formatScope(out.scopes),
      },
    };
  } catch (err) {
    if (err instanceof Fail) {
      return { status: tokenErrorStatus(err.error), body: { error: err.error, error_description: err.message } };
    }
    console.error("[mcp] token endpoint fallito", err instanceof Error ? err.message : "errore");
    return { status: 500, body: { error: "server_error", error_description: "try again" } };
  }
}

/** Revoca RFC 7009: risponde sempre 200, revoca solo se il token esiste (e il client_id coincide). */
export async function handleRevoke(body: Record<string, unknown>): Promise<void> {
  try {
    const token = body.token;
    if (typeof token !== "string" || token.length > 100) return;
    const snap = await adminDb().doc(`oauthTokens/${hashToken(token)}`).get();
    const d = snap.data();
    if (d && (body.client_id === undefined || body.client_id === d.clientId)) {
      await revokeGrant(d.grantId as string, "client_revoke");
    }
  } catch {
    console.warn("[mcp] revoca fallita");
  }
}
