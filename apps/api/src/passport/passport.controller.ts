import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { loadDefinition, normaliseValue, PassportService, TIERS, type Tier } from './passport.service';

const TierEnum = z.enum(TIERS);

const SaveSectionSchema = z.object({
  fields: z
    .record(
      z.string().max(80),
      z.object({
        /** null clears the field */
        value: z.unknown(),
        tier: TierEnum.optional(),
        evidenceDocumentId: z.string().uuid().nullable().optional(),
      }),
    )
    .refine((f) => Object.keys(f).length > 0 && Object.keys(f).length <= 50, 'Send between 1 and 50 fields.'),
});
class SaveSectionDto extends createZodDto(SaveSectionSchema) {}

const PreviewQuery = z.object({ as: z.enum(['public', 'platform', 'shared', 'confidential']).optional() });
class PreviewQueryDto extends createZodDto(PreviewQuery) {}

const DirectoryQuery = z.object({ q: z.string().trim().max(100).default('') });
class DirectoryQueryDto extends createZodDto(DirectoryQuery) {}

/** Records a view of another organisation's shared or confidential data, visible to that organisation. */
export async function logDataAccess(tx: Queryable, ctx: RequestContext, subjectOrgId: string, tiers: string[], resource: string, purpose: string) {
  if (subjectOrgId === ctx.org!.id) return;
  for (const tier of tiers.filter((t) => t === 'shared' || t === 'confidential')) {
    await tx.query(
      `insert into audit.data_access (viewer_user_id, viewer_org_id, subject_org_id, tier, resource, purpose) values ($1, $2, $3, $4, $5, $6)`,
      [ctx.userId, ctx.org!.id, subjectOrgId, tier, resource, purpose],
    );
  }
}

const PREVIEW_TIERS: Record<string, Tier[]> = {
  public: ['public'],
  platform: ['public', 'platform'],
  shared: ['public', 'platform', 'shared'],
  confidential: ['public', 'platform', 'shared', 'confidential'],
};

