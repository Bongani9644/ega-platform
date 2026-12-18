import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { applicantFacts, checkEligibility } from '../opportunities/eligibility';
import { logDataAccess } from '../passport/passport.controller';

const DraftSchema = z
  .object({
    answers: z.record(z.string().max(40), z.string().max(4000)).optional(),
    documentIds: z.array(z.string().uuid()).max(30).optional(),
    /** For funding opportunities: the amount the business asks for, in its currency. */
    requestedAmount: z.number().min(0).max(1e12).nullable().optional(),
  })
  .refine((v) => v.answers !== undefined || v.documentIds !== undefined || v.requestedAmount !== undefined, 'Send answers, documents or an amount.');
class DraftDto extends createZodDto(DraftSchema) {}

const SubmitSchema = z.object({
  consent: z.literal(true, { errorMap: () => ({ message: 'You need to agree to share this information before you submit.' }) }),
});
class SubmitDto extends createZodDto(SubmitSchema) {}

const DecisionSchema = z
  .object({
    status: z.enum(['under_review', 'shortlisted', 'successful', 'unsuccessful']),
    reason: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.status !== 'unsuccessful' || (v.reason?.length ?? 0) >= 5, {
    message: 'Tell the applicant why, in a few words.',
    path: ['reason'],
  });
class DecisionDto extends createZodDto(DecisionSchema) {}

const MessageSchema = z.object({ body: z.string().trim().min(1).max(4000) });
class MessageDto extends createZodDto(MessageSchema) {}

interface AppRow {
  id: string; opportunity_id: string; org_id: string; status: string; answers: Record<string, string>; document_ids: string[];
  consent_grant_id: string | null; eligibility: unknown; submitted_at: string | null; decided_at: string | null; decision_reason: string | null;
  created_at: string; updated_at: string;
  requested_amount?: string | null;
  title: string; kind: string; closes_at: string; opp_status: string; questions: { key: string; label: string; help: string; required: boolean }[];
  required_documents: string[]; share_tiers: string[]; provider_id: string; provider_name: string; applicant_name: string; applicant_demo: boolean;
}

const SELECT = `select a.*, o.title, o.kind, o.closes_at, o.status as opp_status, o.questions, o.required_documents, o.share_tiers,
  o.org_id as provider_id, coalesce(p.trading_name, p.legal_name) as provider_name,
  coalesce(s.trading_name, s.legal_name) as applicant_name, s.is_demo as applicant_demo
  from apply.application a join opp.opportunity o on o.id = a.opportunity_id
  join org.organisation p on p.id = o.org_id join org.organisation s on s.id = a.org_id`;

const FINAL = ['successful', 'unsuccessful', 'withdrawn'];

function summary(r: AppRow) {
  return {
    id: r.id,
    status: r.status,
    submittedAt: r.submitted_at,
    decidedAt: r.decided_at,
    decisionReason: r.decision_reason,
    updatedAt: r.updated_at,
    opportunity: { id: r.opportunity_id, title: r.title, kind: r.kind, closesAt: r.closes_at, status: r.opp_status, provider: { id: r.provider_id, name: r.provider_name } },
    applicant: { id: r.org_id, name: r.applicant_name, isDemo: r.applicant_demo },
    eligibility: r.eligibility,
    requestedAmount: r.requested_amount === null || r.requested_amount === undefined ? null : Number(r.requested_amount),
  };
}

async function load(tx: Queryable, id: string): Promise<AppRow> {
  const { rows } = await tx.query<AppRow>(`${SELECT} where a.id = $1`, [id]);
  if (!rows.length) throw Errors.notFound('Application');
  return rows[0];
}

function mapTransitionError(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('invalid_transition')) throw Errors.conflict('invalid_transition', 'That change is not possible at this stage.');
  if (m.includes('not_editable')) throw Errors.conflict('not_editable', 'Submitted applications cannot be changed.');
  throw err;
}

