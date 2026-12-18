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
  /** EGA's legal name. Confirmed by EGA on 2026-12-18 as "Enterprise Growth Alliance". */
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
        [opts.legalName ?? 'Enterprise Growth Alliance', opts.countryCode ?? 'ZA', systemId],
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
  // Further sample businesses for the demonstration programme. No one signs in to them.
  { type: 'smme', legalName: 'Sample Electrical Services (Pty) Ltd', trading: 'Sample Electrical', reg: '2018/000005/07', region: 'GP', industry: 'construction', user: null, role: null, discoverable: true },
  { type: 'smme', legalName: 'Sample Logistics (Pty) Ltd', trading: 'Sample Logistics', reg: '2017/000006/07', region: 'NW', industry: 'transport', user: null, role: null, discoverable: true },
  { type: 'smme', legalName: 'Sample Packaging (Pty) Ltd', trading: 'Sample Packaging', reg: '2020/000007/07', region: 'GP', industry: 'mfg', user: null, role: null, discoverable: true },
] as const;

/** Fictional public profiles so supplier search has something to show. Every value is a sample. */
const DEMO_PROFILES: Record<string, Record<string, unknown>> = {
  'Sample Fabrication (Pty) Ltd': {
    'company.description': 'Sample profile: steel fabrication, brackets and conveyor guards for mines and plants.', 'company.town': 'Germiston',
    'company.year_established': 2019, 'company.employees_full_time': 14, 'products.summary': 'Brackets, guards, platforms, on-site repairs',
    'supplier.categories': 'Steel fabrication; maintenance services', 'certifications.list': 'ISO 9001 (sample)', 'compliance.bbbee_level': '1',
    'operations.regions_served': 'Gauteng, North West',
  },
  'Sample Electrical Services (Pty) Ltd': {
    'company.description': 'Sample profile: electrical installation and maintenance for commercial and industrial sites.', 'company.town': 'Benoni',
    'company.year_established': 2018, 'company.employees_full_time': 22, 'products.summary': 'Installations, compliance certificates, maintenance contracts',
    'supplier.categories': 'Electrical services', 'certifications.list': 'Registered electrical contractor (sample)', 'compliance.bbbee_level': '2',
    'operations.regions_served': 'Gauteng',
  },
  'Sample Logistics (Pty) Ltd': {
    'company.description': 'Sample profile: road freight and warehousing for mining suppliers.', 'company.town': 'Rustenburg',
    'company.year_established': 2017, 'company.employees_full_time': 35, 'products.summary': 'Road freight, cross-docking, small warehousing',
    'supplier.categories': 'Transport and logistics', 'compliance.bbbee_level': '3', 'operations.regions_served': 'North West, Gauteng, Limpopo',
  },
  'Sample Packaging (Pty) Ltd': {
    'company.description': 'Sample profile: corrugated boxes and printed packaging for food producers.', 'company.town': 'Midrand',
    'company.year_established': 2020, 'company.employees_full_time': 7, 'products.summary': 'Corrugated boxes, printed sleeves, labels',
    'supplier.categories': 'Packaging', 'certifications.list': 'FSC chain of custody (sample)', 'compliance.bbbee_level': '1',
  },
};

async function seedDemoProfiles(tx: Queryable, orgIds: Record<string, string>, userId: string) {
  for (const [name, fields] of Object.entries(DEMO_PROFILES)) {
    for (const [key, value] of Object.entries(fields)) {
      await tx.query(
        `insert into passport.field_value (org_id, field_key, value, tier, updated_by)
         select $1, $2, $3::jsonb, f.default_tier, $4 from config.passport_field f where f.key = $2
         on conflict (org_id, field_key) do nothing`,
        [orgIds[name], key, JSON.stringify(value), userId],
      );
    }
  }
}

/**
 * A demonstration programme run by the sample corporate, with four sample businesses, so the
 * programme screens and impact report can be explored. Every figure is fictional and every
 * organisation is marked as demonstration data, which the screens and exports say.
 */
