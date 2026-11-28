import { ALLOWED_CLIENTS, AllowedClient, DISCOVERY_CLIENT_ID_PREFIX, HOSTED_CALLBACK } from "../constants";
import { isLoopbackRedirect, isWellFormedRedirect } from './redirect';

export interface ResolvedClient {
  clientId: string;
  host: string;
  displayName: string;
  redirectUris: string[];
  allowLoopback: boolean;
  loopbackOnly: boolean;
}

export type ResolveResult =
  | { ok: true; client: ResolvedClient }
  | { ok: false; reason: 'client_not_allowed' | 'client_metadata_invalid' };

export type FetchJson = (url: string) => Promise<unknown>;

function isValidClientIdUrl(clientId: unknown): clientId is string {
  if (typeof clientId !== 'string' || clientId.length > 512) return false;
  try {
    const u = new URL(clientId);
    return u.protocol === 'https:' && !u.hash && !u.username && !u.password && u.pathname.length > 1;
  } catch {
    return false;
  }
}

/** Voce dell'allowlist per un client_id. Match esatto; con gli emulatori anche il prefisso di scoperta. */
export function findAllowedClient(clientId: unknown, opts: { emulator: boolean }): AllowedClient | null {
  if (!isValidClientIdUrl(clientId)) return null;
  const exact = ALLOWED_CLIENTS.find(c => c.clientId === clientId);
  if (exact) return exact;
  if (opts.emulator && clientId.startsWith(DISCOVERY_CLIENT_ID_PREFIX)) {
    return { clientId, name: 'Claude', allowLoopback: false, redirectPrefix: HOSTED_CALLBACK };
  }
  return null;
}

/**
 * Valida un client con Client ID Metadata Document. L'allowlist si controlla PRIMA di ogni fetch,
 * così nessun URL arbitrario viene scaricato (niente SSRF).
 */
export async function resolveClient(clientId: unknown, fetchJson: FetchJson, opts: { emulator: boolean }): Promise<ResolveResult> {
  const entry = findAllowedClient(clientId, opts);
  if (!entry) return { ok: false, reason: 'client_not_allowed' };
  const id = clientId as string;

  let doc: unknown;
  try {
    doc = await fetchJson(id);
  } catch {
    return { ok: false, reason: 'client_metadata_invalid' };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, reason: 'client_metadata_invalid' };
  const d = doc as Record<string, unknown>;
  if (d.client_id !== id) return { ok: false, reason: 'client_metadata_invalid' };
  if (!Array.isArray(d.redirect_uris) || d.redirect_uris.length === 0 || !d.redirect_uris.every(r => typeof r === 'string')) {
    return { ok: false, reason: 'client_metadata_invalid' };
  }
  // Client pubblico (PKCE, metodo 'none'). Il token endpoint non accetta mai client_secret né client_assertion.
  if (d.token_endpoint_auth_method !== undefined && d.token_endpoint_auth_method !== 'none') {
    const supported = d.token_endpoint_auth_methods_supported;
    if (!(Array.isArray(supported) && supported.includes('none'))) {
      return { ok: false, reason: 'client_metadata_invalid' };
    }
  }
  if (d.grant_types !== undefined && !(Array.isArray(d.grant_types) && d.grant_types.includes('authorization_code'))) {
    return { ok: false, reason: 'client_metadata_invalid' };
  }
  if (d.response_types !== undefined && !(Array.isArray(d.response_types) && d.response_types.includes('code'))) {
    return { ok: false, reason: 'client_metadata_invalid' };
  }

  const redirectUris = (d.redirect_uris as string[]).filter(r => {
    if (!isWellFormedRedirect(r)) return false;
    if (isLoopbackRedirect(r)) return entry.allowLoopback;
    if (entry.redirectPrefix === null) return false;
    return r.startsWith(entry.redirectPrefix);
  });
  if (redirectUris.length === 0) return { ok: false, reason: 'client_metadata_invalid' };

  return {
    ok: true,
    client: {
      clientId: id,
      host: new URL(id).hostname,
      displayName: entry.name, // deciso da noi, mai il client_name dichiarato dal client
      redirectUris,
      allowLoopback: entry.allowLoopback,
      loopbackOnly: redirectUris.every(isLoopbackRedirect),
    },
  };
}
