import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHash, randomBytes } from 'node:crypto';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { ENV, type Env } from '../config/env';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const InviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  roleKey: z.string().min(3).max(60),
});
class InviteDto extends createZodDto(InviteSchema) {}

const ChangeRoleSchema = z.object({ roleKey: z.string().min(3).max(60) });
class ChangeRoleDto extends createZodDto(ChangeRoleSchema) {}

const AcceptSchema = z.object({ token: z.string().min(20).max(200) });
class AcceptDto extends createZodDto(AcceptSchema) {}

const INVITATION_DAYS = 7;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A system role that belongs to the same organisation type, or a custom role of this organisation. */
async function findAssignableRole(tx: Queryable, ctx: RequestContext, roleKey: string) {
  const { rows } = await tx.query<{ id: string; key: string }>(
    `select id, key from iam.role where key = $1 and org_type = $2 and (org_id is null or org_id = $3)`,
    [roleKey, ctx.org!.type, ctx.org!.id],
  );
  if (!rows.length) throw Errors.invalid('invalid_role', 'That role does not exist for this kind of organisation.');
  return rows[0];
}

/** Members who can manage membership. An organisation must always keep at least one. */
async function countManagers(tx: Queryable, orgId: string, excludingMembershipId?: string) {
  const { rows } = await tx.query<{ n: number }>(
    `select count(*)::int as n from org.membership m
       join iam.role_permission rp on rp.role_id = m.role_id and rp.permission_key = 'org.members.manage'
      where m.org_id = $1 and m.status = 'active' and ($2::uuid is null or m.id <> $2::uuid)`,
    [orgId, excludingMembershipId ?? null],
  );
  return rows[0].n;
}

