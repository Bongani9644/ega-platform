import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, Public, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { applicantFacts, checkEligibility } from './eligibility';
import { patchSchema } from '../common/patch-schema';

const KINDS = ['programme', 'procurement', 'funding', 'support'] as const;
const text = (max: number) => z.string().trim().max(max);

const QuestionSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: z.string().trim().min(3).max(300),
  help: text(300).default(''),
  required: z.boolean().default(true),
});

const OpportunityFields = z.object({
  kind: z.enum(KINDS),
  title: z.string().trim().min(5).max(160),
  summary: z.string().trim().min(10).max(400),
  description: text(8000).default(''),
  benefits: z.array(z.string().trim().min(2).max(300)).max(15).default([]),
  regionCodes: z.array(z.string().max(10)).max(20).default([]),
  industryCodes: z.array(z.string().max(40)).max(20).default([]),
  minYearsTrading: z.number().int().min(0).max(100).nullable().default(null),
  minEmployees: z.number().int().min(0).nullable().default(null),
  maxEmployees: z.number().int().min(0).nullable().default(null),
  otherCriteria: text(2000).default(''),
  requiredDocuments: z.array(z.string().max(40)).max(10).default([]),
  questions: z.array(QuestionSchema).max(15).default([]),
  shareTiers: z.array(z.enum(['platform', 'shared', 'confidential'])).min(1).default(['platform', 'shared']),
  places: z.number().int().positive().nullable().default(null),
  duration: text(120).default(''),
  costToApplicant: text(200).default(''),
  fundingNote: text(300).default(''),
  selectionProcess: text(3000).default(''),
  contactEmail: z.string().email().nullable().default(null),
  closesAt: z.string().datetime({ offset: true }),
});
class CreateDto extends createZodDto(OpportunityFields) {}
class UpdateDto extends createZodDto(patchSchema(OpportunityFields)) {}

const ListQuery = z.object({
  kind: z.enum(KINDS).optional(),
  q: z.string().trim().max(100).optional(),
  region: z.string().max(10).optional(),
  saved: z.enum(['true', 'false']).optional(),
});
class ListQueryDto extends createZodDto(ListQuery) {}

const COLUMN: Record<string, string> = {
  kind: 'kind', title: 'title', summary: 'summary', description: 'description', benefits: 'benefits', regionCodes: 'region_codes',
  industryCodes: 'industry_codes', minYearsTrading: 'min_years_trading', minEmployees: 'min_employees', maxEmployees: 'max_employees',
  otherCriteria: 'other_criteria', requiredDocuments: 'required_documents', questions: 'questions', shareTiers: 'share_tiers', places: 'places',
  duration: 'duration', costToApplicant: 'cost_to_applicant', fundingNote: 'funding_note', selectionProcess: 'selection_process',
  contactEmail: 'contact_email', closesAt: 'closes_at',
};

export interface OpportunityRow {
  id: string; org_id: string; kind: string; title: string; summary: string; description: string; benefits: string[];
  region_codes: string[]; industry_codes: string[]; min_years_trading: number | null; min_employees: number | null; max_employees: number | null;
  other_criteria: string; required_documents: string[]; questions: { key: string; label: string; help: string; required: boolean }[];
  share_tiers: string[]; places: number | null; duration: string; cost_to_applicant: string; funding_note: string; selection_process: string;
  contact_email: string | null; closes_at: string; status: string; published_at: string | null; created_at: string; updated_at: string;
  provider_name: string; provider_type: string; provider_verified: boolean; provider_demo: boolean;
}

const SELECT = `select o.*, coalesce(p.trading_name, p.legal_name) as provider_name, p.type as provider_type,
  p.verification_status = 'verified' as provider_verified, p.is_demo as provider_demo
  from opp.opportunity o join org.organisation p on p.id = o.org_id`;

export function toOpportunity(r: OpportunityRow) {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    summary: r.summary,
    description: r.description,
    benefits: r.benefits,
    criteria: {
      regionCodes: r.region_codes,
      industryCodes: r.industry_codes,
      minYearsTrading: r.min_years_trading,
      minEmployees: r.min_employees,
      maxEmployees: r.max_employees,
      other: r.other_criteria,
    },
    requiredDocuments: r.required_documents,
    questions: r.questions,
    shareTiers: r.share_tiers,
    places: r.places,
    duration: r.duration,
    costToApplicant: r.cost_to_applicant,
    fundingNote: r.funding_note,
    selectionProcess: r.selection_process,
    contactEmail: r.contact_email,
    closesAt: r.closes_at,
    status: r.status === 'published' && new Date(r.closes_at) <= new Date() ? 'closed' : r.status,
    publishedAt: r.published_at,
    updatedAt: r.updated_at,
    provider: { id: r.org_id, name: r.provider_name, type: r.provider_type, verified: r.provider_verified, isDemo: r.provider_demo },
  };
}

