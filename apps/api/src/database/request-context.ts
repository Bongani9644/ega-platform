import type { Database, Queryable } from './database';

export type OrgType = 'smme' | 'corporate' | 'partner' | 'funder' | 'ega';

/** Who is making the request, and in which organisation workspace. */
export interface RequestContext {
  requestId: string;
  userId: string;
  email: string;
  /** The workspace the request acts in. Absent until the user picks or creates an organisation. */
  org?: {
    id: string;
    type: OrgType;
    roleKey: string;
    permissions: ReadonlySet<string>;
  };
  /** Methods used to sign in, from the identity token (e.g. pwd, otp, webauthn). */
  authMethods: string[];
}

/**
 * Runs fn in a transaction as the restricted app_user role, with the request's
 * user and organisation set for row-level security. All request-scoped data access goes through here.
 */
export function withContext<T>(db: Database, ctx: RequestContext, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(
      `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true), set_config('app.is_ega', $3, true)`,
      [ctx.userId, ctx.org?.id ?? '', ctx.org?.type === 'ega' ? 'true' : 'false'],
    );
    await tx.query('set local role app_user');
    return fn(tx);
  });
}
