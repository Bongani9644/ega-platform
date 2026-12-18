# Changelog

## 0.1.0 (unreleased) — Stage 2 platform foundation, part 1

### Added
- PostgreSQL schema for configuration, identity and access, organisations, memberships, invitations, verification cases, consent grants and the audit log (migration 0001), with row-level security on every tenant table.
- Reference data: countries (South Africa active; seven others inactive), provinces, B-BBEE as a South African framework, industries, feature flags (all external services off), 22 permissions and 17 system roles (migration 0002).
- API: sign-in with Keycloak tokens, workspace selection (`X-Org-Id`), two-step verification rule for non-SMME workspaces, organisation registration and profile, members and invitations, consent grants and withdrawal, EGA verification queue with required reasons, audit log, public reference data.
- Command line: `migrate`, `bootstrap` (EGA organisation and first super administrator invitation), `seed-demo` (refuses staging and production).
- 36 automated tests, run against in-process PostgreSQL and a PostgreSQL 16 server.
- Local development services, a development Keycloak realm, API Dockerfile and CI workflow.
