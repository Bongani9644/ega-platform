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
`bootstrap` prints a one-time invitation token for the first EGA super administrator. Sign in to Keycloak with that email (register it first), then call `POST /v1/invitations/accept` with the token. EGA's registered legal name is still an open decision (OD-3); until it is supplied the organisation is created as "Enterprise Growth Alliance (legal name to be confirmed)".

## 3. API
```bash
pnpm dev:api        # http://localhost:4000 — interactive API docs at /docs (not served in production)
```
Send `Authorization: Bearer <access token>` and, to act inside an organisation, `X-Org-Id: <organisation id>`. `GET /v1/me` lists the user's workspaces.

## 4. Email
No email provider is configured (integration register I-01). In development the API logs emails instead of sending them and returns `devToken` with invitations so you can test acceptance. In staging and production, invitation requests fail with `email_not_configured` until a provider is set up.
