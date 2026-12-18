import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { RateLimit } from '../common/rate-limit';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { STORAGE_PORT, type StoragePort } from '../documents/storage.port';

class RequestDto extends createZodDto(z.object({
  scope: z.enum(['organisation', 'personal']),
  kind: z.enum(['correction', 'objection', 'deletion', 'other']),
  details: z.string().trim().min(10).max(4000),
})) {}
class AnswerDto extends createZodDto(z.object({ status: z.enum(['in_progress', 'completed', 'declined']), response: z.string().trim().max(4000).default('') })) {}
class EraseDto extends createZodDto(z.object({ response: z.string().trim().min(10).max(4000), confirm: z.literal(true) })) {}
class ListDto extends createZodDto(z.object({ status: z.enum(['open', 'all']).default('open') })) {}

const KIND_LABEL: Record<string, string> = { correction: 'correction', objection: 'objection to processing', deletion: 'deletion', other: 'privacy' };

const SELECT = `select r.id, r.scope, r.org_id as "organisationId", coalesce(o.trading_name, o.legal_name) as "organisationName", r.kind, r.details,
    r.status, r.response, r.due_on::text as "dueOn", r.created_at as "createdAt", r.completed_at as "completedAt",
    u.full_name as "requestedBy", case when privacy.can_manage() then u.email end as "requesterEmail", h.full_name as "handledBy",
    (r.status in ('received', 'in_progress') and r.due_on < current_date) as overdue
  from privacy.request r left join org.organisation o on o.id = r.org_id
  left join iam."user" u on u.id = r.user_id left join iam."user" h on h.id = r.handled_by`;

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('request_closed')) throw Errors.conflict('request_closed', 'This request has been answered.');
  if (m.includes('no_open_deletion_request')) throw Errors.conflict('no_open_deletion_request', 'Erasure needs an open deletion request.');
  if (m.includes('last_manager')) throw Errors.conflict('last_manager', 'This person is the only one who can manage members of an organisation. Another manager must be added, or the organisation closed, first.');
  if (m.includes('not_allowed') || (err as { code?: string }).code === '42501') throw Errors.forbidden('admin.privacy.manage');
  throw err;
}