async function seedDemoProgramme(tx: Queryable, orgIds: Record<string, string>, managerId: string, partnerUserId: string) {
  const owner = orgIds['Sample Industrial Group Ltd'];
  const title = 'Sample Supplier Development Programme (demonstration)';
  const { rows: existing } = await tx.query('select 1 from prog.programme where org_id = $1 and title = $2', [owner, title]);
  if (existing.length) return;
  const y = new Date().getFullYear();
  const { rows: [p] } = await tx.query<{ id: string }>(
    `insert into prog.programme (org_id, title, category, objectives, starts_on, ends_on, places, support_value, intervention_keys, indicator_keys, reporting_frequency, status, created_by)
     values ($1, $2, 'supplier_development', $3, $4, $5, 10, 'Advisory support and buyer introductions (sample)', $6, $7, 'quarterly', 'active', $8) returning id`,
    [owner, title, 'Fictional programme for exploring the platform: help small manufacturers and service businesses become ready to supply industrial buyers.',
      `${y}-02-01`, `${y + 1}-01-31`, ['supplier_readiness', 'financial_management', 'mentorship', 'certification'], ['revenue', 'jobs', 'customers'], managerId],
  );
  const partner = orgIds['Sample Advisory Co. (Pty) Ltd'];
  const businesses = ['Sample Fabrication (Pty) Ltd', 'Sample Electrical Services (Pty) Ltd', 'Sample Logistics (Pty) Ltd', 'Sample Packaging (Pty) Ltd'];
  const { rows: ms } = await tx.query<{ id: string }>(
    `insert into prog.milestone (programme_id, title, due_on, position) values ($1, 'Supplier registration complete', $2, 1), ($1, 'Monthly management accounts in place', $3, 2) returning id`,
    [p.id, `${y}-05-31`, `${y}-09-30`],
  );
  // revenue (R), jobs, customers at baseline, Q2 and Q4 for each business; fictional.
  const figures = [
    [[820000, 950000, 1080000], [12, 13, 15], [6, 7, 9]],
    [[540000, 600000, 690000], [8, 8, 9], [11, 12, 14]],
    [[1250000, 1210000, 1300000], [21, 20, 22], [4, 4, 5]],
    [[310000, 380000, 455000], [5, 6, 7], [9, 12, 15]],
  ];
  const periods = ['baseline', `${y}-Q2`, `${y}-Q4`];
  for (const [i, name] of businesses.entries()) {
    const { rows: [b] } = await tx.query<{ id: string }>('insert into prog.beneficiary (programme_id, org_id, joined_at) values ($1, $2, $3) returning id', [p.id, orgIds[name], `${y}-02-01`]);
    if (i < 2) await tx.query('insert into prog.partner_assignment (programme_id, partner_org_id, beneficiary_id, role) values ($1, $2, $3, $4)', [p.id, partner, b.id, 'Mentor']);
    for (const [k, key] of ['revenue', 'jobs', 'customers'].entries()) {
      for (const [j, period] of periods.entries()) {
        await tx.query(
          `insert into prog.indicator_report (programme_id, beneficiary_id, indicator_key, period, value, evidence_quality, note, reported_by, reported_by_org)
           values ($1, $2, $3, $4, $5, $6, 'Sample figure', $7, $8)`,
          [p.id, b.id, key, period, figures[i][k][j], j === 0 && i === 3 ? 'estimated' : 'self_reported', managerId, orgIds[name]],
        );
      }
    }
    await tx.query(
      `insert into prog.delivery (programme_id, beneficiary_id, intervention_key, delivered_on, hours, description, delivered_by_org, recorded_by)
       values ($1, $2, 'supplier_readiness', $3, 3, 'Sample session: supplier registration documents', $4, $5),
              ($1, $2, $6, $7, 2, 'Sample session: monthly follow-up', $8, $9)`,
      [p.id, b.id, `${y}-03-10`, owner, managerId, i < 2 ? 'mentorship' : 'financial_management', `${y}-06-15`, i < 2 ? partner : owner, i < 2 ? partnerUserId : managerId],
    );
    await tx.query(
      `insert into prog.milestone_progress (milestone_id, beneficiary_id, status, note, updated_by, updated_by_org) values ($1, $2, 'done', 'Sample progress', $3, $4)`,
      [ms[0].id, b.id, managerId, owner],
    );
    if (i === 0) {
      await tx.query(
        `insert into prog.result (programme_id, beneficiary_id, kind, amount, occurred_on, description, counterparty, evidence_quality, recorded_by, recorded_by_org) values
           ($1, $2, 'contract_awarded', 240000, $3, 'Sample purchase order for steel brackets', 'Sample Industrial Group', 'self_reported', $4, $5),
           ($1, $2, 'funding_approved', 300000, $6, 'Sample working capital facility approved', 'Sample Growth Finance', 'self_reported', $4, $5),
           ($1, $2, 'funding_disbursed', 150000, $7, 'Sample first tranche paid', 'Sample Growth Finance', 'self_reported', $4, $5)`,
        [p.id, b.id, `${y}-07-01`, managerId, owner, `${y}-08-01`, `${y}-09-01`],
      );
    }
  }
}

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
    const orgIds: Record<string, string> = {};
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
      orgIds[o.legalName] = orgId;
      if (o.user === null) continue;
      await tx.query(
        `insert into org.membership (org_id, user_id, role_id) select $1, $2, id from iam.role where key = $3 and org_id is null
         on conflict (org_id, user_id) do nothing`,
        [orgId, userIds[o.user], o.role],
      );
    }
    await seedDemoProfiles(tx, orgIds, userIds[0]);
    await seedDemoProgramme(tx, orgIds, userIds[1], userIds[2]);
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

