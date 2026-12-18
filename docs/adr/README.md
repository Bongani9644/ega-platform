# Architecture decision records

ADR-01 to ADR-10 are recorded in Section 6 of the Technical Architecture and Implementation Plan (v0.2). New and changed decisions are recorded here.

| ADR | Decision | Status |
|---|---|---|
| ADR-01 | Modular monolith (NestJS, TypeScript) | Accepted (plan) |
| ADR-02 | PostgreSQL 16 with row-level security for tenant isolation | Accepted (plan), implemented |
| ADR-03 | Keycloak for identity (open decision OD-2) | Accepted 2026-12-18 |
| ADR-04 | Cloud-neutral containers; cloud provider (OD-1) | Deferred |
| ADR-11 | [SQL-first migrations instead of Drizzle](0011-sql-first-migrations.md) | Accepted |
| ADR-12 | [Request transactions run as `app_user` with tenant settings](0012-request-scoped-database-role.md) | Accepted |
| ADR-13 | [The web app keeps sign-in tokens on the server side](0013-web-session-on-the-server.md) | Accepted |
