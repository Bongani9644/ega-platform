import * as client from 'openid-client';
import { config } from './config';
import type { Session } from './session';

let cached: Promise<client.Configuration> | null = null;

/** The identity provider's configuration, discovered once per server process. */
export function oidc(): Promise<client.Configuration> {
  if (!cached) {
    const issuer = new URL(config.issuer);
    // Local development runs Keycloak over plain http on localhost; everything else must use https.
    const local = issuer.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(issuer.hostname);
    cached = client
      .discovery(issuer, config.clientId, undefined, client.None(), local ? { execute: [client.allowInsecureRequests] } : undefined)
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

export function redirectUri() {
  return `${config.appUrl}/auth/callback`;
}

export function sessionFromTokens(tokens: client.TokenEndpointResponse & client.TokenEndpointResponseHelpers, previous?: Session): Session {
  const claims = tokens.claims();
  const expiresIn = tokens.expiresIn() ?? 300;
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? previous?.refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
    user: claims
      ? { sub: String(claims.sub), email: String(claims.email ?? ''), name: String(claims.name ?? claims.email ?? '') }
      : previous!.user,
  };
}

/** Refreshes the access token. Returns null when the sign-in has ended (for example after sign-out elsewhere). */
export async function refreshSession(session: Session): Promise<Session | null> {
  if (!session.refreshToken) return null;
  try {
    const tokens = await client.refreshTokenGrant(await oidc(), session.refreshToken);
    return sessionFromTokens(tokens, session);
  } catch {
    return null;
  }
}

/** Only same-site paths may be used as a return address after sign-in. */
export function safeReturnTo(value: string | null | undefined, fallback = '/app'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  return value;
}
