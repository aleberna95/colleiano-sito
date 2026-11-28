import { createHash, randomBytes, timingSafeEqual } from 'crypto';

export type OpaquePrefix = 'coll_at_' | 'coll_rt_' | 'coll_ac_';

/** Prefisso + 32 byte casuali in base64url (43 caratteri). Il prefisso rende riconoscibili i token trapelati. */
export function newOpaque(prefix: OpaquePrefix): string {
  return prefix + randomBytes(32).toString('base64url');
}

export const OPAQUE_LENGTH = 8 + 43;

export function isOpaque(value: unknown, prefix: OpaquePrefix): value is string {
  return typeof value === 'string' && value.length === OPAQUE_LENGTH && value.startsWith(prefix)
    && /^[A-Za-z0-9_-]+$/.test(value.slice(prefix.length));
}

/** SHA-256 esadecimale: è l'id del documento Firestore. I token in chiaro non si salvano mai. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newGrantId(): string {
  return randomBytes(20).toString('base64url');
}

/** Id breve e non reversibile per i log. */
export function shortId(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 10);
}

const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
export const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

export function verifyPkceS256(verifier: unknown, challenge: unknown): boolean {
  if (typeof verifier !== 'string' || typeof challenge !== 'string') return false;
  if (!VERIFIER_RE.test(verifier) || !CHALLENGE_RE.test(challenge)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'), 'utf8');
  const expected = Buffer.from(challenge, 'utf8');
  if (computed.length !== expected.length) return false;
  return timingSafeEqual(computed, expected);
}
