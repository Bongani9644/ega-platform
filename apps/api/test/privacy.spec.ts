import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = (t: string) => Buffer.from(`%PDF-1.4\n% ${t}\n%%EOF\n`);

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

describe('privacy requests, export and erasure', () => {
  let h: Harness;
  let admin: Actor, io: Actor, owner: Actor, member: Actor, corp: Actor, soleOwner: Actor;
  let smmeId: string, corpId: string, soleId: string;
  let deletionId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    const inv = await admin.post('/v1/organisations/current/invitations', { email: 'information.officer@ega.test', roleKey: 'ega.information_officer' }, h.egaOrgId);
    io = Actor.of(h, 'Info Officer', { email: 'information.officer@ega.test', amr: ['pwd', 'otp'] });
    await io.post('/v1/invitations/accept', { token: inv.body.devToken });
    owner = Actor.of(h, 'Privacy Owner');
    smmeId = await owner.register('smme', 'Privacy Works (Pty) Ltd', { registrationNumber: '2020/123456/07' });
    await owner.put('/v1/passport/sections/company', { fields: { 'company.physical_address': { value: '3 Private Road' }, 'company.description': { value: 'Steel and more.' } } }, smmeId);
    await owner.upload('/v1/documents', { name: 'registration.pdf', bytes: PDF('reg') }, { categoryKey: 'registration' }, smmeId);
    await owner.patch('/v1/organisations/current', { isDiscoverable: true, researchConsent: true }, smmeId);
    const mi = await owner.post('/v1/organisations/current/invitations', { email: 'privacy.member@example.test', roleKey: 'smme.member' }, smmeId);
    member = Actor.of(h, 'Privacy Member');
    await member.post('/v1/invitations/accept', { token: mi.body.devToken });
    corp = Actor.of(h, 'Privacy Corp', { amr: ['pwd', 'otp'] });
    corpId = await corp.register('corporate', 'Privacy Buyer Ltd');
    await verify(h, admin, corp, corpId);
    await owner.post('/v1/consent-grants', { recipientOrganisationId: corpId, tiers: ['shared'], purpose: 'Supplier registration', lawfulBasis: 'consent', sourceType: 'direct' }, smmeId);
    soleOwner = Actor.of(h, 'Sole Owner');
    soleId = await soleOwner.register('smme', 'Sole Works (Pty) Ltd');
  });
  afterAll(() => h?.close());

  it('lets owners download everything held about their organisation, and anyone their personal data', async () => {
    expect((await member.get('/v1/privacy/export', smmeId)).status).toBe(403);
    const r = await owner.get('/v1/privacy/export', smmeId);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('ega-connect-organisation-data.json');
    expect(r.body.organisation.legal_name).toBe('Privacy Works (Pty) Ltd');
    expect(r.body.passport.map((p: { field: string }) => p.field)).toContain('company.physical_address');
    expect(r.body.documents).toHaveLength(1);
    expect(r.body.sharingGiven[0]).toMatchObject({ recipient: corpId, purpose: 'Supplier registration' });
    expect(r.body.members.map((m: { email: string }) => m.email).sort()).toEqual(['privacy.member@example.test', 'privacy.owner@example.test']);
    const me = await member.get('/v1/privacy/export/me');
    expect(me.body.person.email).toBe('privacy.member@example.test');
    expect(me.body.memberships[0]).toMatchObject({ organisation: 'Privacy Works (Pty) Ltd', role: 'Member' });
  });

  it('routes requests to the Information Officer, with a 30-day due date and a written answer', async () => {
    expect((await member.post('/v1/privacy/requests', { scope: 'organisation', kind: 'deletion', details: 'Please delete our business.' }, smmeId)).status).toBe(403);
    expect((await owner.post('/v1/privacy/requests', { scope: 'organisation', kind: 'deletion', details: 'short' }, smmeId)).status).toBe(400);
    const correction = await owner.post('/v1/privacy/requests', { scope: 'organisation', kind: 'correction', details: 'Our registration number is wrong in your records.' }, smmeId);
    expect(correction.status).toBe(201);
    const due = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    expect(correction.body).toMatchObject({ status: 'received', dueOn: due, overdue: false, requesterEmail: null });
    const del = await owner.post('/v1/privacy/requests', { scope: 'organisation', kind: 'deletion', details: 'We are closing the business. Please delete our data.' }, smmeId);
    deletionId = del.body.id;

    expect((await corp.get('/v1/admin/privacy-requests', corpId)).status).toBe(403);
    expect((await io.get('/v1/notifications', h.egaOrgId)).body.items.some((n: { kind: string }) => n.kind === 'privacy.request')).toBe(true);
    const queue = await io.get('/v1/admin/privacy-requests', h.egaOrgId);
    expect(queue.body.map((q: { kind: string }) => q.kind).sort()).toEqual(['correction', 'deletion']);
    expect(queue.body[0].requesterEmail).toBe('privacy.owner@example.test');

    expect((await io.post(`/v1/admin/privacy-requests/${correction.body.id}`, { status: 'completed' }, h.egaOrgId)).body.error.code).toBe('response_required');
    const done = await io.post(`/v1/admin/privacy-requests/${correction.body.id}`, { status: 'completed', response: 'We corrected the registration number in the verification record.' }, h.egaOrgId);
    expect(done.body).toMatchObject({ status: 'completed', handledBy: 'Info Officer' });
    expect((await io.post(`/v1/admin/privacy-requests/${correction.body.id}`, { status: 'declined', response: 'Changing our mind afterwards.' }, h.egaOrgId)).body.error.code).toBe('request_closed');
    const { rows } = await h.db.query<{ subject: string }>(`select subject from notify.email_outbox where kind = 'privacy.answer' and to_email = 'privacy.owner@example.test'`);
    expect(rows).toHaveLength(1);
    const mine = await owner.get('/v1/privacy/requests', smmeId);
    expect(mine.body.find((x: { id: string }) => x.id === correction.body.id).response).toContain('corrected the registration number');
  });

  it('erases an organisation: data and files removed, sharing ended, records kept only for a closed, renamed organisation', async () => {
    // a submitted application with answers, which only erasure may clear
    const opp = await corp.post('/v1/opportunities', { kind: 'programme', title: 'Privacy test programme', summary: 'A programme to test erasure of applications.', benefits: ['Help'],
      requiredDocuments: [], questions: [{ key: 'goal', label: 'Your goal', required: true }], shareTiers: ['platform', 'shared'], closesAt: new Date(Date.now() + 9 * 86_400_000).toISOString() }, corpId);
    await corp.post(`/v1/opportunities/${opp.body.id}/publish`, {}, corpId);
    const app = await owner.post(`/v1/opportunities/${opp.body.id}/applications`, {}, smmeId);
    await owner.patch(`/v1/applications/${app.body.id}`, { answers: { goal: 'Our confidential growth plan' } }, smmeId);
    expect((await owner.post(`/v1/applications/${app.body.id}/submit`, { consent: true }, smmeId)).status).toBe(200);
    expect((await admin.post(`/v1/admin/privacy-requests/${deletionId}/erase`, { response: 'Done as asked.' }, h.egaOrgId)).status).toBe(400); // must confirm
    const before = h.storage.objects.size;
    const r = await io.post(`/v1/admin/privacy-requests/${deletionId}/erase`, { response: 'Your organisation\'s data has been deleted as you asked.', confirm: true }, h.egaOrgId);
    expect(r.body).toMatchObject({ ok: true, filesDeleted: 1, filesNotDeleted: 0 });
    expect(h.storage.objects.size).toBe(before - 1);

    expect((await owner.get('/v1/organisations/current', smmeId)).status).toBe(403);
    expect((await corp.get(`/v1/organisations/${smmeId}/passport`, corpId)).status).toBe(404);
    expect((await corp.get('/v1/suppliers', corpId)).body.results).toEqual([]);
    const { rows: [o] } = await h.db.query<{ legal_name: string; registration_number: string | null; closed_at: string | null; research_consent_at: string | null }>(
      'select legal_name, registration_number, closed_at, research_consent_at from org.organisation where id = $1', [smmeId]);
    expect(o).toMatchObject({ legal_name: `Closed organisation ${smmeId.slice(0, 8)}`, registration_number: null, research_consent_at: null });
    expect(o.closed_at).not.toBeNull();
    const counts = await h.db.query<{ fv: number; docs: number; members: number; grants: number; audit: number }>(
      `select (select count(*) from passport.field_value where org_id = $1)::int as fv, (select count(*) from doc.document where org_id = $1)::int as docs,
              (select count(*) from org.membership where org_id = $1)::int as members,
              (select count(*) from consent."grant" where grantor_org_id = $1 and revoked_at is null)::int as grants,
              (select count(*) from audit.event where org_id = $1)::int as audit`, [smmeId]);
    expect(counts.rows[0]).toMatchObject({ fv: 0, docs: 0, members: 0, grants: 0 });
    expect(counts.rows[0].audit).toBeGreaterThan(0);
    const { rows: apps } = await h.db.query<{ answers: object; status: string }>('select answers, status from apply.application where org_id = $1', [smmeId]);
    expect(apps).toEqual([{ answers: {}, status: 'submitted' }]);
    // the application content stays locked for everyone else
    await expect(h.db.query(`update apply.application set answers = '{"goal":"x"}' where org_id = $1`, [smmeId])).rejects.toThrow(/not_editable/);
    expect((await io.get('/v1/admin/privacy-requests?status=all', h.egaOrgId)).body.find((x: { id: string }) => x.id === deletionId).status).toBe('completed');
    expect((await io.post(`/v1/admin/privacy-requests/${deletionId}/erase`, { response: 'Again, by mistake.', confirm: true }, h.egaOrgId)).body.error.code).toBe('no_open_deletion_request');
  });

  it('erases a person\'s account, but not while they are the only one who can manage an organisation', async () => {
    const p = await member.post('/v1/privacy/requests', { scope: 'personal', kind: 'deletion', details: 'Please delete my account and my details.' });
    expect(p.status).toBe(201);
    const ok = await io.post(`/v1/admin/privacy-requests/${p.body.id}/erase`, { response: 'Your account has been deleted as you asked.', confirm: true }, h.egaOrgId);
    expect(ok.body.ok).toBe(true);
    const { rows: [u] } = await h.db.query<{ email: string; full_name: string; status: string }>(`select email, full_name, status from iam."user" where email like 'deleted-%'`);
    expect(u).toMatchObject({ full_name: 'Deleted user', status: 'deleted' });
    const { rows: mail } = await h.db.query(`select 1 from notify.email_outbox where to_email = 'privacy.member@example.test' and kind = 'privacy.answer'`);
    expect(mail).toHaveLength(1);

    const s = await soleOwner.post('/v1/privacy/requests', { scope: 'personal', kind: 'deletion', details: 'Please delete my account and my details.' });
    expect((await io.post(`/v1/admin/privacy-requests/${s.body.id}/erase`, { response: 'Your account has been deleted as you asked.', confirm: true }, h.egaOrgId)).body.error.code).toBe('last_manager');
    expect((await soleOwner.get('/v1/organisations/current', soleId)).status).toBe(200);
    expect((await admin.post('/v1/privacy/requests', { scope: 'organisation', kind: 'deletion', details: 'Delete the EGA workspace please.' }, h.egaOrgId)).status).toBe(403);
  });
});
