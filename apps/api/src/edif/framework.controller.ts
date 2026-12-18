import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { patchSchema } from '../common/patch-schema';

const FrameworkUpdate = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    version: z.string().trim().regex(/^\d+(\.\d+){0,2}$/, 'Use a version like 1.1').optional(),
    description: z.string().trim().max(4000).optional(),
    disclaimer: z.string().trim().max(2000).optional(),
    gapThreshold: z.number().min(1).max(5).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field.');
class FrameworkUpdateDto extends createZodDto(FrameworkUpdate) {}

const NewVersion = z.object({ version: z.string().trim().regex(/^\d+(\.\d+){0,2}$/, 'Use a version like 1.1') });
class NewVersionDto extends createZodDto(NewVersion) {}

const LevelUpdate = z.object({ name: z.string().trim().min(2).max(60), description: z.string().trim().min(5).max(1000) });
class LevelUpdateDto extends createZodDto(LevelUpdate) {}

const DimensionUpdate = z.object({ name: z.string().trim().min(2).max(120).optional(), focus: z.string().trim().max(1000).optional() });
class DimensionUpdateDto extends createZodDto(DimensionUpdate) {}

const IndicatorFields = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{1,12}$/, 'Use a short code such as FM-1'),
  question: z.string().trim().min(5).max(600),
  help: z.string().trim().max(1500).default(''),
  options: z.array(z.string().trim().min(2).max(400)).length(5, 'Describe all five levels, from 1 to 5.'),
  evidenceGuidance: z.string().trim().max(1500).default(''),
  evidenceFromLevel: z.number().int().min(1).max(5).nullable().default(null),
  suggestedIntervention: z.string().max(60).nullable().default(null),
});
class IndicatorDto extends createZodDto(IndicatorFields) {}
class IndicatorUpdateDto extends createZodDto(patchSchema(IndicatorFields)) {}

const ReviewNote = z.object({ note: z.string().trim().min(5).max(2000) });
class ReviewNoteDto extends createZodDto(ReviewNote) {}

const InterventionUpdate = z.object({
  name: z.string().trim().min(3).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  dimensionKeys: z.array(z.string().max(40)).max(8).optional(),
  isActive: z.boolean().optional(),
});
class InterventionUpdateDto extends createZodDto(InterventionUpdate) {}

function mapLock(err: unknown): never {
  const m = (err as Error).message ?? '';
  if (m.includes('framework_locked')) throw Errors.conflict('framework_locked', 'This version is locked. Create a new version to make changes.');
  if (m.includes('reviewer_must_differ')) throw Errors.conflict('reviewer_must_differ', 'Someone other than the person who submitted this version must sign it off.');
  if (m.includes('dimension_without_indicators')) throw Errors.conflict('dimension_without_indicators', 'Every dimension needs at least one question before publishing.');
  if (m.includes('needs_review')) throw Errors.conflict('needs_review', 'Submit the version for sign-off first.');
  throw err;
}

/** A whole framework version: dimensions with their questions, levels and settings. */
export async function loadFramework(tx: Queryable, id: string) {
  const { rows: f } = await tx.query<Record<string, unknown>>(
    `select f.id, f.code, f.version, f.title, f.status, f.description, f.disclaimer, f.gap_threshold::float as "gapThreshold",
            f.submitted_at as "submittedAt", su.full_name as "submittedBy", f.submitted_by as "submittedById",
            f.published_at as "publishedAt", pu.full_name as "publishedBy", f.review_note as "reviewNote", f.updated_at as "updatedAt",
            (select count(*)::int from edif.assessment a where a.framework_id = f.id and a.status = 'completed') as "completedAssessments"
       from edif.framework f left join iam."user" su on su.id = f.submitted_by left join iam."user" pu on pu.id = f.published_by
      where f.id = $1`,
    [id],
  );
  if (!f.length) throw Errors.notFound('Framework');
  const { rows: dims } = await tx.query<{ id: string; key: string; name: string; focus: string; position: number; weight: number }>(
    'select id, key, name, focus, position, weight::float as weight from edif.dimension where framework_id = $1 order by position',
    [id],
  );
  const { rows: inds } = await tx.query<Record<string, unknown> & { dimension_id: string }>(
    `select i.id, i.dimension_id, i.code, i.position, i.question, i.help, i.options, i.evidence_guidance as "evidenceGuidance",
            i.evidence_from_level as "evidenceFromLevel", i.suggested_intervention as "suggestedIntervention"
       from edif.indicator i join edif.dimension d on d.id = i.dimension_id where d.framework_id = $1 order by i.position, i.code`,
    [id],
  );
  const { rows: levels } = await tx.query('select level, name, description from edif.level where framework_id = $1 order by level', [id]);
  return {
    ...f[0],
    levels,
    dimensions: dims.map((d) => ({ ...d, indicators: inds.filter((i) => i.dimension_id === d.id).map(({ dimension_id: _, ...i }) => i) })),
  };
}

