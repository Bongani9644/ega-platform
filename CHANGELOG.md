# Changelog

## 0.9.0 (unreleased) — Privacy and security before launch

### Added
- "Privacy and data" page for everyone: download all of the organisation's data, or your own, as a file; ask EGA to correct, stop using or delete data, for the organisation or yourself; follow requests and read EGA's answers.
- "Privacy requests" page for EGA privacy staff: requests oldest due first with overdue flags, written answers, and erasure of an organisation or a person after a confirmation. Erasure withdraws all sharing, deletes Passport answers, documents and files, clears application answers and removes members, while keeping the audit trail. A person who is an organisation's last manager cannot be erased until someone else manages it.
- Rate limits on the API and on sign-in, with clear "try again later" answers.
- Security headers and a Content Security Policy on the web app and the API.
- Backup and restore scripts (`infra/backup/`), tested by restoring a full copy and comparing it, and a runbook.
- The access log on the Sharing page groups repeated views by the same viewer on the same day ("4 times that day, first at 09:12").
- Migration 0010; 9 more API tests (128 in total, both database setups) including a sweep that fails if any route is left open without sign-in; the browser walk-through covers a data download, a correction request answered by EGA and a person's erasure.

### Changed
- zod upgraded to 4.x to clear a reported security advisory; dependency audit is clean.

### Fixed
- Invitation acceptance in the walk-through waited too little for the page to load.

## 0.8.0 (unreleased) — Development partner and funding portals

### Added
- Service profiles for development partners (kind of partner, services from the EDIF intervention library, regions, specialisations, fees, whether they take on businesses) and funding profiles for funders (types of funding, amount range, sectors, regions, guidance on getting ready to apply).
- "Find support" directory of verified partners and funders with profiles, filtered by type, support needed and region. Partner ratings show only after three reviews.
- Engagements: a business asks a partner for support, or EGA refers a business, which the business must accept. When the partner accepts, the business's agreement becomes a consent grant for that engagement only; ending the engagement ends the sharing at once (enforced in the database). Partners record sessions (linked to the business's development-plan actions that name them) and progress reports; the business sees both; the business reviews a completed engagement and the partner may respond once.
- Partner workspace: requests and referrals, and every business supported through programmes or direct engagements.
- Funding pipeline for funders: referred, applied, under assessment, approved and paid out, each recorded separately. Approvals only for successful funding applications; each payment recorded when made and never above the approved amount (enforced in the database). Partly and fully paid out are shown apart. CSV export of outcomes.
- Businesses state the amount they ask for on funding applications and see requested, approved and paid-out amounts on their application. EGA, and partners in an active engagement, can suggest funding opportunities; suggestions are labelled as suggestions, never approvals.
- Migration 0009; 6 more API tests (119 in total, both database setups); the browser walk-through covers a partner's profile, a request, acceptance, a session, a report, completion with a review and the end of sharing, and a funder's approval and partial payment (42 steps).

## 0.7.0 (unreleased) — Research and media publishing

### Added
- Content studio for EGA: research (reports, insights, policy commentary) and media (articles, interviews, podcast episodes, videos, news, case studies, success stories, industry announcements), the four series from the brief (The SMME Stories, Inside Corporate ESD, EGA Roundtable, Business on the Ground), topics, sectors, tags, search descriptions and web addresses.
- Editorial workflow: draft, review by a second editor (enforced in the database), publish now or schedule, return with notes; scheduled items go live at their time. Edits to published content need a correction note, which readers see. Archive and restore; only unpublished drafts can be deleted.
- Guest releases: episodes and interviews cannot go for review or be published until the release is on file. Sponsored content always shows the sponsor's name and that the sponsor had no editorial control.
- Report PDFs are virus-scanned; an unscanned file is never made public.
- Public pages: Research library with filters (topic, type, sector, year, text) and PDF downloads; Media hub with series ("Coming soon" until their first item) and format filters; item pages with safe text formatting, audio and video embeds from YouTube, Vimeo, Spotify and SoundCloud, transcripts, corrections, sharing links and search-engine descriptions. Research and Media links in the site header.
- Research analytics for EGA researchers: EDIF averages by dimension and region, with the share of answers backed by documents, for businesses that agreed to research use only; groups under 10 hidden; demonstration data excluded; one EDIF version at a time; the "not a representative sample" rule shown with every result.
- Businesses can agree to, or withdraw from, research use on their Sharing page.
- New EGA roles: Editor and Researcher.
- Migration 0008; 7 more API tests (113 in total, both database setups); the browser walk-through covers writing, second-editor publishing, a report with a PDF, the public pages and research consent (38 steps).

### Fixed
- Test file storage now applies the same key rules as real storage.

## 0.6.0 (unreleased) — Supplier search

### Added
- Supplier search for verified corporates, partners and funders: businesses that chose to be listed, searched by text, location, industry, size, years trading, certification, B-BBEE level (South Africa only) and EDIF band. Only answers each business made public or visible to platform members are searched or shown; financial, ownership, contact and compliance details never are. Results say that appearing in search is not supplier approval by EGA.
- Businesses choose separately whether their EDIF band appears in search (off by default); searchers see only the band name and whether it was independent.
- Shortlists with notes, private to the searching organisation.
- Requests to see more: the searcher says what, why and for how long; the business approves all or part of it for the same or a shorter period, or declines. Approval creates an ordinary consent grant the business can withdraw at any time. Both sides are notified; decisions are final; at most 25 requests a day per organisation.
- Sample public profiles for the demonstration businesses.
- Migration 0007; 8 more API tests (106 in total, both database setups); the browser walk-through covers listing, search, shortlist, a request and partial approval (35 steps).

