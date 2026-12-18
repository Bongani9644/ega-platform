import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogEmailSender, NoEmailSender } from '../src/notifications/email.port';
import { OutboxDispatcher } from '../src/notifications/outbox.dispatcher';
import { JobsService } from '../src/opportunities/jobs.service';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = (t = 'x') => Buffer.from(`%PDF-1.4\n% ${t}\n%%EOF\n`);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

async function verify(h: Harness, admin: Actor, actor: Actor, orgId: string) {
  await actor.post('/v1/organisations/current/verification', {}, orgId);
  const c = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body.find((x: { organisationId: string }) => x.organisationId === orgId);
  await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
}

const OPPORTUNITY = {
  kind: 'programme',
  title: 'Supplier readiness programme',
  summary: 'Twelve months of support to become ready to supply industrial buyers.',
  description: 'Assessment, advisory support and introductions to buyers.',
  benefits: ['Advisory support', 'Buyer introductions'],
  regionCodes: ['GP', 'NW'],
  industryCodes: ['mfg'],
  minYearsTrading: 2,
  minEmployees: 5,
  maxEmployees: 100,
  requiredDocuments: ['registration'],
  questions: [
    { key: 'goal', label: 'What do you want to achieve?', help: 'About 100 words.', required: true },
    { key: 'customers', label: 'Which industrial customers have you supplied?', required: false },
  ],
  shareTiers: ['platform', 'shared'],
  places: 20,
  duration: '12 months',
  costToApplicant: 'Free',
};

