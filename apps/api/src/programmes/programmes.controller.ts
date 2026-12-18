import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { buildImpactReport, impactCsv, type ImpactQuery } from './impact';
import { patchSchema } from '../common/patch-schema';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const EVIDENCE = z.enum(['self_reported', 'documented', 'independently_verified', 'estimated']);
export const PERIOD = z.string().regex(/^(baseline|\d{4}-(Q[1-4]|H[12]|M(0[1-9]|1[0-2])|FY))$/, 'Use baseline, or a period such as 2027-Q1, 2027-H1, 2027-M03 or 2027-FY.');

const ProgrammeFields = z.object({
  title: z.string().trim().min(5).max(160),
  category: z.enum(['supplier_development', 'enterprise_development', 'incubation', 'acceleration', 'funding']),
  objectives: z.string().trim().max(4000).default(''),
  startsOn: DATE.nullable().optional(),
  endsOn: DATE.nullable().optional(),
  places: z.number().int().min(1).max(100000).nullable().optional(),
  supportValue: z.string().trim().max(400).default(''),
  interventionKeys: z.array(z.string().max(60)).max(20).default([]),
  indicatorKeys: z.array(z.string().max(60)).max(20).default([]),
  reportingFrequency: z.enum(['monthly', 'quarterly', 'biannual', 'annual']).default('quarterly'),
  edifRounds: z.array(z.enum(['baseline', 'progress', 'completion', 'follow_up'])).max(4).default(['baseline', 'progress', 'completion']),
  opportunityId: z.string().uuid().nullable().optional(),
});
class CreateDto extends createZodDto(ProgrammeFields) {}
const Update = patchSchema(ProgrammeFields).extend({ status: z.enum(['active', 'completed', 'cancelled']).optional() });
class UpdateDto extends createZodDto(Update) {}

class EnrolDto extends createZodDto(z.object({ applicationId: z.string().uuid() })) {}
class BeneficiaryUpdateDto extends createZodDto(z.object({ status: z.enum(['active', 'completed', 'exited']), reason: z.string().trim().min(3).max(1000).optional() })) {}
class AssignDto extends createZodDto(z.object({ beneficiaryId: z.string().uuid(), partnerOrganisationId: z.string().uuid(), role: z.string().trim().min(2).max(80).default('Advisor') })) {}
const Milestone = z.object({ title: z.string().trim().min(3).max(200), description: z.string().trim().max(2000).default(''), dueOn: DATE.nullable().optional(), position: z.number().int().min(0).max(1000).default(0) });
class MilestoneDto extends createZodDto(Milestone) {}
class MilestoneUpdateDto extends createZodDto(patchSchema(Milestone)) {}
class ProgressDto extends createZodDto(z.object({ status: z.enum(['pending', 'done', 'missed', 'not_applicable']), note: z.string().trim().max(1000).default('') })) {}
class DeliveryDto extends createZodDto(z.object({
  interventionKey: z.string().max(60),
  deliveredOn: DATE,
  hours: z.number().min(0).max(1000).default(0),
  description: z.string().trim().min(3).max(2000),
})) {}
class IndicatorDto extends createZodDto(z.object({
  indicatorKey: z.string().max(60),
  period: PERIOD,
  value: z.number().min(0).max(1e13),
  evidenceQuality: EVIDENCE.default('self_reported'),
  documentId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(1000).default(''),
})) {}
class VerifyDto extends createZodDto(z.object({ documentId: z.string().uuid().optional() })) {}
class ResultDto extends createZodDto(z.object({
  kind: z.enum(['funding_applied', 'funding_approved', 'funding_disbursed', 'contract_opportunity', 'contract_awarded', 'certification_obtained']),
  amount: z.number().min(0).max(1e13).nullable().optional(),
  occurredOn: DATE,
  description: z.string().trim().min(3).max(1000),
  counterparty: z.string().trim().max(200).default(''),
  evidenceQuality: EVIDENCE.default('self_reported'),
  documentId: z.string().uuid().nullable().optional(),
})) {}
class RoundDto extends createZodDto(z.object({ round: z.enum(['baseline', 'progress', 'completion', 'follow_up']) })) {}
const Impact = z.object({ from: PERIOD.default('baseline'), to: PERIOD.optional(), evidence: z.enum(['all', 'documented']).default('all'), edifFrom: z.enum(['baseline', 'progress', 'completion', 'follow_up']).default('baseline'), edifTo: z.enum(['baseline', 'progress', 'completion', 'follow_up']).default('progress') });
class ImpactDto extends createZodDto(Impact) {}
class ReviewScoreDto extends createZodDto(z.object({
  score: z.number().int().min(1).max(5),
  design: z.string().trim().max(2000).default(''),
  implementation: z.string().trim().max(2000).default(''),
  experience: z.string().trim().max(2000).default(''),
  outputs: z.string().trim().max(2000).default(''),
  outcomes: z.string().trim().max(2000).default(''),
})) {}
class ReviewCompleteDto extends createZodDto(z.object({ summary: z.string().trim().min(20).max(6000), limitations: z.string().trim().min(10).max(4000) })) {}

/** An organisation's display name: providers by edif.provider_name, businesses through the caller's own row access. */
const NAME = (col: string) => `coalesce(edif.provider_name(${col}), (select coalesce(o.trading_name, o.legal_name) from org.organisation o where o.id = ${col}), 'Business')`;

const SUPPORT_LABEL: Record<string, string> = {
  funding_applied: 'Funding applied for', funding_approved: 'Funding approved', funding_disbursed: 'Funding paid out',
  contract_opportunity: 'Contract opportunity shared', contract_awarded: 'Contract awarded', certification_obtained: 'Certification obtained',
};

interface ProgrammeRow {
  id: string; org_id: string; title: string; category: string; objectives: string; starts_on: string | null; ends_on: string | null;
  places: number | null; support_value: string; intervention_keys: string[]; indicator_keys: string[]; reporting_frequency: string;
  edif_rounds: string[]; opportunity_id: string | null; status: string; created_at: string; updated_at: string; owner_name: string;
  opportunity_title: string | null; active: number; completed: number; exited: number;
}

