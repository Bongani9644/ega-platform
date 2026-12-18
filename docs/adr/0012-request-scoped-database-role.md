# ADR-12: Request transactions run as `app_user` with tenant settings

**Status:** Accepted, 2026-12-18.

## Decision
Every request-scoped database operation goes through `withContext()`, which opens a transaction, sets `app.user_id`, `app.org_id` and `app.is_ega` with `set_config(..., true)` (transaction-local) and then runs `SET LOCAL ROLE app_user`. Row-level security policies read those settings. `app_user` has only the table and column privileges the API needs.

Three operations run outside that role, deliberately and narrowly: creating or updating the signed-in user's own record on sign-in, resolving the user's membership for the requested workspace, and the command-line set-up tasks. Two privileged actions are `security definer` functions with their own checks: accepting an invitation, and changing an organisation's verification status.

## Consequences
* A missing `WHERE` clause in application code cannot leak another organisation's data; the database filters it.
* The database user the API connects as must be allowed to `SET ROLE app_user` (`grant app_user to <api login role>`).
* Because settings are transaction-local, a pooled connection never carries one request's tenant into the next.
