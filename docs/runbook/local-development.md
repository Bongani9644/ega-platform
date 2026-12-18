# Local development

## 1. Services
```bash
docker compose -f infra/docker-compose.yml up -d
```
| Service | Address | Login |
|---|---|---|
| PostgreSQL | localhost:5432, database `ega_dev` | ega / ega-dev-only |
| Keycloak admin | http://localhost:8080/admin | admin / admin-dev-only |
| Mailpit (all development email) | http://localhost:8025 | none |

Keycloak imports `infra/keycloak/ega-realm.dev.json` on first start: realm `ega`, public client `ega-web` (PKCE), an audience mapper for `ega-api`, an `amr` mapper, a 12-character password policy, brute-force protection and email verification.

> The realm file has not yet been started against a running Keycloak in the build environment (no container runtime was available there). Check it on first start and record any fixes here.

**Two-step verification claim.** The API reads the `amr` claim. In the Keycloak admin console, open Authentication → browser flow → OTP Form → settings and set *Authentication reference* to `otp`, so tokens carry `amr: ["pwd","otp"]` after a one-time-code sign-in.

The development realm contains five demo users (`*@demo.ega.invalid`, password `Demo-only-password-1`). They match the demo records created by `pnpm db:seed-demo`. Non-SMME demo users are asked to set up an authenticator app on first sign-in. **Never import this realm file outside development.**

## 2. Database
```bash
export $(grep -v '^#' apps/api/.env | xargs)
pnpm db:migrate
pnpm db:bootstrap -- --admin-email you@example.org [--legal-name "…"] [--country ZA]
pnpm db:seed-demo
```
`bootstrap` prints a one-time invitation token for the first EGA super administrator. Sign in to Keycloak with that email (register it first), then call `POST /v1/invitations/accept` with the token. The EGA organisation is created with the legal name "Enterprise Growth Alliance" (confirmed by EGA, 18 December 2026). EGA's company registration number is not yet recorded; add it through the profile once supplied.

## 3. API
```bash
pnpm dev:api        # http://localhost:4000 — interactive API docs at /docs (not served in production)
```
Send `Authorization: Bearer <access token>` and, to act inside an organisation, `X-Org-Id: <organisation id>`. `GET /v1/me` lists the user's workspaces.

## 4. Web app
```bash
pnpm dev:web        # http://localhost:3000 (needs the web variables from .env.example in apps/web/.env.local)
```
Sign in at http://localhost:3000/sign-in. The first sign-in creates your user; then register an organisation or accept an invitation.

## 5. End-to-end walk-through without Keycloak or ClamAV
For a quick full check in a real browser, two local stand-ins replace Keycloak and ClamAV. **They are for testing only**: the mock identity provider lets anyone sign in as anyone, and refuses to start when `NODE_ENV` is staging or production.
```bash
node apps/web/e2e/mock-idp.mjs          # Keycloak stand-in on :8099 (KEYCLOAK_ISSUER / OIDC_ISSUER = http://localhost:8099/realms/ega)
node apps/web/e2e/fake-clamd.mjs        # ClamAV stand-in on :3310
# start the API and web app pointing at them, then:
node apps/web/e2e/walkthrough.mjs <bootstrap invitation token> /tmp/ega-shots
```
The walk-through registers an SMME, completes Passport sections, uploads and downloads documents, invites a colleague, has the EGA administrator verify with a required reason, checks the two-step verification rule for a corporate, shares the Passport, views it as the corporate, checks the access log and withdrawal, switches workspaces, signs out and takes screenshots (desktop and mobile).

## 6. Email
All email goes into the outbox table `notify.email_outbox` in the same transaction as the change that caused it (an invitation, a submitted application, a decision, a reminder). With `EMAIL_DRIVER=none` it stays there; with `EMAIL_DRIVER=log` (development only) the API writes each message to its log every 30 seconds. When EGA chooses a provider, a driver is added for it and the queued messages are sent, oldest first, with up to 5 attempts each. Links inside emails use `WEB_APP_URL`.

People always see the same updates as notifications in the platform, so nothing depends on email arriving.


In development and test, invitation responses also include `devToken`, so acceptance can be tested without email.