function listFilters(q: z.infer<typeof ListQuery>, params: unknown[]) {
  const where: string[] = [];
  if (q.kind) where.push(`o.kind = $${params.push(q.kind)}`);
  if (q.region) where.push(`(cardinality(o.region_codes) = 0 or $${params.push(q.region)} = any(o.region_codes))`);
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(`(o.title ilike $${params.push(like)} or o.summary ilike $${params.length} or p.legal_name ilike $${params.length} or coalesce(p.trading_name, '') ilike $${params.length})`);
  }
  return where;
}

async function validateReferences(tx: Queryable, b: Partial<z.infer<typeof OpportunityFields>>) {
  if (b.regionCodes?.length) {
    const { rows } = await tx.query<{ n: number }>(`select count(*)::int as n from config.region where code = any($1)`, [b.regionCodes]);
    if (rows[0].n !== new Set(b.regionCodes).size) throw Errors.invalid('invalid_region', 'Choose regions from the list.');
  }
  if (b.industryCodes?.length) {
    const { rows } = await tx.query<{ n: number }>(`select count(*)::int as n from config.industry where code = any($1)`, [b.industryCodes]);
    if (rows[0].n !== new Set(b.industryCodes).size) throw Errors.invalid('invalid_industry', 'Choose industries from the list.');
  }
  if (b.requiredDocuments?.length) {
    const { rows } = await tx.query<{ n: number }>(`select count(*)::int as n from config.document_category where key = any($1)`, [b.requiredDocuments]);
    if (rows[0].n !== new Set(b.requiredDocuments).size) throw Errors.invalid('invalid_document_type', 'Choose document types from the list.');
  }
  if (b.questions && new Set(b.questions.map((q) => q.key)).size !== b.questions.length) {
    throw Errors.invalid('duplicate_question', 'Each question needs its own key.');
  }
}

