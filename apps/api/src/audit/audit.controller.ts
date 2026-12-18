import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Ctx, RequireOrg } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const AuditQuery = z.object({
  action: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.coerce.number().int().positive().optional(),
});
class AuditQueryDto extends createZodDto(AuditQuery) {}

@ApiTags('Audit')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/audit-events')
export class AuditController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  @RequireOrg()
  @ApiOperation({ summary: "The organisation's audit log (EGA auditors see the whole platform). Newest first; page with ?before=<id>." })
  async list(@Ctx() ctx: RequestContext, @Query() q: AuditQueryDto) {
    const perms = ctx.org!.permissions;
    if (!perms.has('org.audit.read') && !perms.has('admin.audit.read')) throw Errors.forbidden('org.audit.read');
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select id, occurred_at as "occurredAt", actor_user_id as "actorUserId", actor_org_id as "actorOrganisationId",
                org_id as "organisationId", action, entity_type as "entityType", entity_id as "entityId", metadata, request_id as "requestId"
           from audit.event where ($1::text is null or action = $1) and ($2::bigint is null or id < $2)
          order by id desc limit $3`,
        [q.action ?? null, q.before ?? null, q.limit],
      );
      return rows;
    });
  }
}
