import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { ENV, type Env } from '../config/env';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import type { OrgType, RequestContext } from '../database/request-context';
import { IS_PUBLIC, NEEDS_ORG, REQUIRED_PERMISSIONS } from './auth.decorators';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MFA_METHODS = new Set(['otp', 'webauthn', 'hwk', 'mfa']);

/**
 * Global guard. For every non-public route it:
 * 1. verifies the bearer token with the identity provider,
 * 2. creates or updates the user record on first sign-in,
 * 3. resolves the organisation workspace from the X-Org-Id header and checks membership,
 * 4. enforces MFA for non-SMME workspaces and the route's required permissions.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw Errors.unauthenticated();

    let identity;
    try {
      identity = await this.verifier.verify(header.slice(7));
    } catch {
      throw Errors.unauthenticated();
    }
    if (!identity.emailVerified) throw Errors.emailNotVerified();

    const userId = await this.provisionUser(identity.subject, identity.email, identity.name);

    const ctx: RequestContext = {
      requestId: String(req.headers['x-request-id'] ?? randomUUID()),
      userId,
      email: identity.email,
      authMethods: identity.authMethods,
    };

    const orgHeader: string | undefined = req.headers['x-org-id'];
    if (orgHeader) {
      if (!UUID.test(orgHeader)) throw Errors.invalid('invalid_org_id', 'X-Org-Id must be an organisation id.');
      ctx.org = await this.resolveMembership(userId, orgHeader);
      if (this.env.REQUIRE_MFA_FOR_ORGS && ctx.org.type !== 'smme' && !identity.authMethods.some((m) => MFA_METHODS.has(m))) {
        throw Errors.mfaRequired();
      }
    }

    const required = this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS, targets) ?? [];
    const needsOrg = this.reflector.getAllAndOverride<boolean>(NEEDS_ORG, targets) ?? false;
    if ((required.length || needsOrg) && !ctx.org) throw Errors.orgRequired();
    for (const permission of required) {
      if (!ctx.org!.permissions.has(permission)) throw Errors.forbidden(permission);
    }

    req.egaContext = ctx;
    return true;
  }

  /** Runs as the system (no tenant context): it only ever touches the signed-in user's own row. */
  private async provisionUser(externalId: string, email: string, name: string): Promise<string> {
    try {
      const { rows } = await this.db.query<{ id: string; status: string }>(
        `insert into iam."user" (external_id, email, full_name) values ($1, $2, $3)
         on conflict (external_id) do update
           set email = excluded.email,
               full_name = coalesce(nullif(excluded.full_name, ''), iam."user".full_name)
         returning id, status`,
        [externalId, email, name],
      );
      if (rows[0].status !== 'active') throw Errors.forbidden('account_active');
      return rows[0].id;
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('email_in_use', 'This email address is already linked to another account.');
      }
      throw err;
    }
  }

  private async resolveMembership(userId: string, orgId: string): Promise<NonNullable<RequestContext['org']>> {
    const { rows } = await this.db.query<{ type: OrgType; role_key: string; permissions: string[] | null }>(
      `select o.type, r.key as role_key, array_agg(rp.permission_key) filter (where rp.permission_key is not null) as permissions
         from org.membership m
         join org.organisation o on o.id = m.org_id
         join iam.role r on r.id = m.role_id
         left join iam.role_permission rp on rp.role_id = r.id
        where m.user_id = $1 and m.org_id = $2 and m.status = 'active'
        group by o.type, r.key`,
      [userId, orgId],
    );
    if (!rows.length) throw Errors.notMember();
    return { id: orgId, type: rows[0].type, roleKey: rows[0].role_key, permissions: new Set(rows[0].permissions ?? []) };
  }
}
