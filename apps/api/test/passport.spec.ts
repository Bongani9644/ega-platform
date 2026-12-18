import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, superAdmin, type Harness } from './helpers';

const PDF = (text = 'sample') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

describe('Business Passport and documents', () => {
  let h: Harness;
  let admin: Actor;
  let smme: Actor;
  let corp: Actor;
  let other: Actor;
  let smmeId: string;
  let corpId: string;
  let otherCorpId: string;

  beforeAll(async () => {
    h = await createHarness();
    admin = await superAdmin(h);
    smme = Actor.of(h, 'Passport Owner');
    corp = Actor.of(h, 'Passport Buyer', { amr: ['pwd', 'otp'] });
    other = Actor.of(h, 'Other Buyer', { amr: ['pwd', 'otp'] });
    smmeId = await smme.register('smme', 'Passport Works (Pty) Ltd');
    corpId = await corp.register('corporate', 'Passport Buyer Ltd');
    otherCorpId = await other.register('corporate', 'Other Buyer Ltd');
    // Verify both corporates through EGA, the way it happens in production.
    for (const [actor, id] of [[corp, corpId], [other, otherCorpId]] as const) {
      await actor.post('/v1/organisations/current/verification', {}, id);
    }
    for (const c of (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body) {
      await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Registration confirmed for the test.' }, h.egaOrgId);
    }
  });
  afterAll(() => h?.close());

  it('starts empty, with the South African fields included', async () => {
    const res = await smme.get('/v1/passport', smmeId);
    expect(res.status).toBe(200);
    expect(res.body.completeness.percent).toBe(0);
    const compliance = res.body.sections.find((s: { key: string }) => s.key === 'compliance');
    expect(compliance.fields.map((f: { key: string }) => f.key)).toContain('compliance.bbbee_level');
    expect(res.body.documentCategories.map((c: { key: string }) => c.key)).toContain('bbbee');
  });

  it('saves a section with validation, default visibility and an audit entry without values', async () => {
    const bad = await smme.put('/v1/passport/sections/company', { fields: { 'company.year_established': { value: 3000 } } }, smmeId);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid_value');

    const wrongSection = await smme.put('/v1/passport/sections/company', { fields: { 'financial.turnover_band': { value: '1-5m' } } }, smmeId);
    expect(wrongSection.body.error.code).toBe('unknown_field');

    const ok = await smme.put('/v1/passport/sections/company', {
      fields: {
        'company.description': { value: 'Steel fabrication for mines and construction.' },
        'company.year_established': { value: '2019' },
        'company.town': { value: 'Ekurhuleni' },
        'company.physical_address': { value: '1 Sample Road' },
      },
    }, smmeId);
    expect(ok.status).toBe(200);
    const company = ok.body.sections.find((s: { key: string }) => s.key === 'company');
    const year = company.fields.find((f: { key: string }) => f.key === 'company.year_established');
    expect(year).toMatchObject({ value: 2019, tier: 'platform', evidence: { level: 'self_declared' } });
    expect(company.fields.find((f: { key: string }) => f.key === 'company.physical_address').tier).toBe('shared');
    expect(ok.body.completeness.percent).toBeGreaterThan(0);

    const fin = await smme.put('/v1/passport/sections/financial', { fields: { 'financial.turnover_band': { value: '5-10m' }, 'financial.statements': { value: 'reviewed' } } }, smmeId);
    expect(fin.status).toBe(200);

    const audit = await smme.get('/v1/audit-events?action=passport.updated', smmeId);
    expect(JSON.stringify(audit.body)).not.toContain('Sample Road');
    expect(audit.body.find((e: { entityId: string }) => e.entityId === 'company').metadata.fields).toContain('company.physical_address');
  });

  it('previews what others would see', async () => {
    const pub = await smme.get('/v1/passport?as=public', smmeId);
    const visible = pub.body.sections.flatMap((s: { fields: { key: string; hasValue: boolean }[] }) => s.fields.filter((f) => f.hasValue).map((f) => f.key));
    expect(visible).toEqual(expect.arrayContaining(['company.description', 'company.town']));
    expect(visible).not.toContain('company.year_established');
    expect(visible).not.toContain('financial.turnover_band');
  });

  it('accepts only real files of allowed types and refuses infected ones', async () => {
    const fake = await smme.upload('/v1/documents', { name: 'cert.pdf', bytes: Buffer.from('MZ not a pdf') }, { categoryKey: 'registration' }, smmeId);
    expect(fake.body.error.code).toBe('file_type_not_allowed');
    const exe = await smme.upload('/v1/documents', { name: 'tool.exe', bytes: Buffer.from('MZ') }, { categoryKey: 'registration' }, smmeId);
    expect(exe.body.error.code).toBe('file_type_not_allowed');
    const infected = await smme.upload('/v1/documents', { name: 'x.pdf', bytes: PDF('X5O!P%@AP EICAR-STANDARD-ANTIVIRUS-TEST-FILE') }, { categoryKey: 'registration' }, smmeId);
    expect(infected.status).toBe(422);
    expect(infected.body.error.code).toBe('malware_detected');
    expect(h.storage.objects.size).toBe(0);
    const badCategory = await smme.upload('/v1/documents', { name: 'x.pdf', bytes: PDF() }, { categoryKey: 'nope' }, smmeId);
    expect(badCategory.body.error.code).toBe('invalid_category');
  });

  let regDocId: string;
  let bankDocId: string;

  it('uploads documents with category default visibility and links one as evidence', async () => {
    const reg = await smme.upload('/v1/documents', { name: 'CIPC registration.pdf', bytes: PDF('reg') }, { categoryKey: 'registration' }, smmeId);
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ tier: 'platform', scanStatus: 'clean', verificationStatus: 'unverified', fileName: 'CIPC registration.pdf' });
    regDocId = reg.body.id;
    const bank = await smme.upload('/v1/documents', { name: 'bank.pdf', bytes: PDF('bank') }, { categoryKey: 'bank_confirmation', expiresOn: '2027-06-30' }, smmeId);
    expect(bank.body.tier).toBe('confidential');
    bankDocId = bank.body.id;

    const linked = await smme.put('/v1/passport/sections/company', { fields: { 'company.year_established': { value: 2019, evidenceDocumentId: regDocId } } }, smmeId);
    const year = linked.body.sections[0].fields.find((f: { key: string }) => f.key === 'company.year_established');
    expect(year.evidence).toMatchObject({ level: 'documentary', documentId: regDocId });

    const own = await smme.get(`/v1/documents/${regDocId}/download`, smmeId);
    expect(own.status).toBe(200);
    expect(own.headers['content-disposition']).toContain('attachment');
    expect(own.body.toString()).toContain('%PDF');
  });

  it('does not accept another organisation\'s document as evidence', async () => {
    const res = await smme.put('/v1/passport/sections/company', { fields: { 'company.town': { value: 'Ekurhuleni', evidenceDocumentId: '00000000-0000-4000-8000-000000000000' } } }, smmeId);
    expect(res.body.error.code).toBe('invalid_evidence');
  });

  it('shows nothing to a corporate until the SMME shares or becomes discoverable', async () => {
    const res = await corp.get(`/v1/organisations/${smmeId}/passport`, corpId);
    expect(res.status).toBe(404);
    const dl = await corp.get(`/v1/documents/${regDocId}/download`, corpId);
    expect(dl.status).toBe(404);
  });

  it('shows public and platform tiers to verified corporates once the SMME is discoverable', async () => {
    await smme.patch('/v1/organisations/current', { isDiscoverable: true }, smmeId);
    const res = await corp.get(`/v1/organisations/${smmeId}/passport`, corpId);
    expect(res.status).toBe(200);
    expect(res.body.visibleTiers.sort()).toEqual(['platform', 'public']);
    const keys = res.body.sections.flatMap((s: { fields: { key: string }[] }) => s.fields.map((f) => f.key));
    expect(keys).toEqual(expect.arrayContaining(['company.description', 'company.year_established']));
    expect(keys).not.toContain('company.physical_address');
    expect(keys).not.toContain('financial.turnover_band');
    expect(res.body.documents.map((d: { id: string }) => d.id)).toEqual([regDocId]);
    expect((await corp.get(`/v1/documents/${bankDocId}/download`, corpId)).status).toBe(404);
    // public and platform views are not logged as sensitive access
    expect((await smme.get('/v1/consent-grants/access-log', smmeId)).body).toEqual([]);
  });

  it('opens shared and confidential tiers only to the organisation granted them, and logs each view', async () => {
    const grant = await smme.post('/v1/consent-grants', { recipientOrganisationId: corpId, tiers: ['shared', 'confidential'], purpose: 'Supplier onboarding' }, smmeId);
    expect(grant.status).toBe(201);

    const res = await corp.get(`/v1/organisations/${smmeId}/passport`, corpId);
    const keys = res.body.sections.flatMap((s: { fields: { key: string }[] }) => s.fields.map((f) => f.key));
    expect(keys).toEqual(expect.arrayContaining(['company.physical_address', 'financial.turnover_band']));
    const dl = await corp.get(`/v1/documents/${bankDocId}/download`, corpId);
    expect(dl.status).toBe(200);

    const otherView = await other.get(`/v1/organisations/${smmeId}/passport`, otherCorpId);
    const otherKeys = otherView.body.sections.flatMap((s: { fields: { key: string }[] }) => s.fields.map((f) => f.key));
    expect(otherKeys).not.toContain('financial.turnover_band');
    expect((await other.get(`/v1/documents/${bankDocId}/download`, otherCorpId)).status).toBe(404);

    const log = await smme.get('/v1/consent-grants/access-log', smmeId);
    expect(log.body.map((l: { tier: string }) => l.tier)).toEqual(expect.arrayContaining(['shared', 'confidential']));
    expect(log.body.some((l: { resource: string }) => l.resource === `document:${bankDocId}`)).toBe(true);

    const shared = await corp.get('/v1/passports/shared-with-us', corpId);
    expect(shared.body).toHaveLength(1);
    expect(shared.body[0]).toMatchObject({ organisationId: smmeId, tiers: ['confidential', 'shared'] });

    await smme.post(`/v1/consent-grants/${grant.body.id}/withdraw`, {}, smmeId);
    expect((await corp.get(`/v1/documents/${bankDocId}/download`, corpId)).status).toBe(404);
  });

  it('never shows unscanned documents to other organisations', async () => {
    const h2 = await createHarness({}, { configured: false, scan: async () => ({ status: 'not_scanned' }) });
    try {
      const s = Actor.of(h2, 'Unscanned Owner');
      const sId = await s.register('smme', 'Unscanned Ltd');
      const up = await s.upload('/v1/documents', { name: 'reg.pdf', bytes: PDF() }, { categoryKey: 'certification' }, sId);
      expect(up.body).toMatchObject({ scanStatus: 'not_scanned', tier: 'public' });
      const admin2 = await superAdmin(h2);
      const c = Actor.of(h2, 'Unscanned Buyer', { amr: ['pwd', 'otp'] });
      const cId = await c.register('corporate', 'Unscanned Buyer Ltd');
      await s.post('/v1/consent-grants', { recipientOrganisationId: cId, tiers: ['platform', 'shared', 'confidential'], purpose: 'Test' }, sId);
      expect((await c.get(`/v1/documents/${up.body.id}/download`, cId)).status).toBe(404);
      expect((await admin2.get(`/v1/documents/${up.body.id}/download`, h2.egaOrgId)).status).toBe(200);
    } finally {
      await h2.close();
    }
  });

  it('lets EGA verify a document, which upgrades the evidence on linked fields', async () => {
    const req = await smme.post(`/v1/documents/${regDocId}/verification`, {}, smmeId);
    expect(req.status).toBe(201);
    expect((await smme.post(`/v1/documents/${regDocId}/verification`, {}, smmeId)).body.error.code).toBe('verification_in_progress');
    const queue = (await admin.get('/v1/admin/verification-cases', h.egaOrgId)).body;
    const c = queue.find((x: { documentId: string }) => x.documentId === regDocId);
    expect(c.documentTitle).toBe('Company registration documents');
    const dl = await admin.get(`/v1/documents/${regDocId}/download`, h.egaOrgId);
    expect(dl.status).toBe(200);
    await admin.post(`/v1/admin/verification-cases/${c.id}/decision`, { decision: 'verified', reason: 'Matches the company register.' }, h.egaOrgId);
    const passport = await smme.get('/v1/passport', smmeId);
    const year = passport.body.sections[0].fields.find((f: { key: string }) => f.key === 'company.year_established');
    expect(year.evidence.level).toBe('verified');
  });

  it('replaces a document with a new version and keeps the evidence link', async () => {
    const v2 = await smme.upload('/v1/documents', { name: 'CIPC registration 2027.pdf', bytes: PDF('reg2') }, { categoryKey: 'registration', supersedesId: regDocId }, smmeId);
    expect(v2.status).toBe(201);
    const list = await smme.get('/v1/documents', smmeId);
    expect(list.body.documents.map((d: { id: string }) => d.id)).not.toContain(regDocId);
    const passport = await smme.get('/v1/passport', smmeId);
    const year = passport.body.sections[0].fields.find((f: { key: string }) => f.key === 'company.year_established');
    expect(year.evidence).toMatchObject({ documentId: v2.body.id, level: 'documentary' });
  });

  it('only owners and members manage documents; read-only users and corporates cannot', async () => {
    const res = await corp.upload('/v1/documents', { name: 'x.pdf', bytes: PDF() }, { categoryKey: 'registration' }, corpId);
    expect(res.status).toBe(403);
    expect((await corp.put('/v1/passport/sections/company', { fields: { 'company.town': { value: 'X' } } }, corpId)).status).toBe(403);
  });

  it('lists verified institutions for sharing, never SMMEs or unverified ones', async () => {
    const res = await smme.get('/v1/directory/organisations?q=buyer', smmeId);
    expect(res.body.map((o: { name: string }) => o.name).sort()).toEqual(['Other Buyer Ltd', 'Passport Buyer Ltd']);
    await Actor.of(h, 'Unverified Corp', { amr: ['pwd', 'otp'] }).register('corporate', 'Unverified Buyer Ltd');
    const again = await smme.get('/v1/directory/organisations?q=buyer', smmeId);
    expect(again.body).toHaveLength(2);
  });

  it('removes a document and the access that came with it', async () => {
    expect((await smme.delete(`/v1/documents/${bankDocId}`, smmeId)).status).toBe(204);
    expect((await smme.get(`/v1/documents/${bankDocId}/download`, smmeId)).status).toBe(404);
  });
});
