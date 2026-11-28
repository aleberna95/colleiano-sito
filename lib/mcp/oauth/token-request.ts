import { isOpaque } from './tokens';
import { parseScope } from './scopes';

export type TokenError =
  | 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_scope' | 'invalid_target';

export type TokenRequest =
  | { grant: 'authorization_code'; code: string; redirectUri: string; clientId: string; codeVerifier: string; resource?: string }
  | { grant: 'refresh_token'; refreshToken: string; clientId: string; scopes?: string[]; resource?: string };

export type TokenRequestResult = { ok: true; req: TokenRequest } | { ok: false; error: TokenError; description: string };

function s(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= 2048 ? v : undefined;
}

export function parseTokenRequest(body: Record<string, unknown>): TokenRequestResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_request', description: 'missing body' };
  if (body.client_secret !== undefined || body.client_assertion !== undefined || body.client_assertion_type !== undefined) return { ok: false, error: 'invalid_client', description: 'public clients only (auth method none)' };
  const clientId = s(body.client_id);
  const resource = s(body.resource);
  if (body.grant_type === 'authorization_code') {
    const code = s(body.code), redirectUri = s(body.redirect_uri), codeVerifier = s(body.code_verifier);
    if (!clientId || !code || !redirectUri || !codeVerifier) {
      return { ok: false, error: 'invalid_request', description: 'code, redirect_uri, client_id and code_verifier are required' };
    }
    if (!isOpaque(code, 'coll_ac_')) return { ok: false, error: 'invalid_grant', description: 'invalid code' };
    return { ok: true, req: { grant: 'authorization_code', code, redirectUri, clientId, codeVerifier, resource } };
  }
  if (body.grant_type === 'refresh_token') {
    const refreshToken = s(body.refresh_token);
    if (!clientId || !refreshToken) return { ok: false, error: 'invalid_request', description: 'refresh_token and client_id are required' };
    if (!isOpaque(refreshToken, 'coll_rt_')) return { ok: false, error: 'invalid_grant', description: 'invalid refresh token' };
    let scopes: string[] | undefined;
    if (body.scope !== undefined) {
      const p = parseScope(body.scope);
      if (!p.ok) return { ok: false, error: 'invalid_scope', description: 'unknown scope' };
      scopes = p.scopes;
    }
    return { ok: true, req: { grant: 'refresh_token', refreshToken, clientId, scopes, resource } };
  }
  return { ok: false, error: 'unsupported_grant_type', description: 'grant_type not supported' };
}

export function tokenErrorStatus(error: TokenError): number {
  return error === 'invalid_client' ? 401 : 400;
}
