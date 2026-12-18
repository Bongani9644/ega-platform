import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy } from '@/lib/csp';
import { refreshSession } from '@/lib/oidc';
import { clearSession, cookieOptions, readSession, sealSession, SESSION_COOKIE_NAMES, sessionChunks } from '@/lib/session';

/**
 * Runs before signed-in pages: sends visitors without a session to sign-in, and refreshes
 * the access token shortly before it expires, so pages and actions always have a valid one.
 */
export async function proxy(request: NextRequest) {
  const res = await handle(request);
  res.headers.set('Content-Security-Policy', contentSecurityPolicy({ dev: process.env.NODE_ENV !== 'production', identityProvider: process.env.OIDC_ISSUER }));
  return res;
}

async function handle(request: NextRequest) {
  const path = request.nextUrl.pathname + request.nextUrl.search;
  const headers = new Headers(request.headers);
  headers.set('x-ega-path', path);
  const toLogin = () => {
    const res = NextResponse.redirect(new URL(`/auth/login?returnTo=${encodeURIComponent(path)}`, request.url));
    clearSession(res.cookies);
    return res;
  };

  let session = await readSession(request.cookies);
  if (!session) {
    if (request.nextUrl.pathname.startsWith('/files/')) return new NextResponse('Sign in again.', { status: 401 });
    return toLogin();
  }

  if (session.expiresAt - 60 < Date.now() / 1000) {
    session = await refreshSession(session);
    if (!session) return toLogin();
    const chunks = sessionChunks(await sealSession(session));
    // Pass the new cookies to this request's page as well as back to the browser.
    const others = request.cookies.getAll().filter((c) => !SESSION_COOKIE_NAMES.includes(c.name));
    headers.set('cookie', [...others, ...chunks].map((c) => `${c.name}=${c.value}`).join('; '));
    const res = NextResponse.next({ request: { headers } });
    chunks.forEach((c) => res.cookies.set(c.name, c.value, cookieOptions()));
    SESSION_COOKIE_NAMES.slice(chunks.length).forEach((n) => res.cookies.delete(n));
    return res;
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/app/:path*', '/invitations/:path*', '/files/:path*'],
};
