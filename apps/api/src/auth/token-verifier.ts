import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

/** The identity claims the API relies on, whatever the identity provider. */
export interface VerifiedIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** Authentication methods, e.g. ['pwd', 'otp']. Used for the MFA rule. */
  authMethods: string[];
}

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

export function identityFromClaims(claims: JWTPayload & Record<string, unknown>): VerifiedIdentity {
  if (!claims.sub) throw new Error('token has no subject');
  const email = typeof claims.email === 'string' ? claims.email : '';
  if (!email) throw new Error('token has no email');
  const amr = Array.isArray(claims.amr) ? (claims.amr as unknown[]).map(String) : [];
  // Keycloak can also expose MFA through an "acr" level of 2 or more when step-up is configured.
  const acr = typeof claims.acr === 'string' ? Number(claims.acr) : NaN;
  if (acr >= 2 && !amr.includes('otp')) amr.push('mfa');
  return {
    subject: claims.sub,
    email,
    emailVerified: claims.email_verified === true,
    name: typeof claims.name === 'string' ? claims.name : '',
    authMethods: amr,
  };
}

/** Verifies access tokens issued by the EGA Keycloak realm, using its published signing keys. */
export class KeycloakTokenVerifier implements TokenVerifier {
  private readonly keys: JWTVerifyGetKey;

  constructor(
    private readonly issuer: string,
    private readonly audience: string,
  ) {
    this.keys = createRemoteJWKSet(new URL(`${issuer.replace(/\/$/, '')}/protocol/openid-connect/certs`));
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const { payload } = await jwtVerify(token, this.keys, { issuer: this.issuer, audience: this.audience });
    return identityFromClaims(payload as JWTPayload & Record<string, unknown>);
  }
}
