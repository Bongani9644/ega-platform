import { NextResponse, type NextRequest } from 'next/server';
import { allow, clientAddress } from '@/lib/rate-limit';
import * as client from 'openid-client';
import { oidc, redirectUri, safeReturnTo } from '@/lib/oidc';
import { config } from '@/lib/config';
import { PENDING_COOKIE, sealPending } from '@/lib/pending-login';

/**
 * Starts sign-in with the identity provider (authorisation code flow with PKCE).
 *   ?returnTo=/app/...   where to go afterwards (same-site paths only)
 *   ?register=1          open the registration form instead of sign-in
 *   ?setup=otp           ask the provider to set up an authenticator app (Keycloak required action)
 *   ?reauth=1            sign in again, for example to use two-step verification
 */
export async function GET(request: NextRequest) {
  const limit = allow(`login:${clientAddress(request.headers)}`, 30, 60_000);
  if (!limit.ok) return new NextResponse('Too many sign-in attempts. Please wait a minute and try again.', { status: 429, headers: { 'Retry-After': String(limit.retryAfter), 'Content-Type': 'text/plain; charset=utf-8' } });
  const params = request.nextUrl.searchParams;
  const oidcConfig = await oidc();
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const authParams: Record<string, string> = {
    redirect_uri: redirectUri(),
    scope: 'openid email profile',
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
  };
  if (params.get('setup') === 'otp') authParams.kc_action = 'CONFIGURE_TOTP';
  if (params.get('reauth') === '1') authParams.prompt = 'login';
  if (params.get('hint')) authParams.login_hint = params.get('hint')!.slice(0, 200);

  let url = client.buildAuthorizationUrl(oidcConfig, authParams);
  if (params.get('register') === '1') {
    // Keycloak serves its registration form from a sibling endpoint that takes the same parameters.
    url = new URL(url.toString().replace('/protocol/openid-connect/auth', '/protocol/openid-connect/registrations'));
  }

  const res = NextResponse.redirect(url);
  res.cookies.set(PENDING_COOKIE, await sealPending({ verifier, state, nonce, returnTo: safeReturnTo(params.get('returnTo')) }), {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    path: '/auth',
    maxAge: 600,
  });
  return res;
}
