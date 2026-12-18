'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { ActionState } from '@/lib/action-state';

function fail(err: unknown): ActionState {
  if (err instanceof ApiError) {
    const details = Array.isArray(err.details) ? (err.details as { message: string }[]) : [];
    return { error: details.length ? `${err.message} ${details.map((d) => d.message).join(' ')}` : err.message };
  }
  throw err;
}
const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};
const all = (fd: FormData, k: string) => fd.getAll(k).filter((v): v is string => typeof v === 'string' && v !== '');
const csv = (fd: FormData, k: string) => (text(fd, k) ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 40);
const money = (fd: FormData, k: string) => {
  const v = text(fd, k);
  if (v === undefined) return null;
  const n = Number(v.replace(/[\s,R]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const refresh = (orgId: string) => revalidatePath(`/app/w/${orgId}`, 'layout');

async function run(orgId: string, fn: () => Promise<unknown>, ok: string): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok };
}

export async function savePartnerProfile(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api('/v1/partner-profile', {
    method: 'PUT', orgId,
    body: { kinds: all(fd, 'kinds'), services: all(fd, 'services'), regions: all(fd, 'regions'), specialisations: text(fd, 'specialisations') ?? '',
      description: text(fd, 'description') ?? '', fees: text(fd, 'fees') ?? '', accepting: fd.get('accepting') === 'on' },
  }), 'Saved. Businesses see this in the support directory once EGA has verified your organisation.');
}

export async function saveFunderProfile(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const min = money(fd, 'minAmount');
  const max = money(fd, 'maxAmount');
  if (Number.isNaN(min) || Number.isNaN(max)) return { error: 'Enter amounts as numbers.' };
  return run(orgId, () => api('/v1/funder-profile', {
    method: 'PUT', orgId,
    body: { fundingTypes: all(fd, 'fundingTypes'), minAmount: min, maxAmount: max, sectors: csv(fd, 'sectors'), regions: all(fd, 'regions'),
      description: text(fd, 'description') ?? '', readinessGuidance: text(fd, 'readinessGuidance') ?? '' },
  }), 'Saved. Businesses see this in the support directory once EGA has verified your organisation.');
}

export async function requestSupport(orgId: string, partnerId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  if (fd.get('consent') !== 'on') return { error: 'Tick the box to agree to share your Business Passport with this partner if they accept.' };
  let id: string;
  try {
    id = (await api<{ id: string }>('/v1/engagements', {
      method: 'POST', orgId,
      body: { partnerOrganisationId: partnerId, services: all(fd, 'services'), message: text(fd, 'message'), shareConfidential: fd.get('confidential') === 'on', consent: true },
    })).id;
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  redirect(`/app/w/${orgId}/engagements/${id}`);
}

export async function referBusiness(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api('/v1/engagements/referrals', {
    method: 'POST', orgId, body: { smmeOrganisationId: text(fd, 'smmeId'), partnerOrganisationId: text(fd, 'partnerId'), services: all(fd, 'services'), message: text(fd, 'message') },
  }), 'Referral sent. The business decides; the partner is told only if the business accepts.');
}

export async function answerReferral(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const decision = text(fd, 'decision') === 'accept' ? 'accept' : 'decline';
  if (decision === 'accept' && fd.get('consent') !== 'on') return { error: 'Tick the box to agree to share your Business Passport with this partner if they accept.' };
  return run(orgId, () => api(`/v1/engagements/${id}/referral-answer`, { method: 'POST', orgId, body: { decision, consent: decision === 'accept', shareConfidential: fd.get('confidential') === 'on' } }),
    decision === 'accept' ? 'Sent to the partner. You will be told when they answer.' : 'Declined. Nothing was shared.');
}

export async function respondEngagement(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const decision = text(fd, 'decision') === 'accept' ? 'accept' : 'decline';
  return run(orgId, () => api(`/v1/engagements/${id}/response`, { method: 'POST', orgId, body: { decision, response: text(fd, 'response') ?? '' } }),
    decision === 'accept' ? 'Accepted. You can now see what the business agreed to share, for this engagement only.' : 'Declined. The business has been told.');
}

export async function closeEngagement(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagements/${id}/close`, { method: 'POST', orgId, body: { outcome: text(fd, 'outcome') === 'cancelled' ? 'cancelled' : 'completed', reason: text(fd, 'reason') } }),
    'Saved. Sharing for this engagement has ended.');
}

export async function addSession(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagements/${id}/sessions`, {
    method: 'POST', orgId,
    body: { interventionKey: text(fd, 'interventionKey'), sessionType: text(fd, 'sessionType'), deliveredOn: text(fd, 'deliveredOn'), hours: Number(text(fd, 'hours') ?? 0),
      description: text(fd, 'description'), planItemId: text(fd, 'planItemId') ?? null },
  }), 'Saved. The business can see it.');
}

export async function deleteSession(orgId: string, sessionId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagement-sessions/${sessionId}`, { method: 'DELETE', orgId }), 'Removed.');
}

export async function addReport(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagements/${id}/reports`, {
    method: 'POST', orgId, body: { periodLabel: text(fd, 'periodLabel'), progress: text(fd, 'progress'), nextSteps: text(fd, 'nextSteps') ?? '', concerns: text(fd, 'concerns') ?? '' },
  }), 'Report shared with the business.');
}

export async function reviewEngagement(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagements/${id}/review`, { method: 'POST', orgId, body: { rating: Number(text(fd, 'rating')), comment: text(fd, 'comment') ?? '' } }), 'Thank you for your review.');
}

export async function respondToReview(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/engagements/${id}/review/response`, { method: 'POST', orgId, body: { response: text(fd, 'response') } }), 'Response saved.');
}

export async function recordApproval(orgId: string, applicationId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const amount = money(fd, 'approvedAmount');
  if (amount === null || Number.isNaN(amount)) return { error: 'Enter the approved amount as a number.' };
  return run(orgId, () => api(`/v1/funding/applications/${applicationId}/decision`, {
    method: 'PUT', orgId, body: { approvedAmount: amount, decidedOn: text(fd, 'decidedOn'), conditions: text(fd, 'conditions') ?? '' },
  }), 'Approval recorded.');
}

export async function recordPayment(orgId: string, applicationId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const amount = money(fd, 'amount');
  if (amount === null || Number.isNaN(amount)) return { error: 'Enter the amount paid as a number.' };
  return run(orgId, () => api(`/v1/funding/applications/${applicationId}/disbursements`, {
    method: 'POST', orgId, body: { amount, paidOn: text(fd, 'paidOn'), reference: text(fd, 'reference') ?? '' },
  }), 'Payment recorded. The business has been told.');
}

export async function suggestFunding(orgId: string, smmeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api('/v1/funding/referrals', { method: 'POST', orgId, body: { opportunityId: text(fd, 'opportunityId'), smmeOrganisationId: smmeId, note: text(fd, 'note') ?? '' } }),
    'Suggestion sent. The business decides whether to apply.');
}
