import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { loadFramework } from './framework.controller';
import { bandLevel, overallScore, scoreDimension, type Answer, type EvidenceQuality } from './scoring';
import { patchSchema } from '../common/patch-schema';

const Start = z.object({
  kind: z.enum(['self', 'independent']),
  round: z.enum(['baseline', 'progress', 'completion', 'follow_up']).default('baseline'),
  consent: z.boolean().optional(),
});
class StartDto extends createZodDto(Start) {}

const Answer_ = z.object({
  level: z.number().int().min(1).max(5),
  note: z.string().trim().max(2000).default(''),
  documentIds: z.array(z.string().uuid()).max(10).default([]),
  evidenceQuality: z.enum(['self_reported', 'documented', 'independently_verified', 'estimated']).optional(),
});
class AnswerDto extends createZodDto(Answer_) {}

const Assign = z.object({ assessorOrganisationId: z.string().uuid() });
class AssignDto extends createZodDto(Assign) {}

const Complete = z.object({
  adjustments: z
    .array(z.object({ dimensionId: z.string().uuid(), score: z.number().min(1).max(5), rationale: z.string().trim().min(10).max(2000) }))
    .max(20)
    .default([]),
});
class CompleteDto extends createZodDto(Complete) {}

const Correction = z.object({ dimensionId: z.string().uuid().nullable().default(null), message: z.string().trim().min(10).max(4000) });
class CorrectionDto extends createZodDto(Correction) {}

const Resolve = z
  .object({
    outcome: z.enum(['corrected', 'declined']),
    response: z.string().trim().min(10).max(4000),
    newScore: z.number().min(1).max(5).optional(),
  });
class ResolveDto extends createZodDto(Resolve) {}

const ListQuery = z.object({ scope: z.enum(['mine', 'assigned', 'queue', 'all']).default('mine') });
class ListQueryDto extends createZodDto(ListQuery) {}

const PlanItem = z.object({
  dimensionId: z.string().uuid().nullable().optional(),
  gap: z.string().trim().min(3).max(1000),
  interventionKey: z.string().max(60).nullable().optional(),
  action: z.string().trim().min(3).max(1000),
  providerOrganisationId: z.string().uuid().nullable().optional(),
  opportunityId: z.string().uuid().nullable().optional(),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  responsible: z.string().trim().max(200).default(''),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  expectedOutcome: z.string().trim().max(1000).default(''),
  progressIndicator: z.string().trim().max(500).default(''),
});
class PlanItemDto extends createZodDto(PlanItem) {}
const PlanItemUpdate = patchSchema(PlanItem).extend({
  status: z.enum(['proposed', 'not_started', 'in_progress', 'done', 'dropped']).optional(),
  progressNote: z.string().trim().max(2000).optional(),
  outcomeEvidence: z.enum(['self_reported', 'documented', 'independently_verified', 'estimated']).nullable().optional(),
});
class PlanItemUpdateDto extends createZodDto(PlanItemUpdate) {}

interface AssessmentRow {
  id: string; org_id: string; framework_id: string; kind: 'self' | 'independent'; round: string; status: string; assessor_org_id: string | null;
  consent_at: string | null; overall_score: string | null; completed_at: string | null; created_at: string; updated_at: string;
  org_name: string; assessor_name: string | null; version: string; org_demo: boolean;
}

const SELECT = `select a.*, coalesce(o.trading_name, o.legal_name, 'Business') as org_name, coalesce(o.is_demo, false) as org_demo,
  edif.provider_name(a.assessor_org_id) as assessor_name, f.version
  from edif.assessment a left join org.organisation o on o.id = a.org_id join edif.framework f on f.id = a.framework_id`;

