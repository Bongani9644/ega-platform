import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withContext, type RequestContext } from '../src/database/request-context';
import { seedDemo } from '../src/database/setup';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

async function contextFor(h: Harness, sub: string, orgId: string, type: 'smme' | 'corporate'): Promise<RequestContext> {
  const { rows } = await h.db.query<{ id: string }>(`select id from iam."user" where external_id = $1`, [sub]);
  return { requestId: 't', userId: rows[0].id, email: '', authMethods: [], org: { id: orgId, type, roleKey: '', permissions: new Set() } };
}

describe('consent and data sharing', () => {
  let h: Harness;
  let smme: Actor;
  let corp: Actor;
  let smmeId: string;
  let corpId: string;
  beforeAll(async () => {
    h = await createHarness();
    smme = Actor.of(h, 'Sharing Smme');
    corp = Actor.of(h, 'Sharing Corp', { amr: ['pwd', 'otp'] });
    smmeId = await smme.register('smme', 'Sharing Smme (Pty) Ltd');
    corpId = await corp.register('corporate', 'Sharing Corp Ltd');
  });
  afterAll(() => h?.close());

  it('shows an SMME to a corporate only while a grant is active', async () => {
    const corpCtx = await contextFor(h, 'kc-sharing.corp', corpId, 'corporate');
    const before = await withContext(h.db, corpCtx, (tx) => tx.query('select id from org.organisation where id = $1', [smmeId]));
    expect(before.rows).toEqual([]);

    const grant = await smme.post('/v1/consent-grants', { recipientOrganisationId: corpId, tiers: ['platform', 'shared'], purpose: 'Supplier development programme application' }, smmeId);
    expect(grant.status).toBe(201);
    expect(grant.body.status).toBe('active');

    const during = await withContext(h.db, corpCtx, (tx) => tx.query('select id from org.organisation where id = $1', [smmeId]));
    expect(during.rows).toHaveLength(1);
    const received = await corp.get('/v1/consent-grants', corpId);
    expect(received.body.received).toHaveLength(1);

    const withdrawn = await smme.post(`/v1/consent-grants/${grant.body.id}/withdraw`, {}, smmeId);
    expect(withdrawn.body.status).toBe('withdrawn');
    const after = await withContext(h.db, corpCtx, (tx) => tx.query('select id from org.organisation where id = $1', [smmeId]));
    expect(after.rows).toEqual([]);
  });

  it('only SMMEs grant access, and the recipient cannot withdraw it', async () => {
    const corpGrant = await corp.post('/v1/consent-grants', { recipientOrganisationId: smmeId, tiers: ['platform'], purpose: 'Not allowed' }, corpId);
    expect(corpGrant.status).toBe(403);
    const grant = await smme.post('/v1/consent-grants', { recipientOrganisationId: corpId, tiers: ['platform'], purpose: 'Programme enrolment' }, smmeId);
    const res = await corp.post(`/v1/consent-grants/${grant.body.id}/withdraw`, {}, corpId);
    expect(res.status).toBe(403);
  });

  it('reports an unknown recipient as not found', async () => {
    const res = await smme.post('/v1/consent-grants', { recipientOrganisationId: '00000000-0000-4000-8000-000000000000', tiers: ['platform'], purpose: 'Nobody here' }, smmeId);
    expect(res.status).toBe(404);
  });
});

describe('verification by EGA', () => {
  let h: Harness;
  let admin: Actor;
  let owner: Actor;
  let orgId: string;
  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    owner = Actor.of(h, 'Verify Owner');
    orgId = await owner.register('smme', 'Verify Me (Pty) Ltd', { registrationNumber: '2018/654321/07' });
  });
  afterAll(() => h?.close());

  it('puts a request in the EGA queue and marks the organisation pending', async () => {
    const res = await owner.post('/v1/organisations/current/verification', {}, orgId);
    expect(res.status).toBe(201);
    expect((await owner.get('/v1/organisations/current', orgId)).body.verificationStatus).toBe('pending');
    expect((await owner.post('/v1/organisations/current/verification', {}, orgId)).body.error.code).toBe('verification_in_progress');
    const queue = await admin.get('/v1/admin/verification-cases', h.egaOrgId);
    expect(queue.status).toBe(200);
    expect(queue.body.map((c: { organisationId: string }) => c.organisationId)).toContain(orgId);
  });

  it('keeps the admin area closed to other organisations', async () => {
    expect((await owner.get('/v1/admin/verification-cases', orgId)).status).toBe(403);
    expect((await owner.get('/v1/admin/verification-cases', h.egaOrgId)).body.error.code).toBe('not_a_member');
  });

  it('requires a written reason for every decision', async () => {
    const [c] = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body;
    const noReason = await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified' }, h.egaOrgId);
    expect(noReason.status).toBe(400);
    const tooShort = await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'ok' }, h.egaOrgId);
    expect(tooShort.status).toBe(400);
  });

  it('verifies with a reason the organisation can see', async () => {
    const [c] = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body;
    const res = await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration certificate matches the company register extract.' }, h.egaOrgId);
    expect(res.status).toBe(200);
    expect((await owner.get('/v1/organisations/current', orgId)).body.verificationStatus).toBe('verified');
    const audit = await owner.get('/v1/audit-events', orgId);
    const decision = audit.body.find((e: { action: string }) => e.action === 'verification.verified');
    expect(decision.metadata.reason).toMatch(/company register/);
    const locked = await owner.patch('/v1/organisations/current', { registrationNumber: '2018/999999/07' }, orgId);
    expect(locked.body.error.code).toBe('verified_field_locked');
  });

  it('needs MFA for the EGA workspace', async () => {
    const pwdOnly = Actor.of(h, 'First Admin', { email: admin.identity.email, sub: admin.identity.sub, amr: ['pwd'] });
    expect((await pwdOnly.get('/v1/admin/organisations', h.egaOrgId)).body.error.code).toBe('mfa_required');
  });

  it('bootstrap does not create a second EGA organisation or a second admin invitation', async () => {
    const { bootstrap } = await import('../src/database/setup');
    const again = await bootstrap(h.db, { superAdminEmail: 'someone.else@ega.test' });
    expect(again.egaOrganisationId).toBe(h.egaOrgId);
    expect(again.createdOrganisation).toBe(false);
    expect(again.invitationToken).toBeNull();
  });

  it('loads labelled demo data only outside staging and production', async () => {
    await expect(seedDemo(h.db, 'production')).rejects.toThrow(/cannot be loaded/);
    await expect(seedDemo(h.db, 'staging')).rejects.toThrow(/cannot be loaded/);
    const r = await seedDemo(h.db, 'development');
    expect(r.organisations).toBe(7);
    const { rows } = await h.db.query<{ n: number }>(`select count(*)::int as n from org.organisation where is_demo and legal_name not like 'Sample %'`);
    expect(rows[0].n).toBe(0);
    expect((await seedDemo(h.db, 'development')).organisations).toBe(0);
    // the demonstration programme: one, labelled, with only demo businesses on it
    const { rows: progs } = await h.db.query<{ title: string; real: number }>(
      `select p.title, (select count(*) from prog.beneficiary b join org.organisation o on o.id = b.org_id where b.programme_id = p.id and not o.is_demo)::int as real from prog.programme p`);
    expect(progs).toEqual([{ title: 'Sample Supplier Development Programme (demonstration)', real: 0 }]);
  });
});
