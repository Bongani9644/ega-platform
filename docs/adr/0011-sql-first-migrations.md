# ADR-11: SQL-first migrations instead of Drizzle

**Status:** Accepted, 2026-12-18. Replaces the ORM recommendation in Section 6 of the plan.

## Context
The plan recommended Drizzle for schema and migrations. The foundation depends heavily on PostgreSQL features an ORM schema language describes poorly or not at all: row-level security policies, column-level grants, `security definer` functions, append-only triggers and check constraints that carry business rules (for example "a verification decision needs a reason").

## Decision
Schema changes are plain, numbered SQL files in `packages/db/migrations`, applied in order by a small runner (`apps/api/src/database/database.ts`) that records each file in `public.schema_migrations` and applies each file in one transaction. Queries are parameterised SQL through a thin `Queryable` interface.

## Consequences
* The security model is readable in one place and reviewed as SQL.
* No generated types from the schema yet. Request and response shapes are typed with zod at the API edge; a type generator can be added later without changing migrations.
* Migrations are forward-only. A mistake is fixed by a new migration, never by editing an applied file.
