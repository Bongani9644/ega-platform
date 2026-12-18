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

export const PROGRAMME_CATEGORY: Record<string, string> = {
  supplier_development: 'Supplier development',
  enterprise_development: 'Enterprise development',
  incubation: 'Incubation',
  acceleration: 'Acceleration',
  funding: 'Funding programme',
};
export const PROGRAMME_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'badge' },
  active: { label: 'Running', tone: 'badge badge-green' },
  completed: { label: 'Completed', tone: 'badge' },
  cancelled: { label: 'Cancelled', tone: 'badge badge-red' },
};
export const PARTICIPANT_STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'badge badge-green' },
  completed: { label: 'Completed', tone: 'badge' },
  exited: { label: 'Left the programme', tone: 'badge badge-yellow' },
};
export const MILESTONE_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Not yet', tone: 'badge' },
  done: { label: 'Achieved', tone: 'badge badge-green' },
  missed: { label: 'Missed', tone: 'badge badge-red' },
  not_applicable: { label: 'Does not apply', tone: 'badge' },
};
export const FREQUENCY_LABEL: Record<string, string> = { monthly: 'Monthly', quarterly: 'Quarterly', biannual: 'Twice a year', annual: 'Yearly' };
export const RESULT_KIND: Record<string, string> = {
  funding_applied: 'Funding applied for',
  funding_approved: 'Funding approved',
  funding_disbursed: 'Funding paid out',
  contract_opportunity: 'Contract opportunity shared',
  contract_awarded: 'Contract awarded',
  certification_obtained: 'Certification obtained',
};

export function periodLabel(p: string) {
  if (p === 'baseline') return 'Baseline';
  const m = /^(\d{4})-(Q[1-4]|H[12]|M(\d{2})|FY)$/.exec(p);
  if (!m) return p;
  if (m[2] === 'FY') return `${m[1]} full year`;
  if (m[2].startsWith('Q')) return `${m[2]} ${m[1]}`;
  if (m[2].startsWith('H')) return `${m[2] === 'H1' ? 'First' : 'Second'} half ${m[1]}`;
  return new Date(Number(m[1]), Number(m[3]) - 1, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
}

export function formatValue(unit: string, v: number | null | undefined) {
  if (v === null || v === undefined) return '—';
  if (unit === 'money') return `R ${Math.round(v).toLocaleString('en-ZA')}`;
  return Math.round(v * 100) / 100 === Math.round(v) ? Math.round(v).toLocaleString('en-ZA') : v.toLocaleString('en-ZA');
}

Object.assign(ACTION_LABEL, {
  'programme.created': 'Programme created',
  'programme.updated': 'Programme changed',
  'programme.active': 'Programme started',
  'programme.completed': 'Programme completed',
  'programme.cancelled': 'Programme cancelled',
  'programme.participant_enrolled': 'Business enrolled on a programme',
  'programme.participant_completed': 'Participant completed the programme',
  'programme.participant_exited': 'Participant left the programme',
  'programme.participant_active': 'Participant returned to active',
  'programme.partner_assigned': 'Partner assigned to a participant',
  'programme.partner_removed': 'Partner removed from a participant',
  'programme.support_recorded': 'Support recorded',
  'programme.support_removed': 'Support record removed',
  'programme.indicator_reported': 'Figure reported',
  'programme.indicator_verified': 'Figure verified',
  'programme.result_recorded': 'Result recorded',
  'programme.result_removed': 'Result removed',
  'programme.edif_round_requested': 'EDIF round requested',
  'programme.review_started': 'Programme review started',
  'programme.review_completed': 'Programme review completed',
});

export const SIZE_LABEL: Record<string, string> = { micro: 'Micro (under 10 people)', small: 'Small (10 to 50)', medium: 'Medium (51 to 250)', large: 'Large (over 250)' };
export const REQUEST_STATUS: Record<string, { label: string; tone: string }> = {
  requested: { label: 'Waiting for the business', tone: 'badge badge-yellow' },
  approved: { label: 'Approved', tone: 'badge badge-green' },
  declined: { label: 'Declined', tone: 'badge' },
  withdrawn: { label: 'Withdrawn', tone: 'badge' },
};

Object.assign(ACTION_LABEL, {
  'access.requested': 'Asked a business to share more',
  'access.request_withdrawn': 'Request to share more withdrawn',
  'access.request_approved': 'Request to share more approved',
  'access.request_declined': 'Request to share more declined',
});

export const CONTENT_KIND: Record<string, string> = {
  report: 'Report', insight: 'Insight', policy_commentary: 'Policy commentary',
  article: 'Article', interview: 'Interview', podcast: 'Podcast episode', video: 'Video', news: 'News',
  case_study: 'Case study', success_story: 'Success story', announcement: 'Industry announcement',
};
export const CONTENT_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'badge' },
  in_review: { label: 'In review', tone: 'badge badge-yellow' },
  scheduled: { label: 'Scheduled', tone: 'badge' },
  published: { label: 'Published', tone: 'badge badge-green' },
  archived: { label: 'Archived', tone: 'badge' },
};
export function sponsorLine(sponsor: string | null) {
  return sponsor ? `Sponsored by ${sponsor}. The sponsor had no editorial control.` : 'Not sponsored.';
}