@ApiTags('Privacy')
@ApiBearerAuth()
@Controller('v1')
export class PrivacyController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  // ------------------------------------------------------------------ self-service export
  @Get('privacy/export')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('privacy.request')
  @RateLimit(10, 3600)
  @Header('Content-Disposition', 'attachment; filename="ega-connect-organisation-data.json"')
  @ApiOperation({ summary: 'Everything EGA Connect holds about your organisation, as JSON. Files are listed; download them from Documents.' })
  async exportOrganisation(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const id = ctx.org!.id;
      const q = async (sql: string, p: unknown[] = [id]) => (await tx.query(sql, p)).rows;
      const data = {
        exportedAt: new Date().toISOString(),
        note: 'Everything EGA Connect holds about this organisation. Document files are listed here and can be downloaded from Documents. The audit trail is included for the last 1000 events.',
        organisation: (await q('select * from org.organisation where id = $1'))[0],
        members: await q(`select u.full_name as name, u.email, r.name as role, m.status, m.created_at as "joinedAt"
                            from org.membership m join iam."user" u on u.id = m.user_id join iam.role r on r.id = m.role_id where m.org_id = $1`),
        passport: await q('select field_key as field, value, tier, evidence_document_id as "evidenceDocumentId", updated_at as "updatedAt" from passport.field_value where org_id = $1 order by field_key'),
        documents: await q('select id, category_key as category, title, file_name as "fileName", size_bytes as "sizeBytes", tier, verification_status as verification, expires_on as "expiresOn", created_at as "uploadedAt" from doc.document where org_id = $1 and deleted_at is null'),
        sharingGiven: await q('select recipient_org_id as "recipient", tiers, purpose, lawful_basis as "lawfulBasis", source_type as source, expires_at as "expiresAt", revoked_at as "withdrawnAt", created_at as "createdAt" from consent."grant" where grantor_org_id = $1'),
        sharingReceived: await q('select grantor_org_id as "grantor", tiers, purpose, expires_at as "expiresAt", revoked_at as "withdrawnAt", created_at as "createdAt" from consent."grant" where recipient_org_id = $1'),
        accessLog: await q('select occurred_at as "occurredAt", viewer_org_id as "viewer", tier, resource, purpose from audit.data_access where subject_org_id = $1 order by occurred_at desc limit 5000'),
        applications: await q(`select a.id, o.title as opportunity, a.status, a.answers, a.requested_amount as "requestedAmount", a.submitted_at as "submittedAt", a.decided_at as "decidedAt", a.decision_reason as "decisionReason"
                                 from apply.application a join opp.opportunity o on o.id = a.opportunity_id where a.org_id = $1`),
        assessments: await q(`select a.id, a.kind, a.round, a.status, a.overall_score as "overallScore", a.completed_at as "completedAt",
                                     (select json_agg(json_build_object('indicator', i.code, 'level', r.level, 'note', r.note, 'evidence', r.evidence_quality)) from edif.response r join edif.indicator i on i.id = r.indicator_id where r.assessment_id = a.id) as answers,
                                     (select json_agg(json_build_object('dimension', d.name, 'score', s.score, 'confidence', s.confidence, 'rationale', s.rationale)) from edif.dimension_score s join edif.dimension d on d.id = s.dimension_id where s.assessment_id = a.id) as scores
                                from edif.assessment a where a.org_id = $1`),
        developmentPlans: await q(`select p.title, p.status, (select json_agg(json_build_object('action', i.action, 'gap', i.gap, 'status', i.status, 'targetDate', i.target_date, 'progress', i.progress_note)) from edif.plan_item i where i.plan_id = p.id) as actions from edif.plan p where p.org_id = $1`),
        programmes: await q(`select p.title, b.status, b.joined_at as "joinedAt",
                                    (select json_agg(json_build_object('indicator', r.indicator_key, 'period', r.period, 'value', r.value, 'evidence', r.evidence_quality)) from prog.indicator_report r where r.beneficiary_id = b.id) as figures,
                                    (select json_agg(json_build_object('kind', r.kind, 'amount', r.amount, 'date', r.occurred_on, 'description', r.description)) from prog.result r where r.beneficiary_id = b.id) as results
                               from prog.beneficiary b join prog.programme p on p.id = b.programme_id where b.org_id = $1`),
        engagements: await q(`select e.id, e.status, e.message, e.created_at as "createdAt", e.closed_at as "closedAt",
                                     (select json_agg(json_build_object('date', s.delivered_on, 'hours', s.hours, 'description', s.description)) from engage.session s where s.engagement_id = e.id) as sessions,
                                     (select json_agg(json_build_object('period', r.period_label, 'progress', r.progress)) from engage.progress_report r where r.engagement_id = e.id) as reports
                                from engage.engagement e where e.smme_org_id = $1 or e.partner_org_id = $1`),
        privacyRequests: await q('select kind, details, status, response, created_at as "createdAt", completed_at as "completedAt" from privacy.request where org_id = $1'),
        auditTrail: await q('select occurred_at as "occurredAt", action, entity_type as "entityType", entity_id as "entityId", metadata from audit.event where org_id = $1 order by occurred_at desc limit 1000'),
      };
      await this.audit.record(tx, ctx, { action: 'privacy.exported', entityType: 'organisation', entityId: id });
      return data;
    });
  }

  @Get('privacy/export/me')
  @RateLimit(10, 3600)
  @Header('Content-Disposition', 'attachment; filename="ega-connect-my-data.json"')
  @ApiOperation({ summary: 'Everything EGA Connect holds about you personally, as JSON.' })
  async exportMe(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const q = async (sql: string) => (await tx.query(sql, [ctx.userId])).rows;
      const data = {
        exportedAt: new Date().toISOString(),
        note: 'Your sign-in details (password, two-step verification) are held by the identity service, not here.',
        person: (await q('select id, email, full_name as name, status, created_at as "createdAt" from iam."user" where id = $1'))[0],
        memberships: await q(`select coalesce(o.trading_name, o.legal_name) as organisation, o.type, r.name as role, m.status, m.created_at as "joinedAt"
                                from org.membership m join org.organisation o on o.id = m.org_id join iam.role r on r.id = m.role_id where m.user_id = $1`),
        notifications: await q('select kind, title, body, created_at as "createdAt", read_at as "readAt" from notify.notification where user_id = $1 order by created_at desc limit 1000'),
        actions: await q('select occurred_at as "occurredAt", action, entity_type as "entityType", entity_id as "entityId" from audit.event where actor_user_id = $1 order by occurred_at desc limit 2000'),
        privacyRequests: await q('select scope, kind, details, status, response, created_at as "createdAt" from privacy.request where user_id = $1'),
      };
      await this.audit.record(tx, ctx, { action: 'privacy.exported_personal', entityType: 'user', entityId: ctx.userId });
      return data;
    });
  }

  // ------------------------------------------------------------------ requests
  @Post('privacy/requests')
  @ApiHeader({ name: 'X-Org-Id', required: false })
  @RateLimit(10, 86400)
  @ApiOperation({ summary: 'Ask EGA\'s Information Officer to correct, stop using or delete data about your organisation (owners and admins) or yourself. Answered within 30 days.' })
  async request(@Ctx() ctx: RequestContext, @Body() b: RequestDto) {
    if (b.scope === 'organisation') {
      if (!ctx.org) throw Errors.orgRequired();
      if (!ctx.org.permissions.has('privacy.request')) throw Errors.forbidden('privacy.request');
      if (ctx.org.type === 'ega') throw Errors.invalid('not_applicable', 'EGA\'s own workspace cannot be deleted from here.');
    }
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        'insert into privacy.request (scope, org_id, user_id, kind, details) values ($1, $2, $3, $4, $5) returning id',
        [b.scope, b.scope === 'organisation' ? ctx.org!.id : null, ctx.userId, b.kind, b.details],
      );
      const { rows: ega } = await tx.query<{ id: string }>('select id from edif.ega_org()');
      if (ega.length) {
        await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [ega[0].id, ['admin.privacy.manage'], 'privacy.request',
          `New ${KIND_LABEL[b.kind]} request`, `A ${b.scope === 'organisation' ? 'business' : 'person'} sent a ${KIND_LABEL[b.kind]} request. Answer it within 30 days.`,
          `/app/w/${ega[0].id}/privacy-requests`]);
      }
      await this.audit.record(tx, ctx, { action: 'privacy.requested', entityType: 'privacy_request', entityId: rows[0].id, metadata: { kind: b.kind, scope: b.scope } });
      return (await tx.query(`${SELECT} where r.id = $1`, [rows[0].id])).rows[0];
    });
  }

  @Get('privacy/requests')
  @ApiHeader({ name: 'X-Org-Id', required: false })
  @ApiOperation({ summary: 'Your own requests and, in an organisation workspace, the organisation\'s.' })
  async mine(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => (await tx.query(
      `${SELECT} where r.user_id = $1 or (r.scope = 'organisation' and r.org_id = $2) order by r.created_at desc`, [ctx.userId, ctx.org?.id ?? null])).rows);
  }

  // ------------------------------------------------------------------ EGA Information Officer
  @Get('admin/privacy-requests')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('admin.privacy.manage')
  @ApiOperation({ summary: 'Privacy requests, oldest due first, with overdue ones flagged.' })
  async queue(@Ctx() ctx: RequestContext, @Query() q: ListDto) {
    return this.run(ctx, async (tx) => (await tx.query(
      `${SELECT} ${q.status === 'open' ? `where r.status in ('received', 'in_progress')` : ''} order by r.due_on, r.created_at limit 500`)).rows);
  }

  @Post('admin/privacy-requests/:id')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('admin.privacy.manage')
  @ApiOperation({ summary: 'Take on, complete or decline a request, with a written answer the requester sees.' })
  async answer(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: AnswerDto) {
    if (b.status !== 'in_progress' && b.response.length < 10) throw Errors.invalid('response_required', 'Write the answer the requester will see.');
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ user_id: string; org_id: string | null; kind: string; email: string }>(
        'update privacy.request r set status = $2, response = $3 from iam."user" u where r.id = $1 and u.id = r.user_id returning r.user_id, r.org_id, r.kind, u.email', [id, b.status, b.response]);
      if (!rows.length) throw Errors.notFound('Privacy request');
      if (b.status !== 'in_progress') await this.tell(tx, rows[0].email, rows[0].kind, b.status, b.response);
      await this.audit.record(tx, ctx, { action: `privacy.request_${b.status}`, entityType: 'privacy_request', entityId: id });
      return (await tx.query(`${SELECT} where r.id = $1`, [id])).rows[0];
    });
  }

  @Post('admin/privacy-requests/:id/erase')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('admin.privacy.manage')
  @ApiOperation({
    summary: 'Carry out a deletion request: removes or de-identifies the organisation\'s data (or the person\'s account) and deletes its files. '
      + 'The audit trail, the access log and records EGA must keep by law are retained. Cannot be undone.',
  })
  async erase(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: EraseDto) {
    const files = await this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ scope: string; email: string }>(
        `select r.scope, u.email from privacy.request r join iam."user" u on u.id = r.user_id where r.id = $1`, [id]);
      if (!rows.length) throw Errors.notFound('Privacy request');
      // Tell the requester first: a personal erasure removes their email address.
      await this.tell(tx, rows[0].email, 'deletion', 'completed', b.response);
      let keys: string[] = [];
      if (rows[0].scope === 'organisation') {
        keys = (await tx.query<{ storage_key: string }>('select storage_key from privacy.erase_organisation($1)', [id])).rows.map((r) => r.storage_key);
      } else {
        await tx.query('select privacy.erase_person($1)', [id]);
      }
      await tx.query(`update privacy.request set status = 'completed', response = $2 where id = $1`, [id, b.response]);
      await this.audit.record(tx, ctx, { action: 'privacy.erased', entityType: 'privacy_request', entityId: id, metadata: { scope: rows[0].scope, files: keys.length } });
      return keys;
    });
    // Files go after the database change has committed; a failure here leaves an orphan file, never a dangling record.
    const failed: string[] = [];
    for (const k of files) await this.storage.remove(k).catch(() => failed.push(k));
    return { ok: true, filesDeleted: files.length - failed.length, filesNotDeleted: failed.length };
  }

  private async tell(tx: Queryable, email: string, kind: string, status: string, response: string) {
    await tx.query('select notify.queue_email($1, $2, $3, $4)', [
      email,
      `Your ${KIND_LABEL[kind]} request to EGA Connect has been ${status === 'completed' ? 'completed' : 'answered'}`,
      `EGA's Information Officer ${status === 'completed' ? 'completed' : 'declined'} your request.\n\n${response}\n\nIf you are not satisfied, you may complain to the Information Regulator (South Africa).`,
      'privacy.answer',
    ]);
  }
}

