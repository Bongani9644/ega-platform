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

// ---------------------------------------------------------------- opportunities (providers)

const list = (fd: FormData, k: string) => fd.getAll(k).map(String).filter(Boolean);
const int = (fd: FormData, k: string) => {
  const v = text(fd, k);
  return v === undefined ? null : Number.parseInt(v, 10);
};

function opportunityBody(fd: FormData) {
  const questions: { key: string; label: string; help: string; required: boolean }[] = [];
  for (let i = 0; i < 10; i++) {
    const label = text(fd, `q${i}_label`);
    if (!label) continue;
    const key = (text(fd, `q${i}_key`) ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30)) || `q${i}`;
    questions.push({ key: questions.some((q) => q.key === key) ? `${key}_${i}` : key, label, help: text(fd, `q${i}_help`) ?? '', required: fd.get(`q${i}_required`) === 'on' });
  }
  const date = text(fd, 'closesOn');
  return {
    kind: text(fd, 'kind'),
    title: text(fd, 'title'),
    summary: text(fd, 'summary'),
    description: text(fd, 'description') ?? '',
    benefits: (text(fd, 'benefits') ?? '').split('\n').map((s) => s.trim()).filter(Boolean),
    regionCodes: list(fd, 'regionCodes'),
    industryCodes: list(fd, 'industryCodes'),
    minYearsTrading: int(fd, 'minYearsTrading'),
    minEmployees: int(fd, 'minEmployees'),
    maxEmployees: int(fd, 'maxEmployees'),
    otherCriteria: text(fd, 'otherCriteria') ?? '',
    requiredDocuments: list(fd, 'requiredDocuments'),
    questions,
    shareTiers: list(fd, 'shareTiers'),
    places: int(fd, 'places'),
    duration: text(fd, 'duration') ?? '',
    costToApplicant: text(fd, 'costToApplicant') ?? '',
    fundingNote: text(fd, 'fundingNote') ?? '',
    selectionProcess: text(fd, 'selectionProcess') ?? '',
    contactEmail: text(fd, 'contactEmail') ?? null,
    // Closing time is 17:00 South African time on the chosen day.
    closesAt: date ? `${date}T17:00:00+02:00` : undefined,
  };
}

export async function saveOpportunity(orgId: string, opportunityId: string | null, locked: boolean, _: ActionState, fd: FormData): Promise<ActionState> {
  const body: Record<string, unknown> = opportunityBody(fd);
  if (locked) {
    delete body.questions;
    delete body.requiredDocuments;
    delete body.shareTiers;
  }
  let id = opportunityId;
  try {
    if (id) await api(`/v1/opportunities/${id}`, { method: 'PATCH', orgId, body });
    else id = (await api<{ id: string }>('/v1/opportunities', { method: 'POST', orgId, body })).id;
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  if (!opportunityId) redirect(`/app/w/${orgId}/opportunities/${id}`);
  return { ok: 'Saved.' };
}

export async function setOpportunityStatus(orgId: string, opportunityId: string, to: 'publish' | 'close' | 'cancel'): Promise<ActionState> {
  try {
    await api(`/v1/opportunities/${opportunityId}/${to}`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: to === 'publish' ? 'Published. SMMEs can now find and apply.' : to === 'close' ? 'Closed to new applications.' : 'Cancelled. Applicants have been told.' };
}

// ---------------------------------------------------------------- opportunities and applications (SMMEs)

export async function toggleSaved(orgId: string, opportunityId: string, saved: boolean): Promise<ActionState> {
  try {
    await api(`/v1/opportunities/${opportunityId}/save`, { method: saved ? 'DELETE' : 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: saved ? 'Removed from saved.' : 'Saved.' };
}

export async function startApplication(orgId: string, opportunityId: string): Promise<ActionState> {
  let id: string;
  try {
    id = (await api<{ id: string }>(`/v1/opportunities/${opportunityId}/applications`, { method: 'POST', orgId })).id;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/w/${orgId}/applications/${id}`);
}

export async function saveApplicationDraft(orgId: string, applicationId: string, questionKeys: string[], _: ActionState, fd: FormData): Promise<ActionState> {
  const answers: Record<string, string> = {};
  for (const k of questionKeys) answers[k] = String(fd.get(`a:${k}`) ?? '').trim();
  try {
    const amount = fd.get('requestedAmount');
    const requestedAmount = typeof amount === 'string' && amount.trim() ? Number(amount.replace(/[\s,]/g, '')) : amount === null ? undefined : null;
    if (typeof requestedAmount === 'number' && !Number.isFinite(requestedAmount)) return { error: 'Enter the amount you are asking for as a number.' };
    await api(`/v1/applications/${applicationId}`, { method: 'PATCH', orgId, body: { answers, documentIds: list(fd, 'documentIds'), ...(requestedAmount !== undefined ? { requestedAmount } : {}) } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Draft saved.' };
}

export async function submitApplication(orgId: string, applicationId: string, questionKeys: string[], _: ActionState, fd: FormData): Promise<ActionState> {
  const saved = await saveApplicationDraft(orgId, applicationId, questionKeys, {}, fd);
  if (saved.error) return saved;
  if (fd.get('consent') !== 'on') return { error: 'Tick the box to agree to share this information before you submit.' };
  try {
    await api(`/v1/applications/${applicationId}/submit`, { method: 'POST', orgId, body: { consent: true } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Submitted. The provider has been told, and you will be notified of every update.' };
}

/** One form, two buttons: "Save draft" (intent=save) and "Submit application" (intent=submit). */
export async function saveOrSubmitApplication(orgId: string, applicationId: string, questionKeys: string[], prev: ActionState, fd: FormData): Promise<ActionState> {
  return fd.get('intent') === 'submit'
    ? submitApplication(orgId, applicationId, questionKeys, prev, fd)
    : saveApplicationDraft(orgId, applicationId, questionKeys, prev, fd);
}

export async function withdrawApplication(orgId: string, applicationId: string): Promise<ActionState> {
  try {
    await api(`/v1/applications/${applicationId}/withdraw`, { method: 'POST', orgId });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Withdrawn. The provider no longer has access to what you shared.' };
}

export async function decideApplication(orgId: string, applicationId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/applications/${applicationId}/status`, { method: 'POST', orgId, body: { status: text(fd, 'status'), reason: text(fd, 'reason') } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Saved. The applicant has been told.' };
}

export async function sendMessage(orgId: string, applicationId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await api(`/v1/applications/${applicationId}/messages`, { method: 'POST', orgId, body: { body: text(fd, 'body') ?? '' } });
  } catch (err) {
    return fail(err);
  }
  refresh(orgId);
  return { ok: 'Sent.' };
}

// ---------------------------------------------------------------- notifications

export async function openNotification(id: string, link: string | null): Promise<ActionState> {
  try {
    await api(`/v1/notifications/${id}/read`, { method: 'POST' });
  } catch (err) {
    return fail(err);
  }
  revalidatePath('/app', 'layout');
  if (link && link.startsWith('/') && !link.startsWith('//')) redirect(link);
  return { ok: 'Marked as read.' };
}

export async function markAllRead(): Promise<ActionState> {
  try {
    await api('/v1/notifications/read-all', { method: 'POST' });
  } catch (err) {
    return fail(err);
  }
  revalidatePath('/app', 'layout');
  return { ok: 'All marked as read.' };
}
