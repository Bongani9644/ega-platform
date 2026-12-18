import { EncryptJWT, jwtDecrypt } from 'jose';
import { createHash } from 'node:crypto';
import { config } from './config';

/**
 * The browser session: an encrypted, httpOnly cookie that holds the identity provider's tokens.
 * Tokens never reach browser JavaScript. Large values are split across a few cookies.
 */
export interface Session {
  accessToken: string;
  refreshToken?: string;
  /** seconds since epoch */
  expiresAt: number;
  user: { sub: string; email: string; name: string };
}

const PREFIX = 'ega_s';
const MAX_CHUNKS = 4;
const CHUNK = 3800;
export const SESSION_MAX_AGE = 60 * 60 * 10; // matches the identity provider's maximum session (10 hours)

function key() {
  return createHash('sha256').update(config.sessionSecret).digest();
}

export async function sealSession(session: Session): Promise<string> {
  return new EncryptJWT({ s: session })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .encrypt(key());
}

export async function unsealSession(sealed: string): Promise<Session | null> {
  try {
    const { payload } = await jwtDecrypt(sealed, key());
    return (payload.s as Session) ?? null;
  } catch {
    return null;
  }
}

type CookieReader = { get(name: string): { value: string } | undefined };
type CookieWriter = {
  set(name: string, value: string, options: Record<string, unknown>): unknown;
  delete(name: string): unknown;
};

export function readSealed(jar: CookieReader): string | null {
  const parts: string[] = [];
  for (let i = 0; i < MAX_CHUNKS; i++) {
    const c = jar.get(`${PREFIX}${i}`);
    if (!c) break;
    parts.push(c.value);
  }
  return parts.length ? parts.join('') : null;
}

export async function readSession(jar: CookieReader): Promise<Session | null> {
  const sealed = readSealed(jar);
  return sealed ? unsealSession(sealed) : null;
}

export function cookieOptions(maxAge = SESSION_MAX_AGE) {
  return { httpOnly: true, secure: config.secureCookies, sameSite: 'lax' as const, path: '/', maxAge };
}

/** Splits the sealed session into cookie-sized chunks. */
export function sessionChunks(sealed: string): { name: string; value: string }[] {
  const chunks: { name: string; value: string }[] = [];
  for (let i = 0; i * CHUNK < sealed.length; i++) chunks.push({ name: `${PREFIX}${i}`, value: sealed.slice(i * CHUNK, (i + 1) * CHUNK) });
  if (chunks.length > MAX_CHUNKS) throw new Error('session too large');
  return chunks;
}

export async function writeSession(jar: CookieWriter, session: Session) {
  const chunks = sessionChunks(await sealSession(session));
  chunks.forEach((c) => jar.set(c.name, c.value, cookieOptions()));
  for (let i = chunks.length; i < MAX_CHUNKS; i++) jar.delete(`${PREFIX}${i}`);
}

export function clearSession(jar: CookieWriter) {
  for (let i = 0; i < MAX_CHUNKS; i++) jar.delete(`${PREFIX}${i}`);
}

export const SESSION_COOKIE_NAMES = Array.from({ length: MAX_CHUNKS }, (_, i) => `${PREFIX}${i}`);