describe('opportunities, applications and notifications', () => {
  let h: Harness;
  let admin: Actor, owner: Actor, member: Actor, corp: Actor, other: Actor;
  let smmeId: string, corpId: string, otherId: string, oppId: string, appId: string, docId: string, grantId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    owner = Actor.of(h, 'Opp Owner');
    corp = Actor.of(h, 'Opp Corp', { amr: ['pwd', 'otp'] });
    other = Actor.of(h, 'Opp Other', { amr: ['pwd', 'otp'] });
    smmeId = await owner.register('smme', 'Opp Fabricators (Pty) Ltd', { industryCode: 'mfg.metal', regionCode: 'GP' });
    corpId = await corp.register('corporate', 'Opp Industrial Ltd');
    otherId = await other.register('corporate', 'Opp Other Ltd');
    await owner.put('/v1/passport/sections/company', { fields: { 'company.year_established': { value: 2015 }, 'company.employees_full_time': { value: 3 }, 'company.physical_address': { value: '9 Shared Road' } } }, smmeId);
    const inv = await owner.post('/v1/organisations/current/invitations', { email: 'opp.member@example.test', roleKey: 'smme.member' }, smmeId);
    member = Actor.of(h, 'Opp Member');
    await member.post('/v1/invitations/accept', { token: inv.body.devToken });
  });
  afterAll(() => h?.close());

  it('only verified providers can publish, with a future closing date', async () => {
    const draft = await corp.post('/v1/opportunities', { ...OPPORTUNITY, closesAt: inDays(30) }, corpId);
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe('draft');
    oppId = draft.body.id;
    const early = await corp.post(`/v1/opportunities/${oppId}/publish`, {}, corpId);
    expect(early.body.error.code).toBe('provider_not_verified');
    await verify(h, admin, corp, corpId);
    expect((await corp.post(`/v1/opportunities/${oppId}/publish`, {}, corpId)).body.status).toBe('published');
    expect((await corp.post('/v1/opportunities', { ...OPPORTUNITY, closesAt: inDays(-1) }, corpId)).body.error.code).toBe('closing_date_passed');
    expect((await owner.post('/v1/opportunities', { ...OPPORTUNITY, closesAt: inDays(30) }, smmeId)).status).toBe(403);
    const badRef = await corp.post('/v1/opportunities', { ...OPPORTUNITY, regionCodes: ['XX'], closesAt: inDays(30) }, corpId);
    expect(badRef.body.error.code).toBe('invalid_region');
  });

  it('shows published opportunities publicly and to SMMEs with match guidance; drafts stay private', async () => {
    const hidden = await corp.post('/v1/opportunities', { ...OPPORTUNITY, title: 'Draft programme not yet live', closesAt: inDays(30) }, corpId);
    const pub = await (await import('supertest')).default(h.app.getHttpServer()).get('/v1/public/opportunities');
    expect(pub.body.map((o: { id: string }) => o.id)).toContain(oppId);
    expect(pub.body.map((o: { id: string }) => o.id)).not.toContain(hidden.body.id);
    expect(pub.body[0].provider).toMatchObject({ name: 'Opp Industrial Ltd', verified: true });

    const list = await owner.get('/v1/opportunities?q=readiness', smmeId);
    const o = list.body.find((x: { id: string }) => x.id === oppId);
    expect(o.match.checks).toEqual([
      { key: 'region', label: 'Location', result: 'met' },
      { key: 'industry', label: 'Industry', result: 'met' },
      { key: 'trading', label: 'At least 2 years trading', result: 'met' },
      { key: 'size', label: '5 to 100 employees', result: 'not_met' },
    ]);
    expect((await owner.get(`/v1/opportunities/${hidden.body.id}`, smmeId)).status).toBe(404);

    expect((await owner.post(`/v1/opportunities/${oppId}/save`, {}, smmeId)).status).toBe(204);
    expect((await owner.get('/v1/opportunities?saved=true', smmeId)).body.map((x: { id: string }) => x.id)).toEqual([oppId]);
  });

  it('lets members prepare a draft that the provider cannot see', async () => {
    const start = await member.post(`/v1/opportunities/${oppId}/applications`, {}, smmeId);
    expect(start.status).toBe(201);
    appId = start.body.id;
    expect((await owner.post(`/v1/opportunities/${oppId}/applications`, {}, smmeId)).body.id).toBe(appId); // one per organisation
    expect((await member.patch(`/v1/applications/${appId}`, { answers: { nope: 'x' } }, smmeId)).body.error.code).toBe('unknown_question');
    expect((await member.patch(`/v1/applications/${appId}`, { answers: { goal: 'Win our first mining supply contract.' } }, smmeId)).status).toBe(200);
    expect((await corp.get(`/v1/applications/${appId}`, corpId)).status).toBe(404);
    expect((await corp.get(`/v1/opportunities/${oppId}/applications`, corpId)).body).toEqual([]);
  });

  it('needs the required answers and documents, and the owner\'s agreement, before submitting', async () => {
    const incomplete = await owner.post(`/v1/applications/${appId}/submit`, { consent: true }, smmeId);
    expect(incomplete.body.error.code).toBe('incomplete');
    expect(incomplete.body.error.details.missing).toEqual(['Company registration documents']);

    const doc = await owner.upload('/v1/documents', { name: 'reg.pdf', bytes: PDF() }, { categoryKey: 'registration' }, smmeId);
    const bank = await owner.upload('/v1/documents', { name: 'bank.pdf', bytes: PDF('b') }, { categoryKey: 'bank_confirmation' }, smmeId);
    docId = doc.body.id;
    expect((await member.patch(`/v1/applications/${appId}`, { documentIds: ['00000000-0000-4000-8000-000000000000'] }, smmeId)).body.error.code).toBe('invalid_document');
    await member.patch(`/v1/applications/${appId}`, { documentIds: [docId, bank.body.id] }, smmeId);

    expect((await owner.post(`/v1/applications/${appId}/submit`, {}, smmeId)).status).toBe(400);
    expect((await member.post(`/v1/applications/${appId}/submit`, { consent: true }, smmeId)).status).toBe(403);

    const ok = await owner.post(`/v1/applications/${appId}/submit`, { consent: true }, smmeId);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('submitted');
    expect(ok.body.eligibility.met).toBe(3);

    const grants = await owner.get('/v1/consent-grants', smmeId);
    const g = grants.body.given.find((x: { purpose: string }) => x.purpose === 'Application: Supplier readiness programme');
    grantId = g.id;
    // what was asked for, plus the confidential level of the attached bank letter
    expect([...g.tiers].sort()).toEqual(['confidential', 'platform', 'shared']);
    expect((await member.patch(`/v1/applications/${appId}`, { answers: { goal: 'changed' } }, smmeId)).body.error.code).toBe('not_editable');
  });

  it('notifies the provider\'s reviewers and the applicant, and queues the emails', async () => {
    const n = await corp.get('/v1/notifications', corpId);
    expect(n.body.unread).toBeGreaterThan(0);
    expect(n.body.items[0]).toMatchObject({ kind: 'application.submitted', title: 'New application: Opp Fabricators (Pty) Ltd', organisationId: corpId });
    expect(n.body.items[0].link).toBe(`/app/w/${corpId}/opportunities/${oppId}/applications/${appId}`);
    const mine = await owner.get('/v1/notifications?unread=true', smmeId);
    expect(mine.body.items.map((i: { kind: string }) => i.kind)).toContain('application.confirmation');
    const { rows } = await h.db.query<{ n: number }>(`select count(*)::int as n from notify.email_outbox where kind in ('application.submitted', 'application.confirmation') and status = 'queued'`);
    expect(rows[0].n).toBeGreaterThanOrEqual(2);
    // a person cannot mark someone else's notification
    expect((await other.post(`/v1/notifications/${n.body.items[0].id}/read`, {}, otherId)).status).toBe(404);
    expect((await corp.post(`/v1/notifications/${n.body.items[0].id}/read`, {}, corpId)).status).toBe(204);
  });

  it('shows the provider the application and the shared Passport, and logs both for the SMME', async () => {
    const list = await corp.get(`/v1/opportunities/${oppId}/applications`, corpId);
    expect(list.body).toHaveLength(1);
    const view = await corp.get(`/v1/applications/${appId}`, corpId);
    expect(view.body.viewer).toBe('provider');
    expect(view.body.answers.goal).toContain('mining');
    expect(view.body.documents.map((d: { id: string }) => d.id)).toContain(docId);
    const passport = await corp.get(`/v1/organisations/${smmeId}/passport`, corpId);
    expect(JSON.stringify(passport.body)).toContain('9 Shared Road');
    const log = await owner.get('/v1/consent-grants/access-log', smmeId);
    expect(log.body.some((l: { resource: string }) => l.resource === `application:${appId}`)).toBe(true);
    expect((await other.get(`/v1/applications/${appId}`, otherId)).status).toBe(404);
  });

  it('carries messages both ways, with notifications', async () => {
    expect((await corp.post(`/v1/applications/${appId}/messages`, { body: 'Thank you. We will confirm the shortlist within two weeks.' }, corpId)).status).toBe(201);
    expect((await member.post(`/v1/applications/${appId}/messages`, { body: 'Thank you!' }, smmeId)).status).toBe(201);
    const view = await owner.get(`/v1/applications/${appId}`, smmeId);
    expect(view.body.messages.map((m: { fromUs: boolean }) => m.fromUs)).toEqual([false, true]);
    expect(view.body.messages[0].author).toBeNull(); // provider staff names are not shown to applicants
    expect((await owner.get('/v1/notifications', smmeId)).body.items.some((i: { kind: string }) => i.kind === 'application.message')).toBe(true);
  });

  it('lets only the provider decide, needs a reason for an unsuccessful outcome, and never reopens a decision', async () => {
    expect((await owner.post(`/v1/applications/${appId}/status`, { status: 'successful' }, smmeId)).status).toBe(403);
    expect((await corp.post(`/v1/applications/${appId}/status`, { status: 'shortlisted' }, corpId)).body.status).toBe('shortlisted');
    const noReason = await corp.post(`/v1/applications/${appId}/status`, { status: 'unsuccessful' }, corpId);
    expect(noReason.status).toBe(400);
    const declined = await corp.post(`/v1/applications/${appId}/status`, { status: 'unsuccessful', reason: 'The programme needs at least 5 employees.' }, corpId);
    expect(declined.body).toMatchObject({ status: 'unsuccessful', decisionReason: 'The programme needs at least 5 employees.' });
    expect((await corp.post(`/v1/applications/${appId}/status`, { status: 'successful' }, corpId)).body.error.code).toBe('invalid_transition');
    expect((await owner.post(`/v1/applications/${appId}/withdraw`, {}, smmeId)).body.error.code).toBe('invalid_transition');

    const seen = await owner.get(`/v1/applications/${appId}`, smmeId);
    expect(seen.body.history.map((x: { to: string }) => x.to)).toEqual(['submitted', 'shortlisted', 'unsuccessful']);
    const notes = (await owner.get('/v1/notifications', smmeId)).body.items;
    expect(notes[0]).toMatchObject({ kind: 'application.unsuccessful' });
    expect(notes[0].body).toContain('at least 5 employees');
    // the provider keeps access for 30 days to answer questions, then it ends
    const { rows } = await h.db.query<{ days: number }>(`select round(extract(epoch from expires_at - now()) / 86400)::int as days from consent."grant" where id = $1`, [grantId]);
    expect(rows[0].days).toBe(30);
  });

  it('ends sharing immediately when an SMME withdraws', async () => {
    const opp2 = await corp.post('/v1/opportunities', { ...OPPORTUNITY, title: 'Second supplier programme', requiredDocuments: [], questions: [], closesAt: inDays(30) }, corpId);
    await corp.post(`/v1/opportunities/${opp2.body.id}/publish`, {}, corpId);
    // the SMME stops being listed, so only the application grant gives access
    const a = await owner.post(`/v1/opportunities/${opp2.body.id}/applications`, {}, smmeId);
    await owner.post(`/v1/applications/${a.body.id}/submit`, { consent: true }, smmeId);
    await h.db.query(`update consent."grant" set revoked_at = now() where id = $1`, [grantId]);
    expect((await corp.get(`/v1/organisations/${smmeId}/passport`, corpId)).status).toBe(200);
    expect((await owner.post(`/v1/applications/${a.body.id}/withdraw`, {}, smmeId)).body.status).toBe('withdrawn');
    expect((await corp.get(`/v1/organisations/${smmeId}/passport`, corpId)).status).toBe(404);
    expect((await corp.get('/v1/notifications', corpId)).body.items.some((i: { kind: string }) => i.kind === 'application.withdrawn')).toBe(true);
  });

  it('tells applicants when an opportunity is cancelled and ends the provider\'s access', async () => {
    const opp3 = await corp.post('/v1/opportunities', { ...OPPORTUNITY, title: 'Third programme to cancel', requiredDocuments: [], questions: [], closesAt: inDays(30) }, corpId);
    await corp.post(`/v1/opportunities/${opp3.body.id}/publish`, {}, corpId);
    const a = await owner.post(`/v1/opportunities/${opp3.body.id}/applications`, {}, smmeId);
    await owner.post(`/v1/applications/${a.body.id}/submit`, { consent: true }, smmeId);
    expect((await corp.get(`/v1/organisations/${smmeId}/passport`, corpId)).status).toBe(200);
    expect((await corp.post(`/v1/opportunities/${opp3.body.id}/cancel`, {}, corpId)).body.status).toBe('cancelled');
    expect((await corp.get(`/v1/organisations/${smmeId}/passport`, corpId)).status).toBe(404);
    expect((await owner.get('/v1/notifications', smmeId)).body.items.some((i: { kind: string }) => i.kind === 'opportunity.cancelled')).toBe(true);
    // the applicant can still open what it applied to
    expect((await owner.get(`/v1/applications/${a.body.id}`, smmeId)).body.opportunity.status).toBe('cancelled');
  });

  it('locks questions and the sharing request once people have applied', async () => {
    const res = await corp.patch(`/v1/opportunities/${oppId}`, { questions: [] }, corpId);
    expect(res.body.error.code).toBe('locked_after_applications');
    expect((await corp.patch(`/v1/opportunities/${oppId}`, { summary: 'Updated summary for the programme.' }, corpId)).status).toBe(200);
  });

  it('sends deadline reminders once, and closes opportunities when their date passes', async () => {
    const soon = await corp.post('/v1/opportunities', { ...OPPORTUNITY, title: 'Closing soon programme', requiredDocuments: [], closesAt: inDays(5) }, corpId);
    await corp.post(`/v1/opportunities/${soon.body.id}/publish`, {}, corpId);
    await member.post(`/v1/opportunities/${soon.body.id}/applications`, {}, smmeId);
    const jobs = h.app.get(JobsService);
    const first = await jobs.run();
    expect(first.reminders).toBe(2); // the owner and the member each get one
    expect((await jobs.run()).reminders).toBe(0);
    const later = await jobs.run(new Date(Date.now() + 4.5 * 86_400_000));
    expect(later.reminders).toBe(2); // the 1-day reminder
    const afterClose = await jobs.run(new Date(Date.now() + 6 * 86_400_000));
    expect(afterClose.closed).toBeGreaterThanOrEqual(1);
    expect((await owner.get(`/v1/opportunities/${soon.body.id}`, smmeId)).body.status).toBe('closed');
  });

  it('keeps email in the outbox until a provider is connected, then sends it with working links', async () => {
    const counts = await admin.get('/v1/admin/email-outbox', h.egaOrgId);
    expect(counts.body.queued).toBeGreaterThan(0);
    expect((await corp.get('/v1/admin/email-outbox', corpId)).status).toBe(403);

    const env = { WEB_APP_URL: 'https://connect.example.org' } as never;
    expect(await new OutboxDispatcher(h.db, new NoEmailSender(), env).dispatch()).toBe(0);
    const sender = new LogEmailSender();
    const sent = await new OutboxDispatcher(h.db, sender, env).dispatch(500);
    expect(sent).toBe(counts.body.queued);
    const invitation = sender.sent.find((m) => m.subject.startsWith('You are invited'));
    expect(invitation?.text).toMatch(/https:\/\/connect\.example\.org\/invitations\/accept\?token=/);
    expect(sender.sent.every((m) => !m.text.includes('{{APP_URL}}'))).toBe(true);
    expect((await admin.get('/v1/admin/email-outbox', h.egaOrgId)).body).toMatchObject({ queued: 0, sent });
  });

  it('notifies an organisation of EGA\'s verification decision', async () => {
    const items = (await corp.get('/v1/notifications', corpId)).body.items;
    expect(items.some((i: { kind: string; title: string }) => i.kind === 'verification.verified' && i.title === 'EGA verified your organisation')).toBe(true);
  });
});
