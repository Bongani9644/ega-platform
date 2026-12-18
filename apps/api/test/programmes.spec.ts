import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = (t: string) => Buffer.from(`%PDF-1.4\n% ${t}\n%%EOF\n`);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

const OPPORTUNITY = {
  kind: 'programme',
  title: 'Supplier development programme 2027',
  summary: 'Twelve months of support to become ready to supply industrial buyers.',
  benefits: ['Advisory support'],
  requiredDocuments: [],
  questions: [],
  shareTiers: ['platform', 'shared'],
  places: 10,
  closesAt: inDays(30),
};

const PROGRAMME = {
  title: 'Supplier development programme 2027',
  category: 'supplier_development',
  objectives: 'Help manufacturers become ready to supply industrial buyers.',
  places: 3,
  supportValue: 'Advisory support and buyer introductions',
  interventionKeys: ['supplier_readiness', 'mentorship'],
  indicatorKeys: ['revenue', 'jobs'],
  reportingFrequency: 'quarterly',
};

describe('programmes, delivery and impact', () => {
  let h: Harness;
  let admin: Actor, corp: Actor, otherCorp: Actor, partnerA: Actor, partnerB: Actor, partnerC: Actor;
  let corpId: string, otherCorpId: string, partnerAId: string, partnerBId: string, partnerCId: string;
  const smmes: { actor: Actor; id: string; appId?: string; benId?: string }[] = [];
  let oppId: string, progId: string, milestoneId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    corp = Actor.of(h, 'Prog Corp', { amr: ['pwd', 'otp'] });
    corpId = await corp.register('corporate', 'Prog Industrial Ltd');
    otherCorp = Actor.of(h, 'Prog Other', { amr: ['pwd', 'otp'] });
    otherCorpId = await otherCorp.register('corporate', 'Prog Other Ltd');
    partnerA = Actor.of(h, 'Prog Partner A', { amr: ['pwd', 'otp'] });
    partnerAId = await partnerA.register('partner', 'Alpha Advisory (Pty) Ltd');
    partnerB = Actor.of(h, 'Prog Partner B', { amr: ['pwd', 'otp'] });
    partnerBId = await partnerB.register('partner', 'Beta Advisory (Pty) Ltd');
    partnerC = Actor.of(h, 'Prog Partner C', { amr: ['pwd', 'otp'] });
    partnerCId = await partnerC.register('partner', 'Unverified Advisory (Pty) Ltd');
    for (const [a, id] of [[corp, corpId], [partnerA, partnerAId], [partnerB, partnerBId]] as const) await verify(h, admin, a, id);
    for (let i = 1; i <= 4; i++) {
      const actor = Actor.of(h, `Prog Smme ${['One', 'Two', 'Three', 'Four'][i - 1]}`);
      smmes.push({ actor, id: await actor.register('smme', `Prog Works ${i} (Pty) Ltd`) });
    }
    const opp = await corp.post('/v1/opportunities', OPPORTUNITY, corpId);
    oppId = opp.body.id;
    await corp.post(`/v1/opportunities/${oppId}/publish`, {}, corpId);
    for (const s of smmes) {
      const a = await s.actor.post(`/v1/opportunities/${oppId}/applications`, {}, s.id);
      s.appId = a.body.id;
      await s.actor.post(`/v1/applications/${s.appId}/submit`, { consent: true }, s.id);
    }
    for (const s of smmes.slice(0, 3)) await corp.post(`/v1/applications/${s.appId}/status`, { status: 'successful' }, corpId);
  });
  afterAll(() => h?.close());

  it('creates a draft programme linked to the provider\'s own opportunity, and needs a start date and indicators to start', async () => {
    expect((await smmes[0].actor.post('/v1/programmes', PROGRAMME, smmes[0].id)).status).toBe(403);
    expect((await partnerA.post('/v1/programmes', PROGRAMME, partnerAId)).status).toBe(403);
    expect((await otherCorp.post('/v1/programmes', { ...PROGRAMME, opportunityId: oppId }, otherCorpId)).body.error.code).toBe('invalid_opportunity');
    expect((await corp.post('/v1/programmes', { ...PROGRAMME, indicatorKeys: ['made_up'] }, corpId)).body.error.code).toBe('unknown_option');

    const created = await corp.post('/v1/programmes', { ...PROGRAMME, opportunityId: oppId }, corpId);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'draft', yourRole: 'owner', opportunity: { id: oppId }, edifRounds: ['baseline', 'progress', 'completion'] });
    progId = created.body.id;
    expect((await corp.post('/v1/programmes', { ...PROGRAMME, opportunityId: oppId }, corpId)).body.error.code).toBe('opportunity_linked');

    expect((await corp.patch(`/v1/programmes/${progId}`, { status: 'active' }, corpId)).body.error.code).toBe('programme_incomplete');
    expect((await corp.patch(`/v1/programmes/${progId}`, { status: 'completed' }, corpId)).body.error.code).toBe('invalid_transition');
    const cands = await corp.get(`/v1/programmes/${progId}/candidates`, corpId);
    expect(cands.body.map((c: { name: string }) => c.name).sort()).toEqual(['Prog Works 1 (Pty) Ltd', 'Prog Works 2 (Pty) Ltd', 'Prog Works 3 (Pty) Ltd']);
    expect((await corp.post(`/v1/programmes/${progId}/participants`, { applicationId: smmes[0].appId }, corpId)).body.error.code).toBe('programme_not_active');
    const started = await corp.patch(`/v1/programmes/${progId}`, { status: 'active', startsOn: '2027-01-15', endsOn: '2027-12-15' }, corpId);
    expect(started.body).toMatchObject({ status: 'active', startsOn: '2027-01-15' });
  });

  it('enrols only businesses with a successful application, within the places available, and tells them', async () => {
    expect((await corp.post(`/v1/programmes/${progId}/participants`, { applicationId: smmes[3].appId }, corpId)).body.error.code).toBe('not_successful');
    for (const s of smmes.slice(0, 3)) {
      const r = await corp.post(`/v1/programmes/${progId}/participants`, { applicationId: s.appId }, corpId);
      expect(r.status).toBe(201);
      s.benId = r.body.participants.find((p: { organisation: { id: string } }) => p.organisation.id === s.id).id;
    }
    expect((await corp.post(`/v1/programmes/${progId}/participants`, { applicationId: smmes[0].appId }, corpId)).body.error.code).toBe('already_enrolled');
    await corp.post(`/v1/applications/${smmes[3].appId}/status`, { status: 'successful' }, corpId);
    expect((await corp.post(`/v1/programmes/${progId}/participants`, { applicationId: smmes[3].appId }, corpId)).body.error.code).toBe('programme_full');

    const n = await smmes[0].actor.get('/v1/notifications', smmes[0].id);
    expect(n.body.items.some((i: { kind: string; link: string }) => i.kind === 'programme.enrolled' && i.link === `/app/w/${smmes[0].id}/programmes/${progId}`)).toBe(true);
  });

  it('shows each business only its own place on the programme, and nothing to outsiders', async () => {
    const mine = await smmes[0].actor.get(`/v1/programmes/${progId}`, smmes[0].id);
    expect(mine.body.yourRole).toBe('beneficiary');
    expect(mine.body.participants.map((p: { organisation: { id: string } }) => p.organisation.id)).toEqual([smmes[0].id]);
    expect((await smmes[3].actor.get(`/v1/programmes/${progId}`, smmes[3].id)).status).toBe(404);
    expect((await otherCorp.get(`/v1/programmes/${progId}`, otherCorpId)).status).toBe(404);
    expect((await otherCorp.get('/v1/programmes', otherCorpId)).body).toEqual([]);
    expect((await smmes[1].actor.get(`/v1/programme-participants/${smmes[0].benId}`, smmes[1].id)).status).toBe(404);
  });

  it('assigns only verified partners, who see and work with only their assigned businesses', async () => {
    expect((await corp.post(`/v1/programmes/${progId}/assignments`, { beneficiaryId: smmes[0].benId, partnerOrganisationId: partnerCId }, corpId)).body.error.code).toBe('invalid_partner');
    const dir = await corp.get('/v1/programme-partners', corpId);
    expect(dir.body.map((p: { name: string }) => p.name)).toEqual(['Alpha Advisory (Pty) Ltd', 'Beta Advisory (Pty) Ltd']);
    for (const s of smmes.slice(0, 2)) {
      expect((await corp.post(`/v1/programmes/${progId}/assignments`, { beneficiaryId: s.benId, partnerOrganisationId: partnerAId, role: 'Mentor' }, corpId)).status).toBe(201);
    }
    const seen = await partnerA.get(`/v1/programmes/${progId}`, partnerAId);
    expect(seen.body.yourRole).toBe('partner');
    expect(seen.body.participants.map((p: { organisation: { id: string } }) => p.organisation.id).sort()).toEqual([smmes[0].id, smmes[1].id].sort());
    expect((await partnerB.get(`/v1/programmes/${progId}`, partnerBId)).status).toBe(404);
    expect((await partnerA.get(`/v1/programme-participants/${smmes[2].benId}`, partnerAId)).status).toBe(404);
    expect((await partnerA.get('/v1/notifications', partnerAId)).body.items.some((i: { kind: string }) => i.kind === 'programme.partner_assigned')).toBe(true);

    const support = { interventionKey: 'mentorship', deliveredOn: '2027-02-10', hours: 2, description: 'Monthly mentoring on pricing and quoting.' };
    expect((await partnerA.post(`/v1/programme-participants/${smmes[0].benId}/deliveries`, support, partnerAId)).status).toBe(201);
    expect((await partnerA.post(`/v1/programme-participants/${smmes[2].benId}/deliveries`, support, partnerAId)).status).toBe(404);
    expect((await partnerB.post(`/v1/programme-participants/${smmes[0].benId}/deliveries`, support, partnerBId)).status).toBe(404);
    expect((await smmes[0].actor.post(`/v1/programme-participants/${smmes[0].benId}/deliveries`, support, smmes[0].id)).status).toBe(403);
    expect((await partnerA.post(`/v1/programme-participants/${smmes[0].benId}/deliveries`, { ...support, interventionKey: 'nope' }, partnerAId)).body.error.code).toBe('unknown_option');
    await corp.post(`/v1/programme-participants/${smmes[2].benId}/deliveries`, { ...support, interventionKey: 'supplier_readiness', hours: 4 }, corpId);
  });

  it('tracks milestones, recorded by the owner or an assigned partner', async () => {
    const withMs = await corp.post(`/v1/programmes/${progId}/milestones`, { title: 'Supplier registration complete', dueOn: '2027-04-30' }, corpId);
    milestoneId = withMs.body.milestones[0].id;
    expect((await partnerA.post(`/v1/programmes/${progId}/milestones`, { title: 'Not allowed' }, partnerAId)).status).toBe(403);
    const done = await partnerA.put(`/v1/programme-milestones/${milestoneId}/progress/${smmes[0].benId}`, { status: 'done', note: 'Registered on the buyer portal.' }, partnerAId);
    expect(done.body.milestones[0]).toMatchObject({ status: 'done', updatedBy: 'Alpha Advisory (Pty) Ltd' });
    expect((await corp.get(`/v1/programme-participants/${smmes[0].benId}`, corpId)).body.milestones[0].updatedBy).toBe('Alpha Advisory (Pty) Ltd');
    expect((await smmes[0].actor.put(`/v1/programme-milestones/${milestoneId}/progress/${smmes[0].benId}`, { status: 'done' }, smmes[0].id)).status).toBe(403);
    const detail = await corp.get(`/v1/programmes/${progId}`, corpId);
    expect(detail.body.milestones[0].done).toBe(1);
  });

  it('records figures with their evidence; only the owner can mark them independently verified', async () => {
    const [s1, s2, s3] = smmes;
    expect((await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 100000, evidenceQuality: 'independently_verified' }, s1.id)).body.error.code).toBe('cannot_verify');
    expect((await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 100000, evidenceQuality: 'documented' }, s1.id)).body.error.code).toBe('evidence_required');
    expect((await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'customers', period: 'baseline', value: 4 }, s1.id)).body.error.code).toBe('unknown_option');
    expect((await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: 'Q2', value: 4 }, s1.id)).status).toBe(400);
    expect((await s1.actor.put(`/v1/programme-participants/${s2.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 4 }, s1.id)).status).toBe(404);

    const doc = await s1.actor.upload('/v1/documents', { name: 'statements.pdf', bytes: PDF('statements') }, { categoryKey: 'registration' }, s1.id);
    const otherDoc = await s2.actor.upload('/v1/documents', { name: 'other.pdf', bytes: PDF('other') }, { categoryKey: 'registration' }, s2.id);
    expect((await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 100000, evidenceQuality: 'documented', documentId: otherDoc.body.id }, s1.id)).body.error.code).toBe('invalid_document');
    await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 100000, evidenceQuality: 'documented', documentId: doc.body.id }, s1.id);
    const q2 = await s1.actor.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'revenue', period: '2027-Q2', value: 150000, evidenceQuality: 'documented', documentId: doc.body.id }, s1.id);
    expect(q2.status).toBe(200);
    expect(q2.body.can).toMatchObject({ report: true, verify: false, record: false });

    // a partner reports for its business; the business reports its own
    await partnerA.put(`/v1/programme-participants/${s2.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 200000 }, partnerAId);
    await s2.actor.put(`/v1/programme-participants/${s2.benId}/indicators`, { indicatorKey: 'revenue', period: '2027-Q2', value: 220000 }, s2.id);
    await s3.actor.put(`/v1/programme-participants/${s3.benId}/indicators`, { indicatorKey: 'revenue', period: 'baseline', value: 50000, evidenceQuality: 'estimated' }, s3.id);
    await s3.actor.put(`/v1/programme-participants/${s3.benId}/indicators`, { indicatorKey: 'revenue', period: '2027-Q2', value: 40000 }, s3.id);
    for (const s of [s1, s2]) {
      await s.actor.put(`/v1/programme-participants/${s.benId}/indicators`, { indicatorKey: 'jobs', period: 'baseline', value: 5 }, s.id);
      await s.actor.put(`/v1/programme-participants/${s.benId}/indicators`, { indicatorKey: 'jobs', period: '2027-Q2', value: 7 }, s.id);
    }
    expect((await partnerB.put(`/v1/programme-participants/${s1.benId}/indicators`, { indicatorKey: 'jobs', period: 'baseline', value: 1 }, partnerBId)).status).toBe(404);

    const record = await corp.get(`/v1/programme-participants/${s1.benId}`, corpId);
    const reportId = record.body.indicators.find((r: { period: string; indicatorKey: string }) => r.period === '2027-Q2' && r.indicatorKey === 'revenue').id;
    expect((await partnerA.post(`/v1/programme-indicator-reports/${reportId}/verify`, {}, partnerAId)).status).toBe(403);
    const verified = await corp.post(`/v1/programme-indicator-reports/${reportId}/verify`, {}, corpId);
    expect(verified.body.indicators.find((r: { id: string }) => r.id === reportId)).toMatchObject({ evidenceQuality: 'independently_verified', verifiedBy: 'Prog Industrial Ltd', reportedBy: 'Prog Works 1 (Pty) Ltd' });
    // the partner sees who reported, including the business itself
    const seenByPartner = await partnerA.get(`/v1/programme-participants/${s2.benId}`, partnerAId);
    expect(seenByPartner.body.indicators.map((r: { reportedBy: string }) => r.reportedBy).sort()).toEqual(['Alpha Advisory (Pty) Ltd', 'Prog Works 2 (Pty) Ltd', 'Prog Works 2 (Pty) Ltd', 'Prog Works 2 (Pty) Ltd']);
  });

  it('records funding and contracts, keeping approved and paid-out funding apart', async () => {
    const s1 = smmes[0];
    expect((await s1.actor.post(`/v1/programme-participants/${s1.benId}/results`, { kind: 'funding_approved', occurredOn: '2027-03-01', description: 'Working capital loan approved' }, s1.id)).body.error.code).toBe('amount_required');
    await s1.actor.post(`/v1/programme-participants/${s1.benId}/results`, { kind: 'funding_approved', amount: 250000, occurredOn: '2027-03-01', description: 'Working capital loan approved', counterparty: 'Demo Fund' }, s1.id);
    await s1.actor.post(`/v1/programme-participants/${s1.benId}/results`, { kind: 'funding_disbursed', amount: 100000, occurredOn: '2027-04-01', description: 'First tranche paid' }, s1.id);
    await corp.post(`/v1/programme-participants/${smmes[1].benId}/results`, { kind: 'contract_awarded', amount: 80000, occurredOn: '2027-05-01', description: 'Purchase order for brackets' }, corpId);
  });

  it('reports impact with evidence quality and suppresses figures from fewer than three businesses', async () => {
    expect((await smmes[0].actor.get(`/v1/programmes/${progId}/impact`, smmes[0].id)).status).toBe(403);
    expect((await partnerA.get(`/v1/programmes/${progId}/impact`, partnerAId)).status).toBe(403);

    const all = await corp.get(`/v1/programmes/${progId}/impact`, corpId);
    expect(all.status).toBe(200);
    expect(all.body.query).toMatchObject({ from: 'baseline', to: '2027-Q2', evidence: 'all' });
    expect(all.body.outputs).toMatchObject({ enrolled: 3, active: 3, sessions: 2, supportHours: 6, mentorshipHours: 2, milestones: { done: 1, total: 3 } });
    const revenue = all.body.outcomes.find((o: { key: string }) => o.key === 'revenue');
    expect(revenue).toMatchObject({ shown: true, businesses: 3, from: 350000, to: 410000, change: 60000, evidence: { independently_verified: 1, documented: 0, self_reported: 2, estimated: 0 } });
    expect(all.body.outcomes.find((o: { key: string }) => o.key === 'jobs')).toMatchObject({ shown: false, reportedBy: 2 });
    expect(all.body.results.fundingApproved).toMatchObject({ count: 1, amount: 250000 });
    expect(all.body.results.fundingPaidOut).toMatchObject({ count: 1, amount: 100000 });
    expect(all.body.results.contractsAwarded).toMatchObject({ count: 1, amount: 80000 });
    expect(all.body.edif.dimensions).toEqual([]);
    expect(all.body.notes.join(' ')).toMatch(/not attributed to the programme alone/);

    const strict = await corp.get(`/v1/programmes/${progId}/impact?evidence=documented`, corpId);
    expect(strict.body.outcomes.find((o: { key: string }) => o.key === 'revenue').shown).toBe(false);
    expect(strict.body.results.fundingApproved.count).toBe(0);

    expect((await admin.get(`/v1/programmes/${progId}/impact`, h.egaOrgId)).status).toBe(200);
    const csv = await corp.get(`/v1/programmes/${progId}/impact.csv`, corpId);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Outcomes,Revenue,3,350000,410000,60000');
    expect(csv.text).toContain('fewer than 3 businesses');
  });

  it('asks participants to complete an EDIF round without scoring anyone', async () => {
    const r = await corp.post(`/v1/programmes/${progId}/edif-rounds`, { round: 'progress' }, corpId);
    expect(r.body.notified).toBe(3);
    await corp.post(`/v1/programmes/${progId}/edif-rounds`, { round: 'progress' }, corpId);
    const n = await smmes[2].actor.get('/v1/notifications', smmes[2].id);
    expect(n.body.items.filter((i: { kind: string }) => i.kind === 'programme.edif_round')).toHaveLength(1);
  });

  it('compares EDIF dimension scores between rounds for businesses with both rounds on the same framework version', async () => {
    // Completed assessments are inserted directly; scoring itself is covered by the EDIF tests.
    await h.db.transaction(async (tx) => {
      await tx.query(`set local session_replication_role = replica`);
      const { rows: [fw] } = await tx.query<{ id: string }>(`select id from edif.framework limit 1`);
      const { rows: dims } = await tx.query<{ id: string }>(`select id from edif.dimension where framework_id = $1 order by position limit 2`, [fw.id]);
      const { rows: [u] } = await tx.query<{ id: string }>(`select id from iam."user" limit 1`);
      for (const [i, s] of smmes.slice(0, 3).entries()) {
        for (const [round, base] of [['baseline', 2], ['progress', 3]] as const) {
          const { rows: [a] } = await tx.query<{ id: string }>(
            `insert into edif.assessment (org_id, framework_id, kind, round, status, overall_score, completed_at, requested_by)
             values ($1, $2, 'self', $3, 'completed', $4, now() + ($5 || ' minutes')::interval, $6) returning id`, [s.id, fw.id, round, base, String(i), u.id]);
          for (const d of dims) await tx.query(`insert into edif.dimension_score (assessment_id, dimension_id, score, calculated, confidence) values ($1, $2, $3, $3, 'medium')`, [a.id, d.id, base + i * 0.5]);
        }
      }
    });
    const r = await corp.get(`/v1/programmes/${progId}/impact?edifFrom=baseline&edifTo=progress`, corpId);
    expect(r.body.edif.dimensions).toHaveLength(2);
    expect(r.body.edif.dimensions[0]).toMatchObject({ name: 'Business Strategy', businesses: 3, from: 2.5, to: 3.5, frameworkVersion: '1.0' });
    const record = await partnerA.get(`/v1/programme-participants/${smmes[0].benId}`, partnerAId);
    expect(record.body.edif.map((e: { round: string; overallScore: number }) => [e.round, e.overallScore])).toEqual([['baseline', 2], ['progress', 3]]);
  });

  it('needs a reason when a business leaves', async () => {
    expect((await corp.patch(`/v1/programme-participants/${smmes[2].benId}`, { status: 'exited' }, corpId)).body.error.code).toBe('reason_required');
    const r = await corp.patch(`/v1/programme-participants/${smmes[2].benId}`, { status: 'exited', reason: 'The business relocated outside the region.' }, corpId);
    expect(r.body.participants.find((p: { id: string }) => p.id === smmes[2].benId)).toMatchObject({ status: 'exited', endReason: 'The business relocated outside the region.' });
    await corp.patch(`/v1/programme-participants/${smmes[2].benId}`, { status: 'active' }, corpId);
  });

  it('lets EGA review programme effectiveness on the ten section 8 dimensions; owners see completed reviews', async () => {
    expect((await corp.post(`/v1/programmes/${progId}/reviews`, {}, corpId)).status).toBe(403);
    const ref = await corp.get('/v1/programme-reference', corpId);
    expect(ref.body.reviewDimensions).toHaveLength(10);
    const started = await admin.post(`/v1/programmes/${progId}/reviews`, {}, h.egaOrgId);
    expect(started.body.dimensions).toHaveLength(10);
    const reviewId = started.body.id;
    expect((await corp.get(`/v1/programmes/${progId}/reviews`, corpId)).body).toEqual([]);
    expect((await corp.get(`/v1/programme-reviews/${reviewId}`, corpId)).status).toBe(404);
    const done = { summary: 'Clear objectives and good partner support; outcome measurement is still mostly self-reported.', limitations: 'Only one reporting period was available at the time of review.' };
    expect((await admin.post(`/v1/programme-reviews/${reviewId}/complete`, done, h.egaOrgId)).body.error.code).toBe('review_incomplete');
    for (const d of ref.body.reviewDimensions) {
      await admin.put(`/v1/programme-reviews/${reviewId}/scores/${d.key}`, { score: d.key === 'measurement' ? 2 : 4, design: 'Documented', outcomes: 'Early' }, h.egaOrgId);
    }
    const completed = await admin.post(`/v1/programme-reviews/${reviewId}/complete`, done, h.egaOrgId);
    expect(completed.body).toMatchObject({ status: 'completed', overallScore: 3.8 });
    expect((await admin.put(`/v1/programme-reviews/${reviewId}/scores/relevance`, { score: 5 }, h.egaOrgId)).body.error.code).toBe('review_completed');
    expect((await corp.get(`/v1/programmes/${progId}/reviews`, corpId)).body[0]).toMatchObject({ status: 'completed', overallScore: 3.8 });
    expect((await corp.get('/v1/notifications', corpId)).body.items.some((i: { kind: string }) => i.kind === 'programme.review_completed')).toBe(true);
  });

  it('closes the programme: participants complete and nothing more can be changed', async () => {
    const done = await corp.patch(`/v1/programmes/${progId}`, { status: 'completed' }, corpId);
    expect(done.body.status).toBe('completed');
    expect(done.body.beneficiaries).toEqual({ active: 0, completed: 3, exited: 0 });
    expect((await corp.patch(`/v1/programmes/${progId}`, { title: 'Renamed after closing' }, corpId)).body.error.code).toBe('programme_closed');
    expect((await smmes[0].actor.put(`/v1/programme-participants/${smmes[0].benId}/indicators`, { indicatorKey: 'jobs', period: '2027-Q4', value: 9 }, smmes[0].id)).body.error.code).toBe('programme_not_active');
    const audit = await h.db.query<{ action: string }>(`select action from audit.event where action like 'programme.%'`);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['programme.created', 'programme.active', 'programme.participant_enrolled', 'programme.indicator_verified', 'programme.review_completed', 'programme.completed']));
  });

  it('does not expose the API without sign-in', async () => {
    expect((await request(h.app.getHttpServer()).get('/v1/programmes')).status).toBe(401);
  });
});
