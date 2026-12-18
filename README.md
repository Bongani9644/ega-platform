# EGA Connect

The digital ecosystem of the Enterprise Growth Alliance (EGA): one platform for SMMEs, corporates, partners, funders and EGA staff.
The full design is in the **Technical Architecture and Implementation Plan** (v0.2) and the **platform design canvas**; this repository is the build.

## Status

| Stage | Scope | State |
|---|---|---|
| 1 | Architecture, design system, screen designs | Done |
| 2 | **Platform foundation**: identity, organisations, roles, consent, verification, audit; web app shell with sign-in and workspace switching | **Built and tested** |
| 2 | **Business Passport and documents** | **Built and tested** |
| 2 | **Opportunities, applications and notifications** (email waits in an outbox until a provider is chosen) | **Built and tested** |
| 3 | **EGA-EDIF**: framework editor with sign-off, self and independent assessments, scoring, corrections, development plans | **Built and tested**; version 1.0 waits for EGA's questions |
| 3 | **Programmes and impact**: programme builder, enrolment from successful applications, partner assignments, milestones, support delivered, reported figures with evidence quality, funding and contracts, impact report with exports, EGA effectiveness reviews (EDIF sections 8 and 9) | **Built and tested** |
| 2 (cont.) | Full public website (About, Connect, Advisory, Research, Media, Events) | Waiting for EGA's content |
| 3 | **Supplier search**: listed businesses only, visibility respected, shortlists, requests to see more | **Built and tested** |
| 3 | **Research and media**: content studio with second-editor review, scheduling, corrections and sponsorship disclosure; public Research library and Media hub; research analytics on consented, anonymised data | **Built and tested** |
| 3 | **Partner and funding portals**: service and funding profiles, support directory, engagements with consent-based sharing, sessions, progress reports and reviews; funding pipeline keeping requested, approved and paid out apart | **Built and tested** |
| 4 | **Privacy and security**: data downloads, correction and deletion requests with EGA erasure, rate limits, security headers, backups and restore, security review | **Built and tested** |
| 4 | Deployment (test server, hosting, email provider) | Waiting for hosting and email accounts |

## What is here

```
apps/api            NestJS API (modular monolith, ADR-01)
apps/web            Next.js web app: public home and opportunities, sign-in, workspaces, Business Passport, documents, sharing,
                    opportunities and applications, notifications, EGA verification, EDIF, programmes and impact reports
packages/db         SQL migrations: the schema, row-level security and reference data
infra/              Local development services (PostgreSQL, Keycloak, Mailpit) and the dev Keycloak realm
docs/               ADRs, runbooks, security notes, data dictionary, OpenAPI contract
```

## Run it locally

Needs Node 22, pnpm 10 and Docker.

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d        # PostgreSQL, Keycloak, Mailpit
cp .env.example apps/api/.env                              # then load it into your shell
pnpm db:migrate
pnpm db:bootstrap -- --admin-email you@example.org        # creates the EGA organisation and prints a one-time admin invitation
pnpm db:seed-demo                                          # optional: clearly labelled "Sample …" demo organisations
pnpm dev:api                                               # http://localhost:4000, API docs at /docs
pnpm dev:web                                               # http://localhost:3000
```

Full steps, including Keycloak and two-step verification: [docs/runbook/local-development.md](docs/runbook/local-development.md).

## Tests

```bash
pnpm --filter @ega/api test                                                     # in-process PostgreSQL, no setup
TEST_DATABASE_URL=postgresql://ega:…@localhost:5432/postgres pnpm --filter @ega/api test   # real PostgreSQL 16
```

The tests cover tenant isolation at the database, permissions, two-step verification rules, consent grants and withdrawal,
the verification "reason required" rule, the append-only audit log and environment safety checks.

## Ground rules from the brief

* No invented partners, funders, executives, figures or outcomes. Demo data is flagged `is_demo` and named "Sample …".
* Paid features, SMS, WhatsApp, AI and external registration checks are **off** (`config.feature_flag`) until a provider is configured and verified.
* AI never makes funding, procurement, eligibility or assessment decisions.
* B-BBEE is a South African framework switched on by country, never assumed elsewhere.
* Every verification decision needs a written reason, enforced by the database.
