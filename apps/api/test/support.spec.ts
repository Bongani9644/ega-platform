import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

describe('development partners, engagements and funding', () => {
  let h: Harness;
  let admin: Actor, partner: Actor, otherPartner: Actor, newPartner: Actor, funder: Actor, smme: Actor, smmeMember: Actor, other: Actor;
  let partnerId: string, otherPartnerId: string, newPartnerId: string, funderId: string, smmeId: string, otherId: string;
  let engagementId: string, oppId: string, appId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    partner = Actor.of(h, 'Support Partner', { amr: ['pwd', 'otp'] });
    partnerId = await partner.register('partner', 'Growth Advisers (Pty) Ltd');
    otherPartner = Actor.of(h, 'Other Partner', { amr: ['pwd', 'otp'] });
    otherPartnerId = await otherPartner.register('partner', 'Other Advisers (Pty) Ltd');
    newPartner = Actor.of(h, 'New Partner', { amr: ['pwd', 'otp'] });
    newPartnerId = await newPartner.register('partner', 'Unverified Advisers (Pty) Ltd');
    funder = Actor.of(h, 'Support Funder', { amr: ['pwd', 'otp'] });
    funderId = await funder.register('funder', 'Growth Finance (Pty) Ltd');
    for (const [a, id] of [[partner, partnerId], [otherPartner, otherPartnerId], [funder, funderId]] as const) await verify(h, admin, a, id);
    smme = Actor.of(h, 'Support Smme');
    smmeId = await smme.register('smme', 'Support Works (Pty) Ltd');
    await smme.put('/v1/passport/sections/company', { fields: { 'company.physical_address': { value: '7 Shared Street' } } }, smmeId);
    const inv = await smme.post('/v1/organisations/current/invitations', { email: 'support.member@example.test', roleKey: 'smme.member' }, smmeId);
    smmeMember = Actor.of(h, 'Support Member');
    await smmeMember.post('/v1/invitations/accept', { token: inv.body.devToken });
    other = Actor.of(h, 'Support Other');
    otherId = await other.register('smme', 'Other Works (Pty) Ltd');
  });
  afterAll(() => h?.close());

  it('lists only verified partners and funders that have a profile', async () => {
    expect((await smme.put('/v1/partner-profile', { kinds: ['mentor'] }, smmeId)).status).toBe(403);
    expect((await partner.put('/v1/partner-profile', { kinds: ['business_adviser'], services: ['made_up'] }, partnerId)).body.error.code).toBe('unknown_service');
    await partner.put('/v1/partner-profile', { kinds: ['business_adviser', 'mentor'], services: ['financial_management', 'mentorship'], regions: ['GP'],
      specialisations: 'Costing, pricing and management accounts', description: 'Advisers for small manufacturers.', fees: 'Free through sponsored programmes' }, partnerId);
    await otherPartner.put('/v1/partner-profile', { kinds: ['training_provider'], services: ['certification'], accepting: false }, otherPartnerId);
    await newPartner.put('/v1/partner-profile', { kinds: ['mentor'], services: ['mentorship'] }, newPartnerId);
    expect((await funder.put('/v1/funder-profile', { fundingTypes: ['working_capital'], minAmount: 500000, maxAmount: 100000 }, funderId)).body.error.code).toBe('invalid_range');
    await funder.put('/v1/funder-profile', { fundingTypes: ['working_capital', 'loan'], minAmount: 100000, maxAmount: 2000000, sectors: ['Manufacturing'],
      description: 'Working capital for businesses with contracts.', readinessGuidance: 'Have six months of bank statements and a signed contract ready.' }, funderId);

    const all = await smme.get('/v1/support-directory', smmeId);
    expect(all.body.map((x: { name: string }) => x.name).sort()).toEqual(['Growth Advisers (Pty) Ltd', 'Growth Finance (Pty) Ltd', 'Other Advisers (Pty) Ltd']);
    expect((await smme.get('/v1/support-directory?service=mentorship', smmeId)).body.map((x: { name: string }) => x.name)).toEqual(['Growth Advisers (Pty) Ltd']);
    expect((await smme.get('/v1/support-directory?kind=funder', smmeId)).body[0].funder).toMatchObject({ minAmount: 100000, readinessGuidance: expect.stringContaining('bank statements') });
    expect((await smme.get('/v1/support-directory?kind=mentor', smmeId)).body.map((x: { name: string }) => x.name)).toEqual(['Growth Advisers (Pty) Ltd']);
  });

  it('opens a business\'s shared information to a partner only once it accepts, for that engagement only', async () => {
    const msg = 'We need help with costing and monthly management accounts.';
    expect((await smmeMember.post('/v1/engagements', { partnerOrganisationId: partnerId, message: msg, consent: true }, smmeId)).status).toBe(403);
    expect((await smme.post('/v1/engagements', { partnerOrganisationId: partnerId, message: msg }, smmeId)).status).toBe(400);
    expect((await smme.post('/v1/engagements', { partnerOrganisationId: newPartnerId, message: msg, consent: true }, smmeId)).status).toBe(404);
    expect((await smme.post('/v1/engagements', { partnerOrganisationId: otherPartnerId, message: msg, consent: true }, smmeId)).body.error.code).toBe('not_accepting');
    const req = await smme.post('/v1/engagements', { partnerOrganisationId: partnerId, services: ['financial_management'], message: msg, consent: true }, smmeId);
    expect(req.status).toBe(201);
    engagementId = req.body.id;
    expect(req.body).toMatchObject({ status: 'requested', partnerName: 'Growth Advisers (Pty) Ltd', shareTiers: ['platform', 'shared'] });
    expect((await smme.post('/v1/engagements', { partnerOrganisationId: partnerId, message: msg, consent: true }, smmeId)).body.error.code).toBe('already_open');

    expect((await partner.get(`/v1/organisations/${smmeId}/passport`, partnerId)).status).toBe(404);
    expect((await partner.get('/v1/notifications', partnerId)).body.items.some((n: { kind: string }) => n.kind === 'engagement.requested')).toBe(true);
    expect((await otherPartner.get(`/v1/engagements/${engagementId}`, otherPartnerId)).status).toBe(404);
    expect((await partner.post(`/v1/engagements/${engagementId}/sessions`, { interventionKey: 'mentorship', sessionType: 'mentoring', deliveredOn: '2026-12-01', description: 'Too early' }, partnerId)).body.error.code).toBe('not_active');

    const ok = await partner.post(`/v1/engagements/${engagementId}/response`, { decision: 'accept', response: 'Happy to help. First session next week.' }, partnerId);
    expect(ok.body).toMatchObject({ status: 'active', can: { record: true, viewPassport: true } });
    expect(JSON.stringify((await partner.get(`/v1/organisations/${smmeId}/passport`, partnerId)).body)).toContain('7 Shared Street');
    expect((await smme.get('/v1/notifications', smmeId)).body.items.some((n: { kind: string }) => n.kind === 'engagement.accepted')).toBe(true);
    const grants = await smme.get('/v1/consent-grants', smmeId);
    expect(grants.body.given.find((g: { recipientOrganisationId: string }) => g.recipientOrganisationId === partnerId)).toMatchObject({ sourceType: 'engagement', status: 'active' });
  });

  it('lets the partner record sessions linked to plan actions and write progress reports the business sees', async () => {
    // the business names this partner on an action in its development plan
    const { rows: [u] } = await h.db.query<{ id: string }>(`select id from iam."user" limit 1`);
    const { rows: [plan] } = await h.db.query<{ id: string }>(`insert into edif.plan (org_id, title, created_by) values ($1, 'Plan', $2) returning id`, [smmeId, u.id]);
    const { rows: [item] } = await h.db.query<{ id: string }>(
      `insert into edif.plan_item (plan_id, gap, action, provider_org_id, created_by, status) values ($1, 'No monthly accounts', 'Set up monthly management accounts', $2, $3, 'in_progress') returning id`,
      [plan.id, partnerId, u.id]);
    const e = await partner.get(`/v1/engagements/${engagementId}`, partnerId);
    expect(e.body.planActions).toEqual([expect.objectContaining({ id: item.id, action: 'Set up monthly management accounts' })]);
    const s = await partner.post(`/v1/engagements/${engagementId}/sessions`, {
      interventionKey: 'financial_management', sessionType: 'advisory', deliveredOn: '2026-12-10', hours: 2, description: 'Set up a chart of accounts and a monthly close checklist.', planItemId: item.id,
    }, partnerId);
    expect(s.status).toBe(201);
    expect(s.body.sessions[0]).toMatchObject({ interventionName: 'Financial management support', hours: 2, planItemId: item.id });
    expect((await smme.post(`/v1/engagements/${engagementId}/sessions`, { interventionKey: 'mentorship', sessionType: 'mentoring', deliveredOn: '2026-12-01', description: 'Not allowed' }, smmeId)).status).toBe(403);
    await partner.post(`/v1/engagements/${engagementId}/reports`, { periodLabel: 'December 2026', progress: 'Chart of accounts in place; first monthly close done.', nextSteps: 'Cash-flow forecast in January.' }, partnerId);
    const seen = await smme.get(`/v1/engagements/${engagementId}`, smmeId);
    expect(seen.body.reports[0]).toMatchObject({ periodLabel: 'December 2026' });
    expect(seen.body.sessions).toHaveLength(1);
    const biz = await partner.get('/v1/partner/businesses', partnerId);
    expect(biz.body).toEqual([expect.objectContaining({ route: 'engagement', businessName: 'Support Works (Pty) Ltd', sessions: 1, lastSession: '2026-12-10' })]);
  });

  it('ends sharing when the engagement ends, and takes one review from the business', async () => {
    expect((await smme.post(`/v1/engagements/${engagementId}/review`, { rating: 5 }, smmeId)).body.error.code).toBe('cannot_review');
    const done = await smme.post(`/v1/engagements/${engagementId}/close`, { outcome: 'completed', reason: 'Accounts are running well now.' }, smmeId);
    expect(done.body.status).toBe('completed');
    expect((await partner.get(`/v1/organisations/${smmeId}/passport`, partnerId)).status).toBe(404);
    expect((await partner.post(`/v1/engagements/${engagementId}/reports`, { periodLabel: 'Late', progress: 'Should not be accepted now.' }, partnerId)).body.error.code).toBe('not_active');
    expect((await smme.post(`/v1/engagements/${engagementId}/review`, { rating: 5, comment: 'Practical and patient.' }, smmeId)).status).toBe(201);
    expect((await smme.post(`/v1/engagements/${engagementId}/review`, { rating: 1 }, smmeId)).body.error.code).toBe('cannot_review');
    await partner.post(`/v1/engagements/${engagementId}/review/response`, { response: 'Thank you, it was a pleasure.' }, partnerId);
    expect((await smme.get(`/v1/engagements/${engagementId}`, smmeId)).body.review).toMatchObject({ rating: 5, partnerResponse: 'Thank you, it was a pleasure.' });
    // one review is not enough to show an average
    const d = await other.get('/v1/support-directory?kind=partner', otherId);
    expect(d.body.find((x: { name: string }) => x.name === 'Growth Advisers (Pty) Ltd').partner).toMatchObject({ reviews: 1, rating: null });
  });

  it('keeps EGA referrals invisible to the partner until the business accepts', async () => {
    expect((await partner.post('/v1/engagements/referrals', { smmeOrganisationId: otherId, partnerOrganisationId: partnerId, message: 'EGA thinks this partner can help.' }, partnerId)).status).toBe(403);
    const ref = await admin.post('/v1/engagements/referrals', { smmeOrganisationId: otherId, partnerOrganisationId: partnerId, services: ['mentorship'], message: 'They mentor small manufacturers like you.' }, h.egaOrgId);
    expect(ref.body).toMatchObject({ status: 'proposed', referredBy: 'Enterprise Growth Alliance' });
    expect((await partner.get(`/v1/engagements/${ref.body.id}`, partnerId)).status).toBe(404);
    expect((await partner.get('/v1/engagements', partnerId)).body.map((e: { id: string }) => e.id)).not.toContain(ref.body.id);
    expect((await other.post(`/v1/engagements/${ref.body.id}/referral-answer`, { decision: 'accept' }, otherId)).body.error.code).toBe('consent_required');
    expect((await other.post(`/v1/engagements/${ref.body.id}/referral-answer`, { decision: 'accept', consent: true }, otherId)).body.status).toBe('requested');
    expect((await partner.get(`/v1/engagements/${ref.body.id}`, partnerId)).body).toMatchObject({ status: 'requested', origin: 'ega_referral' });
    expect((await partner.post(`/v1/engagements/${ref.body.id}/response`, { decision: 'decline', response: 'We are full until March.' }, partnerId)).body.status).toBe('declined');
    expect((await partner.get(`/v1/organisations/${otherId}/passport`, partnerId)).status).toBe(404);
  });

  it('keeps requested, approved and paid-out funding apart, and never lets payments exceed the approval', async () => {
    const opp = await funder.post('/v1/opportunities', {
      kind: 'funding', title: 'Working capital for contract holders', summary: 'Short-term working capital for businesses with signed contracts.',
      benefits: ['Working capital'], requiredDocuments: [], questions: [], shareTiers: ['platform', 'shared'], closesAt: inDays(30),
    }, funderId);
    oppId = opp.body.id;
    await funder.post(`/v1/opportunities/${oppId}/publish`, {}, funderId);

    expect((await other.post('/v1/funding/referrals', { opportunityId: oppId, smmeOrganisationId: smmeId }, otherId)).status).toBe(403);
    expect((await partner.post('/v1/funding/referrals', { opportunityId: oppId, smmeOrganisationId: smmeId }, partnerId)).status).toBe(403); // engagement has ended
    expect((await admin.post('/v1/funding/referrals', { opportunityId: oppId, smmeOrganisationId: smmeId, note: 'Your new contract may qualify.' }, h.egaOrgId)).status).toBe(201);
    expect((await smme.get('/v1/funding/referrals', smmeId)).body[0]).toMatchObject({ title: 'Working capital for contract holders', referredBy: 'Enterprise Growth Alliance' });

    const a = await smme.post(`/v1/opportunities/${oppId}/applications`, {}, smmeId);
    appId = a.body.id;
    expect((await smme.patch(`/v1/applications/${appId}`, { requestedAmount: 450000 }, smmeId)).body.requestedAmount).toBe(450000);
    await smme.post(`/v1/applications/${appId}/submit`, { consent: true }, smmeId);

    expect((await funder.put(`/v1/funding/applications/${appId}/decision`, { approvedAmount: 400000, decidedOn: '2026-12-15' }, funderId)).body.error.code).toBe('not_successful');
    await funder.post(`/v1/applications/${appId}/status`, { status: 'successful' }, funderId);
    let p = await funder.get(`/v1/funding/opportunities/${oppId}/pipeline`, funderId);
    expect(p.body.applications[0].stage).toBe('approved_amount_missing');
    expect((await funder.post(`/v1/funding/applications/${appId}/disbursements`, { amount: 1000, paidOn: '2026-12-16' }, funderId)).body.error.code).toBe('no_approval');
    expect((await funder.put(`/v1/funding/applications/${appId}/decision`, { approvedAmount: 400000, decidedOn: '2026-12-15', conditions: 'Paid in two tranches.' }, funderId)).body.approved).toMatchObject({ amount: 400000 });
    await funder.post(`/v1/funding/applications/${appId}/disbursements`, { amount: 250000, paidOn: '2026-12-16', reference: 'T1' }, funderId);
    expect((await funder.post(`/v1/funding/applications/${appId}/disbursements`, { amount: 200000, paidOn: '2026-12-20' }, funderId)).body.error.code).toBe('over_approved');
    expect((await funder.put(`/v1/funding/applications/${appId}/decision`, { approvedAmount: 200000, decidedOn: '2026-12-15' }, funderId)).body.error.code).toBe('below_paid');
    expect((await otherPartner.put(`/v1/funding/applications/${appId}/decision`, { approvedAmount: 1, decidedOn: '2026-12-15' }, otherPartnerId)).status).toBe(403);

    p = await funder.get(`/v1/funding/opportunities/${oppId}/pipeline`, funderId);
    expect(p.body.summary).toMatchObject({ referred: 1, applied: 1, approved: 1, approvedAmount: 400000, disbursed: 1, disbursedAmount: 250000, requestedAmount: 450000 });
    expect(p.body.applications[0]).toMatchObject({ stage: 'disbursed', requested: 450000, approved: 400000, paid: 250000, tranches: 1, referred: true });
    const mine = await smme.get(`/v1/funding/applications/${appId}`, smmeId);
    expect(mine.body).toMatchObject({ requested: 450000, approved: { amount: 400000 }, paid: 250000, notice: expect.stringContaining('does not guarantee') });
    expect((await smme.get('/v1/notifications', smmeId)).body.items.some((n: { kind: string }) => n.kind === 'funding.disbursed')).toBe(true);
    const csv = await funder.get(`/v1/funding/opportunities/${oppId}/pipeline.csv`, funderId);
    expect(csv.text).toContain('An approval is not a payment.');
    expect(csv.text).toContain('Support Works (Pty) Ltd,,disbursed,450000,400000');
    expect((await other.get(`/v1/funding/applications/${appId}`, otherId)).status).toBe(404);
  });
});
