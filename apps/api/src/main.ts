import 'reflect-metadata';
import { SwaggerModule } from '@nestjs/swagger';
import { KeycloakTokenVerifier } from './auth/token-verifier';
import { buildOpenApi, createApp } from './bootstrap-app';
import { loadEnv } from './config/env';
import { createPgDatabase } from './database/database';
import { ClamdScanner, NoScanner } from './documents/scanner.port';
import { LocalDiskStorage, NotConfiguredStorage } from './documents/storage.port';
import { LogEmailSender, NoEmailSender } from './notifications/email.port';

async function main() {
  const env = loadEnv();
  if (env.AUTH_MODE !== 'keycloak') throw new Error('The server only runs with Keycloak sign-in. Test sign-in is for automated tests.');
  const database = createPgDatabase(env.DATABASE_URL!);
  const app = await createApp({
    env,
    database,
    tokenVerifier: new KeycloakTokenVerifier(env.KEYCLOAK_ISSUER!, env.KEYCLOAK_AUDIENCE),
    // No email provider is configured yet (integration register, I-01). Development logs messages; other environments refuse to pretend.
    // No provider chosen yet: email waits in the outbox. Development can log it instead (EMAIL_DRIVER=log).
    email: env.EMAIL_DRIVER === 'log' ? new LogEmailSender() : new NoEmailSender(),
    storage: env.STORAGE_DRIVER === 'local' ? new LocalDiskStorage(env.STORAGE_LOCAL_DIR) : new NotConfiguredStorage(),
    scanner: env.CLAMAV_HOST ? new ClamdScanner(env.CLAMAV_HOST, env.CLAMAV_PORT) : new NoScanner(),
  });
  if (env.NODE_ENV !== 'production') SwaggerModule.setup('docs', app, buildOpenApi(app));
  app.enableShutdownHooks();
  await app.listen(env.PORT);
  console.log(`EGA API listening on :${env.PORT} (${env.NODE_ENV})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
