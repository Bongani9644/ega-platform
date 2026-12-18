import { Body, Controller, Get, Header, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
class DecisionDto extends createZodDto(z.object({ approvedAmount: z.number().min(0).max(1e12), decidedOn: DATE, conditions: z.string().trim().max(2000).default('') })) {}
class DisbursementDto extends createZodDto(z.object({ amount: z.number().positive().max(1e12), paidOn: DATE, reference: z.string().trim().max(120).default('') })) {}
class ReferralDto extends createZodDto(z.object({ opportunityId: z.string().uuid(), smmeOrganisationId: z.string().uuid(), note: z.string().trim().max(1000).default('') })) {}

const STAGES = ['referred', 'applied', 'under_assessment', 'approved', 'disbursed', 'declined', 'withdrawn'] as const;

interface PipelineRow {
  application_id: string; org_id: string; name: string; is_demo: boolean; status: string; submitted_at: string | null; decided_at: string | null;
  requested_amount: string | null; approved_amount: string | null; decided_on: string | null; conditions: string | null; paid: string; tranches: number; last_paid: string | null; referred: boolean;
}

function stageOf(r: PipelineRow) {
  if (r.status === 'withdrawn') return 'withdrawn';
  if (r.status === 'unsuccessful') return 'declined';
  if (Number(r.paid) > 0) return 'disbursed';
  if (r.approved_amount !== null) return 'approved';
  if (r.status === 'successful') return 'approved_amount_missing';
  if (r.status === 'under_review' || r.status === 'shortlisted') return 'under_assessment';
  return 'applied';
}

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('not_approved_application')) throw Errors.conflict('not_successful', 'Record an approval only for a funding application you have marked successful.');
  if (m.includes('no_approval')) throw Errors.conflict('no_approval', 'Record the approved amount before recording a payment.');
  if (m.includes('over_approved')) throw Errors.conflict('over_approved', 'Payments cannot add up to more than the approved amount.');
  if ((err as { code?: string }).code === '23505') throw Errors.conflict('already_referred', 'You have already suggested this opportunity to this business.');
  throw err;
}

