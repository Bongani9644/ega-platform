import { EncryptJWT, jwtDecrypt } from 'jose';
import { createHash } from 'node:crypto';
import { config } from './config';

/** Short-lived state for one sign-in round trip (PKCE verifier, state, nonce, where to return). */
export interface PendingLogin {
  verifier: string;
  state: string;
  nonce: string;
  returnTo: string;
}

export const PENDING_COOKIE = 'ega_oidc';
const key = () => createHash('sha256').update(`pending:${config.sessionSecret}`).digest();

export async function sealPending(p: PendingLogin) {
  return new EncryptJWT({ p }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setIssuedAt().setExpirationTime('10m').encrypt(key());
}

export async function unsealPending(value: string | undefined): Promise<PendingLogin | null> {
  if (!value) return null;
  try {
    return ((await jwtDecrypt(value, key())).payload.p as PendingLogin) ?? null;
  } catch {
    return null;
  }
}
