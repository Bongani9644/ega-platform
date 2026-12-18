import { NextResponse, type NextRequest } from 'next/server';
import { allow, clientAddress } from '@/lib/rate-limit';
import * as client from 'openid-client';
import { config } from '@/lib/config';
import { oidc, sessionFromTokens } from '@/lib/oidc';
import { PENDING_COOKIE, unsealPending } from '@/lib/pending-login';
import { writeSession } from '@/lib/session';

/** Completes sign-in: checks state, nonce and PKCE, then stores the tokens in the encrypted session cookie. */
export async function GET(request: NextRequest) {
  const limit = allow(`callback:${clientAddress(request.headers)}`, 30, 60_000);
  if (!limit.ok) return new NextResponse('Too many sign-in attempts. Please wait a minute and try again.', { status: 429, headers: { 'Retry-After': String(limit.retryAfter), 'Content-Type': 'text/plain; charset=utf-8' } });
  const pending = await unsealPending(request.cookies.get(PENDING_COOKIE)?.value);
  const fail = (reason: string) => {
    const res = NextResponse.redirect(`${config.appUrl}/sign-in?error=${reason}`);
    res.cookies.delete({ name: PENDING_COOKIE, path: '/auth' });
    return res;
  };
  if (!pending) return fail('expired');
  if (request.nextUrl.searchParams.get('error')) return fail('cancelled');

  // Rebuild the callback address from the public app URL, so it matches what the provider redirected to.
  const current = new URL(`${config.appUrl}/auth/callback${request.nextUrl.search}`);
  let tokens;
  try {
    tokens = await client.authorizationCodeGrant(await oidc(), current, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
  } catch {
    return fail('failed');
  }
  const res = NextResponse.redirect(`${config.appUrl}${pending.returnTo}`);
  await writeSession(res.cookies, sessionFromTokens(tokens));
  res.cookies.delete({ name: PENDING_COOKIE, path: '/auth' });
  return res;
}
