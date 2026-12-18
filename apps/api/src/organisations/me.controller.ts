import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Ctx } from '../auth/auth.decorators';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

@ApiTags('Me')
@ApiBearerAuth()
@Controller('v1/me')
export class MeController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  @ApiOperation({ summary: 'The signed-in user and the organisation workspaces they belong to.' })
  async me(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: users } = await tx.query<{ id: string; email: string; full_name: string }>(
        'select id, email, full_name from iam."user" where id = $1',
        [ctx.userId],
      );
      const { rows: workspaces } = await tx.query(
        `select o.id as "organisationId", o.type, coalesce(o.trading_name, o.legal_name) as name, o.verification_status as "verificationStatus",
                o.is_demo as "isDemo", r.key as "roleKey", r.name as "roleName"
           from org.membership m join org.organisation o on o.id = m.org_id join iam.role r on r.id = m.role_id
          where m.user_id = $1 and m.status = 'active' order by o.legal_name`,
        [ctx.userId],
      );
      const u = users[0];
      return {
        user: { id: u.id, email: u.email, fullName: u.full_name },
        signInMethods: ctx.authMethods,
        workspaces,
      };
    });
  }
}