export interface EdifDraftFile {
  dimensions: Record<string, { code: string; question: string; help: string; options: string[]; evidence: string; evidenceFrom: number | null; intervention: string | null }[]>;
}

/**
 * Loads a set of draft EDIF questions into the current draft framework version, for EGA's
 * expert review in the framework editor. Refuses if there is no draft or the draft already has
 * questions, so it never overwrites EGA's own work. Publishing still needs two-person sign-off.
 */
export async function loadEdifDraft(db: Database, file: EdifDraftFile): Promise<{ version: string; loaded: number }> {
  return db.transaction(async (tx) => {
    const { rows: fw } = await tx.query<{ id: string; version: string }>(`select id, version from edif.framework where status = 'draft' limit 1`);
    if (!fw.length) throw new Error('There is no draft EDIF version to load questions into. Start a new version in the framework editor first.');
    const { rows: existing } = await tx.query<{ n: number }>(
      'select count(*)::int as n from edif.indicator i join edif.dimension d on d.id = i.dimension_id where d.framework_id = $1',
      [fw[0].id],
    );
    if (existing[0].n > 0) throw new Error(`Draft version ${fw[0].version} already has questions; nothing was changed.`);
    let loaded = 0;
    for (const [key, questions] of Object.entries(file.dimensions)) {
      const { rows: d } = await tx.query<{ id: string }>('select id from edif.dimension where framework_id = $1 and key = $2', [fw[0].id, key]);
      if (!d.length) throw new Error(`Dimension "${key}" is not in draft version ${fw[0].version}.`);
      for (const [i, q] of questions.entries()) {
        if (q.options.length !== 5) throw new Error(`${q.code} needs five answer descriptions.`);
        await tx.query(
          `insert into edif.indicator (dimension_id, code, position, question, help, options, evidence_guidance, evidence_from_level, suggested_intervention)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [d[0].id, q.code, i + 1, q.question, q.help ?? '', q.options, q.evidence ?? '', q.evidenceFrom ?? null, q.intervention ?? null],
        );
        loaded++;
      }
    }
    return { version: fw[0].version, loaded };
  });
}
