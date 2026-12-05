/* eslint-disable @typescript-eslint/no-explicit-any -- risposte JSON dei test */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { account, admin, chiudiClient, client, svuota } from "../functions/setup";
import { handleMcpRequest, verifyAccessToken } from "@/lib/mcp/handler";
import { chiudiSessioni } from "@/lib/mcp/identita";
import { handleTokenRequest } from "@/lib/mcp/oauth/token-endpoint";
import { POST as decisione } from "@/app/oauth/authorize/decisione/route";
import { GET as collegamentiGet, POST as collegamentiPost } from "@/app/api/mcp/collegamenti/route";

// Il flusso completo con gli emulatori e l'Admin SDK vero: consenso → token → tools/list → tools/call → revoche.

const CC = "https://claude.ai/oauth/claude-code-client-metadata";
const BASE = "https://colleiano.it";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const query = () => ({
  response_type: "code", client_id: CC, redirect_uri: "http://localhost:51234/callback", code_challenge: challenge,
  code_challenge_method: "S256", state: "xyz", scope: "colleiano offline_access", resource: `${BASE}/mcp`,
});

const realFetch = globalThis.fetch;
beforeEach(() => {
  // Il documento del client (CIMD) vive su claude.ai: qui lo si finge, tutto il resto passa dalla rete vera (emulatori).
  vi.stubGlobal("fetch", (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === CC) {
      return new Response(JSON.stringify({ client_id: CC, redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none" }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    return realFetch(url as string, init);
  }) as typeof fetch);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await chiudiSessioni();
  await chiudiClient();
});
afterAll(() => chiudiSessioni());

async function idToken(email: string): Promise<string> {
  const r = await realFetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "password-test", returnSecureToken: true }),
  });
  return ((await r.json()) as { idToken: string }).idToken;
}

const decidi = async (azione: string, token?: string, q: Record<string, string> = query()) =>
  decisione(new Request(`${BASE}/oauth/authorize/decisione`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: q, azione, idToken: token }),
  }));

const scambia = (code: string) =>
  handleTokenRequest({ grant_type: "authorization_code", code, redirect_uri: "http://localhost:60000/callback", client_id: CC, code_verifier: verifier, resource: `${BASE}/mcp` });
const rinnova = (rt: string) => handleTokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: CC });

const rpc = async (body: unknown, token: string) => {
  const r = await handleMcpRequest(new Request(`${BASE}/mcp`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", host: "colleiano.it", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }));
  const text = await r.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  return { status: r.status, body: JSON.parse(data) as any };
};

let alessio: { uid: string; email: string };
let bruno: { uid: string; email: string };

beforeEach(async () => {
  await svuota();
  alessio = await account("alessio", { superadmin: true });
  bruno = await account("bruno");
  await admin().db.doc(`users/${alessio.uid}`).update({ accessoClaude: true });
  await (await client(alessio.email))("creaFesta", { nome: "Festa di prova" });
});

/** Consenso + scambio del codice: access e refresh token di `alessio`. */
async function collega() {
  const res = await decidi("consenti", await idToken(alessio.email));
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { redirect: string }).redirect);
  expect(url.searchParams.get("state")).toBe("xyz");
  const out = await scambia(url.searchParams.get("code")!);
  expect(out.status).toBe(200);
  return out.body as { access_token: string; refresh_token: string; scope: string };
}

describe("flusso OAuth + MCP con gli emulatori", () => {
  it("consenso con una persona abilitata → token → tools/list e tools/call con i suoi permessi", async () => {
    const t = await collega();
    expect(t.access_token).toMatch(/^coll_at_/);
    expect(t.scope).toBe("colleiano");
    expect(await verifyAccessToken(t.access_token)).toMatchObject({ uid: alessio.uid });

    const elenco = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, t.access_token);
    expect(elenco.status).toBe(200);
    expect(elenco.body.result.tools.map((x: any) => x.name)).toContain("list_feste");

    const chiamata = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_feste", arguments: {} } }, t.access_token);
    const feste = JSON.parse(chiamata.body.result.content[0].text);
    expect(feste).toHaveLength(1);
    expect(feste[0]).toMatchObject({ nome: "Festa di prova", ruolo: "superadmin" });

    // La chiamata è nel log con l'uid abbreviato e basta.
    const voci = (await admin().db.collection("mcp/log/voci").get()).docs.map((d) => d.data());
    expect(voci.find((v) => v.tool === "list_feste")).toMatchObject({ uid: alessio.uid.slice(0, 6), esito: "ok" });
    expect(JSON.stringify(voci)).not.toContain("Festa di prova");
  });

  it("persona non admin senza `accessoClaude`: il consenso è 403 e nessun codice viene creato", async () => {
    const res = await decidi("consenti", await idToken(bruno.email));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { errore: string }).errore).toContain("non è abilitato");
    expect((await admin().db.collection("oauthCodes").get()).size).toBe(0);
  });

  it("annulla → redirect con access_denied; token non valido → 401", async () => {
    const res = await decidi("annulla");
    const url = new URL(((await res.json()) as { redirect: string }).redirect);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect((await decidi("consenti", "non-e-un-token")).status).toBe(401);
    expect((await decidi("consenti")).status).toBe(401);
  });

  it("persona disattivata dopo il collegamento: il refresh fallisce e il collegamento sparisce", async () => {
    const t = await collega();
    await admin().db.doc(`users/${alessio.uid}`).update({ attivo: false });
    expect((await rinnova(t.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
    expect(await verifyAccessToken(t.access_token)).toBeNull();
    expect((await admin().db.collection("oauthGrants").get()).size).toBe(0);
  });

  it("accesso a Claude tolto dopo il collegamento: la chiamata dà ACCESSO_REVOCATO, il refresh fallisce", async () => {
    const t = await collega();
    await admin().db.doc(`users/${alessio.uid}`).update({ accessoClaude: false });
    const chiamata = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_feste", arguments: {} } }, t.access_token);
    expect(chiamata.body.result.isError).toBe(true);
    expect(chiamata.body.result.content[0].text).toContain("ACCESSO_REVOCATO");
    expect((await rinnova(t.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("collegamenti: ognuno vede e scollega solo i propri", async () => {
    await collega();
    await admin().db.doc(`users/${bruno.uid}`).update({ accessoClaude: true });
    const chiama = (metodo: "GET" | "POST", token: string, body?: unknown) =>
      (metodo === "GET" ? collegamentiGet : collegamentiPost)(
        new Request(`${BASE}/api/mcp/collegamenti`, { method: metodo, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      );

    const miei = (await (await chiama("GET", await idToken(alessio.email))).json()) as { miei: any[]; tutti?: any[] };
    expect(miei.miei).toHaveLength(1);
    expect(miei.miei[0]).toMatchObject({ clientName: "Claude Code" });
    expect(JSON.stringify(miei)).not.toContain(alessio.uid); // mai l'uid verso il browser

    const altri = (await (await chiama("GET", await idToken(bruno.email))).json()) as { miei: any[] };
    expect(altri.miei).toHaveLength(0);
    expect((await chiama("POST", await idToken(bruno.email), { grantId: miei.miei[0].id })).status).toBe(403);
    expect((await admin().db.collection("oauthGrants").get()).size).toBe(1);

    expect((await chiama("POST", await idToken(alessio.email), { grantId: miei.miei[0].id })).status).toBe(200);
    expect((await admin().db.collection("oauthGrants").get()).size).toBe(0);
    expect((await chiama("GET", "token-finto")).status).toBe(401);
  });
});
