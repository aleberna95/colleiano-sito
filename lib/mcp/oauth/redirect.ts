const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

function parse(uri: unknown): URL | null {
  if (typeof uri !== 'string' || uri.length > 2048) return null;
  if (uri.includes('#')) return null;
  try {
    const u = new URL(uri);
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

export function isLoopbackRedirect(uri: unknown): boolean {
  const u = parse(uri);
  return !!u && u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname);
}

/** Forma accettata: https, oppure http su host loopback. Niente fragment né credenziali. */
export function isWellFormedRedirect(uri: unknown): boolean {
  const u = parse(uri);
  if (!u) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname);
}

/** Le URI loopback si confrontano senza la porta (RFC 8252 §7.3, anche per localhost come richiede Claude Code). */
function loopbackKey(u: URL): string {
  return `${u.protocol}//${u.hostname}${u.pathname}${u.search}`;
}

export function redirectMatches(requested: unknown, registered: readonly string[]): boolean {
  if (!isWellFormedRedirect(requested)) return false;
  const req = requested as string;
  if (isLoopbackRedirect(req)) {
    const key = loopbackKey(new URL(req));
    return registered.some(r => isLoopbackRedirect(r) && loopbackKey(new URL(r)) === key);
  }
  return registered.includes(req);
}

/** Aggiunge parametri a una redirect URI mantenendo la query esistente. */
export function buildRedirect(base: string, params: Record<string, string | undefined>): string {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}
