'use server';

import { revalidatePath } from 'next/cache';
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
const tiers = (fd: FormData) => fd.getAll('tiers').filter((v): v is string => v === 'shared' || v === 'confidential');

async function run(orgId: string, fn: () => Promise<unknown>, ok: string): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return fail(err);
  }
  revalidatePath(`/app/w/${orgId}`, 'layout');
  return { ok };
}

export async function shortlistAdd(orgId: string, smmeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/suppliers/shortlist/${smmeId}`, { method: 'PUT', orgId, body: { note: text(fd, 'note') ?? '' } }), 'Saved to your shortlist.');
}

export async function shortlistRemove(orgId: string, smmeId: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/suppliers/shortlist/${smmeId}`, { method: 'DELETE', orgId }), 'Removed from your shortlist.');
}

export async function requestAccess(orgId: string, smmeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const t = tiers(fd);
  if (!t.length) return { error: 'Choose what you would like the business to share.' };
  return run(orgId, () => api('/v1/access-requests', {
    method: 'POST', orgId, body: { smmeOrganisationId: smmeId, tiers: t, purpose: text(fd, 'purpose'), durationDays: Number(text(fd, 'durationDays') ?? 90) },
  }), 'Request sent. The business decides, and you will be told.');
}

export async function withdrawRequest(orgId: string, id: string, _: ActionState, __: FormData): Promise<ActionState> {
  return run(orgId, () => api(`/v1/access-requests/${id}/withdraw`, { method: 'POST', orgId }), 'Request withdrawn.');
}

export async function decideRequest(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const decision = text(fd, 'decision') === 'approved' ? 'approved' : 'declined';
  const t = tiers(fd);
  if (decision === 'approved' && !t.length) return { error: 'Choose what you are willing to share, or decline.' };
  return run(orgId, () => api(`/v1/access-requests/${id}/decision`, {
    method: 'POST', orgId,
    body: { decision, note: text(fd, 'note') ?? '', ...(decision === 'approved' ? { tiers: t, durationDays: Number(text(fd, 'durationDays') ?? 30) } : {}) },
  }), decision === 'approved' ? 'Approved. You can withdraw this access at any time below.' : 'Declined. The organisation has been told.');
}

export async function setEdifInSearch(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const on = fd.get('show') === 'on';
  return run(orgId, () => api('/v1/organisations/current', { method: 'PATCH', orgId, body: { showEdifInSearch: on } }),
    on ? 'Your EDIF maturity band now shows in supplier search.' : 'Your EDIF maturity band no longer shows in supplier search.');
}
