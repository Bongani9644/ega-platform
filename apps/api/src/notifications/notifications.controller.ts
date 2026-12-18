import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { EMAIL_SENDER, type EmailSender } from './email.port';

const ListQuery = z.object({
  unread: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
class ListQueryDto extends createZodDto(ListQuery) {}

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('v1')
export class NotificationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  @Get('notifications')
  @ApiOperation({ summary: "The signed-in person's notifications across all their workspaces, newest first, with the unread count." })
  async list(@Ctx() ctx: RequestContext, @Query() q: ListQueryDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: items } = await tx.query(
        `select n.id, n.org_id as "organisationId", coalesce(o.trading_name, o.legal_name) as "organisationName", n.kind, n.title, n.body, n.link,
                n.read_at as "readAt", n.created_at as "createdAt"
           from notify.notification n left join org.organisation o on o.id = n.org_id
          where n.user_id = $1 ${q.unread === 'true' ? 'and n.read_at is null' : ''}
          order by n.created_at desc limit $2`,
        [ctx.userId, q.limit],
      );
      const { rows: count } = await tx.query<{ n: number }>('select count(*)::int as n from notify.notification where user_id = $1 and read_at is null', [ctx.userId]);
      return { unread: count[0].n, items };
    });
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  async read(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query('update notify.notification set read_at = coalesce(read_at, now()) where id = $1 returning id', [id]);
      if (!rows.length) throw Errors.notFound('Notification');
    });
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  async readAll(@Ctx() ctx: RequestContext) {
    await withContext(this.db, ctx, (tx) => tx.query('update notify.notification set read_at = now() where user_id = $1 and read_at is null', [ctx.userId]));
  }

  @Get('admin/email-outbox')
  @RequirePermissions('admin.organisations.read')
  @ApiOperation({ summary: 'How much email is waiting, sent or failed (counts only, no content), and whether a provider is connected.' })
  async outbox(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ status: string; n: string; oldest: string }>('select * from notify.outbox_counts()');
      const by = (s: string) => rows.find((r) => r.status === s);
      return {
        provider: this.sender.configured ? this.sender.name : null,
        queued: Number(by('queued')?.n ?? 0),
        oldestQueuedAt: by('queued')?.oldest ?? null,
        sent: Number(by('sent')?.n ?? 0),
        failed: Number(by('failed')?.n ?? 0),
      };
    });
  }
}
