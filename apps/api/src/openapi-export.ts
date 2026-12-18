import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestTokenVerifier } from './auth/test-token-verifier';
import { buildOpenApi, createApp } from './bootstrap-app';
import { loadEnv } from './config/env';
import { createPgliteDatabase } from './database/database';
import { NoScanner } from './documents/scanner.port';
import { InMemoryStorage } from './documents/storage.port';
import { LogEmailAdapter } from './notifications/email.port';

/** Writes docs/api/openapi.json from the controllers, without a running database or identity provider. */
async function main() {
  const env = loadEnv({ NODE_ENV: 'test', AUTH_MODE: 'test' });
  const app = await createApp({ env, database: await createPgliteDatabase(), tokenVerifier: await TestTokenVerifier.create(), email: new LogEmailAdapter(), storage: new InMemoryStorage(), scanner: new NoScanner() });
  await app.init();
  const out = resolve(__dirname, '../../../docs/api/openapi.json');
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, JSON.stringify(buildOpenApi(app), null, 2) + '\n');
  await app.close();
  console.log(`Wrote ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