## 0.5.0 (unreleased) — Programmes and impact

### Added
- Programme builder for corporates and funders: category, objectives, dates, places, support offered (from the intervention library), reporting indicators and frequency, EDIF rounds, and the opportunity the programme recruits through. Draft, running, completed and cancelled, with the life cycle enforced in the database.
- Enrolment from successful applications only, within the places available; businesses are told. Participants complete or leave with a reason.
- Development partners verified by EGA are assigned per business; a partner sees only its assigned businesses, on that programme only.
- Milestones with progress per business; support delivered (sessions and hours by type of support); figures reported per period by the business, the owner or an assigned partner, each with its evidence quality; only the owner or EGA can mark a figure independently verified, against a document.
- Funding applied for, approved and paid out, contract opportunities and awards, and certifications, counted separately.
- Requests to participants to complete an EDIF round (no one is scored or removed by it); participants' completed EDIF scores on their record.
- Impact report (EGA-EDIF section 9): outputs, outcomes with the evidence mix behind each figure, EDIF change between rounds on the same framework version, and funding and contracts facilitated; filter to documentary and verified evidence only; figures from fewer than three businesses are not shown; change is not attributed to the programme alone. Exports: PDF (print layout) and CSV for Excel.
- EGA programme effectiveness reviews on the ten section 8 dimensions, each covering design, implementation, business experience, outputs and outcomes, with a summary and limitations; the owner is told when one is completed.
- A demonstration programme in `db:seed-demo` with four sample businesses and fictional figures, labelled as demonstration data on screen and in exports.
- Migration 0006; 15 more API tests (98 in total, both database setups); the browser walk-through now covers the builder, enrolment, reporting, support, the impact report and an EGA review (33 steps).
- `db:load-edif-draft` loads the 40 draft EDIF questions written for expert review into an empty draft version, with the Word document for reviewers in `docs/edif/`.

### Fixed
- Calendar dates read from PostgreSQL 16 are kept as dates, so no time zone moves them to another day.

## 0.4.0 (unreleased) — EGA-EDIF

### Added
- EGA-EDIF version 1.0 from EGA's methodology concept: the eight dimensions, the five maturity levels, the disclaimer, a 3.0 gap threshold and the 15 interventions of the library. Loaded as a draft without questions, because the concept note says indicators and scoring guidance must still be written and validated.
- Framework editor for EGA: questions per dimension with guidance for each of the five answers, evidence guidance and the level from which evidence is needed, and a suggested intervention. Versions are submitted for sign-off, locked while reviewed, and published only by someone other than the submitter. Published versions cannot change (enforced in the database); every assessment keeps its version; new versions are copied from the published one.
- Self-assessments and independent assessments. Independent ones need the business's agreement, are assigned by EGA to itself or a verified development partner, and are scored by the assessor only; organisations that commission work have no say. Assessors may adjust a calculated score only with a written reason, shown to the business.
- Scoring as in the methodology: dimension scores average the answers, the overall score weights dimensions equally (the methodology's worked example, 2.75, is a test), and each dimension carries a confidence rating from its evidence (self-reported, documented, independently verified, estimated). Businesses cannot rate their own evidence as verified.
- Correction requests (methodology section 10): the assessor must answer in writing; any score change is recorded with its reason.
- Development plans created from the gaps, with suggested interventions from the library; actions with priority, provider, target date, expected outcome, progress measure, status and outcome evidence.
- Latest EDIF scores (never the answers) on the shared Business Passport for organisations given the shared tier.
- Migration 0005; 14 more API tests (83 in total, both database setups); the browser walk-through now also covers the editor, sign-off, both kinds of assessment, the plan and a correction (27 steps).

## 0.3.0 (unreleased) — Opportunities, applications and notifications

### Added
- Opportunities: providers (verified corporates, partners and funders) create drafts and publish programmes, procurement, funding and support opportunities with criteria, required documents, questions, the Passport tiers they need and a closing date; close or cancel them. Public listing and detail pages on the website.
- Criteria matching against the Business Passport (location, industry, years trading, size), shown to SMMEs and providers as a guide only. It never blocks an application or decides one.
- Applications: SMME members prepare drafts; owners submit with explicit agreement, which creates a consent grant for exactly the tiers requested plus the level of each attached document. Withdrawing ends sharing at once; cancelling an opportunity ends it too; an unsuccessful outcome ends it after 30 days. Status history, messages between applicant and provider, and provider decisions with a required reason for unsuccessful outcomes. Final decisions cannot be reopened (enforced in the database).
- Notifications in the platform for applications, messages, decisions, verification outcomes and deadline reminders (7 days and 1 day before closing), with unread counts.
- Email outbox: every email is stored with the change that causes it and sent once a provider is connected; nothing is lost meanwhile. EGA sees how many are waiting. Invitations now queue instead of failing when no provider is set.
- Hourly job that closes opportunities at their closing time and sends reminders, safe to run on several servers.
- Migration 0004; 14 more API tests (69 in total, on both database setups); the browser walk-through now covers publishing, applying, reviewing and notifications (21 steps).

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
