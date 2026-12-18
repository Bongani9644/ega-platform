import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, type Harness } from './helpers';

describe('sign-in and workspaces', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());

  it('serves public reference data without sign-in', async () => {
    expect((await request(h.app.getHttpServer()).get('/health')).body).toEqual({ status: 'ok' });
    const countries = await request(h.app.getHttpServer()).get('/v1/config/countries');
    expect(countries.status).toBe(200);
    expect(countries.body.find((c: { code: string }) => c.code === 'ZA').isActive).toBe(true);
    const flags = await request(h.app.getHttpServer()).get('/v1/config/feature-flags');
    expect(flags.body.find((f: { key: string }) => f.key === 'payments').enabled).toBe(false);
  });

  it('rejects requests without a valid token', async () => {
    const none = await request(h.app.getHttpServer()).get('/v1/me');
    expect(none.status).toBe(401);
    expect(none.body.error.code).toBe('unauthenticated');
    const forged = await request(h.app.getHttpServer()).get('/v1/me').set('Authorization', 'Bearer not-a-token');
    expect(forged.status).toBe(401);
  });

  it('requires a verified email address', async () => {
    const res = await Actor.of(h, 'Unverified Person', { emailVerified: false }).get('/v1/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('email_not_verified');
  });

  it('creates the user on first sign-in and lists no workspaces yet', async () => {
    const res = await Actor.of(h, 'New Person').get('/v1/me');
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('new.person@example.test');
    expect(res.body.workspaces).toEqual([]);
  });

  it('refuses a second account with the same email', async () => {
    await Actor.of(h, 'Same Email', { sub: 'kc-one', email: 'same@example.test' }).get('/v1/me');
    const res = await Actor.of(h, 'Same Email', { sub: 'kc-two', email: 'same@example.test' }).get('/v1/me');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('email_in_use');
  });

  it('refuses a workspace the user does not belong to', async () => {
    const owner = Actor.of(h, 'Owner One');
    const orgId = await owner.register('smme', 'Test Supplies (Pty) Ltd');
    const stranger = Actor.of(h, 'Stranger');
    const res = await stranger.get('/v1/organisations/current', orgId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('not_a_member');
  });

  it('requires two-step verification for corporate workspaces, not for SMMEs', async () => {
    const smmeOwner = Actor.of(h, 'Smme Owner');
    const smmeId = await smmeOwner.register('smme', 'Small Works (Pty) Ltd');
    expect((await smmeOwner.get('/v1/organisations/current', smmeId)).status).toBe(200);

    const corpPwdOnly = Actor.of(h, 'Corp Admin', { amr: ['pwd'] });
    const corpId = await corpPwdOnly.register('corporate', 'Test Corporate Ltd');
    const blocked = await corpPwdOnly.get('/v1/organisations/current', corpId);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('mfa_required');

    const withOtp = Actor.of(h, 'Corp Admin', { amr: ['pwd', 'otp'] });
    expect((await withOtp.get('/v1/organisations/current', corpId)).status).toBe(200);
  });

  it('rejects a malformed workspace id', async () => {
    const res = await Actor.of(h, 'Owner One').get('/v1/organisations/current', 'not-a-uuid');
    expect(res.status).toBe(400);
  });
});