function summary(r: AssessmentRow) {
  return {
    id: r.id,
    kind: r.kind,
    round: r.round,
    status: r.status,
    frameworkId: r.framework_id,
    frameworkVersion: r.version,
    organisation: { id: r.org_id, name: r.org_name, isDemo: r.org_demo },
    assessor: r.assessor_org_id ? { id: r.assessor_org_id, name: r.assessor_name } : null,
    overallScore: r.overall_score === null ? null : Number(r.overall_score),
    band: r.overall_score === null ? null : bandLevel(Number(r.overall_score)),
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

async function load(tx: Queryable, id: string) {
  const { rows } = await tx.query<AssessmentRow>(`${SELECT} where a.id = $1`, [id]);
  if (!rows.length) throw Errors.notFound('Assessment');
  return rows[0];
}

async function answers(tx: Queryable, id: string): Promise<Answer[]> {
  const { rows } = await tx.query<{ indicator_id: string; dimension_id: string; level: number; evidence_quality: EvidenceQuality; evidence_from_level: number | null }>(
    `select r.indicator_id, i.dimension_id, r.level, r.evidence_quality, i.evidence_from_level
       from edif.response r join edif.indicator i on i.id = r.indicator_id where r.assessment_id = $1`,
    [id],
  );
  return rows.map((r) => ({ indicatorId: r.indicator_id, dimensionId: r.dimension_id, level: r.level, evidenceQuality: r.evidence_quality, evidenceFromLevel: r.evidence_from_level }));
}

async function recomputeOverall(tx: Queryable, id: string) {
  const { rows } = await tx.query<{ score: string; weight: string }>(
    'select s.score, d.weight from edif.dimension_score s join edif.dimension d on d.id = s.dimension_id where s.assessment_id = $1',
    [id],
  );
  const overall = overallScore(rows.map((r) => ({ score: Number(r.score), weight: Number(r.weight) })));
  await tx.query('update edif.assessment set overall_score = $2 where id = $1', [id, overall]);
  return overall;
}

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('invalid_transition') || m.includes('only_ega_assigns')) throw Errors.conflict('invalid_transition', 'That change is not possible at this stage.');
  throw err;
}

