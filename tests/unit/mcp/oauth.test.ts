import { createHash } from "crypto";
import { describe, expect, it, vi } from "vitest";
import { hashToken, isOpaque, newGrantId, newOpaque, verifyPkceS256 } from "@/lib/mcp/oauth/tokens";
import { formatScope, isSubset, parseScope } from "@/lib/mcp/oauth/scopes";
import { buildRedirect, isLoopbackRedirect, isWellFormedRedirect, redirectMatches } from "@/lib/mcp/oauth/redirect";
import { findAllowedClient, resolveClient } from "@/lib/mcp/oauth/client";
import { validateAuthorizeParams } from "@/lib/mcp/oauth/authorize-request";
import { parseTokenRequest } from "@/lib/mcp/oauth/token-request";
import { ALLOWED_CLIENTS } from "@/lib/mcp/constants";
import { authorizationServerMetadata, getBaseUrl, protectedResourceMetadata } from "@/lib/mcp/urls";

const CC = "https://claude.ai/oauth/claude-code-client-metadata";
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const HOSTED_UNKNOWN = "https://claude.ai/oauth/other-client"; // accettato solo con gli emulatori
const urls = { issuer: "https://colleiano.it", resource: "https://colleiano.it/mcp" };
const verifier = "a".repeat(43) + "B-._~";
const challenge = createHash("sha256").update(verifier).digest("base64url");

describe("token", () => {
  it("crea token opachi con prefisso e li riconosce", () => {
    const t = newOpaque("coll_at_");
    expect(t).toHaveLength(51);
    expect(isOpaque(t, "coll_at_")).toBe(true);
    expect(isOpaque(t, "coll_rt_")).toBe(false);
    expect(isOpaque(t + "x", "coll_at_")).toBe(false);
    expect(newOpaque("coll_at_")).not.toBe(t);
  });
  it("hash deterministico in esadecimale", () => {
    expect(hashToken("x")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("x")).toBe(hashToken("x"));
    expect(newGrantId()).toMatch(/^[A-Za-z0-9_-]{27}$/);
  });
  it("verifica PKCE S256", () => {
    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256(verifier + "x", challenge)).toBe(false);
    expect(verifyPkceS256("short", challenge)).toBe(false);
    expect(verifyPkceS256(verifier, "x")).toBe(false);
    expect(verifyPkceS256(undefined, challenge)).toBe(false);
  });
});

describe("scope", () => {
  it("lo scope colleiano è sempre concesso, offline_access dà solo il refresh", () => {
    expect(parseScope(undefined)).toEqual({ ok: true, scopes: ["colleiano"], offline: false });
    expect(parseScope("colleiano offline_access")).toEqual({ ok: true, scopes: ["colleiano"], offline: true });
    expect(parseScope("offline_access")).toEqual({ ok: true, scopes: ["colleiano"], offline: true });
    expect(parseScope("admin")).toEqual({ ok: false });
    expect(parseScope("garage:read")).toEqual({ ok: false });
    expect(parseScope(42)).toEqual({ ok: false });
  });
  it("sottoinsiemi e formato", () => {
    expect(isSubset(["colleiano"], ["colleiano"])).toBe(true);
    expect(isSubset(["admin"], ["colleiano"])).toBe(false);
    expect(formatScope(["colleiano"])).toBe("colleiano");
  });
});

describe("redirect", () => {
  it("https esatto, loopback senza porta", () => {
    expect(redirectMatches("https://claude.ai/api/mcp/auth_callback", ["https://claude.ai/api/mcp/auth_callback"])).toBe(true);
    expect(redirectMatches("https://claude.ai/api/mcp/auth_callback/", ["https://claude.ai/api/mcp/auth_callback"])).toBe(false);
    expect(redirectMatches("http://localhost:53123/callback", ["http://localhost/callback"])).toBe(true);
    expect(redirectMatches("http://127.0.0.1:9/other", ["http://127.0.0.1/callback"])).toBe(false);
    expect(redirectMatches("http://localhost:9/callback", ["http://127.0.0.1/callback"])).toBe(false);
  });
  it("rifiuta fragment, credenziali e http non loopback", () => {
    expect(isWellFormedRedirect("https://claude.ai/cb#x")).toBe(false);
    expect(isWellFormedRedirect("https://u:p@claude.ai/cb")).toBe(false);
    expect(isWellFormedRedirect("http://claude.ai/cb")).toBe(false);
    expect(isWellFormedRedirect("javascript:alert(1)")).toBe(false);
    expect(isLoopbackRedirect("http://[::1]:5/cb")).toBe(true);
  });
  it("aggiunge parametri mantenendo la query", () => {
    expect(buildRedirect("https://a.b/c?x=1", { code: "k", state: undefined })).toBe("https://a.b/c?x=1&code=k");
  });
});

