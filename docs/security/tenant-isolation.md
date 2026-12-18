# Tenant isolation and access control

## Layers
1. **Identity** (Keycloak): signed tokens checked against the realm's published keys; issuer and audience (`ega-api`) must match; email must be verified.
2. **Workspace** (`X-Org-Id`): the API confirms an active membership before acting in an organisation. Corporate, partner, funder and EGA workspaces also need a two-step verification method in the token (`amr` contains otp, webauthn, hwk or mfa, or `acr` ≥ 2). SMMEs are not forced, per the brief; they can turn it on.
3. **Permission**: each route declares the permissions it needs; roles map to permissions in `iam.role_permission`.
4. **Database**: row-level security on every tenant table (ADR-12), column grants that stop direct changes to verification status, organisation type and country, and an append-only audit log.

## Rules the database enforces
| Rule | Where |
|---|---|
| An organisation sees only its own rows, plus SMME profiles shared with it through an active consent grant | `organisation_read` and other policies |
| Only EGA can verify or reject; an organisation can only ask for review | `org.set_verification_status()`; no column grant on `verification_status` |
| A verification decision needs a reason of at least 5 characters | `decision_needs_reason` constraint |
| Only the granting SMME can withdraw a grant | `grant_revoke` policy |
| Audit records cannot be changed or deleted | `audit.block_changes()` triggers |
| Nobody can register an EGA organisation through the API | `organisation_insert` policy and request validation |

## Tested
`apps/api/test/organisations.spec.ts` (isolation, self-verification blocked, audit append-only), `auth.spec.ts` (tokens, MFA, membership), `consent-and-verification.spec.ts`, `members.spec.ts`.

## Not yet in place
Malware scanning of uploads, rate limiting, data subject request workflows, field encryption for confidential-tier data and the security headers on the web app arrive with the modules that need them (plan Sections 12 and 16).
