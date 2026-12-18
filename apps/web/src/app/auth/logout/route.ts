import { NextResponse, type NextRequest } from 'next/server';
import * as client from 'openid-client';
import { config } from '@/lib/config';
import { oidc } from '@/lib/oidc';
import { clearSession } from '@/lib/session';

/** Signs out of EGA Connect and ends the identity provider session. POST only, so links cannot sign people out. */
export async function POST(request: NextRequest) {
  if (request.headers.get('origin') && request.headers.get('origin') !== config.appUrl) {
    return new NextResponse('Forbidden', { status: 403 });
  }
  let target = `${config.appUrl}/`;
  try {
    target = client
      .buildEndSessionUrl(await oidc(), { post_logout_redirect_uri: `${config.appUrl}/`, client_id: config.clientId })
      .toString();
  } catch {
    // provider unreachable: still clear the local session
  }
  const res = NextResponse.redirect(target, 303);
  clearSession(res.cookies);
  return res;
}
