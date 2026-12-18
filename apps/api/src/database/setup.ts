import { createHash, randomBytes } from 'node:crypto';
import type { Database, Queryable } from './database';

/**
 * Platform set-up tasks. They run as the database owner (outside row-level security)
 * and are only reachable from the command line, never from the API.
 */

export const SYSTEM_USER_EXTERNAL_ID = 'system';

async function systemUserId(tx: Queryable): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `insert into iam."user" (external_id, email, full_name) values ($1, 'system@ega.invalid', 'EGA platform (system)')
     on conflict (external_id) do update set full_name = excluded.full_name returning id`,
    [SYSTEM_USER_EXTERNAL_ID],
  );
  return rows[0].id;
}

export interface BootstrapOptions {
  superAdminEmail: string;
  /** EGA's registered legal name. Unconfirmed until EGA supplies it (open decision OD-3). */
  legalName?: string;
  countryCode?: string;
}

export interface BootstrapResult {
  egaOrganisationId: string;
  createdOrganisation: boolean;
  /** One-time token for the first super administrator. Shown once; only its hash is stored. */
  invitationToken: string | null;
}

/**
 * Creates the EGA organisation and invites the first super administrator.
 * Safe to run again: it never creates a second EGA organisation, and only issues a new
 * invitation when no super administrator has joined yet.
 */
export async function bootstrap(db: Database, opts: BootstrapOptions): Promise<BootstrapResult> {
  const email = opts.superAdminEmail.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Give a valid email address for the first super administrator.');
  return db.transaction(async (tx) => {
    const systemId = await systemUserId(tx);
    let { rows: ega } = await tx.query<{ id: string }>(`select id from org.organisation where type = 'ega'`);
    let created = false;
    if (!ega.length) {
      ({ rows: ega } = await tx.query<{ id: string }>(
        `insert into org.organisation (type, legal_name, trading_name, country_code, verification_status, created_by)
         values ('ega', $1, 'Enterprise Growth Alliance', $2, 'verified', $3) returning id`,
        [opts.legalName ?? 'Enterprise Growth Alliance (legal name to be confirmed)', opts.countryCode ?? 'ZA', systemId],
      ));
      created = true;
    }
    const orgId = ega[0].id;
    const { rows: admins } = await tx.query(
      `select 1 from org.membership m join iam.role r on r.id = m.role_id where m.org_id = $1 and r.key = 'ega.super_admin' and m.status = 'active'`,
      [orgId],
    );
    let token: string | null = null;
    if (!admins.length) {
      token = randomBytes(32).toString('base64url');
      await tx.query(`update org.invitation set revoked_at = now() where org_id = $1 and accepted_at is null and revoked_at is null`, [orgId]);
      await tx.query(
        `insert into org.invitation (org_id, email, role_id, token_hash, invited_by, expires_at)
         select $1, $2, r.id, $3, $4, now() + interval '3 days' from iam.role r where r.key = 'ega.super_admin' and r.org_id is null`,
        [orgId, email, createHash('sha256').update(token).digest('hex'), systemId],
      );
    }
    await tx.query(
      `insert into audit.event (actor_user_id, org_id, action, entity_type, entity_id, metadata)
       values ($1, $2::uuid, 'platform.bootstrapped', 'organisation', $2::text, $3)`,
      [systemId, orgId, JSON.stringify({ createdOrganisation: created, invitedSuperAdmin: token !== null })],
    );
    return { egaOrganisationId: orgId, createdOrganisation: created, invitationToken: token };
  });
}

/**
 * Demonstration data for development and demos only. Every record is flagged is_demo and named
 * "Sample …" so it can never be mistaken for a real business, partner or funder.
 * The user ids match the demo users in infra/keycloak/ega-realm.dev.json.
 */
