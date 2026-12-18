import type { OrgType, Tier } from './types';

const tz = 'Africa/Johannesburg';

export function formatDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }).format(new Date(iso));
}

export function formatDateTime(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso));
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const ORG_TYPE_LABEL: Record<OrgType, string> = {
  smme: 'SMME',
  corporate: 'Corporate',
  partner: 'Development partner',
  funder: 'Funder',
  ega: 'EGA',
};

export const TIER_LABEL: Record<Tier, string> = {
  public: 'Public',
  platform: 'Platform members',
  shared: 'Shared on request',
  confidential: 'Confidential',
};

export const TIER_HELP: Record<Tier, string> = {
  public: 'Anyone you are shown to: supplier search, and every organisation you share with.',
  platform: 'Verified corporates, partners and funders, if you are listed in supplier search; and organisations you share with.',
  shared: 'Only organisations you choose to share with.',
  confidential: 'Only organisations you approve for confidential information.',
};

export const EVIDENCE_LABEL = { self_declared: 'Self-declared', documentary: 'Documentary', verified: 'Verified by EGA' } as const;

export const VERIFICATION: Record<string, { label: string; tone: string }> = {
  unverified: { label: 'Not verified', tone: 'badge' },
  pending: { label: 'With EGA for verification', tone: 'badge badge-yellow' },
  verified: { label: 'Verified', tone: 'badge badge-green' },
  rejected: { label: 'Not verified: see reason', tone: 'badge badge-red' },
};

/** Plain-language descriptions of audit actions. */
export const ACTION_LABEL: Record<string, string> = {
  'organisation.registered': 'Organisation registered',
  'organisation.updated': 'Organisation profile changed',
  'verification.requested': 'Verification requested',
  'verification.verified': 'Verified by EGA',
  'verification.rejected': 'Verification declined by EGA',
  'verification.info_requested': 'EGA asked for more information',
  'member.invited': 'Person invited',
  'member.joined': 'Person joined',
  'member.role_changed': 'Role changed',
  'member.removed': 'Person removed',
  'consent.granted': 'Access granted',
  'consent.withdrawn': 'Access withdrawn',
  'passport.updated': 'Business Passport updated',
  'passport.viewed': 'Viewed a shared Business Passport',
  'document.uploaded': 'Document uploaded',
  'document.updated': 'Document details changed',
  'document.deleted': 'Document removed',
  'document.downloaded': 'Document downloaded',
  'document.rejected_malware': 'Upload blocked by virus scan',
  'platform.bootstrapped': 'Platform set up',
};

export function displayValue(type: string, value: unknown, options?: { value: string; label: string }[] | null) {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'select') return options?.find((o) => o.value === value)?.label ?? String(value);
  if (type === 'percent') return `${value}%`;
  if (type === 'date') return formatDate(String(value));
  return String(value);
}

export const KIND_LABEL: Record<string, string> = {
  programme: 'Programme',
  procurement: 'Procurement',
  funding: 'Funding',
  support: 'Business support',
};

export const APPLICATION_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'badge' },
  submitted: { label: 'Submitted', tone: 'badge badge-yellow' },
  under_review: { label: 'Under review', tone: 'badge badge-yellow' },
  shortlisted: { label: 'Shortlisted', tone: 'badge badge-green' },
  successful: { label: 'Successful', tone: 'badge badge-green' },
  unsuccessful: { label: 'Not successful', tone: 'badge badge-red' },
  withdrawn: { label: 'Withdrawn', tone: 'badge' },
};

export const OPPORTUNITY_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'badge' },
  published: { label: 'Open', tone: 'badge badge-green' },
  closed: { label: 'Closed', tone: 'badge badge-yellow' },
  cancelled: { label: 'Cancelled', tone: 'badge badge-red' },
};

/** "Closes in 18 days", "Closes today", "Closed". */
export function closingLabel(iso: string, now = new Date()) {
  const ms = new Date(iso).getTime() - now.getTime();
  if (ms <= 0) return 'Closed';
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return 'Closes today';
  if (days === 1) return 'Closes tomorrow';
  return `Closes in ${days} days`;
}

Object.assign(ACTION_LABEL, {
  'opportunity.created': 'Opportunity created',
  'opportunity.updated': 'Opportunity changed',
  'opportunity.published': 'Opportunity published',
  'opportunity.closed': 'Opportunity closed',
  'opportunity.cancelled': 'Opportunity cancelled',
  'application.started': 'Application started',
  'application.submitted': 'Application submitted',
  'application.withdrawn': 'Application withdrawn',
  'application.under_review': 'Application under review',
  'application.shortlisted': 'Application shortlisted',
  'application.successful': 'Application successful',
  'application.unsuccessful': 'Application not successful',
});

export const EVIDENCE_QUALITY: Record<string, string> = {
  self_reported: 'Self-reported',
  documented: 'Documented',
  independently_verified: 'Independently verified',
  estimated: 'Estimated',
};
export const CONFIDENCE: Record<string, { label: string; tone: string }> = {
  high: { label: 'High confidence', tone: 'badge badge-green' },
  medium: { label: 'Medium confidence', tone: 'badge' },
  low: { label: 'Low confidence', tone: 'badge badge-yellow' },
};
export const ASSESSMENT_STATUS: Record<string, { label: string; tone: string }> = {
  in_progress: { label: 'In progress', tone: 'badge badge-yellow' },
  requested: { label: 'Waiting for an assessor', tone: 'badge badge-yellow' },
  assigned: { label: 'With the assessor', tone: 'badge badge-yellow' },
  completed: { label: 'Completed', tone: 'badge badge-green' },
  cancelled: { label: 'Cancelled', tone: 'badge' },
};
export const FRAMEWORK_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'badge' },
  in_review: { label: 'Waiting for sign-off', tone: 'badge badge-yellow' },
  published: { label: 'Published', tone: 'badge badge-green' },
  retired: { label: 'Retired', tone: 'badge' },
};
export const PLAN_STATUS: Record<string, { label: string; tone: string }> = {
  proposed: { label: 'Suggested', tone: 'badge badge-yellow' },
  not_started: { label: 'Not started', tone: 'badge' },
  in_progress: { label: 'In progress', tone: 'badge badge-yellow' },
  done: { label: 'Done', tone: 'badge badge-green' },
  dropped: { label: 'Dropped', tone: 'badge' },
};
export const ROUND_LABEL: Record<string, string> = { baseline: 'Baseline', progress: 'Progress', completion: 'Completion', follow_up: 'Follow-up' };

Object.assign(ACTION_LABEL, {
  'edif.self_assessment_started': 'Self-assessment started',
  'edif.independent_assessment_started': 'Independent assessment requested',
  'edif.assessment_assigned': 'Assessor assigned',
  'edif.assessment_completed': 'Assessment completed',
  'edif.assessment_cancelled': 'Assessment cancelled',
  'edif.correction_requested': 'Correction requested',
  'edif.correction_corrected': 'Correction made',
  'edif.correction_declined': 'Correction declined',
  'edif.plan_created': 'Development plan created',
  'edif.plan_item_status': 'Development plan action updated',
  'edif.version_created': 'EDIF version created',
  'edif.version_submitted': 'EDIF version submitted for sign-off',
  'edif.version_returned': 'EDIF version sent back',
  'edif.version_published': 'EDIF version published',
  'edif.indicator_added': 'EDIF question added',
  'edif.indicator_updated': 'EDIF question changed',
  'edif.indicator_removed': 'EDIF question removed',
  'edif.framework_updated': 'EDIF version settings changed',
});
