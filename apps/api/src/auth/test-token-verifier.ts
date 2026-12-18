import { SignJWT, exportJWK, generateKeyPair, jwtVerify, type CryptoKey, type JWTPayload } from 'jose';
import { identityFromClaims, type TokenVerifier, type VerifiedIdentity } from './token-verifier';

const ISSUER = 'https://test.ega.invalid/realms/ega';
const AUDIENCE = 'ega-api';

export interface TestIdentity {
  sub: string;
  email: string;
  name?: string;
  emailVerified?: boolean;
  /** Sign-in methods. Defaults to password only; add 'otp' to satisfy the MFA rule. */
  amr?: string[];
}

/**
 * Test runs only: signs and verifies tokens with an in-memory key pair, so tests exercise
 * the same signature checks as production without a running Keycloak. env.ts refuses this mode outside NODE_ENV=test.
 */
export class TestTokenVerifier implements TokenVerifier {
  private constructor(
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
  ) {}

  static async create(): Promise<TestTokenVerifier> {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    await exportJWK(publicKey); // fails early if the runtime cannot handle the key
    return new TestTokenVerifier(privateKey, publicKey);
  }

  async issue(identity: TestIdentity, expiresIn = '10m'): Promise<string> {
    return new SignJWT({
      email: identity.email,
      email_verified: identity.emailVerified ?? true,
      name: identity.name ?? '',
      amr: identity.amr ?? ['pwd'],
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(identity.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(this.privateKey);
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const { payload } = await jwtVerify(token, this.publicKey, { issuer: ISSUER, audience: AUDIENCE });
    return identityFromClaims(payload as JWTPayload & Record<string, unknown>);
  }
}