@ApiTags('Funding')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/funding')
export class FundingController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  private async ownFunding(tx: Queryable, ctx: RequestContext, opportunityId: string) {
    const { rows } = await tx.query<{ title: string; status: string; closes_at: string }>(
      `select title, status, closes_at from opp.opportunity where id = $1 and org_id = $2 and kind = 'funding'`, [opportunityId, ctx.org!.id]);
    if (!rows.length) throw Errors.notFound('Funding opportunity');
    return rows[0];
  }

  @Get('opportunities')
  @RequirePermissions('funding.record')
  @ApiOperation({ summary: 'Your funding opportunities with counts for each stage.' })
  async opportunities(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ id: string; title: string; status: string; closes_at: string }>(
        `select id, title, status, closes_at from opp.opportunity where org_id = $1 and kind = 'funding' order by created_at desc`, [ctx.org!.id]);
      return Promise.all(rows.map(async (o) => ({ id: o.id, title: o.title, status: o.status, closesAt: o.closes_at, summary: (await this.build(tx, o.id)).summary })));
    });
  }

  private async build(tx: Queryable, opportunityId: string) {
    const { rows } = await tx.query<PipelineRow>(
      `select a.id as application_id, a.org_id, coalesce(o.trading_name, o.legal_name, 'Business') as name, coalesce(o.is_demo, false) as is_demo, a.status,
              a.submitted_at, a.decided_at, a.requested_amount, d.approved_amount, d.decided_on::text, d.conditions,
              coalesce((select sum(x.amount) from funding.disbursement x where x.application_id = a.id), 0) as paid,
              (select count(*)::int from funding.disbursement x where x.application_id = a.id) as tranches,
              (select max(x.paid_on)::text from funding.disbursement x where x.application_id = a.id) as last_paid,
              exists (select 1 from funding.referral r where r.opportunity_id = a.opportunity_id and r.smme_org_id = a.org_id) as referred
         from apply.application a left join org.organisation o on o.id = a.org_id left join funding.decision d on d.application_id = a.id
        where a.opportunity_id = $1 and a.status <> 'draft' order by a.submitted_at desc`, [opportunityId]);
    const { rows: ref } = await tx.query<{ n: number }>('select count(distinct smme_org_id)::int as n from funding.referral where opportunity_id = $1', [opportunityId]);
    const applications = rows.map((r) => ({
      applicationId: r.application_id, business: { id: r.org_id, name: r.name, isDemo: r.is_demo }, status: r.status, stage: stageOf(r),
      submittedAt: r.submitted_at, decidedAt: r.decided_at, referred: r.referred,
      requested: r.requested_amount === null ? null : Number(r.requested_amount),
      approved: r.approved_amount === null ? null : Number(r.approved_amount), decidedOn: r.decided_on, conditions: r.conditions,
      paid: Number(r.paid), tranches: r.tranches, lastPaid: r.last_paid,
    }));
    const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
    const approvedRows = applications.filter((a) => a.approved !== null);
    const summary = {
      referred: ref[0].n,
      applied: applications.length,
      underAssessment: applications.filter((a) => a.stage === 'under_assessment').length,
      approved: approvedRows.length,
      approvedAmount: sum(approvedRows.map((a) => a.approved)),
      disbursed: applications.filter((a) => a.paid > 0).length,
      disbursedAmount: sum(applications.map((a) => a.paid)),
      declined: applications.filter((a) => a.stage === 'declined').length,
      withdrawn: applications.filter((a) => a.stage === 'withdrawn').length,
      requestedAmount: sum(applications.map((a) => a.requested)),
    };
    return { applications, summary };
  }

  @Get('opportunities/:id/pipeline')
  @RequirePermissions('funding.record')
  @ApiOperation({ summary: 'Referred, applied, under assessment, approved, paid out and declined, each recorded separately. An approval is not a payment.' })
  async pipeline(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const o = await this.ownFunding(tx, ctx, id);
      return { opportunity: { id, title: o.title, status: o.status, closesAt: o.closes_at }, stages: STAGES, ...(await this.build(tx, id)) };
    });
  }

  @Get('opportunities/:id/pipeline.csv')
  @RequirePermissions('funding.record')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Funding outcomes as CSV (opens in Excel).' })
  async pipelineCsv(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.pipeline(ctx, id);
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines: unknown[][] = [
      ['Funding outcomes', p.opportunity.title], ['Generated', new Date().toISOString()],
      ['Note', 'Approved and paid-out amounts are recorded separately. An approval is not a payment.'], [],
      ['Referred', 'Applied', 'Under assessment', 'Approved', 'Approved amount', 'Paid out (businesses)', 'Paid out amount', 'Declined', 'Withdrawn'],
      [p.summary.referred, p.summary.applied, p.summary.underAssessment, p.summary.approved, p.summary.approvedAmount, p.summary.disbursed, p.summary.disbursedAmount, p.summary.declined, p.summary.withdrawn],
      [],
      ['Business', 'Demonstration', 'Stage', 'Requested', 'Approved', 'Approved on', 'Paid out', 'Payments', 'Last payment', 'Referred'],
      ...p.applications.map((a) => [a.business.name, a.business.isDemo ? 'yes' : '', a.stage, a.requested, a.approved, a.decidedOn, a.paid, a.tranches, a.lastPaid, a.referred ? 'yes' : '']),
    ];
    return '\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  @Put('applications/:id/decision')
  @RequirePermissions('funding.record')
  @ApiOperation({ summary: 'Record the approved amount for a funding application you marked successful.' })
  async decision(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecisionDto) {
    return this.run(ctx, async (tx) => {
      const { rows: paid } = await tx.query<{ s: string }>('select coalesce(sum(amount), 0) as s from funding.disbursement where application_id = $1', [id]);
      if (Number(paid[0].s) > b.approvedAmount) throw Errors.conflict('below_paid', 'The approved amount cannot be less than what has already been paid out.');
      await tx.query(
        `insert into funding.decision (application_id, approved_amount, decided_on, conditions, recorded_by) values ($1, $2, $3, $4, $5)
         on conflict (application_id) do update set approved_amount = excluded.approved_amount, decided_on = excluded.decided_on, conditions = excluded.conditions,
           recorded_by = excluded.recorded_by, recorded_at = now()`,
        [id, b.approvedAmount, b.decidedOn, b.conditions, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'funding.approval_recorded', entityType: 'application', entityId: id, metadata: { amount: b.approvedAmount } });
      return this.application(ctx, id, tx);
    });
  }

  @Post('applications/:id/disbursements')
  @RequirePermissions('funding.record')
  @ApiOperation({ summary: 'Record a payment actually made. Payments cannot exceed the approved amount.' })
  async disburse(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DisbursementDto) {
    return this.run(ctx, async (tx) => {
      await tx.query('insert into funding.disbursement (application_id, amount, paid_on, reference, recorded_by) values ($1, $2, $3, $4, $5)',
        [id, b.amount, b.paidOn, b.reference, ctx.userId]);
      const { rows } = await tx.query<{ org_id: string; title: string }>(
        'select a.org_id, o.title from apply.application a join opp.opportunity o on o.id = a.opportunity_id where a.id = $1', [id]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [rows[0].org_id, ['applications.submit', 'org.profile.read'], 'funding.disbursed',
        `Payment recorded: ${rows[0].title}`, `The funder recorded a payment of R ${b.amount.toLocaleString('en-ZA')} on ${b.paidOn}.`, `/app/w/${rows[0].org_id}/applications/${id}`]);
      await this.audit.record(tx, ctx, { action: 'funding.disbursement_recorded', entityType: 'application', entityId: id, metadata: { amount: b.amount } });
      return this.application(ctx, id, tx);
    });
  }

  @Get('applications/:id')
  @RequireOrg()
  @ApiOperation({ summary: 'Funding status of one application: requested, approved and paid out, with each payment. For the business and the funder.' })
  async application(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, existing?: Queryable) {
    const go = async (tx: Queryable) => {
      const { rows } = await tx.query<{ requested_amount: string | null; status: string; kind: string }>(
        `select a.requested_amount, a.status, o.kind from apply.application a join opp.opportunity o on o.id = a.opportunity_id where a.id = $1`, [id]);
      if (!rows.length || rows[0].kind !== 'funding') throw Errors.notFound('Funding application');
      const [d, x] = await Promise.all([
        tx.query<{ approved_amount: string; decided_on: string; conditions: string }>('select approved_amount, decided_on::text, conditions from funding.decision where application_id = $1', [id]),
        tx.query<{ id: string; amount: string; paid_on: string; reference: string }>('select id, amount, paid_on::text, reference from funding.disbursement where application_id = $1 order by paid_on', [id]),
      ]);
      const paid = x.rows.reduce((s, r) => s + Number(r.amount), 0);
      return {
        status: rows[0].status,
        requested: rows[0].requested_amount === null ? null : Number(rows[0].requested_amount),
        approved: d.rows[0] ? { amount: Number(d.rows[0].approved_amount), decidedOn: d.rows[0].decided_on, conditions: d.rows[0].conditions } : null,
        paid,
        payments: x.rows.map((r) => ({ id: r.id, amount: Number(r.amount), paidOn: r.paid_on, reference: r.reference })),
        notice: 'Funding decisions are the funder\'s alone. EGA does not guarantee funding outcomes.',
      };
    };
    return existing ? go(existing) : this.run(ctx, go);
  }

  @Post('referrals')
  @RequirePermissions('funding.refer')
  @ApiOperation({ summary: 'Suggest a published funding opportunity to a business (EGA, or a partner in an active engagement with it). It is a suggestion only.' })
  async refer(@Ctx() ctx: RequestContext, @Body() b: ReferralDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ title: string }>(`select title from opp.opportunity where id = $1 and kind = 'funding' and status = 'published'`, [b.opportunityId]);
      if (!rows.length) throw Errors.notFound('Open funding opportunity');
      try {
        await tx.query('insert into funding.referral (opportunity_id, smme_org_id, referred_by_org, note, created_by) values ($1, $2, $3, $4, $5)',
          [b.opportunityId, b.smmeOrganisationId, ctx.org!.id, b.note, ctx.userId]);
      } catch (err) {
        if ((err as { code?: string }).code === '42501') throw Errors.forbidden('funding.refer');
        throw err;
      }
      const { rows: me } = await tx.query<{ n: string }>('select edif.provider_name($1) as n', [ctx.org!.id]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [b.smmeOrganisationId, ['applications.submit', 'applications.prepare'], 'funding.referred',
        `${me[0].n ?? 'EGA'} suggests a funding opportunity: ${rows[0].title}`,
        `${b.note ? `"${b.note}" ` : ''}This is a suggestion, not an approval. The funder decides on every application.`, `/app/w/${b.smmeOrganisationId}/opportunities/${b.opportunityId}`]);
      await this.audit.record(tx, ctx, { action: 'funding.referred', entityType: 'opportunity', entityId: b.opportunityId, metadata: { business: b.smmeOrganisationId } });
      return { ok: true };
    });
  }

  @Get('referrals')
  @RequireOrg()
  @ApiOperation({ summary: 'Funding opportunities suggested to your business, or suggested by your organisation.' })
  async referrals(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => (await tx.query(
      `select r.id, r.opportunity_id as "opportunityId", o.title, o.closes_at as "closesAt", o.status, r.smme_org_id as "businessId",
              edif.provider_name(r.referred_by_org) as "referredBy", r.note, r.created_at as "createdAt"
         from funding.referral r join opp.opportunity o on o.id = r.opportunity_id order by r.created_at desc limit 200`)).rows);
  }
}
