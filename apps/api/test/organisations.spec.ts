import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withContext } from '../src/database/request-context';
import { Actor, createHarness, type Harness } from './helpers';

describe('organisations', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());

  it('registers an SMME and makes the creator its owner', async () => {
    const owner = Actor.of(h, 'Thandi Owner');
    const res = await owner.post('/v1/organisations', {
      type: 'smme', legalName: 'Thandi Engineering (Pty) Ltd', countryCode: 'ZA', regionCode: 'GP', industryCode: 'mfg.metal', registrationNumber: '2020/123456/07',
    });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe('smme.owner');
    expect(res.body.organisation.verificationStatus).toBe('unverified');
    const me = await owner.get('/v1/me');
    expect(me.body.workspaces).toHaveLength(1);
    expect(me.body.workspaces[0].roleKey).toBe('smme.owner');
  });

  it('returns field-level validation errors', async () => {
    const res = await Actor.of(h, 'Someone').post('/v1/organisations', { type: 'smme', legalName: 'X', countryCode: 'ZA' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_failed');
    expect(res.body.error.details[0].field).toBe('legalName');
  });

  it('cannot register an EGA organisation through the API', async () => {
    const res = await Actor.of(h, 'Someone').post('/v1/organisations', { type: 'ega', legalName: 'Fake EGA', countryCode: 'ZA' });
    expect(res.status).toBe(400);
  });

  it('checks the registration number format for the country', async () => {
    const res = await Actor.of(h, 'Someone').post('/v1/organisations', { type: 'smme', legalName: 'Bad Number Ltd', countryCode: 'ZA', registrationNumber: '12345' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_registration_number');
  });

  it('refuses countries that are not open yet', async () => {
    const res = await Actor.of(h, 'Someone').post('/v1/organisations', { type: 'smme', legalName: 'Kenya Business Ltd', countryCode: 'KE' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('country_not_supported');
  });

  it('lets the owner edit the profile, and records it in the audit log', async () => {
    const owner = Actor.of(h, 'Edit Owner');
    const orgId = await owner.register('smme', 'Edit Me (Pty) Ltd');
    const res = await owner.patch('/v1/organisations/current', { tradingName: 'Edit Me', isDiscoverable: true }, orgId);
    expect(res.status).toBe(200);
    expect(res.body.tradingName).toBe('Edit Me');
    expect(res.body.isDiscoverable).toBe(true);
    const audit = await owner.get('/v1/audit-events', orgId);
    expect(audit.body.map((e: { action: string }) => e.action)).toEqual(['organisation.updated', 'organisation.registered']);
  });

  describe('tenant isolation at the database', () => {
    it('hides other organisations even from direct queries', async () => {
      const a = Actor.of(h, 'Isolation A');
      const b = Actor.of(h, 'Isolation B');
      const aId = await a.register('smme', 'Alpha Isolation Ltd');
      const bId = await b.register('smme', 'Beta Isolation Ltd');
      const { rows: aUser } = await h.db.query<{ id: string }>(`select id from iam."user" where external_id = 'kc-isolation.a'`);
      const ctx = { requestId: 't', userId: aUser[0].id, email: a.identity.email, authMethods: [], org: { id: aId, type: 'smme' as const, roleKey: 'smme.owner', permissions: new Set<string>() } };
      const visible = await withContext(h.db, ctx, (tx) => tx.query<{ id: string }>('select id from org.organisation'));
      expect(visible.rows.map((r) => r.id)).toEqual([aId]);
      const membership = await withContext(h.db, ctx, (tx) => tx.query('select * from org.membership where org_id = $1', [bId]));
      expect(membership.rows).toEqual([]);
      const updated = await withContext(h.db, ctx, (tx) => tx.query(`update org.organisation set legal_name = 'Hijacked' where id = $1 returning id`, [bId]));
      expect(updated.rows).toEqual([]);
    });

    it('does not let an organisation mark itself verified', async () => {
      const owner = Actor.of(h, 'Self Verify');
      const orgId = await owner.register('smme', 'Self Verify Ltd');
      const { rows: u } = await h.db.query<{ id: string }>(`select id from iam."user" where external_id = 'kc-self.verify'`);
      const ctx = { requestId: 't', userId: u[0].id, email: owner.identity.email, authMethods: [], org: { id: orgId, type: 'smme' as const, roleKey: 'smme.owner', permissions: new Set<string>() } };
      await expect(withContext(h.db, ctx, (tx) => tx.query(`update org.organisation set verification_status = 'verified' where id = $1`, [orgId]))).rejects.toThrow(/permission denied/);
      await expect(withContext(h.db, ctx, (tx) => tx.query(`select org.set_verification_status($1, 'verified')`, [orgId]))).rejects.toThrow(/not_allowed/);
    });

    it('keeps the audit log append-only', async () => {
      await expect(h.db.query(`update audit.event set action = 'changed'`)).rejects.toThrow(/append-only/);
      await expect(h.db.query(`delete from audit.event`)).rejects.toThrow(/append-only/);
    });
  });
});
