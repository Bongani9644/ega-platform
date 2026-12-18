# Changelog

## 0.2.0 (unreleased) — Web app shell, Business Passport and documents

### Added
- Web app (Next.js 16): public home page with EGA's purpose, vision, mission and values; sign-in and registration through Keycloak (PKCE, tokens kept server-side, ADR-13); workspace chooser and switcher; organisation registration; dashboards for SMME, corporate/partner/funder and EGA workspaces; team and invitations; organisation profile and verification requests; activity log; two-step verification prompt for non-SMME workspaces; demonstration-data banner; mobile layout.
- Business Passport: 11 sections and 39 fields defined as configuration, with South African fields (B-BBEE, CSD, CIDB) applied by country; visibility tier per answer; supporting documents as evidence (self-declared, documentary, verified by EGA); completeness; preview as others see it.
- Documents: upload with type checks and ClamAV scanning, new versions, visibility, expiry, verification by EGA, downloads checked and logged.
- Sharing: supplier-search listing, grants to verified organisations with purpose and end date, withdrawal, access log with names; "Shared with us" and shared Passport view for corporates, partners and funders.
- EGA: verification queue with required reasons and recent decisions, including document verification; organisations list.
- Migration 0003; 19 more API tests (55 in total, run on in-process PostgreSQL and PostgreSQL 16); browser walk-through with screenshots; local test stand-ins for Keycloak and ClamAV.

### Changed
- EGA's legal name confirmed as "Enterprise Growth Alliance" and used by `bootstrap`.

## 0.1.0 (unreleased) — Stage 2 platform foundation, part 1

### Added
- PostgreSQL schema for configuration, identity and access, organisations, memberships, invitations, verification cases, consent grants and the audit log (migration 0001), with row-level security on every tenant table.
- Reference data: countries (South Africa active; seven others inactive), provinces, B-BBEE as a South African framework, industries, feature flags (all external services off), 22 permissions and 17 system roles (migration 0002).
- API: sign-in with Keycloak tokens, workspace selection (`X-Org-Id`), two-step verification rule for non-SMME workspaces, organisation registration and profile, members and invitations, consent grants and withdrawal, EGA verification queue with required reasons, audit log, public reference data.
- Command line: `migrate`, `bootstrap` (EGA organisation and first super administrator invitation), `seed-demo` (refuses staging and production).
- 36 automated tests, run against in-process PostgreSQL and a PostgreSQL 16 server.
- Local development services, a development Keycloak realm, API Dockerfile and CI workflow.