@ApiTags('Business Passport')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1')
export class PassportController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly passport: PassportService,
    private readonly audit: AuditService,
  ) {}

  @Get('passport')
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: "Your organisation's Business Passport. ?as=public|platform|shared previews what others would see." })
  async own(@Ctx() ctx: RequestContext, @Query() q: PreviewQueryDto) {
    if (ctx.org!.type !== 'smme') throw Errors.invalid('not_applicable', 'The Business Passport is for SMMEs.');
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ country_code: string }>('select country_code from org.organisation where id = $1', [ctx.org!.id]);
      return this.passport.build(tx, ctx.org!.id, rows[0].country_code, q.as ? PREVIEW_TIERS[q.as] : undefined);
    });
  }

  @Put('passport/sections/:sectionKey')
  @RequirePermissions('passport.edit')
  @ApiOperation({ summary: 'Save fields in one Passport section: value, who can see it, and the supporting document.' })
  async save(@Ctx() ctx: RequestContext, @Param('sectionKey') sectionKey: string, @Body() body: SaveSectionDto) {
    if (ctx.org!.type !== 'smme') throw Errors.invalid('not_applicable', 'The Business Passport is for SMMEs.');
    return withContext(this.db, ctx, async (tx) => {
      const { rows: org } = await tx.query<{ country_code: string }>('select country_code from org.organisation where id = $1', [ctx.org!.id]);
      const def = await loadDefinition(tx, org[0].country_code);
      if (!def.sections.some((s) => s.key === sectionKey)) throw Errors.notFound('Passport section');
      const changed: string[] = [];
      for (const [key, input] of Object.entries(body.fields)) {
        const field = def.fields.find((f) => f.key === key && f.section_key === sectionKey);
        if (!field) throw Errors.invalid('unknown_field', `${key} is not a field of this section.`);
        if (input.value === null || input.value === undefined || input.value === '') {
          await tx.query('delete from passport.field_value where org_id = $1 and field_key = $2', [ctx.org!.id, key]);
          changed.push(key);
          continue;
        }
        const value = normaliseValue(field, input.value);
        try {
          await tx.query(
            `insert into passport.field_value (org_id, field_key, value, tier, evidence_document_id, updated_by, updated_at)
             values ($1, $2, $3, $4, $5, $6, now())
             on conflict (org_id, field_key) do update set
               value = excluded.value,
               tier = coalesce($7, passport.field_value.tier),
               evidence_document_id = case when $8 then excluded.evidence_document_id else passport.field_value.evidence_document_id end,
               updated_by = excluded.updated_by, updated_at = now()`,
            [ctx.org!.id, key, JSON.stringify(value), input.tier ?? field.default_tier, input.evidenceDocumentId ?? null, ctx.userId,
             input.tier ?? null, input.evidenceDocumentId !== undefined],
          );
        } catch (err) {
          if ((err as Error).message?.includes('evidence_not_own_document')) {
            throw Errors.invalid('invalid_evidence', 'Supporting documents must be one of your own uploaded documents.');
          }
          throw err;
        }
        changed.push(key);
      }
      // Field names only: values can be confidential and do not belong in the audit log.
      await this.audit.record(tx, ctx, { action: 'passport.updated', entityType: 'passport_section', entityId: sectionKey, metadata: { fields: changed } });
      return this.passport.build(tx, ctx.org!.id, org[0].country_code);
    });
  }

  @Get('organisations/:orgId/passport')
  @RequirePermissions('passport.view_shared')
  @ApiOperation({ summary: "Another organisation's Passport, limited to what it shares with you. Views of shared and confidential data are logged for the SMME." })
  async viewOther(@Ctx() ctx: RequestContext, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: tiersRow } = await tx.query<{ tiers: Tier[] }>('select passport.viewer_tiers($1) as tiers', [orgId]);
      const tiers = tiersRow[0].tiers;
      const { rows } = await tx.query<{ id: string; type: string; legal_name: string; trading_name: string | null; country_code: string; region_code: string | null; industry_code: string | null; website: string | null; verification_status: string; is_demo: boolean; registration_number: string | null }>(
        `select id, type, legal_name, trading_name, country_code, region_code, industry_code, website, verification_status, is_demo, registration_number
           from org.organisation where id = $1 and type = 'smme'`,
        [orgId],
      );
      if (!rows.length || !tiers.length) throw Errors.notFound('Business Passport');
      const o = rows[0];
      const passport = await this.passport.build(tx, orgId, o.country_code);
      // Hide empty fields and anything the viewer cannot see.
      const sections = passport.sections
        .map((s) => ({ ...s, fields: s.fields.filter((f) => f.hasValue) }))
        .filter((s) => s.fields.length);
      const { rows: docs } = await tx.query(
        `select d.id, d.category_key as "categoryKey", d.title, d.file_name as "fileName", d.content_type as "contentType", d.size_bytes as "sizeBytes",
                d.tier, d.verification_status as "verificationStatus", d.expires_on as "expiresOn", d.created_at as "createdAt"
           from doc.document d where d.org_id = $1 and d.deleted_at is null order by d.created_at desc`,
        [orgId],
      );
      // The latest completed EDIF assessment, as scores only, for organisations with the shared tier.
      let edif = null;
      if (tiers.includes('shared')) {
        const { rows: as } = await tx.query<{ id: string; kind: string; round: string; overall_score: string; completed_at: string; version: string }>(
          `select a.id, a.kind, a.round, a.overall_score, a.completed_at, f.version from edif.assessment a join edif.framework f on f.id = a.framework_id
            where a.org_id = $1 and a.status = 'completed' order by a.kind = 'independent' desc, a.completed_at desc limit 1`,
          [orgId],
        );
        if (as.length) {
          const { rows: sc } = await tx.query(
            `select d.name, s.score::float, s.confidence from edif.dimension_score s join edif.dimension d on d.id = s.dimension_id
              where s.assessment_id = $1 order by d.position`,
            [as[0].id],
          );
          edif = { kind: as[0].kind, round: as[0].round, overallScore: Number(as[0].overall_score), completedAt: as[0].completed_at, frameworkVersion: as[0].version, dimensions: sc };
        }
      }
      const seenTiers = new Set<string>([...sections.flatMap((s) => s.fields.map((f) => f.tier)), ...docs.map((d) => String(d.tier))]);
      await logDataAccess(tx, ctx, orgId, [...seenTiers], 'passport', 'Passport viewed');
      await this.audit.record(tx, ctx, { action: 'passport.viewed', entityType: 'organisation', entityId: orgId, orgId: ctx.org!.id });
      return {
        organisation: {
          id: o.id,
          legalName: o.legal_name,
          tradingName: o.trading_name,
          registrationNumber: tiers.includes('platform') ? o.registration_number : null,
          countryCode: o.country_code,
          regionCode: o.region_code,
          industryCode: o.industry_code,
          website: o.website,
          verificationStatus: o.verification_status,
          isDemo: o.is_demo,
        },
        visibleTiers: tiers,
        edif,
        sections,
        documents: docs,
      };
    });
  }

  @Get('passports/shared-with-us')
  @RequirePermissions('passport.view_shared')
  @ApiOperation({ summary: 'SMMEs that currently share their Passport with this organisation.' })
  async sharedWithUs(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `select o.id as "organisationId", coalesce(o.trading_name, o.legal_name) as name, o.verification_status as "verificationStatus", o.is_demo as "isDemo",
                array_agg(distinct t order by t) as tiers, min(g.created_at) as "since",
                array_agg(distinct g.purpose) as purposes
           from consent."grant" g join org.organisation o on o.id = g.grantor_org_id, unnest(g.tiers) t
          where g.recipient_org_id = $1 and g.revoked_at is null and (g.expires_at is null or g.expires_at > now())
          group by o.id order by name`,
        [ctx.org!.id],
      );
      return rows;
    });
  }

  @Get('directory/organisations')
  @RequireOrg()
  @ApiOperation({ summary: 'Verified corporates, partners and funders, so an SMME can choose who to share with.' })
  async directory(@Ctx() ctx: RequestContext, @Query() q: DirectoryQueryDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query('select * from org.directory($1)', [q.q]);
      return rows;
    });
  }
}
