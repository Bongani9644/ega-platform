import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const list = z.preprocess((v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []), z.array(z.string().max(20)).max(20));
const int = (max: number) => z.preprocess((v) => (v === '' || v === undefined ? undefined : Number(v)), z.number().int().min(0).max(max).optional());

const Search = z.object({
  q: z.string().trim().max(100).default(''),
  regions: list.default([]),
  industry: z.string().max(40).default(''),
  size: z.enum(['', 'micro', 'small', 'medium', 'large']).default(''),
  minYears: int(100),
  certification: z.string().trim().max(60).default(''),
  bbbeeMax: int(8),
  edifMin: int(5),
  verifiedOnly: z.preprocess((v) => v === 'true' || v === true, z.boolean()).default(false),
  page: z.preprocess((v) => (v === undefined || v === '' ? 1 : Number(v)), z.number().int().min(1).max(500)).default(1),
});
class SearchDto extends createZodDto(Search) {}

class ShortlistDto extends createZodDto(z.object({ note: z.string().trim().max(1000).default('') })) {}

const RequestAccess = z.object({
  smmeOrganisationId: z.string().uuid(),
  tiers: z.array(z.enum(['shared', 'confidential'])).min(1).max(2),
  purpose: z.string().trim().min(10).max(1000),
  durationDays: z.number().int().min(7).max(365).default(90),
});
class RequestAccessDto extends createZodDto(RequestAccess) {}

const Decide = z.object({
  decision: z.enum(['approved', 'declined']),
  note: z.string().trim().max(1000).default(''),
  /** The business may approve fewer tiers than asked for. */
  tiers: z.array(z.enum(['shared', 'confidential'])).min(1).max(2).optional(),
  durationDays: z.number().int().min(7).max(365).optional(),
});
class DecideDto extends createZodDto(Decide) {}

const PAGE = 20;
/** Open requests one organisation may send in a day, to keep businesses from being flooded. */
export const DAILY_REQUEST_LIMIT = 25;

interface SearchRow {
  id: string; name: string; region_code: string | null; region_name: string | null; industry_code: string | null; industry_name: string | null;
  country_code: string; verification_status: string; is_demo: boolean; town: string | null; description: string | null; products: string | null;
  categories: string | null; certifications: string | null; regions_served: string | null; year_established: number | null; employees: number | null;
  bbbee_level: string | null; edif_band: number | null; edif_band_name: string | null; edif_independent: boolean | null; total: string;
}

function sizeBand(n: number | null) {
  if (n === null) return null;
  if (n < 10) return 'micro';
  if (n <= 50) return 'small';
  if (n <= 250) return 'medium';
  return 'large';
}

const REQUEST_SELECT = `select r.id, r.requester_org_id as "requesterId", edif.provider_name(r.requester_org_id) as "requesterName",
    r.smme_org_id as "businessId", coalesce(o.trading_name, o.legal_name) as "businessName", r.tiers, r.purpose, r.duration_days as "durationDays",
    r.status, r.response_note as "responseNote", r.created_at as "createdAt", r.decided_at as "decidedAt",
    g.expires_at as "accessEndsAt", g.revoked_at as "accessWithdrawnAt"
  from consent.access_request r
  left join org.organisation o on o.id = r.smme_org_id
  left join consent."grant" g on g.id = r.grant_id`;

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('request_closed')) throw Errors.conflict('request_closed', 'This request has already been answered or withdrawn.');
  if (m.includes('only_business_decides') || m.includes('only_requester_withdraws')) throw Errors.forbidden('consent.grants.manage');
  if (m.includes('not_allowed')) throw Errors.invalid('not_verified', 'Supplier search opens once EGA has verified your organisation.');
  if ((err as { code?: string }).code === '23505') throw Errors.conflict('already_requested', 'You already have an open request to this business.');
  throw err;
}

