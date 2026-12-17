/* eslint-disable @typescript-eslint/no-explicit-any -- risposte JSON dei test */
import { createHash } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAdmin } from "./fake-admin";

const fake = createFakeAdmin();
vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/firestore", () => ({ Timestamp: fake.Timestamp, FieldValue: fake.FieldValue }));
// L'Admin SDK è finto in memoria: `users/{uid}` decide chi è attivo e abilitato a Claude.
vi.mock("@/lib/server/admin", () => ({
  adminDb: () => fake.db,
  statoAccesso: async (uid: string) => {
    const u = fake.store.get(`users/${uid}`) as
      | { attivo?: boolean; accessoClaude?: boolean; nomeVisualizzato?: string; profiloClaude?: string; superadmin?: boolean }
      | undefined;
    const { accessoDa, profiloDa } = await import("@/lib/mcp/profili");
    // Come il vero statoAccesso: admin attivo di una festa = documento `feste/<id>/membri/<uid>` nello store finto.
    const adminDiUnaFesta = [...fake.store.entries()].some(
      ([k, v]) => /^feste\/[^/]+\/membri\/[^/]+$/.test(k) && k.endsWith(`/${uid}`) && v.attivo === true && v.ruoloFesta === "admin",
    );
    return {
      attivo: u?.attivo === true,
      accessoClaude: accessoDa(u, adminDiUnaFesta),
      profiloClaude: profiloDa(u),
      nomeVisualizzato: u?.nomeVisualizzato ?? "",
    };
  },
  verificaIdToken: async () => ({ uid: "persona1", proprietario: false }),
  creaCustomToken: async () => "custom",
  conEmulatori: () => false,
}));

const CC = "https://claude.ai/oauth/claude-code-client-metadata";
const BASE = "https://colleiano.it";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");

const { approveRedirect, checkAuthorizeQuery } = await import("@/lib/mcp/oauth/authorize");
const { handleTokenRequest } = await import("@/lib/mcp/oauth/token-endpoint");
const { handleMcpRequest, verifyAccessToken } = await import("@/lib/mcp/handler");
const { checkBurst } = await import("@/lib/mcp/rate-limit");
const { revokeGrant } = await import("@/lib/mcp/oauth/store");

const query = () => ({
  response_type: "code", client_id: CC, redirect_uri: "http://localhost:51234/callback",
  code_challenge: challenge, code_challenge_method: "S256", state: "xyz",
  scope: "colleiano offline_access", resource: `${BASE}/mcp`,
});
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

async function getCode(): Promise<string> {
  const check = await checkAuthorizeQuery(query());
  if (check.kind !== "ok") throw new Error("authorize non valido");
  const url = new URL(await approveRedirect("persona1", check.client, check.params));
  expect(url.searchParams.get("state")).toBe("xyz");
  expect(url.searchParams.get("iss")).toBe(BASE);
  return url.searchParams.get("code")!;
}
const exchange = (code: string, v = verifier) =>
  handleTokenRequest({
    grant_type: "authorization_code", code, redirect_uri: "http://localhost:60000/callback",
    client_id: CC, code_verifier: v, resource: `${BASE}/mcp`,
  });
const refresh = (rt: string) =>
  handleTokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: CC });

