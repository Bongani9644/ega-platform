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
