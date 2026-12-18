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
const refresh = (orgId: string) => revalidatePath(`/app/w/${orgId}`, 'layout');

// ---------------------------------------------------------------- framework editor (EGA)

export async function createVersion(orgId: string, fromId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>(`/v1/edif/frameworks/${fromId}/versions`, { method: 'POST', orgId, body: { version: text(fd, 'version') } })).id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}/edif-framework?id=${id}`);
}

export async function updateFramework(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/frameworks/${id}`, {
      method: 'PATCH', orgId,
      body: { title: text(fd, 'title'), version: text(fd, 'version'), description: text(fd, 'description'), disclaimer: text(fd, 'disclaimer'), gapThreshold: text(fd, 'gapThreshold') ? Number(text(fd, 'gapThreshold')) : undefined },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function updateLevel(orgId: string, id: string, level: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/frameworks/${id}/levels/${level}`, { method: 'PATCH', orgId, body: { name: text(fd, 'name'), description: text(fd, 'description') } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function updateDimension(orgId: string, dimensionId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/dimensions/${dimensionId}`, { method: 'PATCH', orgId, body: { name: text(fd, 'name'), focus: text(fd, 'focus') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

function indicatorBody(fd: FormData) {
  const from = text(fd, 'evidenceFromLevel');
  return {
    code: text(fd, 'code'),
    question: text(fd, 'question'),
    help: text(fd, 'help') ?? '',
    options: [1, 2, 3, 4, 5].map((l) => text(fd, `option${l}`) ?? ''),
    evidenceGuidance: text(fd, 'evidenceGuidance') ?? '',
    evidenceFromLevel: from ? Number(from) : null,
    suggestedIntervention: text(fd, 'suggestedIntervention') ?? null,
  };
}

export async function saveIndicator(orgId: string, dimensionId: string, indicatorId: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    if (indicatorId) await api(`/v1/edif/indicators/${indicatorId}`, { method: 'PATCH', orgId, body: indicatorBody(fd) });
    else await api(`/v1/edif/dimensions/${dimensionId}/indicators`, { method: 'POST', orgId, body: indicatorBody(fd) });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: indicatorId ? 'Question saved.' : 'Question added.' };
}

export async function deleteIndicator(orgId: string, indicatorId: string): Promise<ActionState> {
  try {
    await api(`/v1/edif/indicators/${indicatorId}`, { method: 'DELETE', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Question removed.' };
}

export async function frameworkStep(orgId: string, id: string, step: 'submit' | 'return' | 'publish', _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/frameworks/${id}/${step}`, { method: 'POST', orgId, body: step === 'submit' ? {} : { note: text(fd, 'note') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: step === 'submit' ? 'Submitted for sign-off. The version is locked while it is reviewed.' : step === 'return' ? 'Sent back to draft with your comments.' : 'Published. New assessments use this version.' };
}

// ---------------------------------------------------------------- assessments

export async function startAssessment(orgId: string, kind: 'self' | 'independent', _: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>('/v1/edif/assessments', { method: 'POST', orgId, body: { kind, round: text(fd, 'round') ?? 'baseline', consent: fd.get('consent') === 'on' } })).id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}/assessment/${id}`);
}

/** Saves every answered question in one dimension (the business or the assessor). */
export async function saveAnswers(orgId: string, assessmentId: string, indicatorIds: string[], next: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  let saved = 0;
  try {
    for (const id of indicatorIds) {
      const level = text(fd, `level:${id}`);
      if (!level) continue;
      await api(`/v1/edif/assessments/${assessmentId}/responses/${id}`, {
        method: 'PUT', orgId,
        body: { level: Number(level), note: text(fd, `note:${id}`) ?? '', documentIds: fd.getAll(`docs:${id}`).map(String).filter(Boolean), evidenceQuality: text(fd, `quality:${id}`) },
      });
      saved++;
    }
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  if (next && fd.get('intent') === 'next') redirect(next);
  return { ok: saved ? `Saved ${saved} ${saved === 1 ? 'answer' : 'answers'}.` : 'Nothing to save yet: choose an answer first.' };
}

export async function completeAssessment(orgId: string, assessmentId: string, dimensionIds: string[], _: ActionState, fd: FormData): Promise<ActionState> {
  const adjustments = dimensionIds
    .map((d) => ({ dimensionId: d, score: text(fd, `adj:${d}`), rationale: text(fd, `why:${d}`) ?? '' }))
    .filter((a) => a.score)
    .map((a) => ({ ...a, score: Number(a.score) }));
  try {
    await api(`/v1/edif/assessments/${assessmentId}/complete`, { method: 'POST', orgId, body: { adjustments } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Completed.' };
}

export async function cancelAssessment(orgId: string, assessmentId: string): Promise<ActionState> {
  try {
    await api(`/v1/edif/assessments/${assessmentId}/cancel`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Cancelled.' };
}

export async function assignAssessment(orgId: string, assessmentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/assessments/${assessmentId}/assign`, { method: 'POST', orgId, body: { assessorOrganisationId: text(fd, 'assessor') } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Assigned. The assessor and the business have been told.' };
}

export async function raiseCorrection(orgId: string, assessmentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/assessments/${assessmentId}/corrections`, { method: 'POST', orgId, body: { dimensionId: text(fd, 'dimensionId') ?? null, message: text(fd, 'message') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Sent to the assessor.' };
}

export async function resolveCorrection(orgId: string, correctionId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const score = text(fd, 'newScore');
  try {
    await api(`/v1/edif/corrections/${correctionId}/resolve`, {
      method: 'POST', orgId, body: { outcome: text(fd, 'outcome'), response: text(fd, 'response') ?? '', newScore: score ? Number(score) : undefined },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Answered. The business has been told.' };
}

// ---------------------------------------------------------------- development plans

export async function createPlan(orgId: string, assessmentId: string): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>(`/v1/edif/assessments/${assessmentId}/plan`, { method: 'POST', orgId })).id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}/plan/${id}`);
}

function itemBody(fd: FormData) {
  return {
    dimensionId: text(fd, 'dimensionId') ?? null,
    gap: text(fd, 'gap'),
    interventionKey: text(fd, 'interventionKey') ?? null,
    action: text(fd, 'action'),
    providerOrganisationId: text(fd, 'provider') ?? null,
    priority: text(fd, 'priority'),
    responsible: text(fd, 'responsible') ?? '',
    targetDate: text(fd, 'targetDate') ?? null,
    expectedOutcome: text(fd, 'expectedOutcome') ?? '',
    progressIndicator: text(fd, 'progressIndicator') ?? '',
  };
}

export async function addPlanItem(orgId: string, planId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/plans/${planId}/items`, { method: 'POST', orgId, body: itemBody(fd) });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Action added.' };
}

export async function updatePlanItem(orgId: string, itemId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/edif/plan-items/${itemId}`, {
      method: 'PATCH', orgId,
      body: { ...itemBody(fd), status: text(fd, 'status'), progressNote: text(fd, 'progressNote') ?? '', outcomeEvidence: text(fd, 'outcomeEvidence') ?? null },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function deletePlanItem(orgId: string, itemId: string): Promise<ActionState> {
  try {
    await api(`/v1/edif/plan-items/${itemId}`, { method: 'DELETE', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Removed.' };
}
