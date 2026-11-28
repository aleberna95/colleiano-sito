/**
 * Server MCP di Colleiano Hub — costanti condivise.
 * Modulo puro (nessun import server): usato sia dai route handler sia dai test.
 */

/** Origine pubblica del sito. `MCP_BASE_URL` è onorata solo con gli emulatori (vedi urls.ts). */
export const MCP_BASE_URL_DEFAULT = "https://colleiano.it";
export const MCP_RESOURCE_PATH = "/mcp";

/** Scope unico: chi può fare cosa lo decidono i permessi dell'utente collegato, non lo scope. */
export const SCOPE_COLLEIANO = "colleiano";
/** Claude lo aggiunge per ottenere il refresh token. */
export const SCOPE_OFFLINE = "offline_access";
export const SUPPORTED_SCOPES = [SCOPE_COLLEIANO] as const;

export const AUTH_CODE_TTL_S = 60;
export const ACCESS_TOKEN_TTL_S = 3600;
/** Ogni rotazione del refresh token riparte da 30 giorni. */
export const REFRESH_TOKEN_IDLE_TTL_S = 30 * 24 * 3600;
/** Dopo questo tempo il consenso va rinnovato. */
export const GRANT_MAX_AGE_S = 180 * 24 * 3600;
/** Due refresh concorrenti di Claude entro questa finestra non sono scambiati per un furto. */
export const REFRESH_REUSE_GRACE_S = 10;
/** Un refresh token ruotato resta in archivio per questo tempo, per riconoscerne il riuso. */
export const ROTATED_REFRESH_KEEP_S = 60;

export interface AllowedClient {
  clientId: string;
  name: string;
  allowLoopback: boolean;
  /** Unico prefisso di redirect non-loopback accettato per questo client (null = nessuno). */
  redirectPrefix: string | null;
}

/** Solo client_id esatti (CIMD), nessun prefisso: Claude Code (loopback) e Claude ospitato. */
export const ALLOWED_CLIENTS: readonly AllowedClient[] = [
  {
    clientId: "https://claude.ai/oauth/claude-code-client-metadata",
    name: "Claude Code",
    allowLoopback: true,
    redirectPrefix: null,
  },
  {
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    name: "Claude",
    allowLoopback: false,
    redirectPrefix: "https://claude.ai/api/mcp/auth_callback",
  },
];

/** Solo con gli emulatori: scoperta del client_id ospitato. */
export const DISCOVERY_CLIENT_ID_PREFIX = "https://claude.ai/";
export const HOSTED_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

export const CIMD_FETCH_TIMEOUT_MS = 3000;
export const CIMD_MAX_BYTES = 16 * 1024;
export const CIMD_CACHE_TTL_MS = 60 * 60 * 1000;

/** Limiti per utente: raffica in memoria, totale giornaliero persistito in `mcp/uso`. */
export const RATE_BURST_MAX = 20;
export const RATE_BURST_WINDOW_MS = 10_000;
export const RATE_DAILY_MAX = 500;

/** Il log delle chiamate si cancella da solo (policy TTL su `scadeAt`, da attivare in console). */
export const LOG_TTL_GIORNI = 90;

export const MCP_SERVER_NAME = "colleiano-hub";
export const MCP_SERVER_VERSION = "1.0.0";
