import { CHALLENGE_RE } from './tokens';
import { buildRedirect, redirectMatches } from './redirect';
import { parseScope } from './scopes';
import type { ResolvedClient } from './client';

export interface AuthorizeOk {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  offline: boolean;
  resource: string;
  state?: string;
}

export type AuthorizeValidation =
  | { kind: 'page_error'; code: 'invalid_redirect' | 'bad_request' }
  | { kind: 'redirect'; url: string }
  | { kind: 'ok'; params: AuthorizeOk };

export type AuthorizeQuery = Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/**
 * Valida i parametri di /oauth/authorize per un client già risolto.
 * L'ordine conta: non si reindirizza mai prima di aver provato che redirect_uri appartiene al client.
 */
export function validateAuthorizeParams(q: AuthorizeQuery, client: ResolvedClient, urls: { issuer: string; resource: string }): AuthorizeValidation {
  if (!q || typeof q !== 'object') return { kind: 'page_error', code: 'bad_request' };
  const redirectUri = str(q.redirect_uri);
  if (!redirectUri || !redirectMatches(redirectUri, client.redirectUris)) return { kind: 'page_error', code: 'invalid_redirect' };

  const state = str(q.state);
  if (state !== undefined && state.length > 512) {
    return { kind: 'page_error', code: 'bad_request' };
  }
  const fail = (error: string, description: string): AuthorizeValidation => ({
    kind: 'redirect',
    url: buildRedirect(redirectUri, { error, error_description: description, state, iss: urls.issuer }),
  });

  if (q.response_type !== 'code') return fail('unsupported_response_type', 'response_type must be code');
  const challenge = str(q.code_challenge);
  if (!challenge || q.code_challenge_method !== 'S256') return fail('invalid_request', 'PKCE with S256 is required');
  if (!CHALLENGE_RE.test(challenge)) return fail('invalid_request', 'invalid code_challenge');
  const scope = parseScope(q.scope);
  if (!scope.ok) return fail('invalid_scope', 'unknown scope');
  const resource = q.resource === undefined ? urls.resource : str(q.resource);
  if (resource !== urls.resource) return fail('invalid_target', 'unknown resource');

  return {
    kind: 'ok',
    params: { clientId: client.clientId, redirectUri, codeChallenge: challenge, scopes: scope.scopes, offline: scope.offline, resource, state },
  };
}
