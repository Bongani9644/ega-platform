import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JobsService } from '../src/opportunities/jobs.service';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = (t: string) => Buffer.from(`%PDF-1.4\n% ${t}\n%%EOF\n`);

describe('research and media publishing', () => {
  let h: Harness;
  let admin: Actor, editor: Actor, researcher: Actor, smme: Actor, corp: Actor;
  let smmeId: string, corpId: string;
  const pub = () => request(h.app.getHttpServer());

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    for (const [email, role] of [['editor@ega.test', 'ega.editor'], ['researcher@ega.test', 'ega.researcher']] as const) {
      const inv = await admin.post('/v1/organisations/current/invitations', { email, roleKey: role }, h.egaOrgId);
      const a = Actor.of(h, role === 'ega.editor' ? 'Ega Editor' : 'Ega Researcher', { email, amr: ['pwd', 'otp'] });
      await a.post('/v1/invitations/accept', { token: inv.body.devToken });
      if (role === 'ega.editor') editor = a; else researcher = a;
    }
    smme = Actor.of(h, 'Content Smme');
    smmeId = await smme.register('smme', 'Content Works (Pty) Ltd');
    corp = Actor.of(h, 'Content Corp', { amr: ['pwd', 'otp'] });
    corpId = await corp.register('corporate', 'Content Corp Ltd');
  });
  afterAll(() => h?.close());

  it('only EGA editors write content', async () => {
    const draft = { kind: 'article', title: 'Five documents buyers ask for first', summary: 'What procurement teams check before they register a supplier.' };
    expect((await smme.post('/v1/content', draft, smmeId)).status).toBe(403);
    expect((await corp.post('/v1/content', draft, corpId)).status).toBe(403);
    expect((await researcher.post('/v1/content', { ...draft, seriesKey: 'smme_stories', kind: 'report' }, h.egaOrgId)).body.error.code).toBe('series_not_allowed');
    const ref = await pub().get('/v1/content-reference');
    expect(ref.body.series.map((s: { name: string }) => s.name)).toEqual(['The SMME Stories', 'Inside Corporate ESD', 'EGA Roundtable', 'Business on the Ground']);
  });

  it('needs a second editor to publish, and shows nothing publicly before that', async () => {
    const created = await admin.post('/v1/content', {
      kind: 'article', title: 'Five documents buyers ask for first', summary: 'What procurement teams check before they register a supplier.',
      body: '## Start here\n\nMost buyers ask for **five documents**.\n\n- Registration\n- Tax status', topics: ['market_access'], tags: ['procurement'],
      seoDescription: 'The five documents procurement teams ask for first.',
    }, h.egaOrgId);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ slug: 'five-documents-buyers-ask-for-first', status: 'draft', area: 'media' });
    const id = created.body.id;
    const again = await admin.post('/v1/content', { kind: 'news', title: 'Five documents buyers ask for first' }, h.egaOrgId);
    expect(again.body.slug).toBe('five-documents-buyers-ask-for-first-2');
    expect((await admin.post('/v1/content', { kind: 'news', title: 'Bad topic here', topics: ['made_up'] }, h.egaOrgId)).body.error.code).toBe('unknown_topic');

    expect((await admin.post(`/v1/content/${id}/review`, { decision: 'publish' }, h.egaOrgId)).body.error.code).toBe('invalid_transition');
    expect((await admin.post(`/v1/content/${id}/submit`, {}, h.egaOrgId)).body.status).toBe('in_review');
    expect((await admin.patch(`/v1/content/${id}`, { title: 'Changed while in review' }, h.egaOrgId)).body.error.code).toBe('in_review');
    expect((await researcher.post(`/v1/content/${id}/review`, { decision: 'publish' }, h.egaOrgId)).status).toBe(403);
    expect((await admin.post(`/v1/content/${id}/review`, { decision: 'publish' }, h.egaOrgId)).body.error.code).toBe('reviewer_must_differ');
    expect((await editor.get('/v1/notifications', h.egaOrgId)).body.items.some((n: { kind: string }) => n.kind === 'content.review')).toBe(true);

    expect((await pub().get('/v1/public/content/five-documents-buyers-ask-for-first')).status).toBe(404);
    const published = await editor.post(`/v1/content/${id}/review`, { decision: 'publish', note: 'Good to go.' }, h.egaOrgId);
    expect(published.body).toMatchObject({ status: 'published', approvedBy: 'Ega Editor', submittedBy: 'First Admin' });

    const page = await pub().get('/v1/public/content/five-documents-buyers-ask-for-first');
    expect(page.body).toMatchObject({ title: 'Five documents buyers ask for first', kind: 'article', sponsorName: null, corrections: [] });
    expect(page.body.id).toBeUndefined();
    expect(page.body.status).toBeUndefined();
    const list = await pub().get('/v1/public/content?area=media&topic=market_access');
    expect(list.body.map((x: { slug: string }) => x.slug)).toEqual(['five-documents-buyers-ask-for-first']);
    expect((await pub().get('/v1/public/content?area=media&q=procurement')).body).toHaveLength(1);
    expect((await pub().get('/v1/public/content?area=research')).body).toEqual([]);
  });

  it('logs corrections to published content on the page', async () => {
    const list = await admin.get('/v1/content?status=published', h.egaOrgId);
    const id = list.body[0].id;
    expect((await admin.patch(`/v1/content/${id}`, { summary: 'Corrected summary of what buyers check.' }, h.egaOrgId)).body.error.code).toBe('correction_note_required');
    expect((await admin.patch(`/v1/content/${id}`, { slug: 'new-address', correctionNote: 'Changing the address.' }, h.egaOrgId)).body.error.code).toBe('slug_locked');
    await admin.patch(`/v1/content/${id}`, { summary: 'Corrected summary of what buyers check.', correctionNote: 'We corrected the summary: buyers check tax status, not tax clearance.' }, h.egaOrgId);
    const page = await pub().get('/v1/public/content/five-documents-buyers-ask-for-first');
    expect(page.body.summary).toBe('Corrected summary of what buyers check.');
    expect(page.body.corrections).toEqual([expect.objectContaining({ note: 'We corrected the summary: buyers check tax status, not tax clearance.' })]);
    await editor.post(`/v1/content/${id}/archive`, {}, h.egaOrgId);
    expect((await pub().get('/v1/public/content/five-documents-buyers-ask-for-first')).status).toBe(404);
    await editor.post(`/v1/content/${id}/archive`, { restore: true }, h.egaOrgId);
    expect((await pub().get('/v1/public/content/five-documents-buyers-ask-for-first')).status).toBe(200);
  });

  it('will not send an episode for review or publish it without the guest\'s release, and labels sponsors', async () => {
    const ep = await admin.post('/v1/content', {
      kind: 'podcast', seriesKey: 'smme_stories', title: 'From backyard welding to a supply contract', summary: 'A founder on her first corporate contract.',
      mediaUrl: 'https://www.youtube.com/watch?v=abc123XYZ', guestConsent: 'not_received', sponsorName: 'Sample Sponsor',
    }, h.egaOrgId);
    expect((await admin.post(`/v1/content/${ep.body.id}/submit`, {}, h.egaOrgId)).body.error.code).toBe('guest_consent_missing');
    await admin.patch(`/v1/content/${ep.body.id}`, { guestConsent: 'received' }, h.egaOrgId);
    await admin.post(`/v1/content/${ep.body.id}/submit`, {}, h.egaOrgId);
    const at = new Date(Date.now() + 2 * 3600_000).toISOString();
    expect((await editor.post(`/v1/content/${ep.body.id}/review`, { decision: 'schedule' }, h.egaOrgId)).body.error.code).toBe('publish_at_required');
    expect((await editor.post(`/v1/content/${ep.body.id}/review`, { decision: 'schedule', publishAt: at }, h.egaOrgId)).body.status).toBe('scheduled');
    expect((await pub().get('/v1/public/content/from-backyard-welding-to-a-supply-contract')).status).toBe(404);
    // when it is due, the hourly job publishes it
    await h.db.query(`update content.item set publish_at = now() - interval '1 minute' where id = $1`, [ep.body.id]);
    const page = await pub().get('/v1/public/content/from-backyard-welding-to-a-supply-contract');
    expect(page.body).toMatchObject({ seriesName: 'The SMME Stories', sponsorName: 'Sample Sponsor', mediaUrl: 'https://www.youtube.com/watch?v=abc123XYZ' });
    const jobs = h.app.get(JobsService);
    expect((await jobs.run()).published).toBe(1);
    expect((await admin.get(`/v1/content/${ep.body.id}`, h.egaOrgId)).body.status).toBe('published');
    const series = await pub().get('/v1/public/series');
    expect(series.body.find((s: { key: string }) => s.key === 'smme_stories').published).toBe(1);
    expect((await admin.patch(`/v1/content/${ep.body.id}`, { mediaUrl: 'http://insecure.example' , correctionNote: 'Fixing the link.' }, h.egaOrgId)).status).toBe(400);
  });

  it('publishes research reports with a virus-scanned PDF', async () => {
    const r = await researcher.post('/v1/content', { kind: 'report', title: 'Access to finance for small manufacturers', summary: 'What platform participants told us about finance.', topics: ['access_to_finance'], sectors: ['Manufacturing'] }, h.egaOrgId);
    const id = r.body.id;
    expect((await researcher.post(`/v1/content/${id}/submit`, {}, h.egaOrgId)).body.error.code).toBe('file_required');
    expect((await researcher.upload(`/v1/content/${id}/file`, { name: 'report.docx', bytes: Buffer.from('PK\u0003\u0004') }, {}, h.egaOrgId)).status).toBe(400);
    expect((await researcher.upload(`/v1/content/${id}/file`, { name: 'bad.pdf', bytes: PDF('X5O!P%@AP EICAR-STANDARD-ANTIVIRUS-TEST-FILE') }, {}, h.egaOrgId)).body.error.code).toBe('malware_detected');
    const up = await researcher.upload(`/v1/content/${id}/file`, { name: 'access-to-finance.pdf', bytes: PDF('report') }, {}, h.egaOrgId);
    expect(up.body.file).toMatchObject({ fileName: 'access-to-finance.pdf', scanStatus: 'clean' });
    await researcher.post(`/v1/content/${id}/submit`, {}, h.egaOrgId);
    await editor.post(`/v1/content/${id}/review`, { decision: 'publish' }, h.egaOrgId);
    const list = await pub().get('/v1/public/content?area=research&kind=report&topic=access_to_finance&sector=Manufacturing');
    expect(list.body).toEqual([expect.objectContaining({ slug: 'access-to-finance-for-small-manufacturers', hasFile: true })]);
    expect((await pub().get(`/v1/public/content?area=research&year=${new Date().getFullYear() - 1}`)).body).toEqual([]);
    const file = await pub().get('/v1/public/content/access-to-finance-for-small-manufacturers/file');
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect((await pub().get('/v1/public/content/five-documents-buyers-ask-for-first/file')).status).toBe(404);
  });

  it('deletes only drafts that were never published', async () => {
    const d = await admin.post('/v1/content', { kind: 'news', title: 'A draft to throw away' }, h.egaOrgId);
    expect((await admin.delete(`/v1/content/${d.body.id}`, h.egaOrgId)).status).toBe(200);
    const published = (await admin.get('/v1/content?status=published', h.egaOrgId)).body[0].id;
    expect((await admin.delete(`/v1/content/${published}`, h.egaOrgId)).body.error.code).toBe('not_deletable');
  });

  it('research analytics use only consenting businesses, and hide groups under ten', async () => {
    expect((await editor.get('/v1/research/cohort', h.egaOrgId)).status).toBe(403);
    expect((await corp.get('/v1/research/cohort', corpId)).status).toBe(403);
    expect((await smme.patch('/v1/organisations/current', { researchConsent: true }, smmeId)).body.researchConsentAt).toBeTruthy();
    expect((await corp.patch('/v1/organisations/current', { researchConsent: true }, corpId)).body.error.code).toBe('not_applicable');

    // twelve consenting businesses with completed assessments, ten of them in Gauteng; one more that did not consent
    const fwId = await h.db.transaction(async (tx) => {
      await tx.query(`set local session_replication_role = replica`);
      const { rows: [fw] } = await tx.query<{ id: string }>(`update edif.framework set status = 'published', published_at = now() returning id`);
      const { rows: dims } = await tx.query<{ id: string }>(`select id from edif.dimension where framework_id = $1 order by position limit 2`, [fw.id]);
      const { rows: [u] } = await tx.query<{ id: string }>(`select id from iam."user" limit 1`);
      for (let i = 0; i < 13; i++) {
        const { rows: [o] } = await tx.query<{ id: string }>(
          `insert into org.organisation (type, legal_name, country_code, region_code, industry_code, created_by, research_consent_at)
           values ('smme', $1, 'ZA', $2, 'mfg.metal', $3, $4) returning id`,
          [`Research Business ${i}`, i < 10 ? 'GP' : 'NW', u.id, i < 12 ? new Date() : null]);
        const { rows: [a] } = await tx.query<{ id: string }>(
          `insert into edif.assessment (org_id, framework_id, kind, round, status, overall_score, completed_at, requested_by)
           values ($1, $2, 'self', 'baseline', 'completed', $3, now(), $4) returning id`, [o.id, fw.id, i < 12 ? 3 : 1, u.id]);
        for (const d of dims) await tx.query(`insert into edif.dimension_score (assessment_id, dimension_id, score, calculated, confidence) values ($1, $2, 3, 3, 'low')`, [a.id, d.id]);
      }
      return fw.id;
    });
    const r = await researcher.get(`/v1/research/cohort?frameworkId=${fwId}`, h.egaOrgId);
    expect(r.status).toBe(200);
    expect(r.body.coverage).toMatchObject({ consented: 13, consentedWithAssessment: 12 });
    expect(r.body.dimensions[0]).toMatchObject({ name: 'Business Strategy', businesses: 12, average: 3 });
    expect(r.body.regions.find((x: { code: string }) => x.code === 'GP')).toMatchObject({ businesses: 10, average: 3 });
    expect(r.body.regions.find((x: { code: string }) => x.code === 'NW')).toMatchObject({ businesses: null, average: null });
    expect((await researcher.get(`/v1/research/cohort?frameworkId=${fwId}&region=NW`, h.egaOrgId)).body.dimensions).toEqual([]);
    expect(r.body.notes.join(' ')).toMatch(/not a representative sample/);
  });
});
