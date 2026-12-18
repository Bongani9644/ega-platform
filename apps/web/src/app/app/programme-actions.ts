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
const num = (fd: FormData, k: string) => {
  const v = text(fd, k);
  if (v === undefined) return undefined;
  const n = Number(v.replace(/[\s,]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const all = (fd: FormData, k: string) => fd.getAll(k).filter((v): v is string => typeof v === 'string' && v !== '');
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

// ---------------------------------------------------------------- programme builder

function programmeBody(fd: FormData) {
  const places = num(fd, 'places');
  return {
    title: text(fd, 'title'),
    category: text(fd, 'category'),
    objectives: text(fd, 'objectives') ?? '',
    startsOn: text(fd, 'startsOn') ?? null,
    endsOn: text(fd, 'endsOn') ?? null,
    places: places === undefined ? null : places,
    supportValue: text(fd, 'supportValue') ?? '',
    interventionKeys: all(fd, 'interventionKeys'),
    indicatorKeys: all(fd, 'indicatorKeys'),
    reportingFrequency: text(fd, 'reportingFrequency'),
    edifRounds: all(fd, 'edifRounds'),
    opportunityId: text(fd, 'opportunityId') ?? null,
  };
}

export async function createProgramme(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>('/v1/programmes', { method: 'POST', orgId, body: programmeBody(fd) })).id;
  } catch (err) {
    return fail(err);
  }
  let notice = '';
  if (fd.get('intent') === 'start') {
    // The programme is saved either way; if it cannot start yet, say why on its page.
    try {
      await api(`/v1/programmes/${id}`, { method: 'PATCH', orgId, body: { status: 'active' } });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      notice = `?notice=${encodeURIComponent(`Saved as a draft. ${err.message}`)}`;
    }
  }
  refresh(orgId);
  redirect(`/app/w/${orgId}/programmes/${id}${notice}`);
}

export async function updateProgramme(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programmes/${id}`, { method: 'PATCH', orgId, body: programmeBody(fd) }), 'Saved.');
}

export async function setProgrammeStatus(orgId: string, id: string, status: 'active' | 'completed' | 'cancelled', _: ActionState, __: FormData): Promise<ActionState> {
  const done = { active: 'The programme is running. You can now enrol businesses.', completed: 'The programme is completed. Active participants were marked as completed.', cancelled: 'The programme was cancelled.' }[status];
  return run(orgId, () => api(`/v1/programmes/${id}`, { method: 'PATCH', orgId, body: { status } }), done);
}

export async function requestEdifRound(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const r = await api<{ notified: number }>(`/v1/programmes/${id}/edif-rounds`, { method: 'POST', orgId, body: { round: text(fd, 'round') } });
    refresh(orgId);
    return { ok: r.notified === 1 ? 'One business was asked to complete the assessment.' : `${r.notified} businesses were asked to complete the assessment.` };
  } catch (err) {
    return fail(err);
  }
}

// ---------------------------------------------------------------- participants and partners

export async function enrolParticipant(orgId: string, id: string, applicationId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programmes/${id}/participants`, { method: 'POST', orgId, body: { applicationId } }), 'Enrolled. The business has been told.');
}

export async function updateParticipant(orgId: string, participantId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-participants/${participantId}`, { method: 'PATCH', orgId, body: { status: text(fd, 'status'), reason: text(fd, 'reason') } }), 'Saved.');
}

export async function assignPartner(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programmes/${id}/assignments`, {
    method: 'POST', orgId, body: { beneficiaryId: text(fd, 'beneficiaryId'), partnerOrganisationId: text(fd, 'partnerId'), role: text(fd, 'role') ?? 'Advisor' },
  }), 'Partner assigned. They can now see this business on the programme.');
}

export async function removeAssignment(orgId: string, assignmentId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-assignments/${assignmentId}`, { method: 'DELETE', orgId }), 'Partner removed.');
}

// ---------------------------------------------------------------- milestones

export async function addMilestone(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programmes/${id}/milestones`, {
    method: 'POST', orgId, body: { title: text(fd, 'title'), description: text(fd, 'description') ?? '', dueOn: text(fd, 'dueOn') ?? null, position: num(fd, 'position') ?? 0 },
  }), 'Milestone added.');
}

