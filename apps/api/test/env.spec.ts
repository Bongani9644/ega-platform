import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env';

describe('environment safety', () => {
  it('refuses test sign-in outside test runs', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', AUTH_MODE: 'test', DATABASE_URL: 'postgres://x' })).toThrow(/AUTH_MODE=test/);
    expect(() => loadEnv({ NODE_ENV: 'development', AUTH_MODE: 'test', DATABASE_URL: 'postgres://x' })).toThrow(/AUTH_MODE=test/);
  });

  it('requires the Keycloak issuer for real sign-in', () => {
    expect(() => loadEnv({ NODE_ENV: 'development', DATABASE_URL: 'postgres://x' })).toThrow(/KEYCLOAK_ISSUER/);
  });

  it('refuses to switch MFA off in production', () => {
    expect(() =>
      loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', KEYCLOAK_ISSUER: 'https://id.example.org/realms/ega', REQUIRE_MFA_FOR_ORGS: 'false' }),
    ).toThrow(/MFA/);
  });

  it('accepts a valid production configuration', () => {
    const env = loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', KEYCLOAK_ISSUER: 'https://id.example.org/realms/ega' });
    expect(env.REQUIRE_MFA_FOR_ORGS).toBe(true);
    expect(env.AUTH_MODE).toBe('keycloak');
  });
});