@ApiTags('Applications')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1')
export class ApplicationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ applicant (SMME)

  @Post('opportunities/:id/applications')
  @RequirePermissions('applications.prepare')
  @ApiOperation({ summary: 'Start an application (or return the one you already started).' })
  async start(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) opportunityId: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: existing } = await tx.query<{ id: string }>('select id from apply.application where opportunity_id = $1 and org_id = $2', [opportunityId, ctx.org!.id]);
      if (existing.length) return summary(await load(tx, existing[0].id));
      const { rows: o } = await tx.query<{ status: string; closes_at: string; org_id: string }>('select status, closes_at, org_id from opp.opportunity where id = $1', [opportunityId]);
      if (!o.length) throw Errors.notFound('Opportunity');
      if (o[0].status !== 'published' || new Date(o[0].closes_at) <= new Date()) throw Errors.conflict('not_open', 'This opportunity is not taking applications.');
      const { rows } = await tx.query<{ id: string }>(
        'insert into apply.application (opportunity_id, org_id, created_by) values ($1, $2, $3) returning id',
        [opportunityId, ctx.org!.id, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'application.started', entityType: 'application', entityId: rows[0].id });
      return summary(await load(tx, rows[0].id));
    });
  }

  @Get('applications')
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: "Your organisation's applications." })
  async mine(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<AppRow>(`${SELECT} where a.org_id = $1 order by a.updated_at desc`, [ctx.org!.id]);
      return rows.map(summary);
    });
  }

  @Get('applications/:id')
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: 'One application, for the applicant or the provider. Provider views are logged for the applicant.' })
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      const isApplicant = r.org_id === ctx.org!.id;
      const isProvider = r.provider_id === ctx.org!.id;
      if (isProvider && !ctx.org!.permissions.has('applications.review')) throw Errors.forbidden('applications.review');
      const { rows: docs } = await tx.query(
        `select d.id, d.title, d.category_key as "categoryKey", d.file_name as "fileName", d.tier, d.verification_status as "verificationStatus", d.size_bytes::int as "sizeBytes"
           from doc.document d where d.id = any($1) and d.deleted_at is null`,
        [r.document_ids],
      );
      const { rows: history } = await tx.query(
        `select h.from_status as "from", h.to_status as "to", h.reason, h.changed_at as "at",
                case when h.changed_by_org = $2 then u.full_name else null end as "by"
           from apply.status_history h left join iam."user" u on u.id = h.changed_by
          where h.application_id = $1 order by h.changed_at`,
        [id, ctx.org!.id],
      );
      const { rows: messages } = await tx.query(
        `select m.id, m.body, m.created_at as "createdAt", m.from_org_id = $2 as "fromUs",
                case when m.from_org_id = $2 then u.full_name else null end as "author"
           from apply.message m left join iam."user" u on u.id = m.author_id where m.application_id = $1 order by m.created_at`,
        [id, ctx.org!.id],
      );
      const { rows: cats } = await tx.query<{ key: string; name: string }>('select key, name from config.document_category where key = any($1)', [r.required_documents]);
      let match = null;
      if (isApplicant && r.status === 'draft') {
        const { rows: crit } = await tx.query('select region_codes, industry_codes, min_years_trading, min_employees, max_employees from opp.opportunity where id = $1', [r.opportunity_id]);
        match = checkEligibility(crit[0] as never, await applicantFacts(tx, ctx.org!.id));
      }
      if (isProvider) {
        await logDataAccess(tx, ctx, r.org_id, ['shared'], `application:${id}`, 'Application viewed');
      }
      return {
        ...summary(r),
        viewer: isApplicant ? 'applicant' : isProvider ? 'provider' : 'ega',
        questions: r.questions,
        answers: r.answers,
        requiredDocuments: cats,
        documents: docs,
        shareTiers: r.share_tiers,
        sharingActive: r.consent_grant_id ? (await tx.query<{ active: boolean }>(
          `select revoked_at is null and (expires_at is null or expires_at > now()) as active from consent."grant" where id = $1`, [r.consent_grant_id])).rows[0]?.active ?? false : false,
        match: match ?? r.eligibility,
        history,
        messages,
      };
    });
  }

  @Patch('applications/:id')
  @RequirePermissions('applications.prepare')
  @ApiOperation({ summary: 'Save answers and chosen documents while the application is a draft.' })
  async saveDraft(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: DraftDto) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      if (r.org_id !== ctx.org!.id) throw Errors.notFound('Application');
      if (r.status !== 'draft') throw Errors.conflict('not_editable', 'Submitted applications cannot be changed.');
      if (body.answers) {
        const known = new Set(r.questions.map((q) => q.key));
        const unknown = Object.keys(body.answers).filter((k) => !known.has(k));
        if (unknown.length) throw Errors.invalid('unknown_question', 'Some answers do not match this opportunity\'s questions.');
      }
      if (body.documentIds) {
        const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from doc.document where id = any($1) and org_id = $2 and deleted_at is null', [body.documentIds, ctx.org!.id]);
        if (rows[0].n !== new Set(body.documentIds).size) throw Errors.invalid('invalid_document', 'Choose documents from your own Passport.');
      }
      if (body.requestedAmount !== undefined) {
        if (r.kind !== 'funding') throw Errors.invalid('not_applicable', 'An amount is only asked for on funding opportunities.');
        await tx.query('update apply.application set requested_amount = $2 where id = $1', [id, body.requestedAmount]);
      }
      try {
        await tx.query('update apply.application set answers = coalesce($2, answers), document_ids = coalesce($3, document_ids) where id = $1', [
          id, body.answers ? JSON.stringify({ ...r.answers, ...body.answers }) : null, body.documentIds ? [...new Set(body.documentIds)] : null,
        ]);
      } catch (err) {
        mapTransitionError(err);
      }
      return summary(await load(tx, id));
    });
  }

  @Post('applications/:id/submit')
  @HttpCode(200)
  @RequirePermissions('applications.submit')
  @ApiOperation({ summary: 'Submit, agreeing to share the requested information with the provider for this application.' })
  async submit(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() _body: SubmitDto) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      if (r.org_id !== ctx.org!.id) throw Errors.notFound('Application');
      if (r.status !== 'draft') throw Errors.conflict('already_submitted', 'This application has already been submitted.');
      if (r.opp_status !== 'published' || new Date(r.closes_at) <= new Date()) throw Errors.conflict('not_open', 'This opportunity has closed.');

      const missing: string[] = r.questions.filter((q) => q.required && !(r.answers[q.key] ?? '').trim()).map((q) => q.label);
      const { rows: docs } = await tx.query<{ id: string; category_key: string; tier: string }>(
        'select id, category_key, tier from doc.document where id = any($1) and org_id = $2 and deleted_at is null',
        [r.document_ids, ctx.org!.id],
      );
      const { rows: cats } = await tx.query<{ key: string; name: string }>('select key, name from config.document_category where key = any($1)', [r.required_documents]);
      for (const c of cats) if (!docs.some((d) => d.category_key === c.key)) missing.push(c.name);
      if (missing.length) throw Errors.invalid('incomplete', `Still needed: ${missing.join('; ')}.`, { missing });

      // Share exactly what was asked for, plus the level of each document the applicant attached.
      const tiers = [...new Set([...r.share_tiers, ...docs.map((d) => d.tier).filter((t) => t !== 'public')])];
      const { rows: grant } = await tx.query<{ id: string }>(
        `insert into consent."grant" (grantor_org_id, recipient_org_id, tiers, purpose, lawful_basis, source_type, source_id, created_by)
         values ($1, $2, $3, $4, 'consent', 'application', $5, $6) returning id`,
        [ctx.org!.id, r.provider_id, tiers, `Application: ${r.title}`.slice(0, 300), id, ctx.userId],
      );
      const { rows: crit } = await tx.query('select region_codes, industry_codes, min_years_trading, min_employees, max_employees from opp.opportunity where id = $1', [r.opportunity_id]);
      const eligibility = checkEligibility(crit[0] as never, await applicantFacts(tx, ctx.org!.id));
      try {
        await tx.query(
          `update apply.application set status = 'submitted', submitted_at = now(), consent_grant_id = $2, eligibility = $3 where id = $1`,
          [id, grant[0].id, JSON.stringify(eligibility)],
        );
      } catch (err) {
        mapTransitionError(err);
      }
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        r.provider_id, ['applications.review'], 'application.submitted', `New application: ${r.applicant_name}`,
        `${r.applicant_name} applied to “${r.title}”.`, `/app/w/${r.provider_id}/opportunities/${r.opportunity_id}/applications/${id}`,
      ]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        ctx.org!.id, ['applications.prepare'], 'application.confirmation', `Application submitted: ${r.title}`,
        `Your application to ${r.provider_name} was submitted. You can follow its progress and message the team in EGA Connect.`, `/app/w/${ctx.org!.id}/applications/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'application.submitted', entityType: 'application', entityId: id, metadata: { tiers } });
      return summary(await load(tx, id));
    });
  }

  @Post('applications/:id/withdraw')
  @HttpCode(200)
  @RequirePermissions('applications.submit')
  @ApiOperation({ summary: 'Withdraw. The provider loses access to what you shared for it straight away.' })
  async withdraw(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      if (r.org_id !== ctx.org!.id) throw Errors.notFound('Application');
      if (FINAL.includes(r.status)) throw Errors.conflict('invalid_transition', 'This application has already been decided or withdrawn.');
      try {
        await tx.query(`update apply.application set status = 'withdrawn', decided_at = now() where id = $1`, [id]);
      } catch (err) {
        mapTransitionError(err);
      }
      if (r.consent_grant_id) await tx.query('select consent.end_grant($1, null)', [r.consent_grant_id]);
      if (r.status !== 'draft') {
        await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
          r.provider_id, ['applications.review'], 'application.withdrawn', `Application withdrawn: ${r.applicant_name}`,
          `${r.applicant_name} withdrew their application to “${r.title}”. Their shared information is no longer available to you.`,
          `/app/w/${r.provider_id}/opportunities/${r.opportunity_id}`,
        ]);
      }
      await this.audit.record(tx, ctx, { action: 'application.withdrawn', entityType: 'application', entityId: id });
      return summary(await load(tx, id));
    });
  }

  // ------------------------------------------------------------------ provider

  @Get('opportunities/:id/applications')
  @RequirePermissions('applications.review')
  @ApiOperation({ summary: 'Applications to one of your opportunities (drafts are never shown).' })
  async forOpportunity(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) opportunityId: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: o } = await tx.query('select 1 from opp.opportunity where id = $1 and org_id = $2', [opportunityId, ctx.org!.id]);
      if (!o.length) throw Errors.notFound('Opportunity');
      const { rows } = await tx.query<AppRow & { verification_status: string }>(
        `${SELECT.replace('s.is_demo as applicant_demo', "s.is_demo as applicant_demo, s.verification_status")}
          where a.opportunity_id = $1 and a.status <> 'draft' order by a.submitted_at`,
        [opportunityId],
      );
      return rows.map((r) => ({ ...summary(r), applicantVerification: r.verification_status }));
    });
  }

  @Post('applications/:id/status')
  @HttpCode(200)
  @RequirePermissions('applications.review')
  @ApiOperation({ summary: 'Move an application on. People decide; an unsuccessful outcome needs a reason, which the applicant sees.' })
  async decide(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      if (r.provider_id !== ctx.org!.id) throw Errors.notFound('Application');
      const final = body.status === 'successful' || body.status === 'unsuccessful';
      try {
        await tx.query(
          `update apply.application set status = $2, decision_reason = $3, decided_at = case when $4 then now() else decided_at end where id = $1`,
          [id, body.status, body.reason || null, final],
        );
      } catch (err) {
        mapTransitionError(err);
      }
      // After an unsuccessful outcome, the provider keeps access for 30 days to answer questions, then it ends.
      if (body.status === 'unsuccessful' && r.consent_grant_id) {
        await tx.query(`select consent.end_grant($1, now() + interval '30 days')`, [r.consent_grant_id]);
      }
      const LABEL: Record<string, string> = {
        under_review: 'is being reviewed', shortlisted: 'has been shortlisted', successful: 'was successful', unsuccessful: 'was not successful',
      };
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        r.org_id, ['applications.prepare'], `application.${body.status}`, `Your application ${LABEL[body.status]}`,
        `Your application to “${r.title}” ${LABEL[body.status]}.${body.reason ? ` ${r.provider_name} said: “${body.reason}”` : ''}`,
        `/app/w/${r.org_id}/applications/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: `application.${body.status}`, entityType: 'application', entityId: id, metadata: body.reason ? { reason: body.reason } : {} });
      await this.audit.record(tx, ctx, { action: `application.${body.status}`, entityType: 'application', entityId: id, orgId: r.org_id, metadata: body.reason ? { reason: body.reason } : {} });
      return summary(await load(tx, id));
    });
  }

  // ------------------------------------------------------------------ both sides

  @Post('applications/:id/messages')
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: 'Message the other side about a submitted application.' })
  async message(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: MessageDto) {
    return withContext(this.db, ctx, async (tx) => {
      const r = await load(tx, id);
      const fromApplicant = r.org_id === ctx.org!.id;
      if (!fromApplicant && r.provider_id !== ctx.org!.id) throw Errors.notFound('Application');
      if (fromApplicant ? !ctx.org!.permissions.has('applications.prepare') : !ctx.org!.permissions.has('applications.review')) {
        throw Errors.forbidden(fromApplicant ? 'applications.prepare' : 'applications.review');
      }
      if (r.status === 'draft') throw Errors.conflict('not_submitted', 'Messages open once the application is submitted.');
      const { rows } = await tx.query<{ id: string; created_at: string }>(
        'insert into apply.message (application_id, from_org_id, author_id, body) values ($1, $2, $3, $4) returning id, created_at',
        [id, ctx.org!.id, ctx.userId, body.body],
      );
      const to = fromApplicant ? r.provider_id : r.org_id;
      const link = fromApplicant ? `/app/w/${r.provider_id}/opportunities/${r.opportunity_id}/applications/${id}` : `/app/w/${r.org_id}/applications/${id}`;
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        to, [fromApplicant ? 'applications.review' : 'applications.prepare'], 'application.message',
        `New message about “${r.title}”`, `${fromApplicant ? r.applicant_name : r.provider_name} sent a message. Read and reply in EGA Connect.`, link,
      ]);
      return { id: rows[0].id, createdAt: rows[0].created_at };
    });
  }
}
