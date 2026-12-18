import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TestTokenVerifier, type TestIdentity } from '../src/auth/test-token-verifier';
import { createApp } from '../src/bootstrap-app';
import { loadEnv } from '../src/config/env';
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { createPgDatabase, createPgliteDatabase, migrate, type Database } from '../src/database/database';
import { bootstrap } from '../src/database/setup';
import type { ScannerPort } from '../src/documents/scanner.port';
import { InMemoryStorage } from '../src/documents/storage.port';
import { LogEmailAdapter } from '../src/notifications/email.port';

export interface Harness {
  app: INestApplication;
  db: Database;
  tokens: TestTokenVerifier;
  email: LogEmailAdapter;
  storage: InMemoryStorage;
  egaOrgId: string;
  adminInvitationToken: string;
  close(): Promise<void>;
}

export const ADMIN_EMAIL = 'first.admin@ega.test';

/**
 * A fresh database per test file. By default an in-process PostgreSQL (PGlite).
 * With TEST_DATABASE_URL set (CI does this), a throw-away database on a real PostgreSQL 16 server instead.
 */
async function freshDatabase(): Promise<{ db: Database; dispose: () => Promise<void> }> {
  const serverUrl = process.env.TEST_DATABASE_URL;
  if (!serverUrl) {
    const db = await createPgliteDatabase();
    return { db, dispose: () => db.close() };
  }
  const name = `ega_test_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: serverUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const db = createPgDatabase(url.toString());
  return {
    db,
    dispose: async () => {
      await db.close();
      const c = new Client({ connectionString: serverUrl });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
}

/** A fresh database with every migration applied, the EGA organisation bootstrapped and the API mounted. */
/** Test scanner: treats files containing the EICAR test string as infected; everything else is clean. */
export const testScanner: ScannerPort = {
  configured: true,
  async scan(bytes: Buffer) {
    return bytes.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? { status: 'infected', signature: 'Eicar-Test-Signature' } : { status: 'clean' };
  },
};

export async function createHarness(envOverrides: Record<string, string> = {}, scanner: ScannerPort = testScanner): Promise<Harness> {
  const { db, dispose } = await freshDatabase();
  await migrate(db);
  const boot = await bootstrap(db, { superAdminEmail: ADMIN_EMAIL });
  const tokens = await TestTokenVerifier.create();
  const email = new LogEmailAdapter();
  const env = loadEnv({ NODE_ENV: 'test', AUTH_MODE: 'test', ...envOverrides });
  const storage = new InMemoryStorage();
  const app = await createApp({ env, database: db, tokenVerifier: tokens, email, storage, scanner });
  await app.init();
  return {
    app,
    db,
    tokens,
    email,
    storage,
    egaOrgId: boot.egaOrganisationId,
    adminInvitationToken: boot.invitationToken!,
    close: async () => {
      await app.close();
      await dispose();
    },
  };
}

/** A signed-in person: wraps supertest with their bearer token and, optionally, a workspace. */
export class Actor {
  constructor(
    private readonly h: Harness,
    readonly identity: TestIdentity,
  ) {}

  static of(h: Harness, name: string, opts: Partial<TestIdentity> = {}) {
    const slug = name.toLowerCase().replace(/[^a-z]+/g, '.');
    return new Actor(h, { sub: `kc-${slug}`, email: `${slug}@example.test`, name, ...opts });
  }

  private async auth(r: request.Test, orgId?: string) {
    r.set('Authorization', `Bearer ${await this.h.tokens.issue(this.identity)}`);
    if (orgId) r.set('X-Org-Id', orgId);
    return r;
  }

  get(path: string, orgId?: string) {
    return this.auth(request(this.h.app.getHttpServer()).get(path), orgId);
  }
  post(path: string, body: object = {}, orgId?: string) {
    return this.auth(request(this.h.app.getHttpServer()).post(path).send(body), orgId);
  }
  patch(path: string, body: object, orgId?: string) {
    return this.auth(request(this.h.app.getHttpServer()).patch(path).send(body), orgId);
  }
  put(path: string, body: object, orgId?: string) {
    return this.auth(request(this.h.app.getHttpServer()).put(path).send(body), orgId);
  }
  upload(path: string, file: { name: string; bytes: Buffer }, fields: Record<string, string>, orgId?: string) {
    const r = request(this.h.app.getHttpServer()).post(path);
    for (const [k, v] of Object.entries(fields)) r.field(k, v);
    r.attach('file', file.bytes, file.name);
    return this.auth(r, orgId);
  }
  delete(path: string, orgId?: string) {
    return this.auth(request(this.h.app.getHttpServer()).delete(path), orgId);
  }

  /** Registers an organisation and returns its id. */
  async register(type: 'smme' | 'corporate' | 'partner' | 'funder', legalName: string, extra: object = {}): Promise<string> {
    const res = await this.post('/v1/organisations', { type, legalName, countryCode: 'ZA', regionCode: 'GP', ...extra });
    if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.organisation.id;
  }
}

/** Signs in the bootstrapped super administrator (with MFA) and accepts the bootstrap invitation. */
export async function superAdmin(h: Harness): Promise<Actor> {
  const admin = Actor.of(h, 'First Admin', { email: ADMIN_EMAIL, amr: ['pwd', 'otp'] });
  const res = await admin.post('/v1/invitations/accept', { token: h.adminInvitationToken });
  if (res.status !== 200) throw new Error(`admin accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  return admin;
}