export const DEMO_USERS = [
  { externalId: '6f1c2a80-0000-4000-8000-000000000001', email: 'smme.owner@demo.ega.invalid', name: 'Demo SMME Owner' },
  { externalId: '6f1c2a80-0000-4000-8000-000000000002', email: 'corporate.manager@demo.ega.invalid', name: 'Demo Programme Manager' },
  { externalId: '6f1c2a80-0000-4000-8000-000000000003', email: 'partner.practitioner@demo.ega.invalid', name: 'Demo Practitioner' },
  { externalId: '6f1c2a80-0000-4000-8000-000000000004', email: 'funder.officer@demo.ega.invalid', name: 'Demo Funding Officer' },
  { externalId: '6f1c2a80-0000-4000-8000-000000000005', email: 'ega.admin@demo.ega.invalid', name: 'Demo EGA Administrator' },
] as const;

const DEMO_ORGS = [
  { type: 'smme', legalName: 'Sample Fabrication (Pty) Ltd', trading: 'Sample Fabrication', reg: '2019/000001/07', region: 'GP', industry: 'mfg.metal', user: 0, role: 'smme.owner', discoverable: true },
  { type: 'corporate', legalName: 'Sample Industrial Group Ltd', trading: 'Sample Industrial Group', reg: '1990/000002/06', region: 'GP', industry: 'mining', user: 1, role: 'corporate.programme_manager', discoverable: false },
  { type: 'partner', legalName: 'Sample Advisory Co. (Pty) Ltd', trading: 'Sample Advisory Co.', reg: '2015/000003/07', region: 'KZN', industry: 'prof', user: 2, role: 'partner.practitioner', discoverable: false },
  { type: 'funder', legalName: 'Sample Growth Finance (Pty) Ltd', trading: 'Sample Growth Finance', reg: '2012/000004/07', region: 'WC', industry: 'finance', user: 3, role: 'funder.officer', discoverable: false },
] as const;

export async function seedDemo(db: Database, nodeEnv: string): Promise<{ organisations: number; users: number }> {
  if (nodeEnv === 'production' || nodeEnv === 'staging') {
    throw new Error('Demonstration data cannot be loaded into staging or production.');
  }
  return db.transaction(async (tx) => {
    const systemId = await systemUserId(tx);
    const userIds: string[] = [];
    for (const u of DEMO_USERS) {
      const { rows } = await tx.query<{ id: string }>(
        `insert into iam."user" (external_id, email, full_name, is_demo) values ($1, $2, $3, true)
         on conflict (external_id) do update set full_name = excluded.full_name returning id`,
        [u.externalId, u.email, u.name],
      );
      userIds.push(rows[0].id);
    }
    let organisations = 0;
    for (const o of DEMO_ORGS) {
      const { rows: existing } = await tx.query<{ id: string }>(`select id from org.organisation where legal_name = $1 and is_demo`, [o.legalName]);
      let orgId = existing[0]?.id;
      if (!orgId) {
        const { rows } = await tx.query<{ id: string }>(
          `insert into org.organisation (type, legal_name, trading_name, registration_number, country_code, region_code, industry_code, is_discoverable, is_demo, created_by)
           values ($1, $2, $3, $4, 'ZA', $5, $6, $7, true, $8) returning id`,
          [o.type, o.legalName, o.trading, o.reg, o.region, o.industry, o.discoverable, systemId],
        );
        orgId = rows[0].id;
        organisations++;
      }
      await tx.query(
        `insert into org.membership (org_id, user_id, role_id) select $1, $2, id from iam.role where key = $3 and org_id is null
         on conflict (org_id, user_id) do nothing`,
        [orgId, userIds[o.user], o.role],
      );
    }
    const { rows: ega } = await tx.query<{ id: string }>(`select id from org.organisation where type = 'ega'`);
    if (ega.length) {
      await tx.query(
        `insert into org.membership (org_id, user_id, role_id) select $1, $2, id from iam.role where key = 'ega.platform_admin' and org_id is null
         on conflict (org_id, user_id) do nothing`,
        [ega[0].id, userIds[4]],
      );
    }
    return { organisations, users: userIds.length };
  });
}
