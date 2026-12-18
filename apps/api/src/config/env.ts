import { z } from 'zod';

/**
 * Environment configuration, validated at start-up.
 * The API refuses to start with an unsafe combination (for example test sign-in in production).
 */
const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().optional(),
    /** keycloak: verify tokens against the identity provider. test: in-process keys, test runs only. */
    AUTH_MODE: z.enum(['keycloak', 'test']).default('keycloak'),
    KEYCLOAK_ISSUER: z.string().url().optional(),
    KEYCLOAK_AUDIENCE: z.string().default('ega-api'),
    /** Require an MFA method in the token for corporate, partner, funder and EGA workspaces. */
    REQUIRE_MFA_FOR_ORGS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    /** none: uploads refused. local: files on disk, development only. Cloud storage arrives with the hosting decision (OD-1). */
    /** Public address of the web app, used in links inside emails. */
    /** none: email waits in the outbox. log: development only, writes emails to the log. Real providers are added as drivers. */
    EMAIL_DRIVER: z.enum(['none', 'log']).default('none'),
    WEB_APP_URL: z.string().url().default('http://localhost:3000'),
    STORAGE_DRIVER: z.enum(['none', 'local']).default('none'),
    STORAGE_LOCAL_DIR: z.string().default('.data/documents'),
    /** ClamAV daemon for scanning uploads. Without it, documents stay private to their owner. */
    CLAMAV_HOST: z.string().optional(),
    CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
    /** Request limits per person and per address. Off by default only in automated tests. */
    RATE_LIMIT_ENABLED: z.enum(['true', 'false']).optional(),
    /** Set when the API runs behind a load balancer or proxy, so limits use the visitor's address. */
    TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_MODE === 'test' && env.NODE_ENV !== 'test') {
      ctx.addIssue({ code: 'custom', path: ['AUTH_MODE'], message: 'AUTH_MODE=test is only allowed when NODE_ENV=test' });
    }
    if (env.AUTH_MODE === 'keycloak' && !env.KEYCLOAK_ISSUER) {
      ctx.addIssue({ code: 'custom', path: ['KEYCLOAK_ISSUER'], message: 'KEYCLOAK_ISSUER is required when AUTH_MODE=keycloak' });
    }
    if (env.NODE_ENV === 'production' && !env.REQUIRE_MFA_FOR_ORGS) {
      ctx.addIssue({ code: 'custom', path: ['REQUIRE_MFA_FOR_ORGS'], message: 'MFA cannot be switched off in production' });
    }
    if (env.EMAIL_DRIVER === 'log' && (env.NODE_ENV === 'staging' || env.NODE_ENV === 'production')) {
      ctx.addIssue({ code: 'custom', path: ['EMAIL_DRIVER'], message: 'The log email driver is for development only' });
    }
    if (env.RATE_LIMIT_ENABLED === 'false' && (env.NODE_ENV === 'staging' || env.NODE_ENV === 'production')) {
      ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_ENABLED'], message: 'Request limits cannot be switched off in staging or production' });
    }
    if (env.STORAGE_DRIVER === 'local' && (env.NODE_ENV === 'staging' || env.NODE_ENV === 'production')) {
      ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'Local disk storage is for development only' });
    }
    if (env.NODE_ENV !== 'test' && !env.DATABASE_URL) {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'DATABASE_URL is required' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