@ApiTags('Supplier search')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1')
export class SuppliersController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  @Get('suppliers')
  @RequirePermissions('suppliers.search')
  @ApiOperation({
    summary: 'Search businesses that chose to appear in supplier search. Only answers each business made public or visible to platform members are searched and returned; '
      + 'financial, ownership, contact and compliance details never are. EDIF bands appear only for businesses that show them. Appearing here is not supplier approval by EGA.',
  })
  async search(@Ctx() ctx: RequestContext, @Query() q: SearchDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<SearchRow>(
        'select * from supplier.search($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [q.q, q.regions, q.industry, q.size, q.minYears ?? 0, q.certification, q.bbbeeMax ?? 0, q.edifMin ?? 0, q.verifiedOnly, PAGE, (q.page - 1) * PAGE],
      );
      const ids = rows.map((r) => r.id);
      const [short, reqs] = await Promise.all([
        tx.query<{ smme_org_id: string; note: string }>('select smme_org_id, note from supplier.shortlist where org_id = $1 and smme_org_id = any($2)', [ctx.org!.id, ids]),
        tx.query<{ smme_org_id: string; status: string }>(
          `select distinct on (smme_org_id) smme_org_id, status from consent.access_request where requester_org_id = $1 and smme_org_id = any($2) order by smme_org_id, created_at desc`,
          [ctx.org!.id, ids]),
      ]);
      const shortlisted = new Map(short.rows.map((s) => [s.smme_org_id, s.note]));
      const requested = new Map(reqs.rows.map((s) => [s.smme_org_id, s.status]));
      const year = new Date().getFullYear();
      return {
        total: rows.length ? Number(rows[0].total) : 0,
        page: q.page,
        pageSize: PAGE,
        results: rows.map((r) => ({
          id: r.id,
          name: r.name,
          isDemo: r.is_demo,
          verified: r.verification_status === 'verified',
          region: r.region_code ? { code: r.region_code, name: r.region_name } : null,
          industry: r.industry_code ? { code: r.industry_code, name: r.industry_name } : null,
          countryCode: r.country_code,
          town: r.town,
          description: r.description,
          products: r.products,
          categories: r.categories,
          certifications: r.certifications,
          regionsServed: r.regions_served,
          yearEstablished: r.year_established,
          yearsTrading: r.year_established ? Math.max(0, year - r.year_established) : null,
          sizeBand: sizeBand(r.employees),
          bbbeeLevel: r.bbbee_level,
          edif: r.edif_band ? { band: r.edif_band, name: r.edif_band_name, independent: !!r.edif_independent } : null,
          shortlisted: shortlisted.has(r.id),
          shortlistNote: shortlisted.get(r.id) ?? null,
          request: requested.get(r.id) ?? null,
        })),
      };
    });
  }

  // ------------------------------------------------------------------ shortlist
  @Get('suppliers/shortlist')
  @RequirePermissions('suppliers.search')
  @ApiOperation({ summary: 'Your organisation\'s shortlist, with notes. Visible only to your organisation.' })
  async shortlist(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query(
        `select s.smme_org_id as id, coalesce(o.trading_name, o.legal_name, 'Business') as name, coalesce(o.is_demo, false) as "isDemo",
                o.is_discoverable as "stillListed", s.note, s.created_at as "addedAt", u.full_name as "addedBy",
                (select r.status from consent.access_request r where r.requester_org_id = s.org_id and r.smme_org_id = s.smme_org_id order by r.created_at desc limit 1) as request,
                cardinality(passport.viewer_tiers(s.smme_org_id)) > 0 as "canView"
           from supplier.shortlist s left join org.organisation o on o.id = s.smme_org_id left join iam."user" u on u.id = s.created_by
          where s.org_id = $1 order by s.created_at desc`,
        [ctx.org!.id],
      );
      return rows;
    });
  }

  @Put('suppliers/shortlist/:smmeId')
  @RequirePermissions('suppliers.search')
  @ApiOperation({ summary: 'Add a business from search to your shortlist, or change its note.' })
  async addToShortlist(@Ctx() ctx: RequestContext, @Param('smmeId', ParseUUIDPipe) smmeId: string, @Body() b: ShortlistDto) {
    return this.run(ctx, async (tx) => {
      const { rows: ok } = await tx.query<{ ok: boolean }>('select supplier.can_search() as ok');
      if (!ok[0].ok) throw Errors.invalid('not_verified', 'Supplier search opens once EGA has verified your organisation.');
      const { rows: found } = await tx.query(
        `select 1 from org.organisation where id = $1 and type = 'smme' and is_discoverable
         union select 1 from supplier.shortlist where org_id = $2 and smme_org_id = $1`, [smmeId, ctx.org!.id]);
      if (!found.length) throw Errors.notFound('Business in supplier search');
      await tx.query(
        `insert into supplier.shortlist (org_id, smme_org_id, note, created_by) values ($1, $2, $3, $4)
         on conflict (org_id, smme_org_id) do update set note = excluded.note`,
        [ctx.org!.id, smmeId, b.note, ctx.userId],
      );
      return { ok: true };
    });
  }

  @Delete('suppliers/shortlist/:smmeId')
  @RequirePermissions('suppliers.search')
  async removeFromShortlist(@Ctx() ctx: RequestContext, @Param('smmeId', ParseUUIDPipe) smmeId: string) {
    return this.run(ctx, async (tx) => {
      await tx.query('delete from supplier.shortlist where org_id = $1 and smme_org_id = $2', [ctx.org!.id, smmeId]);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ access requests
  @Get('access-requests')
  @RequireOrg()
  @ApiOperation({ summary: 'sent: requests your organisation sent; received: requests to your business.' })
  async requests(@Ctx() ctx: RequestContext, @Query('box') box: string) {
    return this.run(ctx, async (tx) => {
      const col = box === 'received' ? 'r.smme_org_id' : 'r.requester_org_id';
      const { rows } = await tx.query(`${REQUEST_SELECT} where ${col} = $1 order by (r.status = 'requested') desc, r.created_at desc limit 200`, [ctx.org!.id]);
      return rows;
    });
  }

  @Post('access-requests')
  @RequirePermissions('suppliers.search')
  @ApiOperation({ summary: 'Ask a business in supplier search to share more of its Passport, saying why and for how long. Only the business can approve.' })
  async request(@Ctx() ctx: RequestContext, @Body() b: RequestAccessDto) {
    return this.run(ctx, async (tx) => {
      const { rows: ok } = await tx.query<{ ok: boolean }>('select supplier.can_search() as ok');
      if (!ok[0].ok) throw Errors.invalid('not_verified', 'Supplier search opens once EGA has verified your organisation.');
      const { rows: listed } = await tx.query(`select 1 from org.organisation where id = $1 and type = 'smme' and is_discoverable`, [b.smmeOrganisationId]);
      if (!listed.length) throw Errors.notFound('Business in supplier search');
      const { rows: recent } = await tx.query<{ n: number }>(
        `select count(*)::int as n from consent.access_request where requester_org_id = $1 and created_at > now() - interval '1 day'`, [ctx.org!.id]);
      if (recent[0].n >= DAILY_REQUEST_LIMIT) throw Errors.conflict('daily_limit', `Your organisation can send ${DAILY_REQUEST_LIMIT} requests a day. Try again tomorrow.`);
      const { rows } = await tx.query<{ id: string }>(
        `insert into consent.access_request (requester_org_id, smme_org_id, tiers, purpose, duration_days, requested_by) values ($1, $2, $3, $4, $5, $6) returning id`,
        [ctx.org!.id, b.smmeOrganisationId, [...new Set(b.tiers)], b.purpose, b.durationDays, ctx.userId],
      );
      const { rows: me } = await tx.query<{ name: string }>('select edif.provider_name($1) as name', [ctx.org!.id]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        b.smmeOrganisationId, ['consent.grants.manage'], 'access.requested', `${me[0].name} asks to see more of your Business Passport`,
        `${me[0].name} found your business in supplier search and asks to see more. Their reason: "${b.purpose}". Nothing is shared unless you approve.`,
        `/app/w/${b.smmeOrganisationId}/sharing`,
      ]);
      await this.audit.record(tx, ctx, { action: 'access.requested', entityType: 'access_request', entityId: rows[0].id, metadata: { businessId: b.smmeOrganisationId, tiers: b.tiers } });
      const { rows: out } = await tx.query(`${REQUEST_SELECT} where r.id = $1`, [rows[0].id]);
      return out[0];
    });
  }

  @Post('access-requests/:id/withdraw')
  @HttpCode(200)
  @RequirePermissions('suppliers.search')
  async withdraw(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows: done } = await tx.query(`update consent.access_request set status = 'withdrawn' where id = $1 and requester_org_id = $2 returning id`, [id, ctx.org!.id]);
      if (!done.length) throw Errors.notFound('Access request');
      await this.audit.record(tx, ctx, { action: 'access.request_withdrawn', entityType: 'access_request', entityId: id });
      const { rows } = await tx.query(`${REQUEST_SELECT} where r.id = $1`, [id]);
      return rows[0];
    });
  }

  @Post('access-requests/:id/decision')
  @HttpCode(200)
  @RequirePermissions('consent.grants.manage')
  @ApiOperation({ summary: 'The business approves (creating a time-limited grant it can withdraw at any time) or declines.' })
  async decide(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecideDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ requester_org_id: string; smme_org_id: string; tiers: string[]; purpose: string; duration_days: number; status: string }>(
        'select requester_org_id, smme_org_id, tiers, purpose, duration_days, status from consent.access_request where id = $1 and smme_org_id = $2', [id, ctx.org!.id]);
      if (!rows.length) throw Errors.notFound('Access request');
      const r = rows[0];
      if (r.status !== 'requested') throw Errors.conflict('request_closed', 'This request has already been answered or withdrawn.');
      let grantId: string | null = null;
      if (b.decision === 'approved') {
        const tiers = b.tiers ? b.tiers.filter((t) => r.tiers.includes(t)) : r.tiers;
        if (!tiers.length) throw Errors.invalid('invalid_tiers', 'Approve one or more of the levels that were asked for.');
        const days = Math.min(b.durationDays ?? r.duration_days, r.duration_days);
        const { rows: g } = await tx.query<{ id: string }>(
          `insert into consent."grant" (grantor_org_id, recipient_org_id, tiers, purpose, lawful_basis, source_type, source_id, expires_at, created_by)
           values ($1, $2, $3, $4, 'consent', 'direct', $5, now() + make_interval(days => $6), $7) returning id`,
          [ctx.org!.id, r.requester_org_id, tiers, r.purpose, id, days, ctx.userId],
        );
        grantId = g[0].id;
        await this.audit.record(tx, ctx, { action: 'consent.granted', entityType: 'consent_grant', entityId: grantId, metadata: { recipient: r.requester_org_id, tiers, purpose: r.purpose, accessRequestId: id } });
      }
      await tx.query('update consent.access_request set status = $2, response_note = $3, grant_id = $4 where id = $1', [id, b.decision, b.note, grantId]);
      const { rows: me } = await tx.query<{ name: string }>(`select coalesce(trading_name, legal_name) as name from org.organisation where id = $1`, [ctx.org!.id]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        r.requester_org_id, ['suppliers.search'], `access.${b.decision}`,
        b.decision === 'approved' ? `${me[0].name} shared more of its Business Passport` : `${me[0].name} declined your request`,
        b.decision === 'approved'
          ? `${me[0].name} approved your request. You can now see more of its Business Passport until access ends or the business withdraws it.${b.note ? ` Their note: "${b.note}"` : ''}`
          : `${me[0].name} declined your request to see more of its Business Passport.${b.note ? ` Their note: "${b.note}"` : ''}`,
        b.decision === 'approved' ? `/app/w/${r.requester_org_id}/shared/${ctx.org!.id}` : `/app/w/${r.requester_org_id}/suppliers?view=requests`,
      ]);
      await this.audit.record(tx, ctx, { action: `access.request_${b.decision}`, entityType: 'access_request', entityId: id, metadata: { requester: r.requester_org_id } });
      const { rows: out } = await tx.query(`${REQUEST_SELECT} where r.id = $1`, [id]);
      return out[0];
    });
  }
}
