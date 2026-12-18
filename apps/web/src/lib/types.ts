export type OrgType = 'smme' | 'corporate' | 'partner' | 'funder' | 'ega';
export type Tier = 'public' | 'platform' | 'shared' | 'confidential';

export interface Workspace {
  organisationId: string;
  type: OrgType;
  name: string;
  verificationStatus: string;
  isDemo: boolean;
  roleKey: string;
  roleName: string;
}

export interface Me {
  user: { id: string; email: string; fullName: string };
  signInMethods: string[];
  workspaces: Workspace[];
}

export interface Organisation {
  id: string;
  type: OrgType;
  legalName: string;
  tradingName: string | null;
  legalStructure: string | null;
  registrationNumber: string | null;
  countryCode: string;
  regionCode: string | null;
  industryCode: string | null;
  website: string | null;
  verificationStatus: 'unverified' | 'pending' | 'verified' | 'rejected';
  isDiscoverable: boolean;
  showEdifInSearch: boolean;
  researchConsentAt: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface PassportField {
  key: string;
  label: string;
  help: string;
  type: 'text' | 'longtext' | 'integer' | 'percent' | 'select' | 'date' | 'url';
  options: { value: string; label: string }[] | null;
  required: boolean;
  defaultTier: Tier;
  value: unknown;
  tier: Tier;
  hasValue: boolean;
  evidence: { level: 'self_declared' | 'documentary' | 'verified'; documentId: string | null; documentTitle: string | null } | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface PassportSection {
  key: string;
  name: string;
  description: string;
  optional: boolean;
  complete: boolean;
  started: boolean;
  lastUpdated: string | null;
  fields: PassportField[];
}

export interface Passport {
  sections: PassportSection[];
  documentCategories: { key: string; name: string; defaultTier: Tier; required: boolean; hasExpiry: boolean; count: number }[];
  completeness: { percent: number; missing: string[] };
}

export interface DocumentItem {
  id: string;
  categoryKey: string;
  categoryName: string;
  title: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  tier: Tier;
  scanStatus: 'clean' | 'not_scanned';
  verificationStatus: 'unverified' | 'pending' | 'verified' | 'rejected';
  expiresOn: string | null;
  createdAt: string;
  uploadedBy: string | null;
}

export interface AuditEvent {
  id: number;
  occurredAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  actorUserId: string | null;
  actorOrganisationId: string | null;
}

export interface Grant {
  id: string;
  grantorOrganisationId: string;
  recipientOrganisationId: string;
  tiers: Tier[];
  purpose: string;
  status: 'active' | 'withdrawn' | 'expired';
  expiresAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export type OpportunityKind = 'programme' | 'procurement' | 'funding' | 'support';
export type CheckResult = 'met' | 'not_met' | 'unknown';
export interface Match { checks: { key: string; label: string; result: CheckResult }[]; met: number; total: number }

export interface Opportunity {
  id: string;
  kind: OpportunityKind;
  title: string;
  summary: string;
  description: string;
  benefits: string[];
  criteria: { regionCodes: string[]; industryCodes: string[]; minYearsTrading: number | null; minEmployees: number | null; maxEmployees: number | null; other: string };
  requiredDocuments: string[];
  questions: { key: string; label: string; help: string; required: boolean }[];
  shareTiers: Tier[];
  places: number | null;
  duration: string;
  costToApplicant: string;
  fundingNote: string;
  selectionProcess: string;
  contactEmail: string | null;
  closesAt: string;
  status: 'draft' | 'published' | 'closed' | 'cancelled';
  publishedAt: string | null;
  updatedAt: string;
  provider: { id: string; name: string; type: OrgType; verified: boolean; isDemo: boolean };
  // SMME view
  saved?: boolean;
  match?: Match | null;
  application?: { id: string; status: ApplicationStatus } | null;
  own?: boolean;
  // provider view
  applications?: number;
  newApplications?: number;
}

export type ApplicationStatus = 'draft' | 'submitted' | 'under_review' | 'shortlisted' | 'successful' | 'unsuccessful' | 'withdrawn';

export interface ApplicationSummary {
  id: string;
  status: ApplicationStatus;
  submittedAt: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  updatedAt: string;
  opportunity: { id: string; title: string; kind: OpportunityKind; closesAt: string; status: string; provider: { id: string; name: string } };
  applicant: { id: string; name: string; isDemo: boolean };
  eligibility: Match | null;
  applicantVerification?: string;
  requestedAmount?: number | null;
}

export interface FundingStatus {
  status: string;
  requested: number | null;
  approved: { amount: number; decidedOn: string; conditions: string } | null;
  paid: number;
  payments: { id: string; amount: number; paidOn: string; reference: string }[];
  notice: string;
}

export interface ApplicationDetail extends ApplicationSummary {
  viewer: 'applicant' | 'provider' | 'ega';
  questions: Opportunity['questions'];
  answers: Record<string, string>;
  requiredDocuments: { key: string; name: string }[];
  documents: { id: string; title: string; categoryKey: string; fileName: string; tier: Tier; verificationStatus: string; sizeBytes: number }[];
  shareTiers: Tier[];
  sharingActive: boolean;
  match: Match | null;
  history: { from: string | null; to: ApplicationStatus; reason: string | null; at: string; by: string | null }[];
  messages: { id: string; body: string; createdAt: string; fromUs: boolean; author: string | null }[];
}

export interface NotificationItem {
  id: string;
  organisationId: string | null;
  organisationName: string | null;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface EdifIndicator {
  id: string;
  code: string;
  position: number;
  question: string;
  help: string;
  options: string[];
  evidenceGuidance: string;
  evidenceFromLevel: number | null;
  suggestedIntervention: string | null;
}
export interface EdifDimension { id: string; key: string; name: string; focus: string; position: number; weight: number; indicators: EdifIndicator[] }
export interface EdifFramework {
  id: string;
  code: string;
  version: string;
  title: string;
  status: 'draft' | 'in_review' | 'published' | 'retired';
  description: string;
  disclaimer: string;
  gapThreshold: number;
  submittedAt: string | null;
  submittedBy: string | null;
  submittedById: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  reviewNote: string | null;
  completedAssessments: number;
  levels: { level: number; name: string; description: string }[];
  dimensions: EdifDimension[];
}
export type EvidenceQuality = 'self_reported' | 'documented' | 'independently_verified' | 'estimated';
export interface EdifAssessment {
  id: string;
  kind: 'self' | 'independent';
  round: string;
  status: 'in_progress' | 'requested' | 'assigned' | 'completed' | 'cancelled';
  frameworkId: string;
  frameworkVersion: string;
  organisation: { id: string; name: string; isDemo: boolean };
  assessor: { id: string; name: string | null } | null;
  overallScore: number | null;
  band: number | null;
  createdAt: string;
  completedAt: string | null;
}
export interface EdifAssessmentDetail extends EdifAssessment {
  framework: EdifFramework;
  viewer: 'business' | 'assessor' | 'ega' | 'shared';
  scores: { dimensionId: string; score: number; calculated: number | null; confidence: 'low' | 'medium' | 'high'; rationale: string }[];
  responses?: { indicatorId: string; level: number; note: string; documentIds: string[]; evidenceQuality: EvidenceQuality; updatedAt: string }[];
  corrections?: { id: string; dimensionId: string | null; message: string; status: 'open' | 'corrected' | 'declined'; response: string | null; raisedAt: string; resolvedAt: string | null }[];
  scoreChanges?: { dimensionId: string; oldScore: number; newScore: number; reason: string; changedAt: string }[];
  selfAssessmentReference?: { assessmentId: string; scores: { dimensionId: string; score: number }[] } | null;
  planId?: string | null;
}
export interface PlanItem {
  id: string; dimensionId: string | null; dimensionName: string | null; gap: string; interventionKey: string | null; interventionName: string | null;
  action: string; providerOrganisationId: string | null; providerName: string | null; opportunityId: string | null; opportunityTitle: string | null;
  priority: 'high' | 'medium' | 'low'; responsible: string; targetDate: string | null; expectedOutcome: string; progressIndicator: string;
  status: 'proposed' | 'not_started' | 'in_progress' | 'done' | 'dropped'; progressNote: string; outcomeEvidence: EvidenceQuality | null; updatedAt: string;
}
export interface Plan { id: string; organisationId: string; assessmentId: string | null; title: string; status: string; createdAt: string; updatedAt: string; items: PlanItem[] }

// ---------------------------------------------------------------- programmes

export type ProgrammeRole = 'owner' | 'beneficiary' | 'partner' | 'ega';

export interface ProgrammeSummary {
  id: string;
  title: string;
  category: string;
  objectives: string;
  startsOn: string | null;
  endsOn: string | null;
  places: number | null;
  supportValue: string;
  interventionKeys: string[];
  indicatorKeys: string[];
  reportingFrequency: string;
  edifRounds: string[];
  opportunity: { id: string; title: string | null } | null;
  status: 'draft' | 'active' | 'completed' | 'cancelled';
  owner: { id: string; name: string };
  beneficiaries: { active: number; completed: number; exited: number };
  yourRole: ProgrammeRole;
  createdAt: string;
  updatedAt: string;
}

export interface ProgrammeParticipant {
  id: string;
  organisation: { id: string; name: string; isDemo: boolean };
  status: 'active' | 'completed' | 'exited';
  joinedAt: string;
  endedAt: string | null;
  endReason: string | null;
  applicationId: string | null;
  partners: { assignmentId: string; id: string; name: string; role: string }[];
  milestonesDone: number;
  sessions: number;
  hours: number;
}

export interface ProgrammeDetail extends ProgrammeSummary {
  milestones: { id: string; title: string; description: string; dueOn: string | null; position: number; done: number }[];
  participants: ProgrammeParticipant[];
  partners: { id: string; name: string; assigned: number }[];
}

export interface ProgrammeReference {
  indicators: { key: string; name: string; unit: string; description: string }[];
  reviewDimensions: { key: string; name: string; guidance: string }[];
  interventions: { key: string; name: string }[];
}

export interface ParticipantRecord {
  id: string;
  programme: { id: string; title: string; status: string; owner: { id: string; name: string }; indicatorKeys: string[]; interventionKeys: string[]; edifRounds: string[]; reportingFrequency: string };
  organisation: { id: string; name: string; isDemo: boolean };
  status: string;
  partners: { assignmentId: string; id: string; name: string; role: string }[];
  milestones: { id: string; title: string; dueOn: string | null; status: string; note: string; updatedAt: string | null; updatedBy: string | null }[];
  deliveries: { id: string; interventionKey: string; interventionName: string; deliveredOn: string; hours: number; description: string; deliveredBy: string; yours: boolean }[];
  indicators: { id: string; indicatorKey: string; period: string; value: number; evidenceQuality: string; documentId: string | null; note: string; reportedBy: string; verifiedBy: string | null; reportedAt: string }[];
  results: { id: string; kind: string; label: string; amount: number | null; occurredOn: string; description: string; counterparty: string; evidenceQuality: string; documentId: string | null; recordedBy: string; verifiedBy: string | null; yours: boolean }[];
  edif: { assessmentId: string; kind: string; round: string; overallScore: number | null; completedAt: string; frameworkVersion: string }[];
  can: { manage: boolean; record: boolean; report: boolean; verify: boolean };
}

export type EvidenceMix = Record<'independently_verified' | 'documented' | 'self_reported' | 'estimated', number>;

export interface ImpactReport {
  programme: ProgrammeSummary;
  generatedAt: string;
  query: { from: string; to: string | null; evidence: 'all' | 'documented'; edifFrom: string; edifTo: string };
  periods: string[];
  containsDemoData: boolean;
  outputs: {
    enrolled: number; active: number; completed: number; exited: number; sessions: number; supportHours: number; mentorshipHours: number;
    milestones: { done: number; total: number };
    byIntervention: { key: string; name: string; sessions: number; businesses: number; hours: number }[];
  };
  outcomes: ({ key: string; name: string; unit: string; shown: false; businesses: number; reportedBy: number } | { key: string; name: string; unit: string; shown: true; businesses: number; from: number; to: number; change: number; changePercent: number | null; evidence: EvidenceMix })[];
  edif: { from: string; to: string; dimensions: { name: string; businesses: number; from: number; to: number; frameworkVersion: string }[] };
  results: Record<'fundingAppliedFor' | 'fundingApproved' | 'fundingPaidOut' | 'contractOpportunities' | 'contractsAwarded' | 'certifications', { count: number; businesses: number; amount: number | null; evidence: EvidenceMix }>;
  evidenceMix: EvidenceMix;
  notes: string[];
}

export interface ProgrammeReview {
  id: string;
  programme: { id: string; title: string };
  status: 'in_progress' | 'completed';
  summary: string;
  limitations: string;
  overallScore: number | null;
  completedAt: string | null;
  reviewer: string;
  dimensions: { key: string; name: string; guidance: string; score: number | null; design: string; implementation: string; experience: string; outputs: string; outcomes: string }[];
}

// ---------------------------------------------------------------- supplier search

export interface SupplierResult {
  id: string;
  name: string;
  isDemo: boolean;
  verified: boolean;
  region: { code: string; name: string | null } | null;
  industry: { code: string; name: string | null } | null;
  countryCode: string;
  town: string | null;
  description: string | null;
  products: string | null;
  categories: string | null;
  certifications: string | null;
  regionsServed: string | null;
  yearEstablished: number | null;
  yearsTrading: number | null;
  sizeBand: 'micro' | 'small' | 'medium' | 'large' | null;
  bbbeeLevel: string | null;
  edif: { band: number; name: string | null; independent: boolean } | null;
  shortlisted: boolean;
  shortlistNote: string | null;
  request: 'requested' | 'approved' | 'declined' | 'withdrawn' | null;
}

export interface AccessRequest {
  id: string;
  requesterId: string;
  requesterName: string | null;
  businessId: string;
  businessName: string | null;
  tiers: ('shared' | 'confidential')[];
  purpose: string;
  durationDays: number;
  status: 'requested' | 'approved' | 'declined' | 'withdrawn';
  responseNote: string;
  createdAt: string;
  decidedAt: string | null;
  accessEndsAt: string | null;
  accessWithdrawnAt: string | null;
}

// ---------------------------------------------------------------- research and media

export interface ContentCard {
  kind: string; seriesKey: string | null; seriesName: string | null; title: string; slug: string; summary: string;
  topics: string[]; sectors: string[]; tags: string[]; authorName: string; sponsorName: string | null; hasMedia: boolean; hasFile: boolean; publishedAt: string;
}
export interface ContentPage {
  area: 'research' | 'media'; kind: string; seriesKey: string | null; seriesName: string | null; title: string; slug: string; summary: string; body: string; transcript: string;
  mediaUrl: string | null; topics: string[]; tags: string[]; sectors: string[]; authorName: string; sponsorName: string | null; seoDescription: string;
  publishedAt: string; updatedAt: string; file: { fileName: string; sizeBytes: number } | null; corrections: { note: string; createdAt: string }[];
}
export interface ContentItem extends Omit<ContentPage, 'file'> {
  id: string; status: 'draft' | 'in_review' | 'scheduled' | 'published' | 'archived'; publishAt: string | null; guestConsent: 'not_needed' | 'received' | 'not_received';
  reviewNote: string; createdAt: string; createdBy: string | null; submittedBy: string | null; submittedById: string | null; approvedBy: string | null;
  file: { fileName: string; sizeBytes: number; scanStatus: string; uploadedAt: string } | null;
}
export interface ContentReference {
  series: { key: string; name: string; description: string; formats: string[] }[];
  topics: { key: string; name: string }[];
  researchKinds: string[];
  mediaKinds: string[];
}

// ---------------------------------------------------------------- partners, engagements and funding

export interface DirectoryEntry {
  id: string; name: string; type: 'partner' | 'funder'; regionCode: string | null; isDemo: boolean;
  partner: { kinds: string[]; services: string[]; regions: string[]; specialisations: string; description: string; fees: string; accepting: boolean; reviews: number; rating: number | null } | null;
  funder: { fundingTypes: string[]; minAmount: number | null; maxAmount: number | null; sectors: string[]; regions: string[]; description: string; readinessGuidance: string } | null;
}

export interface Engagement {
  id: string; partnerId: string; partnerName: string; businessId: string; businessName: string; businessIsDemo: boolean;
  origin: 'business_request' | 'ega_referral'; referredBy: string | null; services: string[]; message: string;
  status: 'proposed' | 'requested' | 'active' | 'declined' | 'completed' | 'cancelled'; shareTiers: string[]; response: string; closedReason: string;
  createdAt: string; acceptedAt: string | null; closedAt: string | null; sessions: number; hours: number; lastSession: string | null;
}

export interface EngagementDetail extends Omit<Engagement, 'sessions'> {
  yourSide: 'business' | 'partner' | 'ega' | 'other';
  sessions: { id: string; interventionKey: string; interventionName: string; sessionType: string; deliveredOn: string; hours: number; description: string; planItemId: string | null; recordedBy: string | null }[];
  reports: { id: string; periodLabel: string; progress: string; nextSteps: string; concerns: string; createdAt: string; writtenBy: string | null }[];
  review: { rating: number; comment: string; partnerResponse: string; createdAt: string } | null;
  planActions: { id: string; action: string; gap: string; status: string; targetDate: string | null; progressNote: string }[];
  can: { acceptReferral: boolean; respond: boolean; record: boolean; close: boolean; withdraw: boolean; review: boolean; respondToReview: boolean; viewPassport: boolean };
}

export interface PipelineApplication {
  applicationId: string; business: { id: string; name: string; isDemo: boolean }; status: string; stage: string; submittedAt: string | null; decidedAt: string | null;
  referred: boolean; requested: number | null; approved: number | null; decidedOn: string | null; conditions: string | null; paid: number; tranches: number; lastPaid: string | null;
}
export interface PipelineSummary {
  referred: number; applied: number; underAssessment: number; approved: number; approvedAmount: number; disbursed: number; disbursedAmount: number; declined: number; withdrawn: number; requestedAmount: number;
}
