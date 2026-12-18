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
const list = (fd: FormData, k: string) => (text(fd, k) ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
const refresh = (orgId: string) => revalidatePath(`/app/w/${orgId}`, 'layout');

function body(fd: FormData) {
  return {
    kind: text(fd, 'kind'),
    seriesKey: text(fd, 'seriesKey') ?? null,
    title: text(fd, 'title'),
    summary: text(fd, 'summary') ?? '',
    body: (fd.get('body') as string | null) ?? '',
    transcript: (fd.get('transcript') as string | null) ?? '',
    mediaUrl: text(fd, 'mediaUrl') ?? null,
    topics: fd.getAll('topics').filter((v): v is string => typeof v === 'string' && !!v),
    tags: list(fd, 'tags'),
    sectors: list(fd, 'sectors'),
    authorName: text(fd, 'authorName') ?? '',
    guestConsent: text(fd, 'guestConsent') ?? 'not_needed',
    sponsorName: fd.get('sponsored') === 'on' ? text(fd, 'sponsorName') ?? '' : null,
    seoDescription: text(fd, 'seoDescription') ?? '',
  };
}

export async function createContent(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>('/v1/content', { method: 'POST', orgId, body: body(fd) })).id;
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  redirect(`/app/w/${orgId}/content/${id}`);
}

export async function updateContent(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const b = { ...body(fd), correctionNote: text(fd, 'correctionNote') };
    delete (b as { kind?: string }).kind;
    await api(`/v1/content/${id}`, { method: 'PATCH', orgId, body: { ...b, slug: text(fd, 'slug') } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function uploadContentFile(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const file = fd.get('file');
  if (!(file instanceof File) || !file.size) return { error: 'Choose a PDF to upload.' };
  const form = new FormData();
  form.set('file', file);
  try {
    await api(`/v1/content/${id}/file`, { method: 'POST', orgId, formData: form });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'File attached.' };
}

export async function submitContent(orgId: string, id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    await api(`/v1/content/${id}/submit`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Sent for review. Another editor must review it.' };
}

export async function reviewContent(orgId: string, id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const decision = text(fd, 'decision');
  const local = text(fd, 'publishAt');
  // The editor picks a South African date and time.
  const publishAt = decision === 'schedule' && local ? new Date(`${local}:00+02:00`).toISOString() : undefined;
  try {
    await api(`/v1/content/${id}/review`, { method: 'POST', orgId, body: { decision, publishAt, note: text(fd, 'note') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: decision === 'return' ? 'Returned to the author with your notes.' : decision === 'schedule' ? 'Scheduled.' : 'Published. It is on the website now.' };
}

export async function archiveContent(orgId: string, id: string, restore: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    await api(`/v1/content/${id}/archive`, { method: 'POST', orgId, body: { restore } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: restore ? 'Back on the website.' : 'Taken off the website.' };
}

export async function deleteContent(orgId: string, id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    await api(`/v1/content/${id}`, { method: 'DELETE', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  redirect(`/app/w/${orgId}/content`);
}

export async function setResearchConsent(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const on = fd.get('consent') === 'on';
  try {
    await api('/v1/organisations/current', { method: 'PATCH', orgId, body: { researchConsent: on } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: on ? 'Thank you. EGA may include your information, anonymised and combined with others, in its research.' : 'EGA will no longer include your information in new research.' };
}
