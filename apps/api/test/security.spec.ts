import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PUBLIC } from '../src/auth/auth.decorators';
import { RateCounter } from '../src/common/rate-limit';
import { Actor, createHarness, type Harness } from './helpers';

interface Route { method: string; path: string; isPublic: boolean }

function routes(h: Harness): Route[] {
  const out: Route[] = [];
  for (const mod of h.app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: unknown[]) => unknown) | undefined;
      if (!ctrl) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
      const classPublic = !!Reflect.getMetadata(IS_PUBLIC, ctrl);
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const handler = (ctrl.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler);
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (path === undefined || method === undefined) continue;
        out.push({ method: RequestMethod[method as RequestMethod], path: `/${[base, path].filter((x) => x && x !== '/').join('/')}`.replace(/\/+/g, '/'), isPublic: classPublic || !!Reflect.getMetadata(IS_PUBLIC, handler) });
      }
    }
  }
  return out;
}

const UUID = '00000000-0000-4000-8000-000000000000';

describe('security checks', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness({ RATE_LIMIT_ENABLED: 'true' });
  });
  afterAll(() => h?.close());

  it('refuses every non-public route without sign-in, and the public routes are exactly the known ones', async () => {
    const all = routes(h);
    expect(all.length).toBeGreaterThan(150);
    expect(all.filter((r) => r.isPublic).map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      'GET /health', 'GET /v1/config/countries', 'GET /v1/config/countries/:code/regions', 'GET /v1/config/document-categories',
      'GET /v1/config/feature-flags', 'GET /v1/config/industries',
      'GET /v1/content-reference', 'GET /v1/public/content', 'GET /v1/public/content/:slug', 'GET /v1/public/content/:slug/file', 'GET /v1/public/series',
      'GET /v1/public/opportunities', 'GET /v1/public/opportunities/:id',
    ].sort());
    const server = h.app.getHttpServer();
    const failures: string[] = [];
    for (const r of all.filter((x) => !x.isPublic)) {
      const path = r.path.replace(/:[A-Za-z]+/g, UUID);
      const m = r.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
      const res = await request(server)[m](path).send({});
      if (res.status !== 401) failures.push(`${r.method} ${r.path} -> ${res.status}`);
      const bad = await request(server)[m](path).set('Authorization', 'Bearer not-a-real-token').send({});
      if (bad.status !== 401) failures.push(`${r.method} ${r.path} (bad token) -> ${bad.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('sends protective headers on API responses', async () => {
    const res = await request(h.app.getHttpServer()).get('/health');
    expect(res.headers).toMatchObject({
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'cache-control': 'no-store',
    });
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('limits requests per person and per route, with a Retry-After header', async () => {
    const a = Actor.of(h, 'Busy Person');
    const smme = await a.register('smme', 'Busy Works (Pty) Ltd');
    // the personal export allows 10 an hour
    for (let i = 0; i < 10; i++) expect((await a.get('/v1/privacy/export/me')).status).toBe(200);
    const blocked = await a.get('/v1/privacy/export/me');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(3500);
    // other routes and other people are unaffected
    expect((await a.get('/v1/me')).status).toBe(200);
    expect((await Actor.of(h, 'Other Person').get('/v1/privacy/export/me')).status).toBe(200);
    expect(smme).toBeTruthy();
  });

  it('counts in fixed windows that reset', () => {
    let t = 0;
    const c = new RateCounter(() => t);
    for (let i = 0; i < 3; i++) expect(c.hit('k', 3, 60).allowed).toBe(true);
    expect(c.hit('k', 3, 60)).toEqual({ allowed: false, retryAfter: 60 });
    t = 59_000;
    expect(c.hit('k', 3, 60).retryAfter).toBe(1);
    t = 60_000;
    expect(c.hit('k', 3, 60).allowed).toBe(true);
  });

  it('refuses to start with limits off in production or staging', async () => {
    const { loadEnv } = await import('../src/config/env');
    expect(() => loadEnv({ NODE_ENV: 'staging', DATABASE_URL: 'postgresql://x', AUTH_MODE: 'keycloak', KEYCLOAK_ISSUER: 'https://id.example.org/realms/ega', RATE_LIMIT_ENABLED: 'false' } as NodeJS.ProcessEnv)).toThrow(/Request limits cannot be switched off/);
  });
});
