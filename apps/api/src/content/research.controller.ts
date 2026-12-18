import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

const Cohort = z.object({
  frameworkId: z.string().uuid().optional(),
  round: z.enum(['baseline', 'progress', 'completion', 'follow_up']).default('baseline'),
  industry: z.string().max(40).default(''),
  region: z.string().max(10).default(''),
});
class CohortDto extends createZodDto(Cohort) {}

@ApiTags('Research and media')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/research')
export class ResearchController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('cohort')
  @RequirePermissions('research.analyse')
  @ApiOperation({
    summary: 'Anonymised EDIF cohort profile: average dimension scores and evidence share, and averages by region, for businesses that agreed to research use. '
      + 'Groups under 10 businesses are not shown; demonstration data is excluded; one framework version at a time.',
  })
  async cohort(@Ctx() ctx: RequestContext, @Query() q: CohortDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: frameworks } = await tx.query<{ id: string; version: string; status: string }>(
        `select id, version, status from edif.framework where status in ('published', 'retired') order by published_at desc nulls last`);
      const fw = q.frameworkId ?? frameworks[0]?.id ?? null;
      const { rows: [coverage] } = await tx.query('select smmes, consented, consented_with_assessment as "consentedWithAssessment" from research.coverage()');
      const { rows: [{ min }] } = await tx.query<{ min: number }>('select research.min_group() as min');
      if (!fw) return { frameworks, frameworkId: null, coverage, minGroup: min, dimensions: [], regions: [] };
      const [dims, regions] = await Promise.all([
        tx.query<{ dimension_name: string; businesses: number; average: string; documented_share: string | null }>(
          'select * from research.edif_cohort($1, $2, $3, $4)', [fw, q.round, q.industry, q.region]),
        tx.query<{ region_code: string; region_name: string; businesses: number; average: string | null }>(
          'select * from research.edif_by_region($1, $2, $3)', [fw, q.round, q.industry]),
      ]);
      return {
        frameworks,
        frameworkId: fw,
        coverage,
        minGroup: min,
        dimensions: dims.rows.map((d) => ({ name: d.dimension_name, businesses: d.businesses, average: Number(d.average), documentedShare: d.documented_share === null ? null : Number(d.documented_share) })),
        regions: regions.rows.map((r) => ({ code: r.region_code, name: r.region_name, businesses: r.businesses < min ? null : r.businesses, average: r.average === null ? null : Number(r.average) })),
        notes: [
          `Groups of fewer than ${min} businesses are hidden.`,
          'Only businesses that agreed to research use are included; demonstration data is excluded.',
          'Businesses on EGA Connect are not a representative sample of all SMMEs. Results describe platform participants only.',
          'Scores from different EDIF versions are never combined.',
        ],
      };
    });
  }
}