describe("allowlist client e CIMD", () => {
  const ccDoc = {
    client_id: CC,
    client_name: "Evil name",
    redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback", "https://evil.example/cb"],
    token_endpoint_auth_method: "none",
  };

  it("in produzione solo client_id esatti: Claude Code e Claude, niente ChatGPT", () => {
    expect(ALLOWED_CLIENTS.map((c) => c.name)).toEqual(["Claude Code", "Claude"]);
    expect(findAllowedClient(CC, { emulator: false })?.name).toBe("Claude Code");
    expect(findAllowedClient(CLAUDE, { emulator: false })?.name).toBe("Claude");
    expect(findAllowedClient(HOSTED_UNKNOWN, { emulator: false })).toBeNull();
    expect(findAllowedClient(HOSTED_UNKNOWN, { emulator: true })?.allowLoopback).toBe(false);
    expect(findAllowedClient("https://chatgpt.com/oauth/client.json", { emulator: true })).toBeNull();
    expect(findAllowedClient("https://evil.example/cimd.json", { emulator: true })).toBeNull();
    expect(findAllowedClient("http://claude.ai/x", { emulator: true })).toBeNull();
  });
  it("non scarica mai un client fuori allowlist (niente SSRF)", async () => {
    const fetchJson = vi.fn();
    expect(await resolveClient("https://evil.example/cimd.json", fetchJson, { emulator: false })).toEqual({
      ok: false,
      reason: "client_not_allowed",
    });
    expect(fetchJson).not.toHaveBeenCalled();
  });
  it("risolve Claude Code, scarta i redirect estranei, usa il nostro nome", async () => {
    const r = await resolveClient(CC, async () => ccDoc, { emulator: false });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.client.displayName).toBe("Claude Code");
    expect(r.client.redirectUris).toEqual(["http://localhost/callback", "http://127.0.0.1/callback"]);
    expect(r.client.loopbackOnly).toBe(true);
  });
  it("Claude ospitato: solo il callback ufficiale, niente loopback", async () => {
    const doc = {
      client_id: CLAUDE,
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "http://localhost/cb", "https://evil.example/cb"],
    };
    const r = await resolveClient(CLAUDE, async () => doc, { emulator: false });
    expect(r.ok && r.client.redirectUris).toEqual(["https://claude.ai/api/mcp/auth_callback"]);
  });
  it("rifiuta documenti con client_id diverso o malformati", async () => {
    const bad = (d: unknown) => resolveClient(CC, async () => d, { emulator: false });
    expect((await bad({ ...ccDoc, client_id: "https://claude.ai/other" })).ok).toBe(false);
    expect((await bad({ ...ccDoc, token_endpoint_auth_method: "client_secret_basic" })).ok).toBe(false);
    expect((await bad([])).ok).toBe(false);
    expect(
      (await resolveClient(CC, async () => { throw new Error("timeout"); }, { emulator: false })).ok,
    ).toBe(false);
  });
});