const SELECT = `select p.*, edif.provider_name(p.org_id) as owner_name, o.title as opportunity_title,
  (select count(*) from prog.beneficiary b where b.programme_id = p.id and b.status = 'active')::int as active,
  (select count(*) from prog.beneficiary b where b.programme_id = p.id and b.status = 'completed')::int as completed,
  (select count(*) from prog.beneficiary b where b.programme_id = p.id and b.status = 'exited')::int as exited
  from prog.programme p left join opp.opportunity o on o.id = p.opportunity_id`;

function asDate(v: string | Date | null) {
  if (v === null) return null;
  return typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
}

function summary(r: ProgrammeRow, ctx: RequestContext) {
  return {
    id: r.id,
    title: r.title,
    category: r.category,
    objectives: r.objectives,
    startsOn: asDate(r.starts_on),
    endsOn: asDate(r.ends_on),
    places: r.places,
    supportValue: r.support_value,
    interventionKeys: r.intervention_keys,
    indicatorKeys: r.indicator_keys,
    reportingFrequency: r.reporting_frequency,
    edifRounds: r.edif_rounds,
    opportunity: r.opportunity_id ? { id: r.opportunity_id, title: r.opportunity_title } : null,
    status: r.status,
    owner: { id: r.org_id, name: r.owner_name },
    beneficiaries: { active: r.active, completed: r.completed, exited: r.exited },
    yourRole: r.org_id === ctx.org!.id ? 'owner' : ctx.org!.type === 'ega' ? 'ega' : ctx.org!.type === 'smme' ? 'beneficiary' : 'partner',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function load(tx: Queryable, id: string) {
  const { rows } = await tx.query<ProgrammeRow>(`${SELECT} where p.id = $1`, [id]);
  if (!rows.length) throw Errors.notFound('Programme');
  return rows[0];
}

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  const code = (err as { code?: string }).code;
  if (m.includes('programme_closed')) throw Errors.conflict('programme_closed', 'This programme is closed and can no longer be changed.');
  if (m.includes('invalid_transition')) throw Errors.conflict('invalid_transition', 'That change is not possible at this stage.');
  if (m.includes('programme_incomplete')) throw Errors.invalid('programme_incomplete', 'Add a start date and at least one reporting indicator before starting the programme.');
  if (m.includes('unknown_indicator') || m.includes('unknown_intervention') || m.includes('unknown_round')) throw Errors.invalid('unknown_option', 'One of the selected options is not recognised.');
  if (m.includes('only_owner_or_ega_verifies')) throw Errors.invalid('cannot_verify', 'Only the programme owner or EGA can mark figures as independently verified.');
  if (m.includes('verification_needs_document')) throw Errors.invalid('evidence_required', 'Attach the supporting document to mark a figure as independently verified.');
  if (code === '42501') throw Errors.forbidden('programme access');
  throw err;
}

@ApiTags('Programmes and impact')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1')
export class ProgrammesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  /** The programme, if the current workspace owns it and may manage it. */
  private async owned(tx: Queryable, ctx: RequestContext, id: string) {
    const p = await load(tx, id);
    if (p.org_id !== ctx.org!.id || !ctx.org!.permissions.has('programmes.manage')) throw Errors.forbidden('programmes.manage');
    return p;
  }

  private async beneficiary(tx: Queryable, id: string) {
    const { rows } = await tx.query<{ id: string; programme_id: string; org_id: string; status: string; programme_status: string; owner_org: string }>(
      `select b.id, b.programme_id, b.org_id, b.status, p.status as programme_status, p.org_id as owner_org
         from prog.beneficiary b join prog.programme p on p.id = b.programme_id where b.id = $1`,
      [id],
    );
    if (!rows.length) throw Errors.notFound('Programme participant');
    return rows[0];
  }

  /** Owner (programmes.manage) or a partner assigned to this beneficiary (interventions.record). */
  private async mayWorkWith(tx: Queryable, ctx: RequestContext, beneficiaryId: string) {
    const b = await this.beneficiary(tx, beneficiaryId);
    if (b.programme_status !== 'active') throw Errors.conflict('programme_not_active', 'Delivery can only be recorded while the programme is running.');
    const owner = b.owner_org === ctx.org!.id && ctx.org!.permissions.has('programmes.manage');
    if (owner) return { b, role: 'owner' as const };
    const { rows } = await tx.query('select 1 from prog.partner_assignment where beneficiary_id = $1 and partner_org_id = $2', [beneficiaryId, ctx.org!.id]);
    if (rows.length && ctx.org!.permissions.has('interventions.record')) return { b, role: 'partner' as const };
    throw Errors.forbidden('interventions.record');
  }

  /** The business itself (growth.report), the owner (programmes.manage) or an assigned partner (interventions.record). */
  private async mayReport(tx: Queryable, ctx: RequestContext, beneficiaryId: string) {
    const b = await this.beneficiary(tx, beneficiaryId);
    if (b.org_id === ctx.org!.id) {
      if (!ctx.org!.permissions.has('growth.report')) throw Errors.forbidden('growth.report');
      return { b, role: 'business' as const };
    }
    return this.mayWorkWith(tx, ctx, beneficiaryId);
  }

  private async checkDocument(tx: Queryable, documentId: string | null | undefined, beneficiaryId: string) {
    if (!documentId) return;
    const { rows } = await tx.query<{ ok: boolean }>('select prog.document_belongs($1, $2) as ok', [documentId, beneficiaryId]);
    if (!rows[0].ok) throw Errors.invalid('invalid_document', 'Choose a document from the business\'s own document library.');
  }

  // ------------------------------------------------------------------ reference
  @Get('programme-reference')
  @RequireOrg()
  @ApiOperation({ summary: 'Reporting indicators, programme review dimensions (EGA-EDIF section 8) and the intervention library.' })
  async reference(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const [ind, dims, iv] = await Promise.all([
        tx.query('select key, name, unit, description from prog.indicator order by position'),
        tx.query('select key, name, guidance from prog.review_dimension order by position'),
        tx.query('select key, name from edif.intervention where is_active order by position'),
      ]);
      return { indicators: ind.rows, reviewDimensions: dims.rows, interventions: iv.rows };
    });
  }

  @Get('programme-partners')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Development partners EGA has verified, which a programme owner can assign.' })
  async partners(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => (await tx.query('select id, name, region_code as "regionCode" from prog.partner_directory()')).rows);
  }

  // ------------------------------------------------------------------ programmes
  @Get('programmes')
  @RequireOrg()
  @ApiOperation({ summary: 'Programmes you run, take part in, support as a partner, or (EGA) all programmes.' })
  async list(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<ProgrammeRow>(`${SELECT} order by (p.org_id = $1) desc, p.created_at desc limit 300`, [ctx.org!.id]);
      return rows.map((r) => summary(r, ctx));
    });
  }

  @Post('programmes')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Create a programme as a draft.' })
  async create(@Ctx() ctx: RequestContext, @Body() b: CreateDto) {
    return this.run(ctx, async (tx) => {
      if (b.opportunityId) await this.checkOpportunity(tx, ctx, b.opportunityId);
      const { rows } = await tx.query<{ id: string }>(
        `insert into prog.programme (org_id, title, category, objectives, starts_on, ends_on, places, support_value, intervention_keys, indicator_keys,
           reporting_frequency, edif_rounds, opportunity_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
        [ctx.org!.id, b.title, b.category, b.objectives, b.startsOn ?? null, b.endsOn ?? null, b.places ?? null, b.supportValue,
          b.interventionKeys, b.indicatorKeys, b.reportingFrequency, b.edifRounds, b.opportunityId ?? null, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'programme.created', entityType: 'programme', entityId: rows[0].id, metadata: { title: b.title } });
      return summary(await load(tx, rows[0].id), ctx);
    });
  }

  private async checkOpportunity(tx: Queryable, ctx: RequestContext, opportunityId: string) {
    const { rows } = await tx.query<{ org_id: string; kind: string }>('select org_id, kind from opp.opportunity where id = $1', [opportunityId]);
    if (!rows.length || rows[0].org_id !== ctx.org!.id) throw Errors.invalid('invalid_opportunity', 'Choose one of your own opportunities.');
    if (!['programme', 'funding', 'support'].includes(rows[0].kind)) throw Errors.invalid('invalid_opportunity', 'Link a programme, funding or support opportunity. Procurement opportunities do not enrol businesses.');
    const { rows: taken } = await tx.query('select 1 from prog.programme where opportunity_id = $1', [opportunityId]);
    if (taken.length) throw Errors.conflict('opportunity_linked', 'That opportunity already recruits for another programme.');
  }

  @Get('programmes/:id')
  @RequireOrg()
  @ApiOperation({ summary: 'A programme with its milestones, participants and partners. Partners see only the businesses assigned to them.' })
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, (tx) => this.detail(tx, ctx, id));
  }

  private async detail(tx: Queryable, ctx: RequestContext, id: string) {
    const p = await load(tx, id);
    const [ms, bens, asg, prog, del] = await Promise.all([
      tx.query<{ id: string; title: string; description: string; due_on: string | null; position: number }>(
        'select id, title, description, due_on, position from prog.milestone where programme_id = $1 order by position, due_on nulls last, title', [id]),
      tx.query<{ id: string; org_id: string; name: string; is_demo: boolean; status: string; joined_at: string; ended_at: string | null; end_reason: string | null; application_id: string | null }>(
        `select b.id, b.org_id, coalesce(o.trading_name, o.legal_name, 'Business') as name, coalesce(o.is_demo, false) as is_demo,
                b.status, b.joined_at, b.ended_at, b.end_reason, b.application_id
           from prog.beneficiary b left join org.organisation o on o.id = b.org_id where b.programme_id = $1 order by name`, [id]),
      tx.query<{ id: string; beneficiary_id: string; partner_org_id: string; role: string; partner_name: string }>(
        `select a.id, a.beneficiary_id, a.partner_org_id, a.role, edif.provider_name(a.partner_org_id) as partner_name
           from prog.partner_assignment a where a.programme_id = $1 order by partner_name`, [id]),
      tx.query<{ milestone_id: string; beneficiary_id: string; status: string }>(
        `select mp.milestone_id, mp.beneficiary_id, mp.status from prog.milestone_progress mp join prog.milestone m on m.id = mp.milestone_id where m.programme_id = $1`, [id]),
      tx.query<{ beneficiary_id: string; n: number; hours: string }>(
        'select beneficiary_id, count(*)::int as n, coalesce(sum(hours), 0) as hours from prog.delivery where programme_id = $1 group by beneficiary_id', [id]),
    ]);
    const deliveredBy = new Map(del.rows.map((d) => [d.beneficiary_id, d]));
    return {
      ...summary(p, ctx),
      milestones: ms.rows.map((m) => ({
        id: m.id, title: m.title, description: m.description, dueOn: asDate(m.due_on), position: m.position,
        done: prog.rows.filter((x) => x.milestone_id === m.id && x.status === 'done').length,
      })),
      participants: bens.rows.map((b) => ({
        id: b.id,
        organisation: { id: b.org_id, name: b.name, isDemo: b.is_demo },
        status: b.status,
        joinedAt: b.joined_at,
        endedAt: b.ended_at,
        endReason: b.end_reason,
        applicationId: b.application_id,
        partners: asg.rows.filter((a) => a.beneficiary_id === b.id).map((a) => ({ assignmentId: a.id, id: a.partner_org_id, name: a.partner_name, role: a.role })),
        milestonesDone: prog.rows.filter((x) => x.beneficiary_id === b.id && x.status === 'done').length,
        sessions: deliveredBy.get(b.id)?.n ?? 0,
        hours: Number(deliveredBy.get(b.id)?.hours ?? 0),
      })),
      partners: [...new Map(asg.rows.map((a) => [a.partner_org_id, { id: a.partner_org_id, name: a.partner_name }])).values()].map((x) => ({
        ...x, assigned: asg.rows.filter((a) => a.partner_org_id === x.id).length,
      })),
    };
  }

  @Patch('programmes/:id')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Edit a programme or move it on: draft → active → completed, or cancel it.' })
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: UpdateDto) {
    return this.run(ctx, async (tx) => {
      const p = await this.owned(tx, ctx, id);
      if (b.opportunityId !== undefined && b.opportunityId !== p.opportunity_id && b.opportunityId) await this.checkOpportunity(tx, ctx, b.opportunityId);
      const cols: Record<string, unknown> = {
        title: b.title, category: b.category, objectives: b.objectives, starts_on: b.startsOn, ends_on: b.endsOn, places: b.places,
        support_value: b.supportValue, intervention_keys: b.interventionKeys, indicator_keys: b.indicatorKeys,
        reporting_frequency: b.reportingFrequency, edif_rounds: b.edifRounds, opportunity_id: b.opportunityId, status: b.status,
      };
      const sets: string[] = [];
      const vals: unknown[] = [id];
      for (const [k, v] of Object.entries(cols)) {
        if (v === undefined) continue;
        vals.push(v);
        sets.push(`${k} = $${vals.length}`);
      }
      if (!sets.length) return this.detail(tx, ctx, id);
      await tx.query(`update prog.programme set ${sets.join(', ')} where id = $1`, vals);
      if (b.status && b.status !== p.status) {
        await this.audit.record(tx, ctx, { action: `programme.${b.status}`, entityType: 'programme', entityId: id, metadata: { title: p.title } });
        if (b.status === 'completed') {
          await tx.query(`update prog.beneficiary set status = 'completed', ended_at = now(), end_reason = 'Programme completed' where programme_id = $1 and status = 'active'`, [id]);
        }
      } else {
        await this.audit.record(tx, ctx, { action: 'programme.updated', entityType: 'programme', entityId: id });
      }
      return this.detail(tx, ctx, id);
    });
  }

  // ------------------------------------------------------------------ participants
  @Get('programmes/:id/candidates')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Successful applications to the linked opportunity that are not yet enrolled.' })
  async candidates(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const p = await this.owned(tx, ctx, id);
      if (!p.opportunity_id) return [];
      const { rows } = await tx.query(
        `select a.id as "applicationId", a.org_id as "organisationId", coalesce(o.trading_name, o.legal_name, 'Business') as name,
                coalesce(o.is_demo, false) as "isDemo", a.decided_at as "decidedAt"
           from apply.application a left join org.organisation o on o.id = a.org_id
          where a.opportunity_id = $1 and a.status = 'successful'
            and not exists (select 1 from prog.beneficiary b where b.programme_id = $2 and b.org_id = a.org_id)
          order by a.decided_at`,
        [p.opportunity_id, id],
      );
      return rows;
    });
  }

  @Post('programmes/:id/participants')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Enrol a business from a successful application. The application\'s sharing agreement covers the programme.' })
  async enrol(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: EnrolDto) {
    return this.run(ctx, async (tx) => {
      const p = await this.owned(tx, ctx, id);
      if (p.status !== 'active') throw Errors.conflict('programme_not_active', 'Start the programme before enrolling businesses.');
      const { rows: app } = await tx.query<{ org_id: string; status: string; opportunity_id: string }>(
        'select org_id, status, opportunity_id from apply.application where id = $1', [b.applicationId]);
      if (!app.length || app[0].opportunity_id !== p.opportunity_id) throw Errors.invalid('invalid_application', 'Choose an application to this programme\'s opportunity.');
      if (app[0].status !== 'successful') throw Errors.conflict('not_successful', 'Only businesses with a successful application can be enrolled.');
      const { rows: dup } = await tx.query('select 1 from prog.beneficiary where programme_id = $1 and org_id = $2', [id, app[0].org_id]);
      if (dup.length) throw Errors.conflict('already_enrolled', 'This business is already on the programme.');
      if (p.places !== null && p.active + p.completed >= p.places) throw Errors.conflict('programme_full', 'All places on this programme are taken.');
      const { rows } = await tx.query<{ id: string }>(
        `insert into prog.beneficiary (programme_id, org_id, application_id) values ($1, $2, $3)
         on conflict (programme_id, org_id) do nothing returning id`,
        [id, app[0].org_id, b.applicationId],
      );
      if (!rows.length) throw Errors.conflict('already_enrolled', 'This business is already on the programme.');
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        app[0].org_id, ['growth.report', 'org.profile.update'], 'programme.enrolled', `You have joined ${p.title}`,
        `${p.owner_name} enrolled your business on ${p.title}. You can see the programme, its milestones and the figures it asks you to report.`,
        `/app/w/${app[0].org_id}/programmes/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'programme.participant_enrolled', entityType: 'programme', entityId: id, metadata: { beneficiaryId: rows[0].id } });
      return this.detail(tx, ctx, id);
    });
  }

  @Patch('programme-participants/:id')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Mark a participant as completed or exited (with a reason), or return them to active.' })
  async updateParticipant(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: BeneficiaryUpdateDto) {
    return this.run(ctx, async (tx) => {
      const ben = await this.beneficiary(tx, id);
      await this.owned(tx, ctx, ben.programme_id);
      if (b.status !== 'active' && !b.reason) throw Errors.invalid('reason_required', 'Give a reason when a business completes or leaves the programme.');
      await tx.query(
        `update prog.beneficiary set status = $2, ended_at = case when $2 = 'active' then null else now() end,
           end_reason = case when $2 = 'active' then null else $3 end where id = $1`,
        [id, b.status, b.reason ?? null],
      );
      await this.audit.record(tx, ctx, { action: `programme.participant_${b.status}`, entityType: 'programme', entityId: ben.programme_id, metadata: { beneficiaryId: id, reason: b.reason } });
      return this.detail(tx, ctx, ben.programme_id);
    });
  }

  @Post('programmes/:id/assignments')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Assign a verified development partner to a participant. The partner sees only the businesses assigned to it.' })
  async assign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: AssignDto) {
    return this.run(ctx, async (tx) => {
      const p = await this.owned(tx, ctx, id);
      const ben = await this.beneficiary(tx, b.beneficiaryId);
      if (ben.programme_id !== id) throw Errors.invalid('invalid_participant', 'That business is not on this programme.');
      const { rows: ok } = await tx.query('select 1 from prog.partner_directory() where id = $1', [b.partnerOrganisationId]);
      if (!ok.length) throw Errors.invalid('invalid_partner', 'Choose a development partner verified by EGA.');
      const { rows } = await tx.query<{ id: string }>(
        `insert into prog.partner_assignment (programme_id, partner_org_id, beneficiary_id, role) values ($1, $2, $3, $4)
         on conflict (beneficiary_id, partner_org_id) do nothing returning id`,
        [id, b.partnerOrganisationId, b.beneficiaryId, b.role],
      );
      if (rows.length) {
        await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
          b.partnerOrganisationId, ['interventions.record'], 'programme.partner_assigned', `New business assigned on ${p.title}`,
          `${p.owner_name} assigned a business to you as ${b.role} on ${p.title}.`, `/app/w/${b.partnerOrganisationId}/programmes/${id}`,
        ]);
        await this.audit.record(tx, ctx, { action: 'programme.partner_assigned', entityType: 'programme', entityId: id, metadata: { beneficiaryId: b.beneficiaryId, partnerId: b.partnerOrganisationId } });
      }
      return this.detail(tx, ctx, id);
    });
  }

  @Delete('programme-assignments/:id')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Remove a partner from a participant. The partner stops seeing that business on this programme.' })
  async unassign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ programme_id: string }>('select programme_id from prog.partner_assignment where id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Assignment');
      await this.owned(tx, ctx, rows[0].programme_id);
      await tx.query('delete from prog.partner_assignment where id = $1', [id]);
      await this.audit.record(tx, ctx, { action: 'programme.partner_removed', entityType: 'programme', entityId: rows[0].programme_id, metadata: { assignmentId: id } });
      return this.detail(tx, ctx, rows[0].programme_id);
    });
  }

  // ------------------------------------------------------------------ milestones
  @Post('programmes/:id/milestones')
  @RequirePermissions('programmes.manage')
  async addMilestone(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: MilestoneDto) {
    return this.run(ctx, async (tx) => {
      await this.owned(tx, ctx, id);
      await tx.query('insert into prog.milestone (programme_id, title, description, due_on, position) values ($1, $2, $3, $4, $5)', [id, b.title, b.description, b.dueOn ?? null, b.position]);
      return this.detail(tx, ctx, id);
    });
  }

  @Patch('programme-milestones/:id')
  @RequirePermissions('programmes.manage')
  async editMilestone(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: MilestoneUpdateDto) {
    return this.run(ctx, async (tx) => {
      const pid = await this.milestoneProgramme(tx, id);
      await this.owned(tx, ctx, pid);
      await tx.query(
        `update prog.milestone set title = coalesce($2, title), description = coalesce($3, description),
           due_on = case when $5 then $4::date else due_on end, position = coalesce($6, position) where id = $1`,
        [id, b.title ?? null, b.description ?? null, b.dueOn ?? null, b.dueOn !== undefined, b.position ?? null],
      );
      return this.detail(tx, ctx, pid);
    });
  }

  @Delete('programme-milestones/:id')
  @RequirePermissions('programmes.manage')
  async deleteMilestone(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const pid = await this.milestoneProgramme(tx, id);
      await this.owned(tx, ctx, pid);
      await tx.query('delete from prog.milestone where id = $1', [id]);
      return this.detail(tx, ctx, pid);
    });
  }

  private async milestoneProgramme(tx: Queryable, id: string) {
    const { rows } = await tx.query<{ programme_id: string }>('select programme_id from prog.milestone where id = $1', [id]);
    if (!rows.length) throw Errors.notFound('Milestone');
    return rows[0].programme_id;
  }

  @Put('programme-milestones/:id/progress/:participantId')
  @RequireOrg()
  @ApiOperation({ summary: 'Record a participant\'s progress on a milestone (owner or assigned partner).' })
  async progress(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('participantId', ParseUUIDPipe) participantId: string, @Body() b: ProgressDto) {
    return this.run(ctx, async (tx) => {
      const pid = await this.milestoneProgramme(tx, id);
      const { b: ben } = await this.mayWorkWith(tx, ctx, participantId);
      if (ben.programme_id !== pid) throw Errors.invalid('invalid_participant', 'That business is not on this programme.');
      await tx.query(
        `insert into prog.milestone_progress (milestone_id, beneficiary_id, status, note, updated_by, updated_by_org) values ($1, $2, $3, $4, $5, $6)
         on conflict (milestone_id, beneficiary_id) do update set status = excluded.status, note = excluded.note,
           updated_by = excluded.updated_by, updated_by_org = excluded.updated_by_org, updated_at = now()`,
        [id, participantId, b.status, b.note, ctx.userId, ctx.org!.id],
      );
      return this.participantDetail(tx, ctx, participantId);
    });
  }

  // ------------------------------------------------------------------ participant record
  @Get('programme-participants/:id')
  @RequireOrg()
  @ApiOperation({ summary: 'One participant\'s record: milestones, support delivered, reported figures, results and EDIF scores.' })
  async participant(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, (tx) => this.participantDetail(tx, ctx, id));
  }

  private async participantDetail(tx: Queryable, ctx: RequestContext, id: string) {
    const ben = await this.beneficiary(tx, id);
    const p = await load(tx, ben.programme_id);
    const [org, ms, del, ind, res, edif, asg] = await Promise.all([
      tx.query<{ name: string; is_demo: boolean }>(`select coalesce(trading_name, legal_name, 'Business') as name, is_demo from org.organisation where id = $1`, [ben.org_id]),
      tx.query(
        `select m.id, m.title, m.due_on as "dueOn", coalesce(mp.status, 'pending') as status, coalesce(mp.note, '') as note, mp.updated_at as "updatedAt",
                ${NAME('mp.updated_by_org')} as "updatedBy"
           from prog.milestone m left join prog.milestone_progress mp on mp.milestone_id = m.id and mp.beneficiary_id = $2
          where m.programme_id = $1 order by m.position, m.due_on nulls last`, [ben.programme_id, id]),
      tx.query(
        `select d.id, d.intervention_key as "interventionKey", i.name as "interventionName", d.delivered_on as "deliveredOn", d.hours, d.description,
                ${NAME('d.delivered_by_org')} as "deliveredBy", d.delivered_by_org = $2 as "yours"
           from prog.delivery d join edif.intervention i on i.key = d.intervention_key where d.beneficiary_id = $1 order by d.delivered_on desc`, [id, ctx.org!.id]),
      tx.query(
        `select r.id, r.indicator_key as "indicatorKey", r.period, r.value, r.evidence_quality as "evidenceQuality", r.document_id as "documentId", r.note,
                ${NAME('r.reported_by_org')} as "reportedBy", case when r.verified_by_org is null then null else edif.provider_name(r.verified_by_org) end as "verifiedBy", r.reported_at as "reportedAt"
           from prog.indicator_report r where r.beneficiary_id = $1 order by r.period, r.indicator_key`, [id]),
      tx.query(
        `select r.id, r.kind, r.amount, r.occurred_on as "occurredOn", r.description, r.counterparty, r.evidence_quality as "evidenceQuality",
                r.document_id as "documentId", ${NAME('r.recorded_by_org')} as "recordedBy", edif.provider_name(r.verified_by_org) as "verifiedBy",
                r.recorded_by_org = $2 as "yours"
           from prog.result r where r.beneficiary_id = $1 order by r.occurred_on desc`, [id, ctx.org!.id]),
      tx.query(`select assessment_id as "assessmentId", kind, round, overall_score as "overallScore", completed_at as "completedAt", framework_version as "frameworkVersion" from prog.beneficiary_edif($1)`, [id]),
      tx.query(`select a.id as "assignmentId", a.partner_org_id as id, edif.provider_name(a.partner_org_id) as name, a.role from prog.partner_assignment a where a.beneficiary_id = $1`, [id]),
    ]);
    const isOwner = p.org_id === ctx.org!.id;
    const isAssigned = asg.rows.some((a) => (a as { id: string }).id === ctx.org!.id);
    return {
      id,
      programme: { id: p.id, title: p.title, status: p.status, owner: { id: p.org_id, name: p.owner_name }, indicatorKeys: p.indicator_keys, interventionKeys: p.intervention_keys, edifRounds: p.edif_rounds, reportingFrequency: p.reporting_frequency },
      organisation: { id: ben.org_id, name: org.rows[0]?.name ?? 'Business', isDemo: org.rows[0]?.is_demo ?? false },
      status: ben.status,
      partners: asg.rows,
      milestones: ms.rows.map((m) => ({ ...m, dueOn: asDate((m as { dueOn: string | null }).dueOn) })),
      deliveries: del.rows.map((d) => ({ ...d, deliveredOn: asDate((d as { deliveredOn: string }).deliveredOn), hours: Number((d as { hours: string }).hours) })),
      indicators: ind.rows.map((r) => ({ ...r, value: Number((r as { value: string }).value) })),
      results: res.rows.map((r) => ({ ...r, occurredOn: asDate((r as { occurredOn: string }).occurredOn), amount: (r as { amount: string | null }).amount === null ? null : Number((r as { amount: string }).amount), label: SUPPORT_LABEL[(r as { kind: string }).kind] })),
      edif: edif.rows.map((e) => ({ ...e, overallScore: (e as { overallScore: string | null }).overallScore === null ? null : Number((e as { overallScore: string }).overallScore) })),
      can: {
        manage: isOwner && ctx.org!.permissions.has('programmes.manage') && p.status === 'active',
        record: p.status === 'active' && ((isOwner && ctx.org!.permissions.has('programmes.manage')) || (isAssigned && ctx.org!.permissions.has('interventions.record'))),
        report: p.status === 'active' && ((ben.org_id === ctx.org!.id && ctx.org!.permissions.has('growth.report')) || (isOwner && ctx.org!.permissions.has('programmes.manage')) || (isAssigned && ctx.org!.permissions.has('interventions.record'))),
        verify: p.status === 'active' && isOwner && ctx.org!.permissions.has('programmes.manage'),
      },
    };
  }

  @Post('programme-participants/:id/deliveries')
  @RequireOrg()
  @ApiOperation({ summary: 'Record support delivered to a participant (an output): owner or assigned partner.' })
  async addDelivery(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DeliveryDto) {
    return this.run(ctx, async (tx) => {
      const { b: ben } = await this.mayWorkWith(tx, ctx, id);
      const { rows: iv } = await tx.query('select 1 from edif.intervention where key = $1', [b.interventionKey]);
      if (!iv.length) throw Errors.invalid('unknown_option', 'Choose a type of support from the list.');
      await tx.query(
        `insert into prog.delivery (programme_id, beneficiary_id, intervention_key, delivered_on, hours, description, delivered_by_org, recorded_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ben.programme_id, id, b.interventionKey, b.deliveredOn, b.hours, b.description, ctx.org!.id, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'programme.support_recorded', entityType: 'programme', entityId: ben.programme_id, metadata: { beneficiaryId: id, interventionKey: b.interventionKey } });
      return this.participantDetail(tx, ctx, id);
    });
  }

  @Delete('programme-deliveries/:id')
  @RequireOrg()
  @ApiOperation({ summary: 'Remove a support record your organisation entered.' })
  async deleteDelivery(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ beneficiary_id: string; delivered_by_org: string; programme_id: string }>('select beneficiary_id, delivered_by_org, programme_id from prog.delivery where id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Support record');
      if (rows[0].delivered_by_org !== ctx.org!.id) throw Errors.forbidden('interventions.record');
      await this.mayWorkWith(tx, ctx, rows[0].beneficiary_id);
      await tx.query('delete from prog.delivery where id = $1', [id]);
      await this.audit.record(tx, ctx, { action: 'programme.support_removed', entityType: 'programme', entityId: rows[0].programme_id, metadata: { deliveryId: id } });
      return this.participantDetail(tx, ctx, rows[0].beneficiary_id);
    });
  }

  @Put('programme-participants/:id/indicators')
  @RequireOrg()
  @ApiOperation({ summary: 'Report an indicator value for a period. The business, owner or assigned partner may report; only the owner or EGA can mark it independently verified.' })
  async report(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: IndicatorDto) {
    return this.run(ctx, async (tx) => {
      const { b: ben } = await this.mayReport(tx, ctx, id);
      if (ben.programme_status !== 'active') throw Errors.conflict('programme_not_active', 'Figures can only be reported while the programme is running.');
      const p = await load(tx, ben.programme_id);
      if (!p.indicator_keys.includes(b.indicatorKey)) throw Errors.invalid('unknown_option', 'This programme does not report that indicator.');
      if (b.evidenceQuality === 'documented' && !b.documentId) throw Errors.invalid('evidence_required', 'Attach the supporting document, or choose self-reported.');
      await this.checkDocument(tx, b.documentId, id);
      await tx.query(
        `insert into prog.indicator_report (programme_id, beneficiary_id, indicator_key, period, value, evidence_quality, document_id, note, reported_by, reported_by_org)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (beneficiary_id, indicator_key, period) do update set value = excluded.value, evidence_quality = excluded.evidence_quality,
           document_id = excluded.document_id, note = excluded.note, reported_by = excluded.reported_by, reported_by_org = excluded.reported_by_org, reported_at = now()`,
        [ben.programme_id, id, b.indicatorKey, b.period, b.value, b.evidenceQuality, b.documentId ?? null, b.note, ctx.userId, ctx.org!.id],
      );
      await this.audit.record(tx, ctx, { action: 'programme.indicator_reported', entityType: 'programme', entityId: ben.programme_id, metadata: { beneficiaryId: id, indicatorKey: b.indicatorKey, period: b.period, evidenceQuality: b.evidenceQuality } });
      return this.participantDetail(tx, ctx, id);
    });
  }

  @Post('programme-indicator-reports/:id/verify')
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'The programme owner marks a reported figure as independently verified against a document.' })
  async verify(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: VerifyDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ beneficiary_id: string; programme_id: string; document_id: string | null }>('select beneficiary_id, programme_id, document_id from prog.indicator_report where id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Reported figure');
      await this.owned(tx, ctx, rows[0].programme_id);
      const doc = b.documentId ?? rows[0].document_id;
      if (!doc) throw Errors.invalid('evidence_required', 'Attach the supporting document to mark a figure as independently verified.');
      await this.checkDocument(tx, doc, rows[0].beneficiary_id);
      await tx.query(`update prog.indicator_report set evidence_quality = 'independently_verified', document_id = $2 where id = $1`, [id, doc]);
      await this.audit.record(tx, ctx, { action: 'programme.indicator_verified', entityType: 'programme', entityId: rows[0].programme_id, metadata: { reportId: id } });
      return this.participantDetail(tx, ctx, rows[0].beneficiary_id);
    });
  }

  @Post('programme-participants/:id/results')
  @RequireOrg()
  @ApiOperation({ summary: 'Record funding or a contract facilitated, or a certification obtained. Approved and paid-out funding are separate records.' })
  async addResult(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ResultDto) {
    return this.run(ctx, async (tx) => {
      const { b: ben } = await this.mayReport(tx, ctx, id);
      if (ben.programme_status !== 'active') throw Errors.conflict('programme_not_active', 'Results can only be recorded while the programme is running.');
      if (b.kind.startsWith('funding') && (b.amount === null || b.amount === undefined)) throw Errors.invalid('amount_required', 'Enter the amount.');
      if (b.evidenceQuality === 'documented' && !b.documentId) throw Errors.invalid('evidence_required', 'Attach the supporting document, or choose self-reported.');
      await this.checkDocument(tx, b.documentId, id);
      await tx.query(
        `insert into prog.result (programme_id, beneficiary_id, kind, amount, occurred_on, description, counterparty, evidence_quality, document_id, recorded_by, recorded_by_org)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [ben.programme_id, id, b.kind, b.amount ?? null, b.occurredOn, b.description, b.counterparty, b.evidenceQuality, b.documentId ?? null, ctx.userId, ctx.org!.id],
      );
      await this.audit.record(tx, ctx, { action: 'programme.result_recorded', entityType: 'programme', entityId: ben.programme_id, metadata: { beneficiaryId: id, kind: b.kind } });
      return this.participantDetail(tx, ctx, id);
    });
  }

  @Delete('programme-results/:id')
  @RequireOrg()
  async deleteResult(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ beneficiary_id: string; recorded_by_org: string; programme_id: string }>('select beneficiary_id, recorded_by_org, programme_id from prog.result where id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Result');
      if (rows[0].recorded_by_org !== ctx.org!.id) throw Errors.forbidden('programme result');
      await tx.query('delete from prog.result where id = $1', [id]);
      await this.audit.record(tx, ctx, { action: 'programme.result_removed', entityType: 'programme', entityId: rows[0].programme_id, metadata: { resultId: id } });
      return this.participantDetail(tx, ctx, rows[0].beneficiary_id);
    });
  }

  @Post('programmes/:id/edif-rounds')
  @HttpCode(200)
  @RequirePermissions('programmes.manage')
  @ApiOperation({ summary: 'Ask active participants to complete an EDIF round (baseline, progress, completion or follow-up). Sends a reminder; it does not score anyone.' })
  async requestRound(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: RoundDto) {
    return this.run(ctx, async (tx) => {
      const p = await this.owned(tx, ctx, id);
      if (p.status !== 'active') throw Errors.conflict('programme_not_active', 'The programme is not running.');
      const { rows } = await tx.query<{ org_id: string }>(`select org_id from prog.beneficiary where programme_id = $1 and status = 'active'`, [id]);
      const label = { baseline: 'baseline', progress: 'progress', completion: 'completion', follow_up: 'follow-up' }[b.round];
      for (const r of rows) {
        await tx.query('select notify.send($1, $2, $3, $4, $5, $6, $7)', [
          r.org_id, ['assessment.take'], 'programme.edif_round', `${p.title}: please complete your ${label} EDIF assessment`,
          `${p.owner_name} asks programme participants to complete the ${label} EDIF self-assessment. Your answers stay yours; the programme sees your scores, not your answers.`,
          `/app/w/${r.org_id}/assessment`, `prog:${id}:${b.round}:${r.org_id}`,
        ]);
      }
      await this.audit.record(tx, ctx, { action: 'programme.edif_round_requested', entityType: 'programme', entityId: id, metadata: { round: b.round, participants: rows.length } });
      return { notified: rows.length };
    });
  }

  // ------------------------------------------------------------------ impact
  @Get('programmes/:id/impact')
  @RequireOrg()
  @ApiOperation({ summary: 'Impact report (EGA-EDIF section 9): outputs, outcomes, EDIF change and results, with the evidence behind each figure. Owner and EGA only.' })
  async impact(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ImpactDto) {
    return this.run(ctx, async (tx) => {
      const p = await load(tx, id);
      if (!(p.org_id === ctx.org!.id && ctx.org!.permissions.has('programmes.read')) && ctx.org!.type !== 'ega') throw Errors.forbidden('programmes.read');
      return buildImpactReport(tx, summary(p, ctx), q as ImpactQuery);
    });
  }

  @Get('programmes/:id/impact.csv')
  @RequireOrg()
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'The impact report as CSV (opens in Excel).' })
  async impactCsv(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ImpactDto) {
    const report = await this.impact(ctx, id, q);
    return impactCsv(report);
  }

  // ------------------------------------------------------------------ section 8 reviews
  @Get('programmes/:id/reviews')
  @RequireOrg()
  @ApiOperation({ summary: 'Programme effectiveness reviews. Owners see completed reviews; EGA sees all.' })
  async reviews(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      await load(tx, id);
      const { rows } = await tx.query(
        `select r.id, r.status, r.overall_score as "overallScore", r.completed_at as "completedAt", r.created_at as "createdAt", edif.provider_name(r.reviewer_org) as reviewer
           from prog.review r where r.programme_id = $1 order by r.created_at desc`, [id]);
      return rows.map((r) => ({ ...r, overallScore: (r as { overallScore: string | null }).overallScore === null ? null : Number((r as { overallScore: string }).overallScore) }));
    });
  }

  @Post('programmes/:id/reviews')
  @RequirePermissions('programmes.review')
  @ApiOperation({ summary: 'EGA starts an effectiveness review of a programme against the ten section 8 dimensions.' })
  async startReview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const p = await load(tx, id);
      if (!['active', 'completed'].includes(p.status)) throw Errors.conflict('programme_not_started', 'Only running or completed programmes can be reviewed.');
      const { rows: open } = await tx.query<{ id: string }>(`select id from prog.review where programme_id = $1 and status = 'in_progress'`, [id]);
      if (open.length) return this.reviewDetail(tx, open[0].id);
      const { rows } = await tx.query<{ id: string }>('insert into prog.review (programme_id, reviewer_org, started_by) values ($1, $2, $3) returning id', [id, ctx.org!.id, ctx.userId]);
      await this.audit.record(tx, ctx, { action: 'programme.review_started', entityType: 'programme', entityId: id, metadata: { reviewId: rows[0].id } });
      return this.reviewDetail(tx, rows[0].id);
    });
  }

  @Get('programme-reviews/:id')
  @RequireOrg()
  async review(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, (tx) => this.reviewDetail(tx, id));
  }

  private async reviewDetail(tx: Queryable, id: string) {
    const { rows } = await tx.query<{ id: string; programme_id: string; status: string; summary: string; limitations: string; overall_score: string | null; completed_at: string | null; reviewer: string; title: string }>(
      `select r.*, edif.provider_name(r.reviewer_org) as reviewer, edif.provider_name(p.org_id) as owner, p.title
         from prog.review r join prog.programme p on p.id = r.programme_id where r.id = $1`, [id]);
    if (!rows.length) throw Errors.notFound('Review');
    const r = rows[0];
    const { rows: scores } = await tx.query(
      `select d.key, d.name, d.guidance, s.score, coalesce(s.design, '') as design, coalesce(s.implementation, '') as implementation,
              coalesce(s.experience, '') as experience, coalesce(s.outputs, '') as outputs, coalesce(s.outcomes, '') as outcomes
         from prog.review_dimension d left join prog.review_score s on s.dimension_key = d.key and s.review_id = $1 order by d.position`, [id]);
    return {
      id: r.id, programme: { id: r.programme_id, title: r.title }, status: r.status, summary: r.summary, limitations: r.limitations,
      overallScore: r.overall_score === null ? null : Number(r.overall_score), completedAt: r.completed_at, reviewer: r.reviewer,
      dimensions: scores,
    };
  }

  @Put('programme-reviews/:id/scores/:dimensionKey')
  @RequirePermissions('programmes.review')
  async scoreReview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('dimensionKey') key: string, @Body() b: ReviewScoreDto) {
    return this.run(ctx, async (tx) => {
      const r = await this.reviewDetail(tx, id);
      if (r.status !== 'in_progress') throw Errors.conflict('review_completed', 'This review is completed.');
      if (!r.dimensions.some((d) => (d as { key: string }).key === key)) throw Errors.notFound('Review dimension');
      await tx.query(
        `insert into prog.review_score (review_id, dimension_key, score, design, implementation, experience, outputs, outcomes) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (review_id, dimension_key) do update set score = excluded.score, design = excluded.design, implementation = excluded.implementation,
           experience = excluded.experience, outputs = excluded.outputs, outcomes = excluded.outcomes`,
        [id, key, b.score, b.design, b.implementation, b.experience, b.outputs, b.outcomes],
      );
      return this.reviewDetail(tx, id);
    });
  }

  @Post('programme-reviews/:id/complete')
  @HttpCode(200)
  @RequirePermissions('programmes.review')
  @ApiOperation({ summary: 'Complete a review once all ten dimensions are scored, with a summary and its limitations. The programme owner is notified.' })
  async completeReview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewCompleteDto) {
    return this.run(ctx, async (tx) => {
      const r = await this.reviewDetail(tx, id);
      if (r.status !== 'in_progress') throw Errors.conflict('review_completed', 'This review is completed.');
      const scored = r.dimensions.filter((d) => (d as { score: number | null }).score !== null);
      if (scored.length < r.dimensions.length) throw Errors.invalid('review_incomplete', `Score all ${r.dimensions.length} dimensions before completing the review.`);
      const overall = Math.round((scored.reduce((s, d) => s + Number((d as { score: number }).score), 0) / scored.length) * 100) / 100;
      await tx.query(`update prog.review set status = 'completed', summary = $2, limitations = $3, overall_score = $4, completed_at = now() where id = $1`, [id, b.summary, b.limitations, overall]);
      const p = await load(tx, r.programme.id);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        p.org_id, ['programmes.read'], 'programme.review_completed', `EGA completed a review of ${p.title}`,
        'EGA has completed an effectiveness review of your programme. Read the findings and their limitations.', `/app/w/${p.org_id}/programmes/${p.id}?tab=reviews`,
      ]);
      await this.audit.record(tx, ctx, { action: 'programme.review_completed', entityType: 'programme', entityId: p.id, metadata: { reviewId: id, overall } });
      return this.reviewDetail(tx, id);
    });
  }
}