@ApiTags('EDIF framework')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/edif')
export class EdifFrameworkController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Get('frameworks')
  @RequireOrg()
  @ApiOperation({ summary: 'Framework versions: all of them for EGA, published ones for everyone else.' })
  async list(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select f.id, f.code, f.version, f.title, f.status, f.published_at as "publishedAt", f.updated_at as "updatedAt",
                (select count(*)::int from edif.indicator i join edif.dimension d on d.id = i.dimension_id where d.framework_id = f.id) as questions,
                (select count(*)::int from edif.assessment a where a.framework_id = f.id and a.status = 'completed') as "completedAssessments"
           from edif.framework f order by f.created_at desc`,
      );
      return rows;
    });
  }

  @Get('frameworks/:id')
  @RequireOrg()
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, (tx) => loadFramework(tx, id));
  }

  @Get('interventions')
  @RequireOrg()
  @ApiOperation({ summary: 'The intervention library.' })
  async interventions(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(`select key, name, description, dimension_keys as "dimensionKeys", is_active as "isActive" from edif.intervention order by position`);
      return rows;
    });
  }

  @Patch('interventions/:key')
  @RequirePermissions('edif.framework.manage')
  async updateIntervention(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() b: InterventionUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `update edif.intervention set name = coalesce($2, name), description = coalesce($3, description), dimension_keys = coalesce($4, dimension_keys),
                is_active = coalesce($5, is_active) where key = $1 returning key`,
        [key, b.name ?? null, b.description ?? null, b.dimensionKeys ?? null, b.isActive ?? null],
      );
      if (!rows.length) throw Errors.notFound('Intervention');
      await this.audit.record(tx, ctx, { action: 'edif.intervention_updated', entityType: 'edif_intervention', entityId: key });
      return { key };
    });
  }

  @Post('frameworks/:id/versions')
  @RequirePermissions('edif.framework.manage')
  @ApiOperation({ summary: 'Start a new draft version, copied from this one.' })
  async newVersion(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewVersionDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: draft } = await tx.query(`select 1 from edif.framework where status in ('draft', 'in_review')`);
      if (draft.length) throw Errors.conflict('draft_exists', 'Finish or publish the current draft before starting another.');
      let newId: string;
      try {
        const { rows } = await tx.query<{ id: string }>(
          `insert into edif.framework (code, version, title, description, disclaimer, gap_threshold, based_on_id, created_by)
           select code, $2, title, description, disclaimer, gap_threshold, id, $3 from edif.framework where id = $1 returning id`,
          [id, b.version, ctx.userId],
        );
        if (!rows.length) throw Errors.notFound('Framework');
        newId = rows[0].id;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw Errors.conflict('version_exists', 'That version number is already used.');
        throw err;
      }
      await tx.query('insert into edif.level (framework_id, level, name, description) select $2, level, name, description from edif.level where framework_id = $1', [id, newId]);
      const { rows: dims } = await tx.query<{ id: string }>('select id from edif.dimension where framework_id = $1', [id]);
      for (const d of dims) {
        const { rows: nd } = await tx.query<{ id: string }>(
          `insert into edif.dimension (framework_id, key, name, focus, position, weight) select $2, key, name, focus, position, weight from edif.dimension where id = $1 returning id`,
          [d.id, newId],
        );
        await tx.query(
          `insert into edif.indicator (dimension_id, code, position, question, help, options, evidence_guidance, evidence_from_level, suggested_intervention)
           select $2, code, position, question, help, options, evidence_guidance, evidence_from_level, suggested_intervention from edif.indicator where dimension_id = $1`,
          [d.id, nd[0].id],
        );
      }
      await this.audit.record(tx, ctx, { action: 'edif.version_created', entityType: 'edif_framework', entityId: newId, metadata: { version: b.version, from: id } });
      return loadFramework(tx, newId);
    });
  }

  @Patch('frameworks/:id')
  @RequirePermissions('edif.framework.manage')
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: FrameworkUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      try {
        await tx.query('select edif.assert_editable($1)', [id]);
        await tx.query(
          `update edif.framework set title = coalesce($2, title), version = coalesce($3, version), description = coalesce($4, description),
                  disclaimer = coalesce($5, disclaimer), gap_threshold = coalesce($6, gap_threshold) where id = $1`,
          [id, b.title ?? null, b.version ?? null, b.description ?? null, b.disclaimer ?? null, b.gapThreshold ?? null],
        );
      } catch (err) {
        mapLock(err);
      }
      await this.audit.record(tx, ctx, { action: 'edif.framework_updated', entityType: 'edif_framework', entityId: id, metadata: { fields: Object.keys(b) } });
      return loadFramework(tx, id);
    });
  }

  @Patch('frameworks/:id/levels/:level')
  @RequirePermissions('edif.framework.manage')
  async updateLevel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('level') level: string, @Body() b: LevelUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      try {
        const { rows } = await tx.query('update edif.level set name = $3, description = $4 where framework_id = $1 and level = $2 returning level', [id, Number(level), b.name, b.description]);
        if (!rows.length) throw Errors.notFound('Level');
      } catch (err) {
        mapLock(err);
      }
      return loadFramework(tx, id);
    });
  }

  @Patch('dimensions/:id')
  @RequirePermissions('edif.framework.manage')
  async updateDimension(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DimensionUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      let fw: string;
      try {
        const { rows } = await tx.query<{ framework_id: string }>(
          'update edif.dimension set name = coalesce($2, name), focus = coalesce($3, focus) where id = $1 returning framework_id',
          [id, b.name ?? null, b.focus ?? null],
        );
        if (!rows.length) throw Errors.notFound('Dimension');
        fw = rows[0].framework_id;
      } catch (err) {
        mapLock(err);
      }
      return loadFramework(tx, fw);
    });
  }

  private async checkIntervention(tx: Queryable, key: string | null | undefined) {
    if (!key) return;
    const { rows } = await tx.query('select 1 from edif.intervention where key = $1', [key]);
    if (!rows.length) throw Errors.invalid('invalid_intervention', 'Choose an intervention from the library.');
  }

  @Post('dimensions/:id/indicators')
  @RequirePermissions('edif.framework.manage')
  @ApiOperation({ summary: 'Add a question to a dimension of a draft version.' })
  async addIndicator(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) dimensionId: string, @Body() b: IndicatorDto) {
    return withContext(this.db, ctx, async (tx) => {
      await this.checkIntervention(tx, b.suggestedIntervention);
      const { rows: d } = await tx.query<{ framework_id: string }>('select framework_id from edif.dimension where id = $1', [dimensionId]);
      if (!d.length) throw Errors.notFound('Dimension');
      try {
        const { rows } = await tx.query<{ id: string }>(
          `insert into edif.indicator (dimension_id, code, position, question, help, options, evidence_guidance, evidence_from_level, suggested_intervention)
           values ($1, $2, (select coalesce(max(position), 0) + 1 from edif.indicator where dimension_id = $1), $3, $4, $5, $6, $7, $8) returning id`,
          [dimensionId, b.code.toUpperCase(), b.question, b.help, b.options, b.evidenceGuidance, b.evidenceFromLevel, b.suggestedIntervention],
        );
        await this.audit.record(tx, ctx, { action: 'edif.indicator_added', entityType: 'edif_indicator', entityId: rows[0].id, metadata: { code: b.code } });
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw Errors.conflict('code_exists', 'That question code is already used in this dimension.');
        mapLock(err);
      }
      return loadFramework(tx, d[0].framework_id);
    });
  }

  @Patch('indicators/:id')
  @RequirePermissions('edif.framework.manage')
  async updateIndicator(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: IndicatorUpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      await this.checkIntervention(tx, b.suggestedIntervention);
      const { rows: cur } = await tx.query<{ framework_id: string }>('select d.framework_id from edif.indicator i join edif.dimension d on d.id = i.dimension_id where i.id = $1', [id]);
      if (!cur.length) throw Errors.notFound('Question');
      try {
        await tx.query(
          `update edif.indicator set code = coalesce($2, code), question = coalesce($3, question), help = coalesce($4, help), options = coalesce($5, options),
                  evidence_guidance = coalesce($6, evidence_guidance),
                  evidence_from_level = case when $7 then $8 else evidence_from_level end,
                  suggested_intervention = case when $9 then $10 else suggested_intervention end
            where id = $1`,
          [id, b.code?.toUpperCase() ?? null, b.question ?? null, b.help ?? null, b.options ?? null, b.evidenceGuidance ?? null,
           b.evidenceFromLevel !== undefined, b.evidenceFromLevel ?? null, b.suggestedIntervention !== undefined, b.suggestedIntervention ?? null],
        );
      } catch (err) {
        mapLock(err);
      }
      await this.audit.record(tx, ctx, { action: 'edif.indicator_updated', entityType: 'edif_indicator', entityId: id });
      return loadFramework(tx, cur[0].framework_id);
    });
  }

  @Delete('indicators/:id')
  @RequirePermissions('edif.framework.manage')
  async deleteIndicator(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: cur } = await tx.query<{ framework_id: string }>('select d.framework_id from edif.indicator i join edif.dimension d on d.id = i.dimension_id where i.id = $1', [id]);
      if (!cur.length) throw Errors.notFound('Question');
      try {
        await tx.query('delete from edif.indicator where id = $1', [id]);
      } catch (err) {
        mapLock(err);
      }
      await this.audit.record(tx, ctx, { action: 'edif.indicator_removed', entityType: 'edif_indicator', entityId: id });
      return loadFramework(tx, cur[0].framework_id);
    });
  }

  @Post('frameworks/:id/submit')
  @HttpCode(200)
  @RequirePermissions('edif.framework.manage')
  @ApiOperation({ summary: 'Submit a draft for sign-off. The version is locked while it is reviewed.' })
  async submit(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: empty } = await tx.query<{ name: string }>(
        `select d.name from edif.dimension d where d.framework_id = $1 and not exists (select 1 from edif.indicator i where i.dimension_id = d.id) order by d.position`,
        [id],
      );
      if (empty.length) throw Errors.invalid('dimension_without_indicators', `Add at least one question to: ${empty.map((e) => e.name).join(', ')}.`);
      const { rows } = await tx.query(`update edif.framework set status = 'in_review', submitted_by = $2, submitted_at = now(), review_note = null where id = $1 and status = 'draft' returning id`, [id, ctx.userId]);
      if (!rows.length) throw Errors.conflict('invalid_status', 'Only drafts can be submitted.');
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        ctx.org!.id, ['edif.framework.approve'], 'edif.review_requested', 'An EDIF version is waiting for sign-off',
        'A new EDIF framework version was submitted for review. Someone other than the submitter must sign it off.', `/app/w/${ctx.org!.id}/edif-framework?id=${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'edif.version_submitted', entityType: 'edif_framework', entityId: id });
      return loadFramework(tx, id);
    });
  }

  @Post('frameworks/:id/return')
  @HttpCode(200)
  @RequirePermissions('edif.framework.approve')
  @ApiOperation({ summary: 'Send a version back to draft with review comments.' })
  async sendBack(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewNoteDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(`update edif.framework set status = 'draft', review_note = $2 where id = $1 and status = 'in_review' returning id`, [id, b.note]);
      if (!rows.length) throw Errors.conflict('invalid_status', 'Only versions waiting for sign-off can be sent back.');
      await this.audit.record(tx, ctx, { action: 'edif.version_returned', entityType: 'edif_framework', entityId: id, metadata: { note: b.note } });
      return loadFramework(tx, id);
    });
  }

  @Post('frameworks/:id/publish')
  @HttpCode(200)
  @RequirePermissions('edif.framework.approve')
  @ApiOperation({ summary: 'Sign off and publish. New assessments use this version; earlier ones keep theirs.' })
  async publish(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewNoteDto) {
    return withContext(this.db, ctx, async (tx) => {
      try {
        const { rows } = await tx.query(`update edif.framework set status = 'published', published_by = $2, review_note = $3 where id = $1 returning id`, [id, ctx.userId, b.note]);
        if (!rows.length) throw Errors.notFound('Framework');
      } catch (err) {
        mapLock(err);
      }
      await tx.query(`update edif.framework set status = 'retired' where status = 'published' and id <> $1`, [id]);
      await this.audit.record(tx, ctx, { action: 'edif.version_published', entityType: 'edif_framework', entityId: id, metadata: { note: b.note } });
      return loadFramework(tx, id);
    });
  }
}
