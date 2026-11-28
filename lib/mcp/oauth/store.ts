import "server-only";
import { Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";
import { adminDb } from "@/lib/server/admin";
import { ACCESS_TOKEN_TTL_S, GRANT_MAX_AGE_S, REFRESH_TOKEN_IDLE_TTL_S } from "../constants";
import { hashToken, newGrantId, newOpaque, shortId } from "./tokens";

/**
 * Grant e token OAuth. Collezioni chiuse da firestore.rules (solo Admin SDK):
 * - `oauthCodes/{sha256(code)}`: codice di autorizzazione monouso
 * - `oauthGrants/{grantId}`: consenso dato da una persona a un client
 * - `oauthTokens/{sha256(token)}`: access e refresh token (mai in chiaro)
 */
export const ts = (ms: number) => Timestamp.fromMillis(ms);
export const nowMs = () => Date.now();

export interface IssueArgs {
  grantId: string;
  uid: string;
  clientId: string;
  scopes: string[];
  resource: string;
  withRefresh: boolean;
  grantExpiresAtMs: number;
}

/** Scrive access (+ refresh) token di un grant dentro una transazione. Ritorna i valori in chiaro. */
export function issueTokens(
  tx: Transaction,
  db: Firestore,
  a: IssueArgs,
): { access: string; refresh: string | null } {
  const now = nowMs();
  const access = newOpaque("coll_at_");
  tx.set(db.doc(`oauthTokens/${hashToken(access)}`), {
    kind: "access",
    grantId: a.grantId,
    uid: a.uid,
    clientId: a.clientId,
    scopes: a.scopes,
    resource: a.resource,
    createdAt: ts(now),
    expiresAt: ts(now + ACCESS_TOKEN_TTL_S * 1000),
  });
  let refresh: string | null = null;
  if (a.withRefresh) {
    refresh = newOpaque("coll_rt_");
    tx.set(db.doc(`oauthTokens/${hashToken(refresh)}`), {
      kind: "refresh",
      grantId: a.grantId,
      uid: a.uid,
      clientId: a.clientId,
      scopes: a.scopes,
      resource: a.resource,
      createdAt: ts(now),
      expiresAt: ts(Math.min(now + REFRESH_TOKEN_IDLE_TTL_S * 1000, a.grantExpiresAtMs)),
    });
  }
  return { access, refresh };
}

export function createGrant(
  tx: Transaction,
  db: Firestore,
  a: { uid: string; clientId: string; clientHost: string; clientName: string; scopes: string[] },
): { grantId: string; expiresAtMs: number } {
  const now = nowMs();
  const grantId = newGrantId();
  const expiresAtMs = now + GRANT_MAX_AGE_S * 1000;
  tx.set(db.doc(`oauthGrants/${grantId}`), {
    uid: a.uid,
    clientId: a.clientId,
    clientHost: a.clientHost,
    clientName: a.clientName,
    scopes: a.scopes,
    createdAt: ts(now),
    expiresAt: ts(expiresAtMs),
    lastUsedAt: ts(now),
  });
  return { grantId, expiresAtMs };
}

async function deleteQuery(query: FirebaseFirestore.Query): Promise<void> {
  for (;;) {
    const snap = await query.limit(400).get();
    if (snap.empty) return;
    const batch = adminDb().batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

/** Revoca un grant: tutti i suoi token e il grant stesso. Idempotente. */
export async function revokeGrant(grantId: string, reason: string): Promise<void> {
  await deleteQuery(adminDb().collection("oauthTokens").where("grantId", "==", grantId));
  await adminDb().doc(`oauthGrants/${grantId}`).delete();
  console.info("[mcp] grant revocato", { grant: shortId(grantId), reason });
}

/** Revoca tutti i collegamenti di una persona (account disattivato, accesso a Claude tolto). */
export async function revokeGrantsOf(uid: string, reason: string): Promise<void> {
  const grants = await adminDb().collection("oauthGrants").where("uid", "==", uid).get();
  for (const g of grants.docs) await revokeGrant(g.id, reason);
}

export interface GrantInfo {
  id: string;
  uid: string;
  clientName: string;
  clientHost: string;
  createdAt: string;
  lastUsedAt: string;
}

/** Collegamenti attivi: di una persona (`uid`) oppure di tutti (senza `uid`, solo per il proprietario). */
export async function listActiveGrants(uid?: string): Promise<GrantInfo[]> {
  // Per una persona si filtra la scadenza in memoria: uguaglianza + disuguaglianza su campi diversi vorrebbe un indice composto.
  const col = adminDb().collection("oauthGrants");
  const snap = await (uid ? col.where("uid", "==", uid) : col.where("expiresAt", ">", ts(nowMs()))).get();
  const now = nowMs();
  const iso = (v: unknown): string => (v instanceof Timestamp ? v.toDate().toISOString() : "");
  return snap.docs
    .filter((d) => !(d.data().expiresAt instanceof Timestamp) || d.data().expiresAt.toMillis() > now)
    .map((d) => {
      const g = d.data();
      return {
        id: d.id,
        uid: typeof g.uid === "string" ? g.uid : "",
        clientName: typeof g.clientName === "string" ? g.clientName : "",
        clientHost: typeof g.clientHost === "string" ? g.clientHost : "",
        createdAt: iso(g.createdAt),
        lastUsedAt: iso(g.lastUsedAt),
      };
    })
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}

/** Il collegamento (se esiste ancora) con il suo proprietario. */
export async function getGrantOwner(grantId: string): Promise<string | null> {
  const g = (await adminDb().doc(`oauthGrants/${grantId}`).get()).data();
  return typeof g?.uid === "string" ? g.uid : null;
}