const realFetch = globalThis.fetch;
beforeEach(() => {
  fake.store.clear();
  fake.store.set("users/persona1", { attivo: true, accessoClaude: true, nomeVisualizzato: "Persona" });
  globalThis.fetch = (async (url: string) => {
    if (String(url) === CC) {
      return new Response(
        JSON.stringify({ client_id: CC, redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

describe("flusso OAuth", () => {
  it("codice + PKCE → access e refresh; nel database solo hash", async () => {
    const out = await exchange(await getCode());
    expect(out.status).toBe(200);
    const b = out.body as any;
    expect(b.token_type).toBe("Bearer");
    expect(b.access_token).toMatch(/^coll_at_/);
    expect(b.refresh_token).toMatch(/^coll_rt_/);
    expect(b.scope).toBe("colleiano");
    expect(fake.store.has(`oauthTokens/${sha(b.access_token)}`)).toBe(true);
    expect(JSON.stringify([...fake.store.values()])).not.toContain(b.access_token);
    expect(JSON.stringify([...fake.store.values()])).not.toContain(b.refresh_token);
    expect(await verifyAccessToken(b.access_token)).toMatchObject({ uid: "persona1", scopes: ["colleiano"] });
  });

  it("verifier sbagliato: errore e codice bruciato", async () => {
    const code = await getCode();
    expect((await exchange(code, "w".repeat(50))).body).toMatchObject({ error: "invalid_grant" });
    expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("replay del codice: revoca il grant già creato", async () => {
    const code = await getCode();
    const first = (await exchange(code)).body as any;
    expect(await verifyAccessToken(first.access_token)).not.toBeNull();
    expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
    expect(await verifyAccessToken(first.access_token)).toBeNull();
  });

  it("codice scaduto dopo 60 secondi", async () => {
    vi.useFakeTimers();
    const code = await getCode();
    vi.setSystemTime(Date.now() + 61_000);
    expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("refresh rotante: il vecchio refresh non vale più", async () => {
    vi.useFakeTimers();
    const first = (await exchange(await getCode())).body as any;
    const second = await refresh(first.refresh_token);
    expect(second.status).toBe(200);
    expect((second.body as any).refresh_token).not.toBe(first.refresh_token);
    // dentro la tolleranza: rifiutato ma il grant resta
    expect((await refresh(first.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
    expect(await verifyAccessToken((second.body as any).access_token)).not.toBeNull();
  });

  it("riuso del refresh oltre la tolleranza: grant revocato (furto)", async () => {
    vi.useFakeTimers();
    const first = (await exchange(await getCode())).body as any;
    const second = (await refresh(first.refresh_token)).body as any;
    vi.setSystemTime(Date.now() + 30_000);
    expect((await refresh(first.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
    expect(await verifyAccessToken(second.access_token)).toBeNull();
    expect((await refresh(second.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("account disattivato o senza accesso a Claude: il refresh fallisce e il grant viene revocato", async () => {
    const first = (await exchange(await getCode())).body as any;
    fake.store.set("users/persona1", { attivo: true, accessoClaude: false, nomeVisualizzato: "Persona" });
    expect((await refresh(first.refresh_token)).body).toMatchObject({ error: "invalid_grant" });
    expect(await verifyAccessToken(first.access_token)).toBeNull();
  });

  it("access token scaduto o grant revocato → null", async () => {
    vi.useFakeTimers();
    const out = (await exchange(await getCode())).body as any;
    const grantId = fake.store.get(`oauthTokens/${sha(out.access_token)}`)!.grantId as string;
    await revokeGrant(grantId, "test");
    expect(await verifyAccessToken(out.access_token)).toBeNull();
    const out2 = (await exchange(await getCode())).body as any;
    vi.setSystemTime(Date.now() + 3601_000);
    expect(await verifyAccessToken(out2.access_token)).toBeNull();
  });
});

describe("POST /mcp", () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    handleMcpRequest(
      new Request(`${BASE}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          host: "colleiano.it",
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
  /** La risposta può essere JSON o un evento SSE (percorso legacy stateless): estrae il JSON-RPC. */
  const readRpc = async (r: Response): Promise<any> => {
    const text = await r.text();
    const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
    return JSON.parse(data);
  };
  const rpc = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

  it("senza token: vero 401 con la sfida che annuncia colleiano e offline_access", async () => {
    const r = await post(rpc);
    expect(r.status).toBe(401);
    const h = r.headers.get("www-authenticate")!;
    expect(h).toContain('resource_metadata="https://colleiano.it/.well-known/oauth-protected-resource/mcp"');
    expect(h).toContain('scope="colleiano offline_access"');
  });

  it("rifiuta Origin, host estraneo, batch e token di altro tipo", async () => {
    expect((await post(rpc, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(rpc, { host: "evil.example" })).status).toBe(421);
    expect((await post([rpc])).status).toBe(400);
    expect((await post(rpc, { authorization: "Bearer coll_rt_x" })).status).toBe(401);
  });

  it("con token valido elenca i tool; nessuno di cancellazione", async () => {
    const tok = ((await exchange(await getCode())).body as any).access_token;
    const r = await post(rpc, { authorization: `Bearer ${tok}` });
    expect(r.status).toBe(200);
    const body = await readRpc(r);
    const names: string[] = body.result.tools.map((t: any) => t.name);
    expect(names).toContain("list_feste");
    expect(names.some((n) => /delete|remove|elimina/.test(n))).toBe(false);
    const feste = body.result.tools.find((t: any) => t.name === "list_feste");
    expect(feste.annotations.readOnlyHint).toBe(true);
  });

  it("un tool chiamato dopo la revoca dell'accesso ritorna ACCESSO_REVOCATO, e la chiamata è contata e registrata", async () => {
    const tok = ((await exchange(await getCode())).body as any).access_token;
    fake.store.set("users/persona1", { attivo: true, accessoClaude: false, nomeVisualizzato: "Persona" });
    const r = await post(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_feste", arguments: {} } },
      { authorization: `Bearer ${tok}` },
    );
    const body = await readRpc(r);
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("ACCESSO_REVOCATO");
    const giorno = [...fake.store.keys()].find((k) => k.startsWith("mcp/uso/giorni/"))!;
    expect(fake.store.get(giorno)).toMatchObject({ conteggi: { persona1: 1 } });
    const voci = [...fake.store.entries()].filter(([k]) => k.startsWith("mcp/log/voci/"));
    expect(voci).toHaveLength(1);
    // Solo uid abbreviato, tool, esito, durata, data: nient'altro.
    expect(Object.keys(voci[0]![1]).sort()).toEqual(["at", "esito", "ms", "scadeAt", "tool", "uid"]);
    expect(voci[0]![1]).toMatchObject({ uid: "person", tool: "list_feste", esito: "ACCESSO_REVOCATO" });
  });

  describe("profili", () => {
    const TASK17 = [
      "add_comment", "create_tasks", "decide_request", "get_cassa", "get_festa_overview", "get_task", "get_verbale",
      "list_appuntamenti", "list_commissioni", "list_feste", "list_persone", "list_spese", "list_tasks", "list_verbali", "save_verbale", "update_task", "upsert_appuntamento",
    ];
    const utente = (extra: Record<string, unknown>) =>
      fake.store.set("users/persona1", { attivo: true, accessoClaude: true, nomeVisualizzato: "Persona", ...extra });
    const elenca = async (tok: string): Promise<string[]> =>
      (await readRpc(await post(rpc, { authorization: `Bearer ${tok}` }))).result.tools.map((t: any) => t.name).sort();
    const token = async () => ((await exchange(await getCode())).body as any).access_token as string;

    it("profilo task: tools/list ha esattamente i 17 tool", async () => {
      utente({ profiloClaude: "task" });
      expect(await elenca(await token())).toEqual(TASK17);
    });

    it("profilo task: tools/call di un tool escluso fallisce e non viene eseguito", async () => {
      utente({ profiloClaude: "task" });
      const tok = await token();
      const r = await post(
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "decide_spese", arguments: {} } },
        { authorization: `Bearer ${tok}` },
      );
      const body = await readRpc(r);
      // Tool non registrato: l'SDK 2.4.0 risponde con un errore JSON-RPC -32602 "Tool ... not found".
      expect(body.error).toMatchObject({ code: -32602, message: "Tool decide_spese not found" });
      expect(JSON.stringify(body)).not.toContain("confirmationRequired");
      // Nessuna voce di log del tool: la callback non è mai partita.
      const voci = [...fake.store.entries()].filter(([k]) => k.startsWith("mcp/log/voci/"));
      expect(voci.some(([, v]) => v.tool === "decide_spese")).toBe(false);
    });

    it("admin di una festa senza `accessoClaude`: si collega e vede i 17 tool del profilo task", async () => {
      fake.store.set("users/persona1", { attivo: true, nomeVisualizzato: "Persona" });
      fake.store.set("feste/f1/membri/persona1", { uid: "persona1", attivo: true, ruoloFesta: "admin" });
      expect(await elenca(await token())).toEqual(TASK17);
    });

    it("admin con `accessoClaude: false`: rifiutato (anche chi era già collegato)", async () => {
      fake.store.set("users/persona1", { attivo: true, nomeVisualizzato: "Persona" });
      fake.store.set("feste/f1/membri/persona1", { uid: "persona1", attivo: true, ruoloFesta: "admin" });
      const tok = await token();
      fake.store.set("users/persona1", { attivo: true, accessoClaude: false, nomeVisualizzato: "Persona" });
      const body = await readRpc(await post(
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_feste", arguments: {} } },
        { authorization: `Bearer ${tok}` },
      ));
      expect(body.result.content[0].text).toContain("ACCESSO_REVOCATO");
    });

    it("profilo completo: tools/list ha 28 tool", async () => {
      utente({ profiloClaude: "completo" });
      expect(await elenca(await token())).toHaveLength(28);
    });

    it("cambio di profilo tra due richieste: vale subito", async () => {
      utente({ profiloClaude: "completo" });
      const tok = await token();
      expect(await elenca(tok)).toHaveLength(28);
      utente({ profiloClaude: "task" });
      expect(await elenca(tok)).toEqual(TASK17);
    });
  });

  it("quota giornaliera per persona", async () => {
    const { consumeDaily } = await import("@/lib/mcp/rate-limit");
    for (let i = 0; i < 5; i++) expect(await consumeDaily("a", 100)).toBe(true);
    expect(await consumeDaily("a", 1)).toBe(false);
    expect(await consumeDaily("b", 1)).toBe(true); // un'altra persona ha il suo contatore
  });

  it("limite a raffica per utente", () => {
    const now = 1_000_000;
    for (let i = 0; i < 20; i++) expect(checkBurst("u-burst", now)).toBe(true);
    expect(checkBurst("u-burst", now)).toBe(false);
    expect(checkBurst("u-burst", now + 10_001)).toBe(true);
  });
});
