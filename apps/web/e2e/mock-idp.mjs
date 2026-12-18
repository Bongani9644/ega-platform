// A stand-in for Keycloak, for local end-to-end testing only. It signs real RS256 tokens on the
// same paths Keycloak uses, so the web app and API run unchanged. It has no passwords: anyone
// can sign in as anyone. It refuses to start when NODE_ENV is production or staging.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

if (['production', 'staging'].includes(process.env.NODE_ENV ?? '')) {
  console.error('mock-idp is for local testing only.');
  process.exit(1);
}

const PORT = Number(process.env.MOCK_IDP_PORT ?? 8099);
const ISSUER = `http://localhost:${PORT}/realms/ega`;
const TTL = Number(process.env.MOCK_IDP_TOKEN_TTL ?? 300);
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'mock-1', alg: 'RS256', use: 'sig' };

// The demo users seeded by `db:seed-demo` have fixed ids (see infra/keycloak/ega-realm.dev.json).
const DEMO = {
  'smme.owner@demo.ega.invalid': '6f1c2a80-0000-4000-8000-000000000001',
  'corporate.manager@demo.ega.invalid': '6f1c2a80-0000-4000-8000-000000000002',
  'partner.practitioner@demo.ega.invalid': '6f1c2a80-0000-4000-8000-000000000003',
  'funder.officer@demo.ega.invalid': '6f1c2a80-0000-4000-8000-000000000004',
  'ega.admin@demo.ega.invalid': '6f1c2a80-0000-4000-8000-000000000005',
};
const subFor = (email) => DEMO[email] ?? createHash('sha256').update(email).digest('hex').replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');

const codes = new Map();
const refreshTokens = new Map();

async function issue(user, clientId, nonce) {
  const now = Math.floor(Date.now() / 1000);
  const common = { email: user.email, email_verified: true, name: user.name, amr: user.amr };
  const access = await new SignJWT({ ...common, azp: clientId, typ: 'Bearer' })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuer(ISSUER).setSubject(user.sub).setAudience('ega-api')
    .setIssuedAt(now).setExpirationTime(now + TTL).setJti(randomUUID()).sign(privateKey);
  const id = await new SignJWT({ ...common, ...(nonce ? { nonce } : {}), azp: clientId })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuer(ISSUER).setSubject(user.sub).setAudience(clientId)
    .setIssuedAt(now).setExpirationTime(now + TTL).sign(privateKey);
  const refresh = randomBytes(24).toString('base64url');
  refreshTokens.set(refresh, { user, clientId });
  return { access_token: access, id_token: id, refresh_token: refresh, token_type: 'Bearer', expires_in: TTL, scope: 'openid email profile' };
}

const html = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mock sign-in</title>
<style>body{font-family:system-ui;max-width:440px;margin:60px auto;color:#142B45}label{display:block;margin:12px 0 4px;font-weight:600}
input[type=email],input[type=text]{width:100%;padding:10px;font-size:15px;box-sizing:border-box}button{margin-top:18px;padding:12px 18px;background:#176B52;color:#fff;border:0;border-radius:6px;font-weight:600}
.n{background:#FFF4D6;padding:10px;border-radius:6px;font-size:13px}</style></head><body>${body}</body></html>`;

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => resolve(new URLSearchParams(b)));
  });
}
const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname.replace('/realms/ega', '');
  if (p === '/.well-known/openid-configuration') {
    const base = `${ISSUER}/protocol/openid-connect`;
    return json(res, 200, {
      issuer: ISSUER, authorization_endpoint: `${base}/auth`, token_endpoint: `${base}/token`, jwks_uri: `${base}/certs`,
      end_session_endpoint: `${base}/logout`, userinfo_endpoint: `${base}/userinfo`, response_types_supported: ['code'],
      subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
      grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    });
  }
  if (p === '/protocol/openid-connect/certs') return json(res, 200, { keys: [jwk] });
  if (p === '/protocol/openid-connect/auth' || p === '/protocol/openid-connect/registrations') {
    const q = url.searchParams;
    const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge', 'code_challenge_method'].map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k))}">`).join('');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html(`<h1>${p.endsWith('registrations') ? 'Create your account' : 'Sign in'}</h1>
      <p class="n">Mock identity provider for local testing. In real environments this page is Keycloak.</p>
      <form method="post" action="${ISSUER}/login">${hidden}
      <label for="email">Email</label><input id="email" name="email" type="email" required value="${esc(q.get('login_hint'))}">
      <label for="name">Full name</label><input id="name" name="name" type="text">
      <label><input type="checkbox" name="otp" ${q.get('kc_action') === 'CONFIGURE_TOTP' ? 'checked' : ''}> Signed in with an authenticator code</label>
      <button type="submit">Continue</button></form>`));
  }
  if (p === '/login' && req.method === 'POST') {
    const f = await readBody(req);
    const email = (f.get('email') ?? '').toLowerCase();
    const code = randomBytes(16).toString('base64url');
    codes.set(code, {
      user: { sub: subFor(email), email, name: f.get('name') || email.split('@')[0], amr: f.get('otp') ? ['pwd', 'otp'] : ['pwd'] },
      clientId: f.get('client_id'), redirectUri: f.get('redirect_uri'), nonce: f.get('nonce'), challenge: f.get('code_challenge'),
    });
    const to = new URL(f.get('redirect_uri'));
    to.searchParams.set('code', code);
    to.searchParams.set('state', f.get('state'));
    to.searchParams.set('iss', ISSUER);
    res.writeHead(302, { Location: to.toString() });
    return res.end();
  }
  if (p === '/protocol/openid-connect/token' && req.method === 'POST') {
    const f = await readBody(req);
    if (f.get('grant_type') === 'authorization_code') {
      const c = codes.get(f.get('code'));
      codes.delete(f.get('code'));
      const verifier = f.get('code_verifier') ?? '';
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      if (!c || c.redirectUri !== f.get('redirect_uri') || c.challenge !== challenge) return json(res, 400, { error: 'invalid_grant' });
      return json(res, 200, await issue(c.user, c.clientId, c.nonce));
    }
    if (f.get('grant_type') === 'refresh_token') {
      const r = refreshTokens.get(f.get('refresh_token'));
      if (!r) return json(res, 400, { error: 'invalid_grant' });
      refreshTokens.delete(f.get('refresh_token'));
      return json(res, 200, await issue(r.user, r.clientId));
    }
    return json(res, 400, { error: 'unsupported_grant_type' });
  }
  if (p === '/protocol/openid-connect/logout') {
    const to = url.searchParams.get('post_logout_redirect_uri') ?? 'http://localhost:3000/';
    res.writeHead(302, { Location: to });
    return res.end();
  }
  json(res, 404, { error: 'not_found' });
}).listen(PORT, () => console.log(`mock-idp: ${ISSUER} (token lifetime ${TTL}s)`));