Object.assign(ACTION_LABEL, {
  'content.created': 'Content created', 'content.updated': 'Content edited', 'content.corrected': 'Published content corrected',
  'content.submitted': 'Content sent for review', 'content.returned': 'Content returned to the author', 'content.scheduled': 'Content scheduled',
  'content.published': 'Content published', 'content.archived': 'Content taken off the website', 'content.restored': 'Content put back on the website',
  'content.deleted': 'Draft deleted', 'content.file_uploaded': 'Publication file uploaded',
});

export const PARTNER_KIND: Record<string, string> = {
  incubator: 'Incubator', accelerator: 'Accelerator', business_adviser: 'Business adviser', training_provider: 'Training provider', mentor: 'Mentor',
  professional_services: 'Professional services', industry_association: 'Industry association', technology_partner: 'Technology implementation partner',
};
export const FUNDING_TYPE: Record<string, string> = {
  grant: 'Grants', loan: 'Loans', working_capital: 'Working capital', development_finance: 'Development finance', equity: 'Equity investment',
  angel: 'Angel investment', venture_capital: 'Venture capital', industry_specific: 'Industry-specific funding', government: 'Government funding',
};
export const ENGAGEMENT_STATUS: Record<string, { label: string; tone: string }> = {
  proposed: { label: 'Suggested by EGA', tone: 'badge badge-yellow' },
  requested: { label: 'Waiting for the partner', tone: 'badge badge-yellow' },
  active: { label: 'Active', tone: 'badge badge-green' },
  declined: { label: 'Declined', tone: 'badge' },
  completed: { label: 'Completed', tone: 'badge' },
  cancelled: { label: 'Ended', tone: 'badge' },
};
export const SESSION_TYPE: Record<string, string> = { advisory: 'Advisory session', training: 'Training', mentoring: 'Mentoring', implementation: 'Implementation work', other: 'Other' };
export const FUNDING_STAGE: Record<string, { label: string; tone: string }> = {
  applied: { label: 'Applied', tone: 'badge' },
  under_assessment: { label: 'Under assessment', tone: 'badge badge-yellow' },
  approved_amount_missing: { label: 'Successful, amount not recorded', tone: 'badge badge-yellow' },
  approved: { label: 'Approved, not yet paid', tone: 'badge badge-green' },
  disbursed: { label: 'Fully paid out', tone: 'badge badge-green' },
  declined: { label: 'Declined', tone: 'badge' },
  withdrawn: { label: 'Withdrawn', tone: 'badge' },
};

Object.assign(ACTION_LABEL, {
  'partner.profile_updated': 'Service profile updated', 'funder.profile_updated': 'Funding profile updated',
  'engagement.requested': 'Support requested', 'engagement.referred': 'Business referred to a partner', 'engagement.referral_accepted': 'Referral accepted',
  'engagement.referral_declined': 'Referral declined', 'engagement.accepted': 'Engagement accepted', 'engagement.declined': 'Engagement declined',
  'engagement.completed': 'Engagement completed', 'engagement.cancelled': 'Engagement ended', 'engagement.session_recorded': 'Support session recorded',
  'engagement.session_removed': 'Support session removed', 'engagement.report_written': 'Progress report written', 'engagement.reviewed': 'Engagement reviewed',
  'funding.approval_recorded': 'Funding approval recorded', 'funding.disbursement_recorded': 'Funding payment recorded', 'funding.referred': 'Funding opportunity suggested',
});

Object.assign(ACTION_LABEL, {
  'privacy.exported': 'Organisation data downloaded', 'privacy.exported_personal': 'Personal data downloaded', 'privacy.requested': 'Privacy request sent',
  'privacy.request_in_progress': 'Privacy request being handled', 'privacy.request_completed': 'Privacy request completed', 'privacy.request_declined': 'Privacy request declined',
  'privacy.erased': 'Data erased on request',
});
