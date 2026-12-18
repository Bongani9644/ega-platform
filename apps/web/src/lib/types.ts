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
