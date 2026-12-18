'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { ActionState } from '@/lib/action-state';

/** Turns API errors into messages for the form; anything else is re-thrown (including Next.js redirects). */
function fail(err: unknown): ActionState {
  if (err instanceof ApiError) {
    const details = Array.isArray(err.details) ? (err.details as { field: string; message: string }[]) : [];
    return { error: details.length ? `${err.message} ${details.map((d) => d.message).join(' ')}` : err.message };
  }
  throw err;
}

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};
const refresh = (orgId: string) => revalidatePath(`/app/w/${orgId}`, 'layout');

// ---------------------------------------------------------------- organisations

export async function registerOrganisation(_: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    const res = await api<{ organisation: { id: string } }>('/v1/organisations', {
      method: 'POST',
      body: {
        type: text(fd, 'type'),
        legalName: text(fd, 'legalName'),
        tradingName: text(fd, 'tradingName'),
        legalStructure: text(fd, 'legalStructure'),
        registrationNumber: text(fd, 'registrationNumber'),
        countryCode: text(fd, 'countryCode') ?? 'ZA',
        regionCode: text(fd, 'regionCode'),
        industryCode: text(fd, 'industryCode'),
        website: text(fd, 'website'),
      },
    });
    id = res.organisation.id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${id}`);
}

export async function updateOrganisation(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api('/v1/organisations/current', {
      method: 'PATCH',
      orgId,
      body: {
        legalName: text(fd, 'legalName'),
        tradingName: text(fd, 'tradingName'),
        legalStructure: text(fd, 'legalStructure'),
        registrationNumber: text(fd, 'registrationNumber'),
        regionCode: text(fd, 'regionCode'),
        industryCode: text(fd, 'industryCode'),
        website: text(fd, 'website'),
      },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function setDiscoverable(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const on = fd.get('discoverable') === 'on';
  try {
    await api('/v1/organisations/current', { method: 'PATCH', orgId, body: { isDiscoverable: on } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: on ? 'Your business is now listed in supplier search.' : 'Your business is no longer listed in supplier search.' };
}

export async function requestVerification(orgId: string): Promise<ActionState> {
  try {
    await api('/v1/organisations/current/verification', { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Sent to EGA. You will see the outcome here and in your activity log.' };
}

// ---------------------------------------------------------------- team

export async function inviteMember(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const res = await api<{ email: string; devToken?: string }>('/v1/organisations/current/invitations', {
      method: 'POST',
      orgId,
      body: { email: text(fd, 'email'), roleKey: text(fd, 'roleKey') },
    });
    refresh(orgId);
    return {
      ok: `Invitation sent to ${res.email}.`,
      detail: res.devToken ? `Development only (no email provider yet): invitation link /invitations/accept?token=${res.devToken}` : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function changeRole(orgId: string, membershipId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/organisations/current/members/${membershipId}`, { method: 'PATCH', orgId, body: { roleKey: text(fd, 'roleKey') } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Role changed.' };
}

export async function removeMember(orgId: string, membershipId: string): Promise<ActionState> {
  try {
    await api(`/v1/organisations/current/members/${membershipId}`, { method: 'DELETE', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Removed.' };
}

export async function acceptInvitation(_: ActionState, fd: FormData): Promise<ActionState> {
  let orgId: string;
  try {
    orgId = (await api<{ organisationId: string }>('/v1/invitations/accept', { method: 'POST', body: { token: text(fd, 'token') } })).organisationId;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}`);
}

// ---------------------------------------------------------------- sharing

export async function grantAccess(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const tiers = fd.getAll('tiers').map(String);
  const until = text(fd, 'expiresOn');
  try {
    await api('/v1/consent-grants', {
      method: 'POST',
      orgId,
      body: {
        recipientOrganisationId: text(fd, 'recipient'),
        tiers,
        purpose: text(fd, 'purpose'),
        expiresAt: until ? new Date(`${until}T23:59:59+02:00`).toISOString() : undefined,
      },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Access granted. You can withdraw it at any time.' };
}

export async function withdrawGrant(orgId: string, grantId: string): Promise<ActionState> {
  try {
    await api(`/v1/consent-grants/${grantId}/withdraw`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Access withdrawn.' };
}

// ---------------------------------------------------------------- Business Passport

export async function savePassportSection(orgId: string, sectionKey: string, fieldKeys: string[], _: ActionState, fd: FormData): Promise<ActionState> {
  const fields: Record<string, { value: unknown; tier?: string; evidenceDocumentId?: string | null }> = {};
  for (const key of fieldKeys) {
    const raw = fd.get(`v:${key}`);
    const value = typeof raw === 'string' ? raw.trim() : '';
    const evidence = fd.get(`e:${key}`);
    fields[key] = {
      value: value === '' ? null : value,
      tier: text(fd, `t:${key}`),
      evidenceDocumentId: typeof evidence === 'string' ? (evidence || null) : undefined,
    };
  }
  try {
    await api(`/v1/passport/sections/${sectionKey}`, { method: 'PUT', orgId, body: { fields } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Section saved.' };
}

// ---------------------------------------------------------------- documents

export async function uploadDocument(orgId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const file = fd.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to upload.' };
  if (file.size > 15 * 1024 * 1024) return { error: 'Files can be up to 15 MB.' };
  const out = new FormData();
  out.set('file', file, file.name);
  for (const k of ['categoryKey', 'title', 'tier', 'expiresOn', 'supersedesId']) {
    const v = text(fd, k);
    if (v) out.set(k, v);
  }
  try {
    await api('/v1/documents', { method: 'POST', orgId, formData: out });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: `Uploaded ${file.name}.` };
}

export async function updateDocument(orgId: string, documentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/documents/${documentId}`, {
      method: 'PATCH',
      orgId,
      body: { title: text(fd, 'title'), tier: text(fd, 'tier'), expiresOn: text(fd, 'expiresOn') ?? null },
    });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved.' };
}

export async function deleteDocument(orgId: string, documentId: string): Promise<ActionState> {
  try {
    await api(`/v1/documents/${documentId}`, { method: 'DELETE', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Document removed.' };
}

export async function requestDocumentVerification(orgId: string, documentId: string): Promise<ActionState> {
  try {
    await api(`/v1/documents/${documentId}/verification`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Sent to EGA for verification.' };
}

// ---------------------------------------------------------------- EGA administration

export async function decideVerification(orgId: string, caseId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const decision = text(fd, 'decision');
  try {
    await api(`/v1/admin/verification-cases/${caseId}/decision`, { method: 'POST', orgId, body: { decision, reason: text(fd, 'reason') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: decision === 'verified' ? 'Verified.' : decision === 'rejected' ? 'Declined, with your reason recorded.' : 'Asked for more information.' };
}
