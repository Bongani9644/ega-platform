# Data dictionary (migrations 0001–0010)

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
| `config.passport_section` | The 11 Passport sections | Optional sections do not count towards completeness |
| `config.passport_field` | Passport fields: type, options, default visibility, required, country and framework | Country-specific fields (for example B-BBEE, CSD number, CIDB grade) apply only to organisations in that country |
| `config.document_category` | Document types with default visibility, required and expiry flags | Registration and tax compliance are required |
| `passport.field_value` | An organisation's answer to one field, its visibility tier and its supporting document | Readable per `passport.viewer_tiers()`; evidence must be the organisation's own document |
| `doc.document` | Uploaded documents (metadata; the file is in document storage) | Scan status, verification status (EGA only), expiry, version chain (`supersedes_id`), soft delete |
| `opp.opportunity` | Programmes, procurement, funding and support offered by verified providers | Publishing needs a verified provider and a future closing date |
| `opp.saved` | Opportunities an SMME saved | Own organisation only |
| `apply.application` | An SMME's application: answers, chosen documents, consent grant, criteria snapshot, decision | One per SMME per opportunity; status changes enforced by trigger; unsuccessful needs a reason |
| `apply.status_history` | Every status change, who made it and why | Written by the trigger only |
| `apply.message` | Messages between applicant and provider about a submitted application | Both sides only |
| `notify.notification` | In-platform notifications per person and workspace | Only the person sees and marks them |
| `notify.email_outbox` | Email waiting to be sent, sent or failed | Not readable by the request role |
| `edif.framework` | EDIF versions: draft, in review, published, retired; sign-off record | Locked once published; publisher must differ from submitter |
| `edif.dimension`, `edif.level`, `edif.indicator` | Dimensions, maturity levels and questions of a version | Locked with their version |
| `edif.intervention` | The intervention library and the dimensions each usually addresses | EGA edits |
| `edif.assessment` | Self or independent assessments, assessor, consent, overall score | Status changes enforced by trigger; only EGA assigns |
| `edif.response` | Answers, notes, evidence documents and evidence quality | Business answers self; assessor answers independent; locked after completion |
| `edif.dimension_score` | Score per dimension, calculated score, confidence, rationale | Adjusted scores need a rationale |
| `edif.score_change`, `edif.correction_request` | Corrections asked for by the business and every score change after completion | Written answers required |
| `edif.plan`, `edif.plan_item` | Development plans and their actions | Business, its assessor and EGA |
| `prog.indicator` | Reporting indicators a programme can ask for (revenue, people employed, customers, contracts, certifications, digital systems) | Reference data |
| `prog.programme` | A programme run by a corporate or funder: category, objectives, dates, places, support, indicators, reporting frequency, EDIF rounds, linked opportunity | Draft → active → completed, or cancelled (trigger); closed programmes cannot change; one programme per opportunity |
| `prog.beneficiary` | A business on a programme, from a successful application | One place per business per programme; leaving or completing needs a reason |
| `prog.partner_assignment` | A verified development partner assigned to one business on one programme | Gives the partner access to that business on that programme only |
| `prog.milestone`, `prog.milestone_progress` | Programme milestones and each business's progress | Progress by the owner or an assigned partner |
| `prog.delivery` | Support delivered (outputs): type from the intervention library, date, hours, who delivered it | Owner or assigned partner; only the recorder can remove it |
| `prog.indicator_report` | A business's figure for an indicator and period, with evidence quality and document | One per business, indicator and period; only the owner or EGA can mark it independently verified, with a document |
| `prog.result` | Funding applied for, approved and paid out; contract opportunities and awards; certifications | Approved and paid-out funding are separate records; same verification rule |
| `prog.review_dimension`, `prog.review`, `prog.review_score` | EGA's programme effectiveness reviews on the ten EGA-EDIF section 8 dimensions | EGA writes; owners read completed reviews |
| `org.organisation.show_edif_in_search` | Whether a listed business shows its EDIF band in supplier search | Off by default; only the business changes it |
| `supplier.shortlist` | Businesses a searching organisation saved, with a note | Visible only to that organisation |
| `consent.access_request` | A request to a listed business to share more: tiers, purpose, period, answer | Only the business approves or declines, only the requester withdraws; final once answered; approval creates a `consent.grant` |
| `content.series`, `content.topic` | EGA Media series and research topics from the brief | Reference data |
| `content.item` | A research or media item: type, series, text, transcript, embed link, topics, sectors, tags, author, guest release, sponsor, search description, status and dates | Draft → in review → scheduled or published → archived (trigger); the reviewer must differ from the submitter; no review or publishing without a guest release where one is needed; only EGA reads or writes |
| `content.file` | The PDF of a publication | Public only when scanned clean and the item is published |
| `content.correction` | Changes to published content | Shown on the public page |
| `org.organisation.research_consent_at` | When a business agreed to research use | Only the business sets or withdraws it; research functions include only these businesses |
| `engage.partner_profile`, `funding.funder_profile` | Service and funding profiles | Each organisation edits its own; listed only when verified |
| `engage.engagement` | Support between a business and a partner: origin (business request or EGA referral), services, message, status, what the business agreed to share, the consent grant | Proposed → requested → active → completed or cancelled, or declined (trigger); the grant is created when the partner accepts and revoked when it ends; the partner never sees a referral the business has not accepted |
| `engage.session`, `engage.progress_report` | Sessions and progress reports in an engagement | Only the partner, only while active |
| `engage.review` | The business's rating of a completed engagement, and the partner's one response | One per engagement |
| `apply.application.requested_amount` | The amount asked for on a funding application | Business, while drafting |
| `funding.decision`, `funding.disbursement` | Approved amount for a successful funding application, and each payment made | Funder only; payments never above the approval |
| `funding.referral` | A suggestion that a business apply for a funding opportunity | EGA, or a partner in an active engagement with the business |
| `privacy.request` | A request to correct, stop using (objection) or delete data, for the organisation or the requester personally: details, status, due date (30 days), written answer, who handled it | Requester and EGA privacy staff only; received → being handled → completed or declined; final once answered, and an answer of at least 10 characters is required to close |
| `org.organisation.closed_at` | When an organisation's data was erased on request | Set only by `privacy.erase_organisation`; a closed organisation keeps a placeholder name so audit history still reads correctly |

### Erasure functions
* `privacy.erase_organisation(request)` withdraws all sharing (grants, access requests, engagements), deletes profiles, saved items, Passport answers and documents (returning the file keys so the API removes the files), clears application answers and notes, removes notifications, invitations and members, and renames the organisation "Closed organisation …". Audit records stay; they hold no Passport content.
* `privacy.erase_person(request)` removes a person from every organisation and anonymises their account. It refuses if they are the last manager of an organisation, so a business is never left with nobody in charge.