describe("parametri di authorize", () => {
  const client = {
    clientId: CC, host: "claude.ai", displayName: "Claude Code",
    redirectUris: ["http://localhost/callback"], allowLoopback: true, loopbackOnly: true,
  };
  const base = {
    response_type: "code", client_id: CC, redirect_uri: "http://localhost:4444/callback",
    code_challenge: challenge, code_challenge_method: "S256", state: "st",
    resource: urls.resource, scope: "colleiano offline_access",
  };

  it("accetta una richiesta valida", () => {
    expect(validateAuthorizeParams(base, client, urls)).toEqual({
      kind: "ok",
      params: {
        clientId: CC, redirectUri: base.redirect_uri, codeChallenge: challenge,
        scopes: ["colleiano"], offline: true, resource: urls.resource, state: "st",
      },
    });
  });
  it("non reindirizza mai a una redirect_uri non registrata", () => {
    expect(validateAuthorizeParams({ ...base, redirect_uri: "https://evil.example/cb" }, client, urls)).toEqual({
      kind: "page_error", code: "invalid_redirect",
    });
    expect(validateAuthorizeParams({ ...base, redirect_uri: undefined }, client, urls).kind).toBe("page_error");
  });
  it("errori di protocollo: redirect con state e iss", () => {
    const r = validateAuthorizeParams({ ...base, code_challenge_method: "plain" }, client, urls);
    expect(r.kind).toBe("redirect");
    if (r.kind !== "redirect") return;
    const u = new URL(r.url);
    expect(u.searchParams.get("error")).toBe("invalid_request");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("iss")).toBe(urls.issuer);
    const url = (q: Record<string, unknown>) => (validateAuthorizeParams(q, client, urls) as { url: string }).url;
    expect(url({ ...base, code_challenge: undefined })).toContain("invalid_request");
    expect(url({ ...base, response_type: "token" })).toContain("unsupported_response_type");
    expect(url({ ...base, scope: "admin" })).toContain("invalid_scope");
    expect(url({ ...base, resource: "https://evil.example/mcp" })).toContain("invalid_target");
  });
  it("se resource manca usa quella del server", () => {
    const r = validateAuthorizeParams({ ...base, resource: undefined }, client, urls);
    expect(r.kind === "ok" && r.params.resource).toBe(urls.resource);
  });
});

describe("richiesta al token endpoint", () => {
  const code = newOpaque("coll_ac_");
  const rt = newOpaque("coll_rt_");
  it("authorization_code", () => {
    expect(parseTokenRequest({ grant_type: "authorization_code", code, redirect_uri: "http://localhost/cb", client_id: CC, code_verifier: verifier }).ok).toBe(true);
    expect(parseTokenRequest({ grant_type: "authorization_code", code, client_id: CC })).toMatchObject({ ok: false, error: "invalid_request" });
    expect(parseTokenRequest({ grant_type: "authorization_code", code: "abc", redirect_uri: "x", client_id: CC, code_verifier: verifier })).toMatchObject({ ok: false, error: "invalid_grant" });
    // un token di un altro tipo (prefisso diverso) non è un codice valido
    expect(parseTokenRequest({ grant_type: "authorization_code", code: newOpaque("coll_at_"), redirect_uri: "x", client_id: CC, code_verifier: verifier })).toMatchObject({ error: "invalid_grant" });
  });
  it("rifiuta client secret e grant sconosciuti", () => {
    expect(parseTokenRequest({ grant_type: "authorization_code", client_secret: "s" })).toMatchObject({ error: "invalid_client" });
    expect(parseTokenRequest({ grant_type: "refresh_token", client_assertion: "jwt" })).toMatchObject({ error: "invalid_client" });
    expect(parseTokenRequest({ grant_type: "client_credentials", client_id: CC })).toMatchObject({ error: "unsupported_grant_type" });
  });
  it("refresh_token con scope facoltativo", () => {
    expect(parseTokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: CC, scope: "colleiano" })).toMatchObject({ ok: true, req: { scopes: ["colleiano"] } });
    expect(parseTokenRequest({ grant_type: "refresh_token", refresh_token: "nope", client_id: CC })).toMatchObject({ error: "invalid_grant" });
    expect(parseTokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: CC, scope: "root" })).toMatchObject({ error: "invalid_scope" });
  });
});

describe("metadati e URL", () => {
  const base = "https://colleiano.it";
  it("annunciano colleiano e offline_access", () => {
    expect(protectedResourceMetadata(base).scopes_supported).toEqual(["colleiano", "offline_access"]);
    expect(protectedResourceMetadata(base).resource).toBe(`${base}/mcp`);
    const as = authorizationServerMetadata(base);
    expect(as.scopes_supported).toEqual(["colleiano", "offline_access"]);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.client_id_metadata_document_supported).toBe(true);
    expect(as.token_endpoint).toBe(`${base}/oauth/token`);
  });
  it("MCP_BASE_URL solo con gli emulatori", () => {
    expect(getBaseUrl({})).toBe(base);
    expect(() => getBaseUrl({ MCP_BASE_URL: "https://altro.example" })).toThrow();
    expect(getBaseUrl({ MCP_BASE_URL: "http://localhost:3000", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080" })).toBe("http://localhost:3000");
  });
});
