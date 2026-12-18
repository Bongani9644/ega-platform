# Security review before launch — December 2026

An internal review done by the development team. It does not replace an independent penetration test, which should be done on the hosted test server before launch.

| Area | What was checked | Result |
|---|---|---|
| Sign-in on every route | Automated sweep of all API routes with no token and with a forged token | All non-public routes refuse (401). The public list is fixed in `security.spec.ts`. |
| Data separation | Row-level security tests for every module (128 API tests on two database setups) | Pass |
| Dependencies | `pnpm audit --prod` | One high advisory in zod 3 found; upgraded to zod 4; now clean |
| Headers | API and web responses | CSP, no framing, nosniff, referrer policy, HSTS outside development |
| Repeated attempts | API and sign-in rate limits; Keycloak brute-force protection | In place; limits cannot be switched off in staging or production |
| Uploaded files | Virus scan before any file is shown; storage key format enforced | In place (ClamAV) |
| Privacy rights | Downloads, correction and deletion requests, erasure | In place and tested end to end |
| Backups | Backup, restore into an empty database, compare counts | Tested |

## Open items
1. Penetration test by an independent firm (needs the test server).
2. Encryption at rest and point-in-time recovery from the hosting provider.
3. Shared rate-limit counter (Redis) if the API runs on more than one server.
4. Nonce-based Content Security Policy on the web pages.
5. Privacy policy, PAIA manual and terms of use, written by EGA with legal advice; the platform links to them once they exist.
