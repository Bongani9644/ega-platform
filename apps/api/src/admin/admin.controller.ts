import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { toOrganisation, type OrganisationRow } from '../organisations/organisations.controller';

const ListQuery = z.object({
  type: z.enum(['smme', 'corporate', 'partner', 'funder', 'ega']).optional(),
  verificationStatus: z.enum(['unverified', 'pending', 'verified', 'rejected']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
class ListQueryDto extends createZodDto(ListQuery) {}

const DecisionSchema = z.object({
  decision: z.enum(['verified', 'rejected', 'info_requested']),
  // The brief: every verification decision needs a written reason, shown to the organisation.
  reason: z.string().trim().min(5, 'Give a reason of at least a few words.').max(1000),
});
class DecisionDto extends createZodDto(DecisionSchema) {}

@ApiTags('EGA administration')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true, description: "The EGA organisation's id" })
@Controller('v1/admin')
export class AdminController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Get('organisations')
  @RequirePermissions('admin.organisations.read')
  @ApiOperation({ summary: 'All organisations, filterable by type and verification status.' })
  async organisations(@Ctx() ctx: RequestContext, @Query() q: ListQueryDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<OrganisationRow & { total: number }>(
        `select o.*, count(*) over ()::int as total from org.organisation o
          where ($1::text is null or o.type = $1) and ($2::text is null or o.verification_status = $2)
          order by o.created_at desc limit $3 offset $4`,
        [q.type ?? null, q.verificationStatus ?? null, q.limit, q.offset],
      );
      return { total: rows[0]?.total ?? 0, items: rows.map(toOrganisation) };
    });
  }

  @Get('verification-cases')
  @RequirePermissions('admin.verification.decide')
  @ApiOperation({ summary: 'Verification queue, oldest first.' })
  async queue(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select c.id, c.item, c.status, c.created_at as "createdAt", c.reason, c.decided_at as "decidedAt",
                o.id as "organisationId", o.legal_name as "organisationName", o.type as "organisationType", o.is_demo as "isDemo",
                o.registration_number as "registrationNumber",
                d.id as "documentId", d.title as "documentTitle", d.category_key as "documentCategory", d.file_name as "documentFileName"
           from org.verification_case c join org.organisation o on o.id = c.org_id
           left join doc.document d on d.id = c.document_id
          where c.status in ('open', 'info_requested') order by c.created_at`,
      );
      return rows;
    });
  }

  @Post('verification-cases/:caseId/decision')
  @HttpCode(200)
  @RequirePermissions('admin.verification.decide')
  @ApiOperation({ summary: 'Verify, reject or ask for more information. A written reason is required.' })
  async decide(@Ctx() ctx: RequestContext, @Param('caseId', ParseUUIDPipe) caseId: string, @Body() body: DecisionDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ id: string; org_id: string; item: string; document_id: string | null; organisation_name: string }>(
        `update org.verification_case set status = $2, reason = $3, decided_by = $4, decided_at = now()
          where id = $1 and status in ('open', 'info_requested')
          returning id, org_id, item, document_id, (select legal_name from org.organisation o where o.id = org_id) as organisation_name`,
        [caseId, body.decision, body.reason, ctx.userId],
      );
      if (!rows.length) throw Errors.notFound('Open verification case');
      const c = rows[0];
      if (c.item === 'organisation' && body.decision !== 'info_requested') {
        await tx.query('select org.set_verification_status($1, $2)', [c.org_id, body.decision]);
      }
      if (c.item === 'document' && c.document_id && body.decision !== 'info_requested') {
        await tx.query('select doc.set_verification_status($1, $2)', [c.document_id, body.decision]);
      }
      const what = c.item === 'document' ? 'a document' : 'your organisation';
      const title = body.decision === 'verified' ? `EGA verified ${what}` : body.decision === 'rejected' ? `EGA could not verify ${what}` : `EGA needs more information to verify ${what}`;
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        c.org_id, ['org.verification.submit'], `verification.${body.decision}`, title, `EGA's note: “${body.reason}”`,
        c.item === 'document' ? `/app/w/${c.org_id}/documents` : `/app/w/${c.org_id}/organisation`,
      ]);
      await this.audit.record(tx, ctx, {
        action: `verification.${body.decision}`,
        entityType: 'verification_case',
        entityId: c.id,
        orgId: c.org_id, // visible to the organisation that was reviewed
        metadata: { reason: body.reason, item: c.item, documentId: c.document_id, organisationName: c.organisation_name },
      });
      return { id: c.id, status: body.decision, reason: body.reason };
    });
  }
}
