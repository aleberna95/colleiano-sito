import {
  MCP_BASE_URL_DEFAULT,
  MCP_RESOURCE_PATH,
  SCOPE_COLLEIANO,
  SCOPE_OFFLINE,
} from "./constants";

export interface McpEnv {
  MCP_BASE_URL?: string;
  /** Presente solo con gli emulatori Firebase (sviluppo locale). */
  FIRESTORE_EMULATOR_HOST?: string;
}

export function isEmulator(env: McpEnv): boolean {
  return !!env.FIRESTORE_EMULATOR_HOST;
}

/**
 * Origine di issuer e risorsa. `MCP_BASE_URL` vale solo con gli emulatori:
 * altrove un'origine diversa romperebbe l'audience dei token, quindi si rifiuta.
 */
export function getBaseUrl(env: McpEnv): string {
  const custom = env.MCP_BASE_URL?.trim();
  if (!custom) return MCP_BASE_URL_DEFAULT;
  if (!isEmulator(env)) {
    throw new Error("MCP_BASE_URL è ammessa solo con gli emulatori");
  }
  const u = new URL(custom);
  if (u.pathname !== "/" || u.search || u.hash) {
    throw new Error("MCP_BASE_URL deve essere un'origine");
  }
  return u.origin;
}

export function mcpUrls(base: string) {
  return {
    issuer: base,
    resource: `${base}${MCP_RESOURCE_PATH}`,
    authorize: `${base}/oauth/authorize`,
    token: `${base}/oauth/token`,
    revoke: `${base}/oauth/revoke`,
    resourceMetadata: `${base}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`,
  };
}

/** Protected Resource Metadata (RFC 9728). */
export function protectedResourceMetadata(base: string) {
  const u = mcpUrls(base);
  return {
    resource: u.resource,
    authorization_servers: [u.issuer],
    scopes_supported: [SCOPE_COLLEIANO, SCOPE_OFFLINE],
    bearer_methods_supported: ["header"],
    resource_name: "Colleiano Hub",
  };
}

/** Authorization Server Metadata (RFC 8414). */
export function authorizationServerMetadata(base: string) {
  const u = mcpUrls(base);
  return {
    issuer: u.issuer,
    authorization_endpoint: u.authorize,
    token_endpoint: u.token,
    revocation_endpoint: u.revoke,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [SCOPE_COLLEIANO, SCOPE_OFFLINE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}
