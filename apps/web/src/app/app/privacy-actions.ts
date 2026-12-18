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

export async function sendPrivacyRequest(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const scope = text(fd, 'scope') === 'personal' ? 'personal' : 'organisation';
  try {
    await api('/v1/privacy/requests', { method: 'POST', orgId: scope === 'organisation' ? orgId : orgId, body: { scope, kind: text(fd, 'kind'), details: text(fd, 'details') } });
  } catch (err) {
    return fail(err);
  }
  revalidatePath(`/app/w/${orgId}`, 'layout');
  return { ok: 'Sent to EGA\'s Information Officer. You will get an answer within 30 days.' };
}

export async function answerPrivacyRequest(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/admin/privacy-requests/${id}`, { method: 'POST', orgId, body: { status: text(fd, 'status'), response: text(fd, 'response') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  revalidatePath(`/app/w/${orgId}`, 'layout');
  return { ok: 'Saved. The requester has been told.' };
}

export async function eraseForRequest(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  if (fd.get('confirm') !== 'on') return { error: 'Tick the box to confirm. Erasure cannot be undone.' };
  try {
    const r = await api<{ filesDeleted: number; filesNotDeleted: number }>(`/v1/admin/privacy-requests/${id}/erase`, { method: 'POST', orgId, body: { response: text(fd, 'response'), confirm: true } });
    revalidatePath(`/app/w/${orgId}`, 'layout');
    return { ok: `Erased. ${r.filesDeleted} ${r.filesDeleted === 1 ? 'file' : 'files'} deleted.${r.filesNotDeleted ? ` ${r.filesNotDeleted} could not be deleted from storage; ask the technical team to remove them.` : ''}` };
  } catch (err) {
    return fail(err);
  }
}
