import { Body, Controller, Get, HttpCode, Inject, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { patchSchema } from '../common/patch-schema';

const OWNER_ROLE: Record<string, string> = {
  smme: 'smme.owner',
  corporate: 'corporate.admin',
  partner: 'partner.admin',
  funder: 'funder.admin',
};

const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();

const RegisterSchema = z.object({
  type: z.enum(['smme', 'corporate', 'partner', 'funder']),
  legalName: z.string().trim().min(2).max(200),
  tradingName: optionalText(200),
  legalStructure: optionalText(80),
  registrationNumber: optionalText(60),
  countryCode: z.string().length(2).toUpperCase(),
  regionCode: optionalText(10),
  industryCode: optionalText(40),
  website: z.string().url().max(300).optional(),
});
class RegisterDto extends createZodDto(RegisterSchema) {}

const UpdateSchema = patchSchema(RegisterSchema.omit({ type: true, countryCode: true }))
  .extend({ isDiscoverable: z.boolean().optional(), showEdifInSearch: z.boolean().optional(), researchConsent: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to change.');
class UpdateDto extends createZodDto(UpdateSchema) {}

export interface OrganisationRow {
  id: string;
  type: string;
  legal_name: string;
  trading_name: string | null;
  legal_structure: string | null;
  registration_number: string | null;
  country_code: string;
  region_code: string | null;
  industry_code: string | null;
  website: string | null;
  verification_status: string;
  is_discoverable: boolean;
  show_edif_in_search: boolean;
  research_consent_at: string | null;
  is_demo: boolean;
  created_at: string;
}

export function toOrganisation(r: OrganisationRow) {
  return {
    id: r.id,
    type: r.type,
    legalName: r.legal_name,
    tradingName: r.trading_name,
    legalStructure: r.legal_structure,
    registrationNumber: r.registration_number,
    countryCode: r.country_code,
    regionCode: r.region_code,
    industryCode: r.industry_code,
    website: r.website,
    verificationStatus: r.verification_status,
    isDiscoverable: r.is_discoverable,
    showEdifInSearch: r.show_edif_in_search,
    researchConsentAt: r.research_consent_at,
    isDemo: r.is_demo,
    createdAt: r.created_at,
  };
}

/** Checks country, region, industry and registration-number format against country configuration. */
async function validateLocation(tx: Queryable, v: { countryCode?: string; regionCode?: string; industryCode?: string; registrationNumber?: string }, countryCode: string) {
  const { rows: countries } = await tx.query<{ is_active: boolean; registration_number_pattern: string | null; registration_number_example: string | null }>(
    'select is_active, registration_number_pattern, registration_number_example from config.country where code = $1',
    [countryCode],
  );
  if (!countries.length || !countries[0].is_active) {
    throw Errors.invalid('country_not_supported', 'EGA Connect is not yet open in this country.');
  }
  if (v.regionCode) {
    const { rows } = await tx.query('select 1 from config.region where country_code = $1 and code = $2', [countryCode, v.regionCode]);
    if (!rows.length) throw Errors.invalid('invalid_region', 'Choose a region from the list for this country.');
  }
  if (v.industryCode) {
    const { rows } = await tx.query('select 1 from config.industry where code = $1', [v.industryCode]);
    if (!rows.length) throw Errors.invalid('invalid_industry', 'Choose an industry from the list.');
  }
  const pattern = countries[0].registration_number_pattern;
  if (v.registrationNumber && pattern && !new RegExp(pattern).test(v.registrationNumber)) {
    throw Errors.invalid('invalid_registration_number', `Use the format ${countries[0].registration_number_example}.`);
  }
}

@ApiTags('Organisations')
@ApiBearerAuth()
@Controller('v1/organisations')
export class OrganisationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Register a new organisation. The signed-in user becomes its owner or admin.' })
  async register(@Ctx() ctx: RequestContext, @Body() body: RegisterDto) {
    return withContext(this.db, ctx, async (tx) => {
      await validateLocation(tx, body, body.countryCode);
      const { rows } = await tx.query<OrganisationRow>(
        `insert into org.organisation (type, legal_name, trading_name, legal_structure, registration_number, country_code, region_code, industry_code, website, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
        [body.type, body.legalName, body.tradingName ?? null, body.legalStructure ?? null, body.registrationNumber ?? null,
         body.countryCode, body.regionCode ?? null, body.industryCode ?? null, body.website ?? null, ctx.userId],
      );
      const organisation = rows[0];
      // Act inside the new organisation for the rest of this transaction, so the owner membership passes row-level security.
      await tx.query(`select set_config('app.org_id', $1, true)`, [organisation.id]);
      const { rows: roles } = await tx.query<{ id: string }>('select id from iam.role where key = $1 and org_id is null', [OWNER_ROLE[body.type]]);
      await tx.query('insert into org.membership (org_id, user_id, role_id) values ($1, $2, $3)', [organisation.id, ctx.userId, roles[0].id]);
      await this.audit.record(tx, ctx, {
        action: 'organisation.registered',
        entityType: 'organisation',
        entityId: organisation.id,
        orgId: organisation.id,
        metadata: { type: body.type },
      });
      return { organisation: toOrganisation(organisation), role: OWNER_ROLE[body.type] };
    });
  }

  @Get('current')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: 'The organisation the request acts in.' })
  async current(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<OrganisationRow>('select * from org.organisation where id = $1', [ctx.org!.id]);
      return toOrganisation(rows[0]);
    });
  }

  @Patch('current')
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.profile.update')
  @ApiOperation({ summary: 'Edit the organisation profile.' })
  async update(@Ctx() ctx: RequestContext, @Body() body: UpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: existing } = await tx.query<OrganisationRow>('select * from org.organisation where id = $1', [ctx.org!.id]);
      const org = existing[0];
      if (body.registrationNumber !== undefined && org.verification_status === 'verified' && body.registrationNumber !== org.registration_number) {
        throw Errors.conflict('verified_field_locked', 'The registration number is verified. Contact EGA to change it.');
      }
      if ((body.isDiscoverable !== undefined || body.showEdifInSearch !== undefined || body.researchConsent !== undefined) && org.type !== 'smme') {
        throw Errors.invalid('not_applicable', 'Only SMMEs can be shown in supplier search.');
      }
      await validateLocation(tx, body, org.country_code);
      const columns: Record<string, unknown> = {
        legal_name: body.legalName,
        trading_name: body.tradingName,
        legal_structure: body.legalStructure,
        registration_number: body.registrationNumber,
        region_code: body.regionCode,
        industry_code: body.industryCode,
        website: body.website,
        is_discoverable: body.isDiscoverable,
        show_edif_in_search: body.showEdifInSearch,
      };
      const researchChange = body.researchConsent === undefined ? undefined : body.researchConsent ? 'now()' : 'null';
      const changed = Object.entries(columns).filter(([, v]) => v !== undefined);
      const sets = [...changed.map(([k], i) => `${k} = $${i + 2}`), ...(researchChange ? [`research_consent_at = ${researchChange}`] : [])].join(', ');
      const { rows } = await tx.query<OrganisationRow>(
        `update org.organisation set ${sets} where id = $1 returning *`,
        [ctx.org!.id, ...changed.map(([, v]) => v)],
      );
      await this.audit.record(tx, ctx, {
        action: 'organisation.updated',
        entityType: 'organisation',
        entityId: ctx.org!.id,
        metadata: { fields: [...changed.map(([k]) => k), ...(researchChange ? ['research_consent'] : [])], ...(researchChange ? { researchConsent: body.researchConsent } : {}) },
      });
      return toOrganisation(rows[0]);
    });
  }

  @Post('current/verification')
  @HttpCode(201)
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('org.verification.submit')
  @ApiOperation({ summary: 'Ask EGA to verify the organisation.' })
  async submitVerification(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: org } = await tx.query<OrganisationRow>('select * from org.organisation where id = $1', [ctx.org!.id]);
      if (org[0].verification_status === 'verified') throw Errors.conflict('already_verified', 'This organisation is already verified.');
      const { rows: open } = await tx.query(`select 1 from org.verification_case where org_id = $1 and item = 'organisation' and status in ('open', 'info_requested')`, [ctx.org!.id]);
      if (open.length) throw Errors.conflict('verification_in_progress', 'A verification request is already with EGA.');
      const { rows } = await tx.query<{ id: string; status: string; created_at: string }>(
        `insert into org.verification_case (org_id, item) values ($1, 'organisation') returning id, status, created_at`,
        [ctx.org!.id],
      );
      await tx.query(`select org.set_verification_status($1, 'pending')`, [ctx.org!.id]);
      await this.audit.record(tx, ctx, { action: 'verification.requested', entityType: 'verification_case', entityId: rows[0].id });
      return { id: rows[0].id, status: rows[0].status, createdAt: rows[0].created_at };
    });
  }
}