@ApiTags('Members')
@ApiBearerAuth()
@Controller('v1')
export class MembersController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  @Get('organisations/current/members')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.members.read')
  @ApiOperation({ summary: 'Members of the current organisation and open invitations.' })
  async list(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: members } = await tx.query(
        `select m.id, m.status, m.created_at as "joinedAt", u.id as "userId", u.full_name as "fullName", u.email, r.key as "roleKey", r.name as "roleName"
           from org.membership m join iam."user" u on u.id = m.user_id join iam.role r on r.id = m.role_id
          where m.org_id = $1 order by m.created_at`,
        [ctx.org!.id],
      );
      const { rows: invitations } = await tx.query(
        `select i.id, i.email, r.key as "roleKey", i.expires_at as "expiresAt", i.created_at as "createdAt"
           from org.invitation i join iam.role r on r.id = i.role_id
          where i.org_id = $1 and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
          order by i.created_at desc`,
        [ctx.org!.id],
      );
      return { members, invitations };
    });
  }

  @Post('organisations/current/invitations')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.members.manage')
  @ApiOperation({ summary: 'Invite someone to the organisation. They receive an email with a one-time link.' })
  async invite(@Ctx() ctx: RequestContext, @Body() body: InviteDto) {
    const token = randomBytes(32).toString('base64url');
    const result = await withContext(this.db, ctx, async (tx) => {
      const role = await findAssignableRole(tx, ctx, body.roleKey);
      const { rows: existing } = await tx.query(
        `select 1 from org.membership m join iam."user" u on u.id = m.user_id where m.org_id = $1 and lower(u.email) = $2`,
        [ctx.org!.id, body.email],
      );
      if (existing.length) throw Errors.conflict('already_member', 'This person is already a member.');
      const { rows } = await tx.query<{ id: string; expires_at: string }>(
        `insert into org.invitation (org_id, email, role_id, token_hash, invited_by, expires_at)
         values ($1, $2, $3, $4, $5, now() + interval '${INVITATION_DAYS} days') returning id, expires_at`,
        [ctx.org!.id, body.email, role.id, hashToken(token), ctx.userId],
      );
      await this.audit.record(tx, ctx, {
        action: 'member.invited',
        entityType: 'invitation',
        entityId: rows[0].id,
        metadata: { email: body.email, role: role.key },
      });
      const { rows: org } = await tx.query<{ name: string }>('select coalesce(trading_name, legal_name) as name from org.organisation where id = $1', [ctx.org!.id]);
      const { rows: roleRow } = await tx.query<{ name: string }>('select name from iam.role where id = $1', [role.id]);
      // Queued with the change, so it is sent once an email provider is connected (or straight away if one is).
      await tx.query('select notify.queue_email($1, $2, $3, $4)', [
        body.email,
        `You are invited to join ${org[0].name} on EGA Connect`,
        `You have been invited to join ${org[0].name} on EGA Connect as ${roleRow[0].name}.\n\n` +
          `Accept the invitation: {{APP_URL}}/invitations/accept?token=${token}\n\n` +
          `The link works once and expires in ${INVITATION_DAYS} days. Sign in or create your account with this email address (${body.email}).`,
        'invitation',
      ]);
      return { id: rows[0].id, email: body.email, roleKey: role.key, expiresAt: rows[0].expires_at };
    });
    // The token only appears in the response outside staging and production, for local testing.
    const exposeToken = this.env.NODE_ENV === 'development' || this.env.NODE_ENV === 'test';
    return exposeToken ? { ...result, devToken: token } : result;
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation with the token from the email. The signed-in email must match.' })
  async accept(@Ctx() ctx: RequestContext, @Body() body: AcceptDto) {
    return withContext(this.db, ctx, async (tx) => {
      let orgId: string;
      try {
        const { rows } = await tx.query<{ org_id: string }>('select org.accept_invitation($1, $2, $3) as org_id', [hashToken(body.token), ctx.userId, ctx.email]);
        orgId = rows[0].org_id;
      } catch (err: unknown) {
        const message = (err as Error).message ?? '';
        if (message.includes('invitation_email_mismatch')) throw Errors.invalid('invitation_email_mismatch', 'This invitation was sent to a different email address.');
        if (message.includes('invitation_invalid')) throw Errors.invalid('invitation_invalid', 'This invitation link has expired or was already used.');
        throw err;
      }
      await tx.query(`select set_config('app.org_id', $1, true)`, [orgId]);
      await this.audit.record(tx, ctx, { action: 'member.joined', entityType: 'organisation', entityId: orgId, orgId });
      return { organisationId: orgId };
    });
  }

  @Patch('organisations/current/members/:membershipId')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.members.manage')
  @ApiOperation({ summary: "Change a member's role." })
  async changeRole(@Ctx() ctx: RequestContext, @Param('membershipId', ParseUUIDPipe) membershipId: string, @Body() body: ChangeRoleDto) {
    return withContext(this.db, ctx, async (tx) => {
      const role = await findAssignableRole(tx, ctx, body.roleKey);
      const { rows: managesAfter } = await tx.query<{ manages: boolean }>(
        `select exists (select 1 from iam.role_permission where role_id = $1 and permission_key = 'org.members.manage') as manages`,
        [role.id],
      );
      if (!managesAfter[0].manages && (await countManagers(tx, ctx.org!.id, membershipId)) === 0) {
        throw Errors.conflict('last_manager', 'At least one member must be able to manage the organisation.');
      }
      const { rows } = await tx.query<{ id: string }>(
        'update org.membership set role_id = $1 where id = $2 and org_id = $3 returning id',
        [role.id, membershipId, ctx.org!.id],
      );
      if (!rows.length) throw Errors.notFound('Member');
      await this.audit.record(tx, ctx, { action: 'member.role_changed', entityType: 'membership', entityId: membershipId, metadata: { role: role.key } });
      return { id: membershipId, roleKey: role.key };
    });
  }

  @Delete('organisations/current/members/:membershipId')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.members.manage')
  @ApiOperation({ summary: 'Remove a member from the organisation.' })
  async remove(@Ctx() ctx: RequestContext, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    await withContext(this.db, ctx, async (tx) => {
      if ((await countManagers(tx, ctx.org!.id, membershipId)) === 0) {
        throw Errors.conflict('last_manager', 'At least one member must be able to manage the organisation.');
      }
      const { rows } = await tx.query('delete from org.membership where id = $1 and org_id = $2 returning id', [membershipId, ctx.org!.id]);
      if (!rows.length) throw Errors.notFound('Member');
      await this.audit.record(tx, ctx, { action: 'member.removed', entityType: 'membership', entityId: membershipId });
    });
  }

  @Get('organisations/current/roles')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequireOrg()
  @ApiOperation({ summary: 'Roles that can be given to members of this kind of organisation, with their permissions.' })
  async roles(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select r.key, r.name, r.description, r.is_system as "isSystem",
                coalesce(array_agg(rp.permission_key order by rp.permission_key) filter (where rp.permission_key is not null), '{}') as permissions
           from iam.role r left join iam.role_permission rp on rp.role_id = r.id
          where r.org_type = $1 and (r.org_id is null or r.org_id = $2)
          group by r.id order by r.is_system desc, r.name`,
        [ctx.org!.type, ctx.org!.id],
      );
      return rows;
    });
  }
}
