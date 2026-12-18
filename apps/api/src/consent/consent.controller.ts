import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const GrantSchema = z.object({
  recipientOrganisationId: z.string().uuid(),
  tiers: z.array(z.enum(['platform', 'shared', 'confidential'])).min(1).max(3),
  purpose: z.string().trim().min(5).max(300),
  lawfulBasis: z.enum(['consent', 'contract', 'legitimate_interest']).default('consent'),
  sourceType: z.enum(['application', 'enrolment', 'engagement', 'direct']).default('direct'),
  sourceId: z.string().uuid().optional(),
  expiresAt: z.string().datetime().optional(),
});
class GrantDto extends createZodDto(GrantSchema) {}

const GRANT_COLUMNS = `g.id, g.grantor_org_id as "grantorOrganisationId", g.recipient_org_id as "recipientOrganisationId",
  g.tiers, g.purpose, g.lawful_basis as "lawfulBasis", g.source_type as "sourceType", g.source_id as "sourceId",
  g.expires_at as "expiresAt", g.revoked_at as "revokedAt", g.created_at as "createdAt",
  case when g.revoked_at is not null then 'withdrawn' when g.expires_at is not null and g.expires_at <= now() then 'expired' else 'active' end as status`;

@ApiTags('Consent and data sharing')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/consent-grants')
export class ConsentController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequireOrg()
  @ApiOperation({ summary: 'Grants this organisation has given (as an SMME) or received (as a recipient).' })
  async list(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: given } = await tx.query(
        `select ${GRANT_COLUMNS}, n.name as "recipientName" from consent."grant" g
           left join consent.counterparty_names() n on n.id = g.recipient_org_id
          where g.grantor_org_id = $1 order by g.created_at desc`,
        [ctx.org!.id],
      );
      const { rows: received } = await tx.query(
        `select ${GRANT_COLUMNS}, n.name as "grantorName" from consent."grant" g
           left join consent.counterparty_names() n on n.id = g.grantor_org_id
          where g.recipient_org_id = $1 order by g.created_at desc`,
        [ctx.org!.id],
      );
      return { given, received };
    });
  }

  @Post()
  @RequirePermissions('consent.grants.manage')
  @ApiOperation({ summary: 'Give another organisation access to more of your Business Passport.' })
  async create(@Ctx() ctx: RequestContext, @Body() body: GrantDto) {
    if (body.recipientOrganisationId === ctx.org!.id) throw Errors.invalid('self_grant', 'You cannot grant access to your own organisation.');
    if (body.expiresAt && new Date(body.expiresAt) <= new Date()) throw Errors.invalid('expiry_in_past', 'Choose an end date in the future.');
    return withContext(this.db, ctx, async (tx) => {
      try {
        const { rows } = await tx.query<{ id: string }>(
          `insert into consent."grant" (grantor_org_id, recipient_org_id, tiers, purpose, lawful_basis, source_type, source_id, expires_at, created_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
          [ctx.org!.id, body.recipientOrganisationId, body.tiers, body.purpose, body.lawfulBasis, body.sourceType, body.sourceId ?? null, body.expiresAt ?? null, ctx.userId],
        );
        await this.audit.record(tx, ctx, {
          action: 'consent.granted',
          entityType: 'consent_grant',
          entityId: rows[0].id,
          metadata: { recipient: body.recipientOrganisationId, tiers: body.tiers, purpose: body.purpose },
        });
        const { rows: grant } = await tx.query(`select ${GRANT_COLUMNS} from consent."grant" g where g.id = $1`, [rows[0].id]);
        return grant[0];
      } catch (err: unknown) {
        if ((err as { code?: string }).code === '23503') throw Errors.notFound('Recipient organisation');
        throw err;
      }
    });
  }

  @Post(':grantId/withdraw')
  @HttpCode(200)
  @RequirePermissions('consent.grants.manage')
  @ApiOperation({ summary: 'Withdraw a grant. Access ends immediately.' })
  async withdraw(@Ctx() ctx: RequestContext, @Param('grantId', ParseUUIDPipe) grantId: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `update consent."grant" set revoked_at = now() where id = $1 and grantor_org_id = $2 and revoked_at is null returning id`,
        [grantId, ctx.org!.id],
      );
      if (!rows.length) throw Errors.notFound('Active grant');
      await this.audit.record(tx, ctx, { action: 'consent.withdrawn', entityType: 'consent_grant', entityId: grantId });
      const { rows: grant } = await tx.query(`select ${GRANT_COLUMNS} from consent."grant" g where g.id = $1`, [grantId]);
      return grant[0];
    });
  }

  @Get('access-log')
  @RequirePermissions('consent.grants.manage')
  @ApiOperation({ summary: 'Who viewed this organisation\'s shared or confidential information.' })
  async accessLog(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      // Repeated views by the same organisation of the same thing on the same day are shown once, with a count.
      const { rows } = await tx.query(
        `select max(a.occurred_at) as "occurredAt", min(a.occurred_at) as "firstAt", count(*)::int as views,
                a.viewer_org_id as "viewerOrganisationId", n.name as "viewerName", a.tier, a.resource, max(a.purpose) as purpose
           from audit.data_access a left join consent.counterparty_names() n on n.id = a.viewer_org_id
          where a.subject_org_id = $1
          group by (a.occurred_at at time zone 'Africa/Johannesburg')::date, a.viewer_org_id, n.name, a.tier, a.resource
          order by 1 desc limit 200`,
        [ctx.org!.id],
      );
      return rows;
    });
  }
}