@ApiTags('EDIF assessments and development plans')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/edif')
export class EdifAssessmentsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Get('current')
  @RequireOrg()
  @ApiOperation({ summary: 'The framework version new assessments use, or null while none is published.' })
  async current(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(`select id from edif.framework where status = 'published' order by published_at desc limit 1`);
      return rows.length ? loadFramework(tx, rows[0].id) : null;
    });
  }

  @Get('assessments')
  @RequireOrg()
  @ApiOperation({ summary: 'mine: your organisation\'s; assigned: assessments your organisation carries out; queue (EGA): waiting to be assigned; all (EGA).' })
  async list(@Ctx() ctx: RequestContext, @Query() q: ListQueryDto) {
    return withContext(this.db, ctx, async (tx) => {
      const where = {
        mine: 'a.org_id = $1',
        assigned: `a.assessor_org_id = $1 and a.status in ('assigned', 'completed')`,
        queue: `a.status = 'requested'`,
        all: 'true',
      }[q.scope];
      if ((q.scope === 'queue' || q.scope === 'all') && ctx.org!.type !== 'ega') throw Errors.forbidden('edif.assign');
      const { rows } = await tx.query<AssessmentRow>(`${SELECT} where ${where} order by a.created_at desc limit 200`, q.scope === 'mine' || q.scope === 'assigned' ? [ctx.org!.id] : []);
      return rows.map(summary);
    });
  }

  @Post('assessments')
  @RequirePermissions('assessment.take')
  @ApiOperation({ summary: 'Start a self-assessment, or ask EGA for an independent assessment (needs your agreement to share your Passport with the assessor).' })
  async start(@Ctx() ctx: RequestContext, @Body() b: StartDto) {
    if (b.kind === 'independent' && b.consent !== true) {
      throw Errors.invalid('consent_required', 'An independent assessor needs to see your full Business Passport. Agree to this to send the request.');
    }
    return withContext(this.db, ctx, async (tx) => {
      const { rows: fw } = await tx.query<{ id: string }>(`select id from edif.framework where status = 'published' order by published_at desc limit 1`);
      if (!fw.length) throw Errors.conflict('no_framework', 'EGA has not published the assessment yet.');
      const { rows: open } = await tx.query<{ id: string }>(
        `select id from edif.assessment where org_id = $1 and kind = $2 and status in ('in_progress', 'requested', 'assigned') limit 1`,
        [ctx.org!.id, b.kind],
      );
      if (open.length) return summary(await load(tx, open[0].id));
      const { rows } = await tx.query<{ id: string }>(
        `insert into edif.assessment (org_id, framework_id, kind, round, status, consent_at, requested_by)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [ctx.org!.id, fw[0].id, b.kind, b.round, b.kind === 'self' ? 'in_progress' : 'requested', b.kind === 'independent' ? new Date() : null, ctx.userId],
      );
      if (b.kind === 'independent') {
        const { rows: egaOrg } = await tx.query<{ id: string }>(`select id from edif.ega_org()`);
        if (egaOrg.length) {
          await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
            egaOrg[0].id, ['edif.assign'], 'edif.assessment_requested', 'An independent EDIF assessment was requested',
            'A business asked for an independent assessment. Assign it to EGA or a partner assessor.', `/app/w/${egaOrg[0].id}/assessments`,
          ]);
        }
      }
      await this.audit.record(tx, ctx, { action: `edif.${b.kind}_assessment_started`, entityType: 'edif_assessment', entityId: rows[0].id });
      return summary(await load(tx, rows[0].id));
    });
  }

  @Get('assessments/:id')
  @RequireOrg()
  @ApiOperation({ summary: 'An assessment with its framework, answers and scores. Organisations the business shares with see the scores only.' })
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, (tx) => this.detail(tx, ctx, id));
  }

  private async detail(tx: Queryable, ctx: RequestContext, id: string) {
    {
      const a = await load(tx, id);
      const full = a.org_id === ctx.org!.id || a.assessor_org_id === ctx.org!.id || ctx.org!.type === 'ega';
      const framework = await loadFramework(tx, a.framework_id);
      const { rows: scores } = await tx.query(
        `select dimension_id as "dimensionId", score::float, calculated::float, confidence, rationale from edif.dimension_score where assessment_id = $1`,
        [id],
      );
      const base = { ...summary(a), framework, scores, viewer: a.org_id === ctx.org!.id ? 'business' : a.assessor_org_id === ctx.org!.id ? 'assessor' : ctx.org!.type === 'ega' ? 'ega' : 'shared' };
      if (!full) return { ...base, framework: { ...framework, dimensions: framework.dimensions.map((d) => ({ ...d, indicators: [] })) } };
      const { rows: responses } = await tx.query(
        `select indicator_id as "indicatorId", level, note, document_ids as "documentIds", evidence_quality as "evidenceQuality", updated_at as "updatedAt"
           from edif.response where assessment_id = $1`,
        [id],
      );
      const { rows: corrections } = await tx.query(
        `select id, dimension_id as "dimensionId", message, status, response, raised_at as "raisedAt", resolved_at as "resolvedAt"
           from edif.correction_request where assessment_id = $1 order by raised_at`,
        [id],
      );
      const { rows: changes } = await tx.query(
        `select dimension_id as "dimensionId", old_score::float as "oldScore", new_score::float as "newScore", reason, changed_at as "changedAt"
           from edif.score_change where assessment_id = $1 order by changed_at`,
        [id],
      );
      // An independent assessor sees the business's own latest completed self-assessment for reference.
      let reference = null;
      if (a.kind === 'independent' && a.assessor_org_id === ctx.org!.id) {
        const { rows } = await tx.query<{ id: string }>(
          `select id from edif.assessment where org_id = $1 and kind = 'self' and status = 'completed' order by completed_at desc limit 1`,
          [a.org_id],
        );
        if (rows.length) {
          const { rows: ref } = await tx.query(`select dimension_id as "dimensionId", score::float from edif.dimension_score where assessment_id = $1`, [rows[0].id]);
          reference = { assessmentId: rows[0].id, scores: ref };
        }
      }
      const { rows: plan } = await tx.query<{ id: string }>('select id from edif.plan where assessment_id = $1 limit 1', [id]);
      return { ...base, responses, corrections, scoreChanges: changes, selfAssessmentReference: reference, planId: plan[0]?.id ?? null };
    }
  }

  @Put('assessments/:id/responses/:indicatorId')
  @RequireOrg()
  @ApiOperation({ summary: 'Answer one question: the business in its self-assessment, the assessor in an independent one.' })
  async answer(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('indicatorId', ParseUUIDPipe) indicatorId: string, @Body() b: AnswerDto) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      const asBusiness = a.kind === 'self' && a.org_id === ctx.org!.id;
      const asAssessor = a.kind === 'independent' && a.assessor_org_id === ctx.org!.id;
      if (!asBusiness && !asAssessor) throw Errors.forbidden(a.kind === 'self' ? 'assessment.take' : 'edif.assess');
      if (!ctx.org!.permissions.has(asBusiness ? 'assessment.take' : 'edif.assess')) throw Errors.forbidden(asBusiness ? 'assessment.take' : 'edif.assess');
      const { rows: ind } = await tx.query('select 1 from edif.indicator i join edif.dimension d on d.id = i.dimension_id where i.id = $1 and d.framework_id = $2', [indicatorId, a.framework_id]);
      if (!ind.length) throw Errors.notFound('Question');
      if (b.documentIds.length) {
        const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from doc.document where id = any($1) and org_id = $2 and deleted_at is null', [b.documentIds, a.org_id]);
        if (rows[0].n !== new Set(b.documentIds).size) throw Errors.invalid('invalid_document', "Evidence must be the business's own documents.");
      }
      // Businesses cannot rate their own evidence as verified; assessors decide what they verified.
      const quality: EvidenceQuality = asAssessor ? (b.evidenceQuality ?? (b.documentIds.length ? 'independently_verified' : 'self_reported')) : b.documentIds.length ? 'documented' : 'self_reported';
      const { rows } = await tx.query(
        `insert into edif.response (assessment_id, indicator_id, level, note, document_ids, evidence_quality, answered_by, answered_by_org)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (assessment_id, indicator_id) do update set level = excluded.level, note = excluded.note, document_ids = excluded.document_ids,
           evidence_quality = excluded.evidence_quality, answered_by = excluded.answered_by, updated_at = now()
         returning level`,
        [id, indicatorId, b.level, b.note, b.documentIds, quality, ctx.userId, ctx.org!.id],
      ).catch(() => {
        throw Errors.conflict('not_editable', 'This assessment can no longer be changed.');
      });
      return { indicatorId, level: rows[0].level, evidenceQuality: quality };
    });
  }

  @Post('assessments/:id/assign')
  @HttpCode(200)
  @RequirePermissions('edif.assign')
  @ApiOperation({ summary: 'EGA assigns an independent assessment to itself or a verified development partner.' })
  async assign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: AssignDto) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      if (a.kind !== 'independent' || a.status !== 'requested') throw Errors.conflict('invalid_transition', 'Only requested independent assessments can be assigned.');
      const { rows: org } = await tx.query<{ type: string; verification_status: string; name: string }>(
        'select type, verification_status, coalesce(trading_name, legal_name) as name from org.organisation where id = $1',
        [b.assessorOrganisationId],
      );
      if (!org.length || !(org[0].type === 'ega' || (org[0].type === 'partner' && org[0].verification_status === 'verified'))) {
        throw Errors.invalid('invalid_assessor', 'Assign EGA or a development partner verified by EGA.');
      }
      try {
        await tx.query(`update edif.assessment set assessor_org_id = $2, status = 'assigned' where id = $1`, [id, b.assessorOrganisationId]);
      } catch (err) {
        mapRule(err);
      }
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        b.assessorOrganisationId, ['edif.assess'], 'edif.assessment_assigned', `Independent EDIF assessment: ${a.org_name}`,
        `EGA assigned you an independent assessment of ${a.org_name}.`, `/app/w/${b.assessorOrganisationId}/assessments/${id}`,
      ]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        a.org_id, ['assessment.take'], 'edif.assessment_assigned', 'Your independent assessment has an assessor',
        `${org[0].name} will carry out your independent EDIF assessment and may contact you for evidence.`, `/app/w/${a.org_id}/assessment/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'edif.assessment_assigned', entityType: 'edif_assessment', entityId: id, metadata: { assessor: b.assessorOrganisationId } });
      await this.audit.record(tx, ctx, { action: 'edif.assessment_assigned', entityType: 'edif_assessment', entityId: id, orgId: a.org_id, metadata: { assessor: org[0].name } });
      return summary(await load(tx, id));
    });
  }

  @Get('assessors')
  @RequirePermissions('edif.assign')
  @ApiOperation({ summary: 'Organisations that can carry out independent assessments: EGA and verified partners.' })
  async assessors(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select id, coalesce(trading_name, legal_name) as name, type, is_demo as "isDemo" from org.organisation
          where type = 'ega' or (type = 'partner' and verification_status = 'verified') order by type = 'ega' desc, 2`,
      );
      return rows;
    });
  }

  @Post('assessments/:id/complete')
  @HttpCode(200)
  @RequireOrg()
  @ApiOperation({ summary: 'Finish: scores every dimension. Independent assessors may adjust a calculated score with a written rationale.' })
  async complete(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: CompleteDto) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      const asBusiness = a.kind === 'self' && a.org_id === ctx.org!.id && ctx.org!.permissions.has('assessment.take');
      const asAssessor = a.kind === 'independent' && a.assessor_org_id === ctx.org!.id && ctx.org!.permissions.has('edif.assess');
      if (!asBusiness && !asAssessor) throw Errors.forbidden(a.kind === 'self' ? 'assessment.take' : 'edif.assess');
      if (asBusiness && b.adjustments.length) throw Errors.invalid('no_adjustments', 'Self-assessments use the calculated scores.');
      const fw = await loadFramework(tx, a.framework_id);
      const given = await answers(tx, id);
      const missing = fw.dimensions.flatMap((d) => d.indicators.filter((i) => !given.some((g) => g.indicatorId === i.id)).map((i) => `${d.name}: ${i.code}`));
      if (missing.length) throw Errors.invalid('incomplete', `Answer every question first. Still open: ${missing.slice(0, 6).join('; ')}${missing.length > 6 ? ` and ${missing.length - 6} more` : ''}.`, { missing });
      const results = [];
      for (const d of fw.dimensions) {
        const r = scoreDimension(d.id, given);
        const adj = b.adjustments.find((x) => x.dimensionId === d.id);
        const score = adj ? Math.round(adj.score * 100) / 100 : r.calculated;
        await tx.query(
          `insert into edif.dimension_score (assessment_id, dimension_id, score, calculated, confidence, rationale, scored_by) values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (assessment_id, dimension_id) do update set score = excluded.score, calculated = excluded.calculated, confidence = excluded.confidence,
             rationale = excluded.rationale, scored_by = excluded.scored_by`,
          [id, d.id, score, r.calculated, r.confidence, adj?.rationale ?? '', ctx.userId],
        );
        results.push({ score, weight: d.weight });
      }
      const overall = overallScore(results);
      try {
        await tx.query(`update edif.assessment set status = 'completed', overall_score = $2, completed_at = now(), completed_by = $3 where id = $1`, [id, overall, ctx.userId]);
      } catch (err) {
        mapRule(err);
      }
      if (asAssessor) {
        await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
          a.org_id, ['assessment.take'], 'edif.assessment_completed', 'Your independent EDIF assessment is complete',
          'Your results and the assessor\'s reasoning are ready. If anything is factually wrong, you can ask for a correction.', `/app/w/${a.org_id}/assessment/${id}`,
        ]);
      }
      await this.audit.record(tx, ctx, { action: 'edif.assessment_completed', entityType: 'edif_assessment', entityId: id, metadata: { overall, adjusted: b.adjustments.length } });
      if (asAssessor) await this.audit.record(tx, ctx, { action: 'edif.assessment_completed', entityType: 'edif_assessment', entityId: id, orgId: a.org_id, metadata: { overall } });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('assessments/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('assessment.take')
  async cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      if (a.org_id !== ctx.org!.id) throw Errors.notFound('Assessment');
      try {
        await tx.query(`update edif.assessment set status = 'cancelled' where id = $1`, [id]);
      } catch (err) {
        mapRule(err);
      }
      await this.audit.record(tx, ctx, { action: 'edif.assessment_cancelled', entityType: 'edif_assessment', entityId: id });
      return summary(await load(tx, id));
    });
  }

  @Post('assessments/:id/corrections')
  @RequirePermissions('assessment.take')
  @ApiOperation({ summary: 'Ask the assessor to correct a factual inaccuracy in a completed independent assessment.' })
  async raiseCorrection(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: CorrectionDto) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      if (a.org_id !== ctx.org!.id) throw Errors.notFound('Assessment');
      if (a.kind !== 'independent' || a.status !== 'completed') throw Errors.conflict('not_applicable', 'Corrections can be asked for on completed independent assessments.');
      const { rows } = await tx.query<{ id: string }>(
        'insert into edif.correction_request (assessment_id, dimension_id, message, raised_by) values ($1, $2, $3, $4) returning id',
        [id, b.dimensionId, b.message, ctx.userId],
      );
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        a.assessor_org_id, ['edif.assess'], 'edif.correction_requested', `Correction requested: ${a.org_name}`,
        `${a.org_name} asked for a factual correction to their EDIF assessment.`, `/app/w/${a.assessor_org_id}/assessments/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'edif.correction_requested', entityType: 'edif_assessment', entityId: id });
      return { id: rows[0].id, status: 'open' };
    });
  }

  @Post('corrections/:id/resolve')
  @HttpCode(200)
  @RequirePermissions('edif.assess')
  @ApiOperation({ summary: 'The assessor corrects (optionally changing the dimension score) or declines, with a written response.' })
  async resolveCorrection(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ResolveDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: c } = await tx.query<{ assessment_id: string; dimension_id: string | null; status: string }>(
        'select assessment_id, dimension_id, status from edif.correction_request where id = $1',
        [id],
      );
      if (!c.length) throw Errors.notFound('Correction request');
      if (c[0].status !== 'open') throw Errors.conflict('already_resolved', 'This request has already been answered.');
      const a = await load(tx, c[0].assessment_id);
      if (a.assessor_org_id !== ctx.org!.id) throw Errors.notFound('Correction request');
      if (b.newScore !== undefined) {
        if (b.outcome !== 'corrected' || !c[0].dimension_id) throw Errors.invalid('score_needs_dimension', 'A score can change only when correcting a request about one dimension.');
        const { rows: old } = await tx.query<{ score: string }>('select score from edif.dimension_score where assessment_id = $1 and dimension_id = $2', [a.id, c[0].dimension_id]);
        await tx.query('update edif.dimension_score set score = $3, rationale = $4 where assessment_id = $1 and dimension_id = $2', [a.id, c[0].dimension_id, b.newScore, b.response]);
        await tx.query(
          'insert into edif.score_change (assessment_id, dimension_id, old_score, new_score, reason, correction_id, changed_by) values ($1, $2, $3, $4, $5, $6, $7)',
          [a.id, c[0].dimension_id, old[0].score, b.newScore, b.response, id, ctx.userId],
        );
        await recomputeOverall(tx, a.id);
      }
      await tx.query('update edif.correction_request set status = $2, response = $3, resolved_by = $4, resolved_at = now() where id = $1', [id, b.outcome, b.response, ctx.userId]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        a.org_id, ['assessment.take'], 'edif.correction_resolved', b.outcome === 'corrected' ? 'Your correction was made' : 'Your correction request was answered',
        `The assessor said: “${b.response}”`, `/app/w/${a.org_id}/assessment/${a.id}`,
      ]);
      await this.audit.record(tx, ctx, { action: `edif.correction_${b.outcome}`, entityType: 'edif_assessment', entityId: a.id, orgId: a.org_id, metadata: { response: b.response, newScore: b.newScore ?? null } });
      return { id, status: b.outcome };
    });
  }

  // ------------------------------------------------------------------ development plans

  @Post('assessments/:id/plan')
  @RequireOrg()
  @ApiOperation({ summary: 'Create the development plan for a completed assessment, with suggested actions for every dimension below the gap threshold.' })
  async createPlan(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const a = await load(tx, id);
      const allowed = (a.org_id === ctx.org!.id && ctx.org!.permissions.has('assessment.take')) || (a.assessor_org_id === ctx.org!.id && ctx.org!.permissions.has('edif.assess'));
      if (!allowed) throw Errors.forbidden('assessment.take');
      if (a.status !== 'completed') throw Errors.conflict('not_completed', 'Finish the assessment first.');
      const { rows: existing } = await tx.query<{ id: string }>('select id from edif.plan where assessment_id = $1', [id]);
      if (existing.length) return this.planDetail(tx, existing[0].id);
      const fw = await loadFramework(tx, a.framework_id);
      const { rows: scores } = await tx.query<{ dimension_id: string; score: string }>('select dimension_id, score from edif.dimension_score where assessment_id = $1', [id]);
      const { rows: low } = await tx.query<{ dimension_id: string; suggested_intervention: string | null; level: number }>(
        `select i.dimension_id, i.suggested_intervention, r.level from edif.response r join edif.indicator i on i.id = r.indicator_id
          where r.assessment_id = $1 and r.level < 3`,
        [id],
      );
      const { rows: library } = await tx.query<{ key: string; name: string; dimension_keys: string[] }>('select key, name, dimension_keys from edif.intervention where is_active order by position');
      const { rows: plan } = await tx.query<{ id: string }>(
        `insert into edif.plan (org_id, assessment_id, title, created_by) values ($1, $2, $3, $4) returning id`,
        [a.org_id, id, `Development plan (${a.round.replace('_', ' ')})`, ctx.userId],
      );
      const gaps = fw.dimensions
        .map((d) => ({ d, score: Number(scores.find((s) => s.dimension_id === d.id)?.score) }))
        .filter((x) => x.score < Number((fw as Record<string, unknown>).gapThreshold))
        .sort((x, y) => x.score - y.score);
      const levels = fw.levels as { level: number; name: string }[];
      let pos = 0;
      for (const [i, { d, score }] of gaps.entries()) {
        // Interventions named by low-scoring questions first, then the library's usual ones for the dimension.
        const named = low.filter((l) => l.dimension_id === d.id && l.suggested_intervention).map((l) => l.suggested_intervention!);
        const usual = library.filter((l) => l.dimension_keys.includes(d.key)).map((l) => l.key);
        const keys = [...new Set([...named, ...usual])].slice(0, 2);
        for (const key of keys.length ? keys : [null]) {
          const item = library.find((l) => l.key === key);
          await tx.query(
            `insert into edif.plan_item (plan_id, dimension_id, gap, intervention_key, action, priority, position, created_by)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [plan[0].id, d.id, `${d.name} scored ${score.toFixed(2)} (${levels.find((l) => l.level === Math.floor(score))?.name ?? ''})`, key,
             item ? item.name : `Address ${d.name.toLowerCase()}`, i < 3 ? 'high' : 'medium', pos++, ctx.userId],
          );
        }
      }
      await this.audit.record(tx, ctx, { action: 'edif.plan_created', entityType: 'edif_plan', entityId: plan[0].id, orgId: a.org_id });
      return this.planDetail(tx, plan[0].id);
    });
  }

  private async planDetail(tx: Queryable, id: string) {
    const { rows: p } = await tx.query<Record<string, unknown>>(
      `select p.id, p.org_id as "organisationId", p.assessment_id as "assessmentId", p.title, p.status, p.created_at as "createdAt", p.updated_at as "updatedAt"
         from edif.plan p where p.id = $1`,
      [id],
    );
    if (!p.length) throw Errors.notFound('Development plan');
    const { rows: items } = await tx.query(
      `select i.id, i.dimension_id as "dimensionId", d.name as "dimensionName", i.gap, i.intervention_key as "interventionKey", v.name as "interventionName",
              i.action, i.provider_org_id as "providerOrganisationId", edif.provider_name(i.provider_org_id) as "providerName",
              i.opportunity_id as "opportunityId", o.title as "opportunityTitle", i.priority, i.responsible, i.target_date as "targetDate",
              i.expected_outcome as "expectedOutcome", i.progress_indicator as "progressIndicator", i.status, i.progress_note as "progressNote",
              i.outcome_evidence as "outcomeEvidence", i.updated_at as "updatedAt"
         from edif.plan_item i left join edif.dimension d on d.id = i.dimension_id left join edif.intervention v on v.key = i.intervention_key
         left join opp.opportunity o on o.id = i.opportunity_id
        where i.plan_id = $1 order by i.position, i.created_at`,
      [id],
    );
    return { ...p[0], items };
  }

  @Get('plans')
  @RequireOrg()
  async plans(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select p.id, p.title, p.status, p.assessment_id as "assessmentId", p.created_at as "createdAt",
                (select count(*)::int from edif.plan_item i where i.plan_id = p.id and i.status <> 'dropped') as items,
                (select count(*)::int from edif.plan_item i where i.plan_id = p.id and i.status = 'done') as done
           from edif.plan p where p.org_id = $1 order by p.created_at desc`,
        [ctx.org!.id],
      );
      return rows;
    });
  }

  @Get('plans/:id')
  @RequireOrg()
  async plan(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, (tx) => this.planDetail(tx, id));
  }

  private async checkItemRefs(tx: Queryable, b: { interventionKey?: string | null; providerOrganisationId?: string | null; opportunityId?: string | null }) {
    if (b.interventionKey) {
      const { rows } = await tx.query('select 1 from edif.intervention where key = $1', [b.interventionKey]);
      if (!rows.length) throw Errors.invalid('invalid_intervention', 'Choose an intervention from the library.');
    }
    if (b.providerOrganisationId) {
      const { rows } = await tx.query(`select 1 from org.directory('') d where d.id = $1`, [b.providerOrganisationId]);
      if (!rows.length) throw Errors.invalid('invalid_provider', 'Choose a verified partner, corporate or funder.');
    }
    if (b.opportunityId) {
      const { rows } = await tx.query(`select 1 from opp.opportunity where id = $1`, [b.opportunityId]);
      if (!rows.length) throw Errors.invalid('invalid_opportunity', 'Choose an opportunity from the list.');
    }
  }

  @Post('plans/:id/items')
  @RequireOrg()
  async addItem(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) planId: string, @Body() b: PlanItemDto) {
    return withContext(this.db, ctx, async (tx) => {
      await this.checkItemRefs(tx, b);
      const { rows: ok } = await tx.query<{ ok: boolean }>('select edif.can_edit_plan($1) as ok', [planId]);
      if (!ok[0].ok) throw Errors.notFound('Development plan');
      await tx.query(
        `insert into edif.plan_item (plan_id, dimension_id, gap, intervention_key, action, provider_org_id, opportunity_id, priority, responsible, target_date,
                                     expected_outcome, progress_indicator, status, position, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'not_started', (select coalesce(max(position), 0) + 1 from edif.plan_item where plan_id = $1), $13)`,
        [planId, b.dimensionId ?? null, b.gap, b.interventionKey ?? null, b.action, b.providerOrganisationId ?? null, b.opportunityId ?? null, b.priority, b.responsible,
         b.targetDate ?? null, b.expectedOutcome, b.progressIndicator, ctx.userId],
      );
      return this.planDetail(tx, planId);
    });
  }

  @Patch('plan-items/:id')
  @RequireOrg()
  async updateItem(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: PlanItemUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      await this.checkItemRefs(tx, b);
      const map: Record<string, string> = {
        dimensionId: 'dimension_id', gap: 'gap', interventionKey: 'intervention_key', action: 'action', providerOrganisationId: 'provider_org_id',
        opportunityId: 'opportunity_id', priority: 'priority', responsible: 'responsible', targetDate: 'target_date', expectedOutcome: 'expected_outcome',
        progressIndicator: 'progress_indicator', status: 'status', progressNote: 'progress_note', outcomeEvidence: 'outcome_evidence',
      };
      const entries = Object.entries(b).filter(([k, v]) => v !== undefined && map[k]);
      if (!entries.length) throw Errors.invalid('nothing_to_change', 'Send at least one field.');
      const { rows } = await tx.query<{ plan_id: string }>(
        `update edif.plan_item set ${entries.map(([k], i) => `${map[k]} = $${i + 2}`).join(', ')} where id = $1 returning plan_id`,
        [id, ...entries.map(([, v]) => v)],
      );
      if (!rows.length) throw Errors.notFound('Plan action');
      if (b.status) await this.audit.record(tx, ctx, { action: 'edif.plan_item_status', entityType: 'edif_plan_item', entityId: id, metadata: { status: b.status } });
      return this.planDetail(tx, rows[0].plan_id);
    });
  }

  @Delete('plan-items/:id')
  @RequireOrg()
  async deleteItem(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ plan_id: string }>('delete from edif.plan_item where id = $1 returning plan_id', [id]);
      if (!rows.length) throw Errors.notFound('Plan action');
      return this.planDetail(tx, rows[0].plan_id);
    });
  }
}
