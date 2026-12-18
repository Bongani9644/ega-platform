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

## Business Passport and documents
* Every Passport field and document has a visibility tier: Public, Platform members, Shared on request, Confidential. `passport.viewer_tiers()` decides, in the database, which tiers the current workspace may see: its own organisation and EGA see everything; verified corporates, partners and funders see Public and Platform members of SMMEs listed in supplier search; anything more needs an active grant from the SMME.
* Each view of Shared or Confidential information, and each document download by another organisation, is written to `audit.data_access`, which the SMME sees as its access log.
* Uploads: PDF, PNG, JPG, DOCX and XLSX up to 15 MB; the file's first bytes must match its extension; file names are cleaned; downloads are always `attachment` with `nosniff`.
* Every upload is scanned by ClamAV before it is stored; infected files are refused and the attempt is logged. Without a scanner, documents are stored as `not_scanned` and the database never shows them to another organisation.
* Removing a document removes it from the Passport and ends others' access immediately. The record stays for the audit trail; permanent deletion follows the retention schedule (to be set with EGA's Information Officer).
* Passport audit entries record which fields changed, never their values.

## Opportunities and applications
* Only verified corporates, partners and funders can publish (a database trigger checks it).
* Draft applications are visible only to the applicant. Providers see submitted applications to their own opportunities.
* Submitting creates a consent grant for the tiers the provider asked for plus the level of each attached document; the applicant sees exactly this before agreeing. Withdrawal and cancellation end the grant at once; an unsuccessful outcome ends it 30 days later. A provider can shorten access but never extend it.
* Who may move an application to which status is enforced by a database trigger: applicants submit and withdraw; providers review and decide; final decisions cannot be reopened; submitted answers cannot change.
* A provider viewing an application is logged in the applicant's access log.
* Notifications are visible only to the person they are for. The email outbox holds message bodies (which can contain one-time invitation links), so the request role cannot read it; EGA sees counts only.

## EDIF assessments
* Businesses see their own assessments; assessors see only those assigned to them; EGA sees all. Organisations an SMME shares the shared tier with see completed scores, never answers or notes.
* An independent assessor sees the business's whole Passport only after the business agreed when requesting, while assessing and for 30 days after completion.
* The database enforces who may answer, assign, complete and cancel, and that published framework versions never change.

## Programmes and impact
* A programme owner sees its participants; each business sees only its own place on a programme; a development partner sees only the businesses assigned to it, and only on that programme; EGA sees all. Removing an assignment ends the partner's access at once. Enforced by row-level security (`prog.can_see_beneficiary`).
* Businesses join only from a successful application to the programme's linked opportunity, so the application's consent grant already covers what the owner sees.
* Only the programme owner or EGA can mark a figure or result as independently verified, and only against a document of that business (enforced by trigger); the verifier is recorded.
* EDIF data reaches programme owners and partners as completed overall scores and dimension averages, never answers or notes.
* Impact reports are for the owner and EGA only. A figure is shown only when at least three businesses reported both periods (enforced in the database functions `prog.indicator_change` and `prog.edif_change`). CSV exports neutralise spreadsheet formulas.
* Programme effectiveness reviews are written by EGA only; owners see them once completed and cannot change them.

## Supplier search
* Only verified corporates, partners and funders (and EGA) can search, and only businesses that chose to be listed appear (`supplier.search`, checked in the database).
* Search reads only Passport answers a business set to Public or Platform members, so its own visibility choices decide what can be found; financial, ownership, contact and compliance answers are never searched or returned. The EDIF band appears only when the business switches it on.
* More access needs the business's approval of a specific request; approval creates a time-limited consent grant it can withdraw. Requests are limited to 25 a day per organisation.

## Research and media
* Only EGA reads and writes content (row-level security); the public sees only published items through dedicated endpoints that return no internal fields.
* A second editor must approve before anything is published or scheduled (enforced by trigger). Report files are public only when virus-scanned clean.
* Body text is rendered without passing through any HTML; embeds come only from YouTube (privacy mode), Vimeo, Spotify and SoundCloud, in sandboxed frames.
* Research analytics include only businesses that agreed to research use, exclude demonstration data, return only aggregates and hide groups under 10 (enforced in the database functions in the `research` schema).

## Partners and funders
* A partner sees a business's information only through an engagement the business asked for or accepted, and only while it is active: the consent grant is created and revoked by the database as the engagement moves. EGA referrals stay hidden from the partner until the business accepts.
* Sessions and reports can be written only by the partner of an active engagement; reviews only by the business, once, after completion.
* Funding approvals and payments are recorded only by the funder that owns the opportunity, only for successful applications, and payments never exceed the approval (enforced by trigger).

## Web app
Tokens stay on the server (ADR-13). Pages send security headers (no framing, nosniff, strict referrer policy). Sign-out is a POST that also ends the identity provider session.

## Tested
`apps/api/test/organisations.spec.ts` (isolation, self-verification blocked, audit append-only), `auth.spec.ts` (tokens, MFA, membership), `consent-and-verification.spec.ts`, `members.spec.ts`, `passport.spec.ts` (tiers, grants, unscanned documents, evidence, logging), `scanner.spec.ts`, `edif.spec.ts`, `programmes.spec.ts` (partner and business isolation, verification rights, suppression of small groups), `suppliers.spec.ts` (what search can and cannot reveal, request rules), `content.spec.ts` (editorial rules, public visibility, research consent and suppression), `support.spec.ts` (engagement consent and isolation, funding rules); and the browser walk-through `apps/web/e2e/walkthrough.mjs`.

## Not yet in place
Rate limiting, data subject request workflows, field encryption for confidential-tier data and the security headers on the web app arrive with the modules that need them (plan Sections 12 and 16).
