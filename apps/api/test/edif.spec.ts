import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n% evidence\n%%EOF\n');
const OPTIONS = ['Not in place', 'Started informally', 'In place and used', 'Reviewed and improved', 'Best practice and measured'];

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

describe('EGA-EDIF', () => {
  let h: Harness;
  let admin: Actor, reviewer: Actor, smme: Actor, partner: Actor, otherPartner: Actor, corp: Actor;
  let smmeId: string, partnerId: string, otherPartnerId: string, corpId: string, fwId: string;
  let dims: { id: string; key: string; name: string }[];
  let selfId: string, indId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    const inv = await admin.post('/v1/organisations/current/invitations', { email: 'quality.lead@ega.test', roleKey: 'ega.super_admin' }, h.egaOrgId);
    reviewer = Actor.of(h, 'Quality Lead', { email: 'quality.lead@ega.test', amr: ['pwd', 'otp'] });
    await reviewer.post('/v1/invitations/accept', { token: inv.body.devToken });
    smme = Actor.of(h, 'Edif Owner');
    smmeId = await smme.register('smme', 'Edif Works (Pty) Ltd');
    partner = Actor.of(h, 'Edif Assessor', { amr: ['pwd', 'otp'] });
    partnerId = await partner.register('partner', 'Edif Advisory (Pty) Ltd');
    otherPartner = Actor.of(h, 'Other Assessor', { amr: ['pwd', 'otp'] });
    otherPartnerId = await otherPartner.register('partner', 'Other Advisory (Pty) Ltd');
    corp = Actor.of(h, 'Edif Corp', { amr: ['pwd', 'otp'] });
    corpId = await corp.register('corporate', 'Edif Buyer Ltd');
    for (const [a, id] of [[partner, partnerId], [otherPartner, otherPartnerId], [corp, corpId]] as const) await verify(h, admin, a, id);
  });
  afterAll(() => h?.close());

  it('loads EGA-EDIF 1.0 as a draft with the eight dimensions and five levels, and no questions', async () => {
    const list = await admin.get('/v1/edif/frameworks', h.egaOrgId);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ version: '1.0', status: 'draft', questions: 0 });
    fwId = list.body[0].id;
    const fw = await admin.get(`/v1/edif/frameworks/${fwId}`, h.egaOrgId);
    dims = fw.body.dimensions;
    expect(dims.map((d) => d.name)).toEqual([
      'Business Strategy', 'Financial Management', 'Market Access', 'Operational Capability',
      'Technology Maturity', 'Human Capital', 'Governance and Compliance', 'Resilience and Growth',
    ]);
    expect(fw.body.levels.map((l: { name: string }) => l.name)).toEqual(['Foundational', 'Developing', 'Established', 'Advanced', 'Growth Ready']);
    expect(fw.body.gapThreshold).toBe(3);
    // businesses see nothing until a version is published
    expect((await smme.get('/v1/edif/frameworks', smmeId)).body).toEqual([]);
    expect((await smme.get('/v1/edif/current', smmeId)).body).toEqual({});
    expect((await smme.post('/v1/edif/assessments', { kind: 'self' }, smmeId)).body.error.code).toBe('no_framework');
  });

  it('lets only EGA write questions, with all five levels described', async () => {
    const q = { code: 'BS-1', question: 'Do you have a written business plan?', options: OPTIONS, evidenceFromLevel: 4, evidenceGuidance: 'Your current plan', suggestedIntervention: 'strategy_development' };
    expect((await smme.post(`/v1/edif/dimensions/${dims[0].id}/indicators`, q, smmeId)).status).toBe(403);
    expect((await admin.post(`/v1/edif/dimensions/${dims[0].id}/indicators`, { ...q, options: OPTIONS.slice(0, 4) }, h.egaOrgId)).status).toBe(400);
    expect((await admin.post(`/v1/edif/dimensions/${dims[0].id}/indicators`, { ...q, suggestedIntervention: 'nope' }, h.egaOrgId)).body.error.code).toBe('invalid_intervention');
    expect((await admin.post(`/v1/edif/dimensions/${dims[0].id}/indicators`, q, h.egaOrgId)).status).toBe(201);
    const early = await admin.post(`/v1/edif/frameworks/${fwId}/submit`, {}, h.egaOrgId);
    expect(early.body.error.code).toBe('dimension_without_indicators');
    for (const [i, d] of dims.entries()) {
      if (i === 0) continue;
      await admin.post(`/v1/edif/dimensions/${d.id}/indicators`, { code: `${d.key.slice(0, 2).toUpperCase()}-1`, question: `Test question for ${d.name}`, options: OPTIONS }, h.egaOrgId);
    }
  });

  it('needs sign-off by a second person, then locks the version', async () => {
    expect((await admin.post(`/v1/edif/frameworks/${fwId}/submit`, {}, h.egaOrgId)).body.status).toBe('in_review');
    expect((await admin.post(`/v1/edif/dimensions/${dims[1].id}/indicators`, { code: 'X-9', question: 'Late change', options: OPTIONS }, h.egaOrgId)).body.error.code).toBe('framework_locked');
    expect((await admin.post(`/v1/edif/frameworks/${fwId}/publish`, { note: 'Approving my own work' }, h.egaOrgId)).body.error.code).toBe('reviewer_must_differ');
    const pub = await reviewer.post(`/v1/edif/frameworks/${fwId}/publish`, { note: 'Reviewed against the methodology note.' }, h.egaOrgId);
    expect(pub.body).toMatchObject({ status: 'published', publishedBy: 'Quality Lead' });
    expect((await admin.patch(`/v1/edif/frameworks/${fwId}`, { title: 'Changed' }, h.egaOrgId)).body.error.code).toBe('framework_locked');
    await expect(h.db.query(`update edif.indicator set question = 'tampered' where dimension_id = $1`, [dims[0].id])).rejects.toThrow(/framework_locked/);
    expect((await smme.get('/v1/edif/current', smmeId)).body.version).toBe('1.0');
  });

  it('copies a published version into a new draft, one draft at a time', async () => {
    const v = await admin.post(`/v1/edif/frameworks/${fwId}/versions`, { version: '1.1' }, h.egaOrgId);
    expect(v.status).toBe(201);
    expect(v.body.status).toBe('draft');
    expect(v.body.dimensions.flatMap((d: { indicators: unknown[] }) => d.indicators)).toHaveLength(8);
    expect((await admin.post(`/v1/edif/frameworks/${fwId}/versions`, { version: '1.2' }, h.egaOrgId)).body.error.code).toBe('draft_exists');
    // the draft never reaches businesses
    expect((await smme.get('/v1/edif/current', smmeId)).body.version).toBe('1.0');
  });

  it('scores a self-assessment as the methodology describes (worked example: 2.75, Developing)', async () => {
    const start = await smme.post('/v1/edif/assessments', { kind: 'self' }, smmeId);
    expect(start.body).toMatchObject({ kind: 'self', status: 'in_progress', frameworkVersion: '1.0' });
    selfId = start.body.id;
    const a = await smme.get(`/v1/edif/assessments/${selfId}`, smmeId);
    const indicators = a.body.framework.dimensions.map((d: { indicators: { id: string }[] }) => d.indicators[0].id);
    indId = indicators[0];
    const doc = await smme.upload('/v1/documents', { name: 'plan.pdf', bytes: PDF }, { categoryKey: 'other' }, smmeId);
    const levels = [3, 2, 2, 3, 4, 3, 3, 2];
    for (const [i, id] of indicators.entries()) {
      if (i === 7) continue;
      const r = await smme.put(`/v1/edif/assessments/${selfId}/responses/${id}`, { level: levels[i], documentIds: i === 0 ? [doc.body.id] : [], evidenceQuality: 'independently_verified' }, smmeId);
      expect(r.status).toBe(200);
      expect(r.body.evidenceQuality).toBe(i === 0 ? 'documented' : 'self_reported'); // businesses cannot mark their own evidence verified
    }
    expect((await smme.post(`/v1/edif/assessments/${selfId}/complete`, {}, smmeId)).body.error.code).toBe('incomplete');
    await smme.put(`/v1/edif/assessments/${selfId}/responses/${indicators[7]}`, { level: 2 }, smmeId);
    expect((await smme.post(`/v1/edif/assessments/${selfId}/complete`, { adjustments: [{ dimensionId: dims[0].id, score: 5, rationale: 'I think we are better than that.' }] }, smmeId)).body.error.code).toBe('no_adjustments');
    const done = await smme.post(`/v1/edif/assessments/${selfId}/complete`, {}, smmeId);
    expect(done.body).toMatchObject({ status: 'completed', overallScore: 2.75, band: 2 });
    expect(done.body.scores.find((s: { dimensionId: string }) => s.dimensionId === dims[0].id)).toMatchObject({ score: 3, confidence: 'medium' });
    expect((await smme.put(`/v1/edif/assessments/${selfId}/responses/${indId}`, { level: 5 }, smmeId)).body.error.code).toBe('not_editable');
  });

  it('creates a development plan from the gaps, with interventions from the library', async () => {
    const plan = await smme.post(`/v1/edif/assessments/${selfId}/plan`, {}, smmeId);
    expect(plan.status).toBe(201);
    const gapDims = [...new Set(plan.body.items.map((i: { dimensionName: string }) => i.dimensionName))];
    expect(gapDims.sort()).toEqual(['Financial Management', 'Market Access', 'Resilience and Growth']);
    expect(plan.body.items.every((i: { status: string; interventionName: string }) => i.status === 'proposed' && i.interventionName)).toBe(true);
    expect(plan.body.items.find((i: { dimensionName: string }) => i.dimensionName === 'Financial Management').gap).toBe('Financial Management scored 2.00 (Developing)');
    expect((await smme.post(`/v1/edif/assessments/${selfId}/plan`, {}, smmeId)).body.id).toBe(plan.body.id);

    const withItem = await smme.post(`/v1/edif/plans/${plan.body.id}/items`, {
      gap: 'Cash flow is not tracked', action: 'Set up a 13-week cash-flow forecast', interventionKey: 'financial_management',
      providerOrganisationId: partnerId, targetDate: '2027-03-31', expectedOutcome: 'Weekly cash-flow forecast in use', responsible: 'Owner',
    }, smmeId);
    const item = withItem.body.items.at(-1);
    expect(item).toMatchObject({ providerName: 'Edif Advisory (Pty) Ltd', status: 'not_started' });
    const upd = await smme.patch(`/v1/edif/plan-items/${item.id}`, { status: 'done', progressNote: 'Forecast in use since March.', outcomeEvidence: 'documented' }, smmeId);
    expect(upd.body.items.at(-1)).toMatchObject({ status: 'done', outcomeEvidence: 'documented' });
    expect((await smme.post(`/v1/edif/plans/${plan.body.id}/items`, { gap: 'x x x', action: 'y y y', providerOrganisationId: smmeId }, smmeId)).body.error.code).toBe('invalid_provider');
    expect((await corp.get(`/v1/edif/plans/${plan.body.id}`, corpId)).status).toBe(404);
  });

  let indepId: string;

  it('runs an independent assessment: consent, assignment by EGA, scoring by the assessor only', async () => {
    expect((await smme.post('/v1/edif/assessments', { kind: 'independent' }, smmeId)).body.error.code).toBe('consent_required');
    const req = await smme.post('/v1/edif/assessments', { kind: 'independent', consent: true }, smmeId);
    expect(req.body.status).toBe('requested');
    indepId = req.body.id;
    expect((await admin.get('/v1/notifications', h.egaOrgId)).body.items.some((n: { kind: string }) => n.kind === 'edif.assessment_requested')).toBe(true);
    expect((await admin.get('/v1/edif/assessments?scope=queue', h.egaOrgId)).body.map((x: { id: string }) => x.id)).toContain(indepId);
    expect((await smme.get('/v1/edif/assessments?scope=queue', smmeId)).status).toBe(403);

    // assessor not yet allowed to see the business
    expect((await partner.get(`/v1/organisations/${smmeId}/passport`, partnerId)).status).toBe(404);
    const assessors = await admin.get('/v1/edif/assessors', h.egaOrgId);
    expect(assessors.body.map((x: { name: string }) => x.name)).toEqual(expect.arrayContaining(['Edif Advisory (Pty) Ltd']));
    expect((await admin.post(`/v1/edif/assessments/${indepId}/assign`, { assessorOrganisationId: corpId }, h.egaOrgId)).body.error.code).toBe('invalid_assessor');
    expect((await admin.post(`/v1/edif/assessments/${indepId}/assign`, { assessorOrganisationId: partnerId }, h.egaOrgId)).body.status).toBe('assigned');
    expect((await smme.get(`/v1/edif/assessments/${indepId}`, smmeId)).body.assessor).toEqual({ id: partnerId, name: 'Edif Advisory (Pty) Ltd' });

    const view = await partner.get(`/v1/organisations/${smmeId}/passport`, partnerId);
    expect(view.body.visibleTiers).toContain('confidential');
    expect((await otherPartner.get(`/v1/edif/assessments/${indepId}`, otherPartnerId)).status).toBe(404);

    const a = await partner.get(`/v1/edif/assessments/${indepId}`, partnerId);
    expect(a.body.viewer).toBe('assessor');
    expect(a.body.selfAssessmentReference.scores).toHaveLength(8);
    const ids = a.body.framework.dimensions.map((d: { indicators: { id: string }[] }) => d.indicators[0].id);
    expect((await smme.put(`/v1/edif/assessments/${indepId}/responses/${ids[0]}`, { level: 5 }, smmeId)).status).toBe(403);
    expect((await corp.put(`/v1/edif/assessments/${indepId}/responses/${ids[0]}`, { level: 5 }, corpId)).status).toBe(404);
    for (const id of ids) await partner.put(`/v1/edif/assessments/${indepId}/responses/${id}`, { level: 3, evidenceQuality: 'independently_verified' }, partnerId);

    const noReason = await partner.post(`/v1/edif/assessments/${indepId}/complete`, { adjustments: [{ dimensionId: dims[1].id, score: 2.5, rationale: 'short' }] }, partnerId);
    expect(noReason.status).toBe(400);
    const done = await partner.post(`/v1/edif/assessments/${indepId}/complete`, {
      adjustments: [{ dimensionId: dims[1].id, score: 2.5, rationale: 'Management accounts exist but are three months behind.' }],
    }, partnerId);
    expect(done.body.status).toBe('completed');
    expect(done.body.scores.find((s: { dimensionId: string }) => s.dimensionId === dims[1].id)).toMatchObject({ score: 2.5, calculated: 3, confidence: 'high' });
    expect(done.body.overallScore).toBe(2.94);
    expect((await smme.get('/v1/notifications', smmeId)).body.items.some((n: { kind: string }) => n.kind === 'edif.assessment_completed')).toBe(true);
  });

  it('lets the business ask for a correction, and records any score change with its reason', async () => {
    expect((await smme.post(`/v1/edif/assessments/${selfId}/corrections`, { message: 'Self-assessments cannot be corrected this way.' }, smmeId)).body.error.code).toBe('not_applicable');
    const c = await smme.post(`/v1/edif/assessments/${indepId}/corrections`, { dimensionId: dims[1].id, message: 'Our management accounts are up to date; March accounts are attached in the Passport.' }, smmeId);
    expect(c.status).toBe(201);
    expect((await smme.post(`/v1/edif/corrections/${c.body.id}/resolve`, { outcome: 'corrected', response: 'Trying to approve my own correction.' }, smmeId)).status).toBe(403);
    const r = await partner.post(`/v1/edif/corrections/${c.body.id}/resolve`, { outcome: 'corrected', response: 'Checked the March accounts; they are current.', newScore: 3 }, partnerId);
    expect(r.body.status).toBe('corrected');
    const a = await smme.get(`/v1/edif/assessments/${indepId}`, smmeId);
    expect(a.body.overallScore).toBe(3);
    expect(a.body.scoreChanges).toEqual([expect.objectContaining({ oldScore: 2.5, newScore: 3, reason: 'Checked the March accounts; they are current.' })]);
    expect(a.body.corrections[0]).toMatchObject({ status: 'corrected' });
  });

  it('shows scores, never answers, to organisations the business shares with', async () => {
    expect((await corp.get(`/v1/edif/assessments/${indepId}`, corpId)).status).toBe(404);
    await smme.post('/v1/consent-grants', { recipientOrganisationId: corpId, tiers: ['shared'], purpose: 'Supplier onboarding' }, smmeId);
    const view = await corp.get(`/v1/edif/assessments/${indepId}`, corpId);
    expect(view.body.viewer).toBe('shared');
    expect(view.body.responses).toBeUndefined();
    expect(view.body.framework.dimensions.every((d: { indicators: unknown[] }) => d.indicators.length === 0)).toBe(true);
    const passport = await corp.get(`/v1/organisations/${smmeId}/passport`, corpId);
    expect(passport.body.edif).toMatchObject({ kind: 'independent', overallScore: 3, frameworkVersion: '1.0' });
    expect(passport.body.edif.dimensions).toHaveLength(8);
  });
});
