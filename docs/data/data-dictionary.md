# Data dictionary — foundation (migrations 0001–0002)

| Table | Purpose | Key rules |
|---|---|---|
| `config.country` | Countries and whether EGA Connect is open there; registration-number format | Only South Africa is active |
| `config.region` | Provinces or equivalent per country | |
| `config.regulatory_framework` | Country-specific frameworks (B-BBEE for ZA) | Never applied outside its country |
| `config.industry` | Industry taxonomy, two levels | |
| `config.feature_flag` | Optional capabilities | All external services off by default |
| `iam.user` | People, linked to the Keycloak subject (`external_id`) | Unique email (case-insensitive); `is_demo` |
| `iam.permission` | Permission catalogue, with the organisation types each applies to | |
| `iam.role` / `iam.role_permission` | System roles (17) and future custom roles per organisation | Custom roles cannot be marked system |
| `org.organisation` | SMME, corporate, partner, funder or EGA | Type, country and verification status cannot be changed directly; `is_discoverable` (SMMEs only); `is_demo` |
| `org.membership` | Person ↔ organisation with one role | One membership per person per organisation; at least one member who can manage members |
| `org.invitation` | Pending invitations | Only the SHA-256 hash of the emailed token is stored; 7-day expiry (3 days for bootstrap) |
| `org.verification_case` | Requests for EGA verification and decisions | Decision needs a reason; only EGA decides |
| `consent.grant` | An SMME's permission for another organisation to see a sharing tier (platform, shared, confidential) for a purpose | Lawful basis recorded; withdrawable at any time by the SMME; optional expiry |
| `audit.event` | Who did what, when, in which organisation, with request id | Append-only |
| `audit.data_access` | Views of another organisation's shared or confidential data | Append-only; visible to the SMME concerned |