export async function updateMilestone(orgId: string, milestoneId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-milestones/${milestoneId}`, {
    method: 'PATCH', orgId, body: { title: text(fd, 'title'), description: text(fd, 'description') ?? '', dueOn: text(fd, 'dueOn') ?? null },
  }), 'Saved.');
}

export async function deleteMilestone(orgId: string, milestoneId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-milestones/${milestoneId}`, { method: 'DELETE', orgId }), 'Milestone removed.');
}

export async function setMilestoneProgress(orgId: string, milestoneId: string, participantId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-milestones/${milestoneId}/progress/${participantId}`, {
    method: 'PUT', orgId, body: { status: text(fd, 'status'), note: text(fd, 'note') ?? '' },
  }), 'Saved.');
}

// ---------------------------------------------------------------- delivery, figures and results

export async function addDelivery(orgId: string, participantId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-participants/${participantId}/deliveries`, {
    method: 'POST', orgId, body: { interventionKey: text(fd, 'interventionKey'), deliveredOn: text(fd, 'deliveredOn'), hours: num(fd, 'hours') ?? 0, description: text(fd, 'description') },
  }), 'Support recorded.');
}

export async function deleteDelivery(orgId: string, deliveryId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-deliveries/${deliveryId}`, { method: 'DELETE', orgId }), 'Removed.');
}

export async function reportIndicator(orgId: string, participantId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const value = num(fd, 'value');
  if (value === undefined || Number.isNaN(value)) return { error: 'Enter the figure as a number.' };
  return run(orgId, () => api(`/v1/programme-participants/${participantId}/indicators`, {
    method: 'PUT', orgId,
    body: { indicatorKey: text(fd, 'indicatorKey'), period: text(fd, 'period'), value, evidenceQuality: text(fd, 'evidenceQuality') ?? 'self_reported', documentId: text(fd, 'documentId') ?? null, note: text(fd, 'note') ?? '' },
  }), 'Figure saved.');
}

export async function verifyIndicator(orgId: string, reportId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-indicator-reports/${reportId}/verify`, { method: 'POST', orgId, body: { documentId: text(fd, 'documentId') } }), 'Marked as independently verified.');
}

export async function addResult(orgId: string, participantId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const amount = num(fd, 'amount');
  if (Number.isNaN(amount)) return { error: 'Enter the amount as a number.' };
  return run(orgId, () => api(`/v1/programme-participants/${participantId}/results`, {
    method: 'POST', orgId,
    body: {
      kind: text(fd, 'kind'), amount: amount ?? null, occurredOn: text(fd, 'occurredOn'), description: text(fd, 'description'),
      counterparty: text(fd, 'counterparty') ?? '', evidenceQuality: text(fd, 'evidenceQuality') ?? 'self_reported', documentId: text(fd, 'documentId') ?? null,
    },
  }), 'Result recorded.');
}

export async function deleteResult(orgId: string, resultId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-results/${resultId}`, { method: 'DELETE', orgId }), 'Removed.');
}

// ---------------------------------------------------------------- EGA effectiveness reviews (EGA-EDIF section 8)

export async function startReview(orgId: string, programmeId: string, _: ActionState, __: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>(`/v1/programmes/${programmeId}/reviews`, { method: 'POST', orgId })).id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}/programmes/${programmeId}/reviews/${id}`);
}

export async function scoreReview(orgId: string, reviewId: string, key: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const score = num(fd, 'score');
  if (!score) return { error: 'Choose a score from 1 to 5.' };
  return run(orgId, () => api(`/v1/programme-reviews/${reviewId}/scores/${key}`, {
    method: 'PUT', orgId,
    body: { score, design: text(fd, 'design') ?? '', implementation: text(fd, 'implementation') ?? '', experience: text(fd, 'experience') ?? '', outputs: text(fd, 'outputs') ?? '', outcomes: text(fd, 'outcomes') ?? '' },
  }), 'Saved.');
}

export async function completeReview(orgId: string, reviewId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/programme-reviews/${reviewId}/complete`, { method: 'POST', orgId, body: { summary: text(fd, 'summary'), limitations: text(fd, 'limitations') } }), 'Review completed. The programme owner has been told.');
}