@ApiTags('Opportunities')
@Controller('v1')
export class OpportunitiesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ public (no sign-in)

  @Get('public/opportunities')
  @Public()
  @ApiOperation({ summary: 'Open opportunities, for the public website.' })
  async publicList(@Query() q: ListQueryDto) {
    const params: unknown[] = [];
    const where = ["o.status = 'published'", 'o.closes_at > now()', ...listFilters(q, params)];
    const { rows } = await this.db.query<OpportunityRow>(`${SELECT} where ${where.join(' and ')} order by o.closes_at limit 100`, params);
    return rows.map(toOpportunity);
  }

  @Get('public/opportunities/:id')
  @Public()
  @ApiOperation({ summary: 'One published opportunity, for the public website.' })
  async publicOne(@Param('id', ParseUUIDPipe) id: string) {
    const { rows } = await this.db.query<OpportunityRow>(`${SELECT} where o.id = $1 and o.status in ('published', 'closed')`, [id]);
    if (!rows.length) throw Errors.notFound('Opportunity');
    return toOpportunity(rows[0]);
  }

  // ------------------------------------------------------------------ signed in

  @Get('opportunities')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequireOrg()
  @ApiOperation({ summary: 'Open opportunities. For SMMEs, each shows how it matches your Passport, whether you saved it and your application.' })
  async list(@Ctx() ctx: RequestContext, @Query() q: ListQueryDto) {
    return withContext(this.db, ctx, async (tx) => {
      const params: unknown[] = [ctx.org!.id];
      const where = ["o.status = 'published'", 'o.closes_at > now()', ...listFilters(q, params)];
      if (q.saved === 'true') where.push('s.org_id is not null');
      const { rows } = await tx.query<OpportunityRow & { saved: boolean; application_id: string | null; application_status: string | null }>(
        `select o.*, coalesce(p.trading_name, p.legal_name) as provider_name, p.type as provider_type,
                p.verification_status = 'verified' as provider_verified, p.is_demo as provider_demo,
                s.org_id is not null as saved, a.id as application_id, a.status as application_status
           from opp.opportunity o join org.organisation p on p.id = o.org_id
           left join opp.saved s on s.opportunity_id = o.id and s.org_id = $1
           left join apply.application a on a.opportunity_id = o.id and a.org_id = $1
          where ${where.join(' and ')} order by o.closes_at limit 200`,
        params,
      );
      const facts = ctx.org!.type === 'smme' ? await applicantFacts(tx, ctx.org!.id) : null;
      return rows.map((r) => ({
        ...toOpportunity(r),
        saved: r.saved,
        application: r.application_id ? { id: r.application_id, status: r.application_status } : null,
        match: facts ? checkEligibility(r, facts) : null,
      }));
    });
  }

  @Get('opportunities/mine')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: "Your organisation's opportunities, including drafts, with application counts." })
  async mine(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<OpportunityRow & { applications: number; new_applications: number }>(
        `select o.*, coalesce(p.trading_name, p.legal_name) as provider_name, p.type as provider_type,
                p.verification_status = 'verified' as provider_verified, p.is_demo as provider_demo,
                (select count(*)::int from apply.application a where a.opportunity_id = o.id and a.status not in ('draft', 'withdrawn')) as applications,
                (select count(*)::int from apply.application a where a.opportunity_id = o.id and a.status = 'submitted') as new_applications
           from opp.opportunity o join org.organisation p on p.id = o.org_id
          where o.org_id = $1 order by o.updated_at desc`,
        [ctx.org!.id],
      );
      return rows.map((r) => ({ ...toOpportunity(r), applications: r.applications, newApplications: r.new_applications }));
    });
  }

  @Get('opportunities/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequireOrg()
  @ApiOperation({ summary: 'One opportunity, with your match and application if you are an SMME.' })
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<OpportunityRow>(`${SELECT} where o.id = $1`, [id]);
      if (!rows.length) throw Errors.notFound('Opportunity');
      const r = rows[0];
      const own = r.org_id === ctx.org!.id;
      let extra = {};
      if (ctx.org!.type === 'smme') {
        const { rows: a } = await tx.query<{ id: string; status: string }>('select id, status from apply.application where opportunity_id = $1 and org_id = $2', [id, ctx.org!.id]);
        const { rows: s } = await tx.query('select 1 from opp.saved where opportunity_id = $1 and org_id = $2', [id, ctx.org!.id]);
        extra = { match: checkEligibility(r, await applicantFacts(tx, ctx.org!.id)), application: a[0] ?? null, saved: s.length > 0 };
      }
      return { ...toOpportunity(r), own, ...extra };
    });
  }

  @Post('opportunities/:id/save')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequireOrg()
  @ApiOperation({ summary: 'Save an opportunity to come back to.' })
  async save(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    if (ctx.org!.type !== 'smme') throw Errors.invalid('not_applicable', 'Saving opportunities is for SMMEs.');
    await withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(`select 1 from opp.opportunity where id = $1 and status = 'published'`, [id]);
      if (!rows.length) throw Errors.notFound('Opportunity');
      await tx.query('insert into opp.saved (org_id, opportunity_id) values ($1, $2) on conflict do nothing', [ctx.org!.id, id]);
    });
  }

  @Delete('opportunities/:id/save')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequireOrg()
  async unsave(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await withContext(this.db, ctx, (tx) => tx.query('delete from opp.saved where org_id = $1 and opportunity_id = $2', [ctx.org!.id, id]));
  }

  // ------------------------------------------------------------------ providers

  @Post('opportunities')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('opportunities.publish')
  @ApiOperation({ summary: 'Create an opportunity as a draft.' })
  async create(@Ctx() ctx: RequestContext, @Body() body: CreateDto) {
    if (new Date(body.closesAt) <= new Date()) throw Errors.invalid('closing_date_passed', 'Choose a closing date in the future.');
    return withContext(this.db, ctx, async (tx) => {
      await validateReferences(tx, body);
      const keys = Object.keys(COLUMN) as (keyof typeof body)[];
      const cols = keys.map((k) => COLUMN[k]);
      const values = keys.map((k) => (k === 'questions' ? JSON.stringify(body[k]) : body[k]));
      const { rows } = await tx.query<{ id: string }>(
        `insert into opp.opportunity (org_id, created_by, ${cols.join(', ')}) values ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) returning id`,
        [ctx.org!.id, ctx.userId, ...values],
      );
      await this.audit.record(tx, ctx, { action: 'opportunity.created', entityType: 'opportunity', entityId: rows[0].id, metadata: { title: body.title } });
      const { rows: full } = await tx.query<OpportunityRow>(`${SELECT} where o.id = $1`, [rows[0].id]);
      return toOpportunity(full[0]);
    });
  }

  @Patch('opportunities/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('opportunities.publish')
  @ApiOperation({ summary: 'Edit an opportunity. Once people have applied, the questions, documents and sharing request are fixed.' })
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: cur } = await tx.query<{ status: string; applicants: number }>(
        `select status, (select count(*)::int from apply.application a where a.opportunity_id = o.id and a.status <> 'draft') as applicants
           from opp.opportunity o where o.id = $1 and o.org_id = $2`,
        [id, ctx.org!.id],
      );
      if (!cur.length) throw Errors.notFound('Opportunity');
      if (cur[0].status === 'cancelled' || cur[0].status === 'closed') throw Errors.conflict('not_editable', 'Closed or cancelled opportunities cannot be changed.');
      const locked = ['questions', 'requiredDocuments', 'shareTiers'].filter((k) => k in body);
      if (cur[0].applicants > 0 && locked.length) {
        throw Errors.conflict('locked_after_applications', 'People have already applied, so the questions, required documents and sharing request cannot change.');
      }
      if (body.closesAt && new Date(body.closesAt) <= new Date()) throw Errors.invalid('closing_date_passed', 'Choose a closing date in the future.');
      await validateReferences(tx, body);
      const entries = Object.entries(body).filter(([, v]) => v !== undefined);
      if (!entries.length) throw Errors.invalid('nothing_to_change', 'Send at least one field to change.');
      const sets = entries.map(([k], i) => `${COLUMN[k]} = $${i + 2}`).join(', ');
      await tx.query(`update opp.opportunity set ${sets} where id = $1`, [id, ...entries.map(([k, v]) => (k === 'questions' ? JSON.stringify(v) : v))]);
      await this.audit.record(tx, ctx, { action: 'opportunity.updated', entityType: 'opportunity', entityId: id, metadata: { fields: entries.map(([k]) => k) } });
      const { rows } = await tx.query<OpportunityRow>(`${SELECT} where o.id = $1`, [id]);
      return toOpportunity(rows[0]);
    });
  }

  @Post('opportunities/:id/publish')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('opportunities.publish')
  @ApiOperation({ summary: 'Publish. Only organisations verified by EGA can publish.' })
  async publish(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.setStatus(ctx, id, 'published', ['draft']);
  }

  @Post('opportunities/:id/close')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('opportunities.publish')
  @ApiOperation({ summary: 'Stop taking applications now. Submitted applications stay for review.' })
  async close(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.setStatus(ctx, id, 'closed', ['published']);
  }

  @Post('opportunities/:id/cancel')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('opportunities.publish')
  @ApiOperation({ summary: 'Cancel. Applicants are told, and their sharing for this opportunity ends.' })
  async cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.setStatus(ctx, id, 'cancelled', ['draft', 'published', 'closed']);
  }

  private async setStatus(ctx: RequestContext, id: string, to: string, from: string[]) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: cur } = await tx.query<{ status: string; title: string }>('select status, title from opp.opportunity where id = $1 and org_id = $2', [id, ctx.org!.id]);
      if (!cur.length) throw Errors.notFound('Opportunity');
      if (!from.includes(cur[0].status)) throw Errors.conflict('invalid_status', `This opportunity is ${cur[0].status}.`);
      try {
        await tx.query('update opp.opportunity set status = $2 where id = $1', [id, to]);
      } catch (err) {
        const m = (err as Error).message ?? '';
        if (m.includes('provider_not_verified')) throw Errors.conflict('provider_not_verified', 'Your organisation must be verified by EGA before it can publish opportunities.');
        if (m.includes('closing_date_passed')) throw Errors.invalid('closing_date_passed', 'The closing date has passed. Choose a new one first.');
        throw err;
      }
      if (to === 'cancelled') {
        // Applicants are told; their sharing for this opportunity ends now.
        const { rows: apps } = await tx.query<{ id: string; org_id: string; consent_grant_id: string | null }>(
          `select id, org_id, consent_grant_id from apply.application where opportunity_id = $1 and status not in ('withdrawn', 'unsuccessful', 'successful')`,
          [id],
        );
        for (const a of apps) {
          if (a.consent_grant_id) await tx.query('select consent.end_grant($1, null)', [a.consent_grant_id]);
          await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
            a.org_id, ['applications.prepare'], 'opportunity.cancelled', `“${cur[0].title}” has been cancelled`,
            'The provider cancelled this opportunity. Their access to the information you shared for it has ended.', `/app/w/${a.org_id}/applications/${a.id}`,
          ]);
        }
      }
      await this.audit.record(tx, ctx, { action: `opportunity.${to}`, entityType: 'opportunity', entityId: id });
      const { rows } = await tx.query<OpportunityRow>(`${SELECT} where o.id = $1`, [id]);
      return toOpportunity(rows[0]);
    });
  }
}
