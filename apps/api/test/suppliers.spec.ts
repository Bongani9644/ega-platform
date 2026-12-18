import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

type Result = { id: string; name: string; [k: string]: unknown };
const names = (body: { results: Result[] }) => body.results.map((r) => r.name).sort();

describe('supplier search, shortlists and access requests', () => {
  let h: Harness;
  let admin: Actor, corp: Actor, newCorp: Actor, otherCorp: Actor, a: Actor, aMember: Actor, b: Actor, c: Actor;
  let corpId: string, newCorpId: string, otherCorpId: string, aId: string, bId: string, cId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    corp = Actor.of(h, 'Search Buyer', { amr: ['pwd', 'otp'] });
    corpId = await corp.register('corporate', 'Search Buyer Ltd');
    otherCorp = Actor.of(h, 'Other Buyer', { amr: ['pwd', 'otp'] });
    otherCorpId = await otherCorp.register('corporate', 'Other Buyer Ltd');
    newCorp = Actor.of(h, 'New Buyer', { amr: ['pwd', 'otp'] });
    newCorpId = await newCorp.register('corporate', 'Unverified Buyer Ltd');
    await verify(h, admin, corp, corpId);
    await verify(h, admin, otherCorp, otherCorpId);

    a = Actor.of(h, 'Alpha Owner');
    aId = await a.register('smme', 'Alpha Fabrication (Pty) Ltd', { regionCode: 'GP', industryCode: 'mfg.metal' });
    await a.put('/v1/passport/sections/company', { fields: {
      'company.description': { value: 'Steel brackets and conveyor guards for mines.' },
      'company.year_established': { value: 2015 },
      'company.employees_full_time': { value: 14 },
      'company.physical_address': { value: '9 Secret Road, Germiston' },
    } }, aId);
    await a.put('/v1/passport/sections/certifications', { fields: { 'certifications.list': { value: 'ISO 9001:2015, ISO 45001' } } }, aId);
    await a.put('/v1/passport/sections/compliance', { fields: { 'compliance.bbbee_level': { value: '2' } } }, aId);
    await a.put('/v1/passport/sections/financial', { fields: { 'financial.turnover_band': { value: '5-10m' } } }, aId);
    await a.patch('/v1/organisations/current', { isDiscoverable: true }, aId);
    const inv = await a.post('/v1/organisations/current/invitations', { email: 'alpha.member@example.test', roleKey: 'smme.member' }, aId);
    aMember = Actor.of(h, 'Alpha Member');
    await aMember.post('/v1/invitations/accept', { token: inv.body.devToken });

    b = Actor.of(h, 'Bravo Owner');
    bId = await b.register('smme', 'Bravo Logistics (Pty) Ltd', { regionCode: 'NW', industryCode: 'transport' });
    // Bravo keeps its description for organisations it shares with
    await b.put('/v1/passport/sections/company', { fields: { 'company.description': { value: 'Confidential tanker routes for platinum mines.', tier: 'shared' } } }, bId);
    await b.patch('/v1/organisations/current', { isDiscoverable: true }, bId);

    c = Actor.of(h, 'Charlie Owner');
    cId = await c.register('smme', 'Charlie Unlisted (Pty) Ltd', { regionCode: 'GP' });
    await c.put('/v1/passport/sections/company', { fields: { 'company.description': { value: 'Steel brackets too, but not listed.' } } }, cId);
  });
  afterAll(() => h?.close());

  it('is for verified corporates, partners and funders only', async () => {
    expect((await a.get('/v1/suppliers', aId)).status).toBe(403);
    expect((await newCorp.get('/v1/suppliers', newCorpId)).body.error.code).toBe('not_verified');
  });

  it('finds only listed businesses, using only what each business made public or visible to platform members', async () => {
    const all = await corp.get('/v1/suppliers', corpId);
    expect(all.status).toBe(200);
    expect(names(all.body)).toEqual(['Alpha Fabrication (Pty) Ltd', 'Bravo Logistics (Pty) Ltd']);
    const alpha = all.body.results.find((r: Result) => r.id === aId);
    expect(alpha).toMatchObject({ description: 'Steel brackets and conveyor guards for mines.', sizeBand: 'small', yearEstablished: 2015, bbbeeLevel: '2', certifications: 'ISO 9001:2015, ISO 45001', edif: null, verified: false });
    const text = JSON.stringify(all.body);
    expect(text).not.toContain('Secret Road');
    expect(text).not.toContain('5-10m');
    expect(text).not.toContain('tanker routes');

    expect(names((await corp.get('/v1/suppliers?q=brackets', corpId)).body)).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(names((await corp.get('/v1/suppliers?q=tanker', corpId)).body)).toEqual([]);
    expect(names((await corp.get('/v1/suppliers?q=Secret', corpId)).body)).toEqual([]);
  });

  it('filters by region, industry, size, years trading, certification and B-BBEE level', async () => {
    const q = async (qs: string) => names((await corp.get(`/v1/suppliers?${qs}`, corpId)).body);
    expect(await q('regions=NW')).toEqual(['Bravo Logistics (Pty) Ltd']);
    expect(await q('regions=GP,NW')).toHaveLength(2);
    expect(await q('industry=mfg')).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(await q('size=small')).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(await q('size=medium')).toEqual([]);
    expect(await q('minYears=5')).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(await q('certification=iso%2045001')).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(await q('bbbeeMax=2')).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect(await q('bbbeeMax=1')).toEqual([]);
    expect(await q('verifiedOnly=true')).toEqual([]);
    expect((await corp.get('/v1/suppliers?size=huge', corpId)).status).toBe(400);
  });

  it('shows the EDIF band only for businesses that choose to show it', async () => {
    await h.db.transaction(async (tx) => {
      await tx.query(`set local session_replication_role = replica`);
      const { rows: [fw] } = await tx.query<{ id: string }>(`select id from edif.framework limit 1`);
      const { rows: [u] } = await tx.query<{ id: string }>(`select id from iam."user" limit 1`);
      await tx.query(`insert into edif.assessment (org_id, framework_id, kind, round, status, overall_score, completed_at, requested_by)
                      values ($1, $2, 'self', 'baseline', 'completed', 3.4, now(), $3)`, [aId, fw.id, u.id]);
    });
    expect((await corp.get('/v1/suppliers?edifMin=3', corpId)).body.results).toEqual([]);
    expect((await b.patch('/v1/organisations/current', { showEdifInSearch: true }, bId)).status).toBe(200);
    expect((await corp.patch('/v1/organisations/current', { showEdifInSearch: true }, corpId)).body.error.code).toBe('not_applicable');
    await a.patch('/v1/organisations/current', { showEdifInSearch: true }, aId);
    const r = await corp.get('/v1/suppliers?edifMin=3', corpId);
    expect(r.body.results.map((x: Result) => [x.name, x.edif])).toEqual([['Alpha Fabrication (Pty) Ltd', { band: 3, name: 'Established', independent: false }]]);
    expect((await corp.get('/v1/suppliers?edifMin=4', corpId)).body.results).toEqual([]);
  });

  it('keeps a shortlist with notes, private to the organisation', async () => {
    expect((await corp.put(`/v1/suppliers/shortlist/${cId}`, {}, corpId)).status).toBe(404);
    expect((await corp.put(`/v1/suppliers/shortlist/${aId}`, { note: 'Good fit for guards on line 3' }, corpId)).status).toBe(200);
    await corp.put(`/v1/suppliers/shortlist/${bId}`, {}, corpId);
    const list = await corp.get('/v1/suppliers/shortlist', corpId);
    expect(list.body.map((x: { name: string; note: string }) => [x.name, x.note]).sort()).toEqual([['Alpha Fabrication (Pty) Ltd', 'Good fit for guards on line 3'], ['Bravo Logistics (Pty) Ltd', '']]);
    expect((await corp.get('/v1/suppliers?q=brackets', corpId)).body.results[0]).toMatchObject({ shortlisted: true, shortlistNote: 'Good fit for guards on line 3' });
    expect((await otherCorp.get('/v1/suppliers/shortlist', otherCorpId)).body).toEqual([]);
    await corp.delete(`/v1/suppliers/shortlist/${bId}`, corpId);
    expect((await corp.get('/v1/suppliers/shortlist', corpId)).body).toHaveLength(1);
  });

  it('lets a business approve part of a request; access is a time-limited grant it can withdraw', async () => {
    const before = await corp.get(`/v1/organisations/${aId}/passport`, corpId);
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body)).toContain('Steel brackets');
    expect(JSON.stringify(before.body)).not.toContain('9 Secret Road');
    const bad = await corp.post('/v1/access-requests', { smmeOrganisationId: aId, tiers: ['shared'], purpose: 'short' }, corpId);
    expect(bad.status).toBe(400);
    expect((await corp.post('/v1/access-requests', { smmeOrganisationId: cId, tiers: ['shared'], purpose: 'We want to see your capability.' }, corpId)).status).toBe(404);
    expect((await newCorp.post('/v1/access-requests', { smmeOrganisationId: aId, tiers: ['shared'], purpose: 'We want to see your capability.' }, newCorpId)).body.error.code).toBe('not_verified');

    const req = await corp.post('/v1/access-requests', { smmeOrganisationId: aId, tiers: ['shared', 'confidential'], purpose: 'Supplier onboarding for conveyor guards on line 3.', durationDays: 90 }, corpId);
    expect(req.status).toBe(201);
    expect(req.body).toMatchObject({ status: 'requested', businessName: 'Alpha Fabrication (Pty) Ltd', requesterName: 'Search Buyer Ltd' });
    expect((await corp.post('/v1/access-requests', { smmeOrganisationId: aId, tiers: ['shared'], purpose: 'Asking a second time, just in case.' }, corpId)).body.error.code).toBe('already_requested');

    const n = await a.get('/v1/notifications', aId);
    expect(n.body.items.some((i: { kind: string; title: string }) => i.kind === 'access.requested' && i.title.startsWith('Search Buyer Ltd'))).toBe(true);
    const received = await a.get('/v1/access-requests?box=received', aId);
    expect(received.body[0]).toMatchObject({ id: req.body.id, purpose: 'Supplier onboarding for conveyor guards on line 3.' });

    expect((await aMember.post(`/v1/access-requests/${req.body.id}/decision`, { decision: 'approved' }, aId)).status).toBe(403);
    expect((await corp.post(`/v1/access-requests/${req.body.id}/decision`, { decision: 'approved' }, corpId)).status).toBe(403);
    const ok = await a.post(`/v1/access-requests/${req.body.id}/decision`, { decision: 'approved', tiers: ['shared'], durationDays: 30, note: 'Financials once we are shortlisted.' }, aId);
    expect(ok.body).toMatchObject({ status: 'approved', responseNote: 'Financials once we are shortlisted.' });
    const days = Math.round((new Date(ok.body.accessEndsAt).getTime() - Date.now()) / 86_400_000);
    expect(days).toBe(30);
    expect((await a.post(`/v1/access-requests/${req.body.id}/decision`, { decision: 'declined' }, aId)).body.error.code).toBe('request_closed');

    const passport = JSON.stringify((await corp.get(`/v1/organisations/${aId}/passport`, corpId)).body);
    expect(passport).toContain('9 Secret Road');
    expect(passport).not.toContain('5-10m');
    expect((await corp.get('/v1/notifications', corpId)).body.items.some((i: { kind: string }) => i.kind === 'access.approved')).toBe(true);
    const grants = await a.get('/v1/consent-grants', aId);
    expect(grants.body.given.find((g: { recipientOrganisationId: string; tiers: string[]; sourceType: string }) => g.recipientOrganisationId === corpId)).toMatchObject({ tiers: ['shared'], sourceType: 'direct' });
    const { rows } = await h.db.query<{ action: string }>(`select action from audit.event where action like 'access.%' or action = 'consent.granted' order by occurred_at`);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['access.requested', 'consent.granted', 'access.request_approved']));
  });

  it('lets a requester withdraw an open request and a business decline one', async () => {
    const r1 = await corp.post('/v1/access-requests', { smmeOrganisationId: bId, tiers: ['shared'], purpose: 'Transport tender for the northern region.' }, corpId);
    expect((await otherCorp.post(`/v1/access-requests/${r1.body.id}/withdraw`, {}, otherCorpId)).status).toBe(404);
    expect((await corp.post(`/v1/access-requests/${r1.body.id}/withdraw`, {}, corpId)).body.status).toBe('withdrawn');
    expect((await b.post(`/v1/access-requests/${r1.body.id}/decision`, { decision: 'approved' }, bId)).body.error.code).toBe('request_closed');
    const r2 = await otherCorp.post('/v1/access-requests', { smmeOrganisationId: bId, tiers: ['confidential'], purpose: 'Due diligence for a fleet finance product.' }, otherCorpId);
    expect((await b.post(`/v1/access-requests/${r2.body.id}/decision`, { decision: 'declined', note: 'Not at this time.' }, bId)).body.status).toBe('declined');
    const sent = await otherCorp.get('/v1/access-requests?box=sent', otherCorpId);
    expect(sent.body[0]).toMatchObject({ status: 'declined', responseNote: 'Not at this time.', businessName: 'Bravo Logistics (Pty) Ltd' });
  });

  it('drops a business from search as soon as it stops listing itself', async () => {
    await b.patch('/v1/organisations/current', { isDiscoverable: false }, bId);
    expect(names((await corp.get('/v1/suppliers', corpId)).body)).toEqual(['Alpha Fabrication (Pty) Ltd']);
    expect((await corp.post('/v1/access-requests', { smmeOrganisationId: bId, tiers: ['shared'], purpose: 'Transport tender for the northern region.' }, corpId)).status).toBe(404);
  });
});
