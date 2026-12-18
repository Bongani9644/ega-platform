import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';

export const PARTNER_KINDS = ['incubator', 'accelerator', 'business_adviser', 'training_provider', 'mentor', 'professional_services', 'industry_association', 'technology_partner'] as const;
export const FUNDING_TYPES = ['grant', 'loan', 'working_capital', 'development_finance', 'equity', 'angel', 'venture_capital', 'industry_specific', 'government'] as const;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const codes = z.array(z.string().trim().max(60)).max(40);

class PartnerProfileDto extends createZodDto(z.object({
  kinds: z.array(z.enum(PARTNER_KINDS)).max(8).default([]),
  services: codes.default([]),
  regions: codes.default([]),
  specialisations: z.string().trim().max(1000).default(''),
  description: z.string().trim().max(3000).default(''),
  fees: z.string().trim().max(500).default(''),
  accepting: z.boolean().default(true),
})) {}

class FunderProfileDto extends createZodDto(z.object({
  fundingTypes: z.array(z.enum(FUNDING_TYPES)).max(9).default([]),
  minAmount: z.number().min(0).max(1e12).nullable().optional(),
  maxAmount: z.number().min(0).max(1e12).nullable().optional(),
  sectors: codes.default([]),
  regions: codes.default([]),
  description: z.string().trim().max(3000).default(''),
  readinessGuidance: z.string().trim().max(6000).default(''),
})) {}

class DirectoryDto extends createZodDto(z.object({
  kind: z.string().max(40).default(''),
  service: z.string().max(60).default(''),
  region: z.string().max(10).default(''),
  q: z.string().trim().max(100).default(''),
})) {}

class RequestDto extends createZodDto(z.object({
  partnerOrganisationId: z.string().uuid(),
  services: codes.default([]),
  message: z.string().trim().min(10).max(2000),
  shareConfidential: z.boolean().default(false),
  consent: z.literal(true, { errorMap: () => ({ message: 'Agree to share your Business Passport with this partner for the engagement.' }) }),
})) {}

class ReferralDto extends createZodDto(z.object({
  smmeOrganisationId: z.string().uuid(),
  partnerOrganisationId: z.string().uuid(),
  services: codes.default([]),
  message: z.string().trim().min(10).max(2000),
})) {}

class AcceptReferralDto extends createZodDto(z.object({
  decision: z.enum(['accept', 'decline']),
  shareConfidential: z.boolean().default(false),
  consent: z.boolean().default(false),
})) {}

class RespondDto extends createZodDto(z.object({ decision: z.enum(['accept', 'decline']), response: z.string().trim().max(2000).default('') })) {}
class CloseDto extends createZodDto(z.object({ outcome: z.enum(['completed', 'cancelled']), reason: z.string().trim().min(5).max(2000) })) {}
class SessionDto extends createZodDto(z.object({
  interventionKey: z.string().max(60),
  sessionType: z.enum(['advisory', 'training', 'mentoring', 'implementation', 'other']),
  deliveredOn: DATE,
  hours: z.number().min(0).max(1000).default(1),
  description: z.string().trim().min(3).max(3000),
  planItemId: z.string().uuid().nullable().optional(),
})) {}
class ReportDto extends createZodDto(z.object({
  periodLabel: z.string().trim().min(2).max(60),
  progress: z.string().trim().min(10).max(4000),
  nextSteps: z.string().trim().max(2000).default(''),
  concerns: z.string().trim().max(2000).default(''),
})) {}
class ReviewDto extends createZodDto(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(2000).default('') })) {}
class ReviewResponseDto extends createZodDto(z.object({ response: z.string().trim().min(3).max(2000) })) {}

const NAME = (col: string) => `coalesce((select coalesce(o.trading_name, o.legal_name) from org.organisation o where o.id = ${col}), edif.provider_name(${col}), 'Organisation')`;

const ENG_SELECT = `select e.id, e.partner_org_id as "partnerId", ${NAME('e.partner_org_id')} as "partnerName",
    e.smme_org_id as "businessId", ${NAME('e.smme_org_id')} as "businessName",
    (select coalesce(o.is_demo, false) from org.organisation o where o.id = e.smme_org_id) as "businessIsDemo",
    e.origin, case when e.referred_by_org is null then null else ${NAME('e.referred_by_org')} end as "referredBy",
    e.services, e.message, e.status, e.share_tiers as "shareTiers", e.response, e.closed_reason as "closedReason",
    e.created_at as "createdAt", e.accepted_at as "acceptedAt", e.closed_at as "closedAt",
    (select count(*)::int from engage.session s where s.engagement_id = e.id) as sessions,
    (select coalesce(sum(s.hours), 0) from engage.session s where s.engagement_id = e.id)::float as hours,
    (select max(s.delivered_on) from engage.session s where s.engagement_id = e.id)::text as "lastSession"
  from engage.engagement e`;

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  const code = (err as { code?: string }).code;
  if (m.includes('invalid_transition')) throw Errors.conflict('invalid_transition', 'That change is not possible at this stage.');
  if (m.includes('engagement_closed')) throw Errors.conflict('engagement_closed', 'This engagement has ended.');
  if (code === '23505' && m.includes('engagement_open')) throw Errors.conflict('already_open', 'There is already an open request or engagement between this business and this partner.');
  if (m.includes('not_allowed') || code === '42501') throw Errors.forbidden('engagement');
  throw err;
}

@ApiTags('Development partners and support')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1')
export class SupportController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  private async notify(tx: Queryable, org: string, perms: string[], kind: string, title: string, body: string, link: string) {
    await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [org, perms, kind, title, body, link]);
  }

  private async orgName(tx: Queryable, id: string) {
    const { rows } = await tx.query<{ n: string }>(`select ${NAME('$1::uuid')} as n`, [id]);
    return rows[0].n;
  }

  // ------------------------------------------------------------------ profiles
  @Get('partner-profile')
  @RequireOrg()
  async partnerProfile(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query(
        `select kinds, services, regions, specialisations, description, fees, accepting, updated_at as "updatedAt" from engage.partner_profile where org_id = $1`, [ctx.org!.id]);
      return rows[0] ?? null;
    });
  }

  @Put('partner-profile')
  @RequirePermissions('partner.profile.manage')
  @ApiOperation({ summary: 'Your service profile: what you do, which services, where. Shown in the support directory once EGA has verified your organisation.' })
  async savePartnerProfile(@Ctx() ctx: RequestContext, @Body() b: PartnerProfileDto) {
    return this.run(ctx, async (tx) => {
      const { rows: bad } = await tx.query<{ n: number }>('select count(*)::int as n from unnest($1::text[]) k where k not in (select key from edif.intervention)', [b.services]);
      if (bad[0].n) throw Errors.invalid('unknown_service', 'Choose services from the list.');
      await tx.query(
        `insert into engage.partner_profile (org_id, kinds, services, regions, specialisations, description, fees, accepting) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (org_id) do update set kinds = excluded.kinds, services = excluded.services, regions = excluded.regions, specialisations = excluded.specialisations,
           description = excluded.description, fees = excluded.fees, accepting = excluded.accepting, updated_at = now()`,
        [ctx.org!.id, b.kinds, b.services, b.regions, b.specialisations, b.description, b.fees, b.accepting],
      );
      await this.audit.record(tx, ctx, { action: 'partner.profile_updated', entityType: 'organisation', entityId: ctx.org!.id });
      return { ok: true };
    });
  }

  @Get('funder-profile')
  @RequireOrg()
  async funderProfile(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query(
        `select funding_types as "fundingTypes", min_amount::float as "minAmount", max_amount::float as "maxAmount", sectors, regions, description,
                readiness_guidance as "readinessGuidance", updated_at as "updatedAt" from funding.funder_profile where org_id = $1`, [ctx.org!.id]);
      return rows[0] ?? null;
    });
  }

  @Put('funder-profile')
  @RequirePermissions('funder.profile.manage')
  @ApiOperation({ summary: 'Your funding profile: types of funding, amounts, sectors, regions and guidance on getting ready to apply.' })
  async saveFunderProfile(@Ctx() ctx: RequestContext, @Body() b: FunderProfileDto) {
    if (b.minAmount != null && b.maxAmount != null && b.maxAmount < b.minAmount) throw Errors.invalid('invalid_range', 'The largest amount must be at least the smallest.');
    return this.run(ctx, async (tx) => {
      await tx.query(
        `insert into funding.funder_profile (org_id, funding_types, min_amount, max_amount, sectors, regions, description, readiness_guidance) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (org_id) do update set funding_types = excluded.funding_types, min_amount = excluded.min_amount, max_amount = excluded.max_amount, sectors = excluded.sectors,
           regions = excluded.regions, description = excluded.description, readiness_guidance = excluded.readiness_guidance, updated_at = now()`,
        [ctx.org!.id, b.fundingTypes, b.minAmount ?? null, b.maxAmount ?? null, b.sectors, b.regions, b.description, b.readinessGuidance],
      );
      await this.audit.record(tx, ctx, { action: 'funder.profile_updated', entityType: 'organisation', entityId: ctx.org!.id });
      return { ok: true };
    });
  }

  @Get('support-directory')
  @RequireOrg()
  @ApiOperation({ summary: 'Development partners and funders verified by EGA, with their profiles. Ratings appear once a partner has three reviews.' })
  async directory(@Ctx() ctx: RequestContext, @Query() q: DirectoryDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<Record<string, unknown>>('select * from engage.directory($1, $2, $3, $4)', [q.kind, q.service, q.region, q.q]);
      return rows.map((r) => ({
        id: r.id, name: r.name, type: r.type, regionCode: r.region_code, isDemo: r.is_demo,
        partner: r.type === 'partner' ? { kinds: r.kinds, services: r.services, regions: r.regions, specialisations: r.specialisations, description: r.description, fees: r.fees, accepting: r.accepting, reviews: r.reviews, rating: r.rating === null ? null : Number(r.rating) } : null,
        funder: r.type === 'funder' ? { fundingTypes: r.funding_types, minAmount: r.min_amount === null ? null : Number(r.min_amount), maxAmount: r.max_amount === null ? null : Number(r.max_amount), sectors: r.sectors, regions: r.regions, description: r.description, readinessGuidance: r.readiness_guidance } : null,
      }));
    });
  }

  // ------------------------------------------------------------------ engagements
  @Get('engagements')
  @RequireOrg()
  @ApiOperation({ summary: 'Engagements your organisation is part of (EGA: all). Partners do not see EGA referrals until the business accepts them.' })
  async engagements(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => (await tx.query(`${ENG_SELECT} order by (e.status in ('proposed', 'requested')) desc, e.created_at desc limit 300`)).rows);
  }

  @Post('engagements')
  @RequirePermissions('support.request')
  @ApiOperation({ summary: 'A business asks a verified partner for support, agreeing to share its Passport with that partner for the engagement if it accepts.' })
  async request(@Ctx() ctx: RequestContext, @Body() b: RequestDto) {
    return this.run(ctx, async (tx) => {
      const { rows: p } = await tx.query<{ accepting: boolean }>('select accepting from engage.directory($1, $2, $3, $4) where id = $5', ['partner', '', '', '', b.partnerOrganisationId]);
      if (!p.length) throw Errors.notFound('Development partner');
      if (!p[0].accepting) throw Errors.conflict('not_accepting', 'This partner is not taking on new businesses at the moment.');
      const { rows } = await tx.query<{ id: string }>(
        `insert into engage.engagement (partner_org_id, smme_org_id, origin, services, message, status, smme_consent_at, share_tiers, created_by)
         values ($1, $2, 'business_request', $3, $4, 'requested', now(), $5, $6) returning id`,
        [b.partnerOrganisationId, ctx.org!.id, b.services, b.message, b.shareConfidential ? ['platform', 'shared', 'confidential'] : ['platform', 'shared'], ctx.userId],
      );
      const me = await this.orgName(tx, ctx.org!.id);
      await this.notify(tx, b.partnerOrganisationId, ['engagements.manage'], 'engagement.requested', `${me} asks for your support`, `${me} asked for support through EGA Connect: "${b.message}"`, `/app/w/${b.partnerOrganisationId}/engagements/${rows[0].id}`);
      await this.audit.record(tx, ctx, { action: 'engagement.requested', entityType: 'engagement', entityId: rows[0].id, metadata: { partner: b.partnerOrganisationId } });
      return this.detail(tx, ctx, rows[0].id);
    });
  }

  @Post('engagements/referrals')
  @RequirePermissions('engagements.refer')
  @ApiOperation({ summary: 'EGA suggests a partner to a business. Nothing is shared and the partner is not told until the business accepts.' })
  async refer(@Ctx() ctx: RequestContext, @Body() b: ReferralDto) {
    return this.run(ctx, async (tx) => {
      const { rows: p } = await tx.query('select 1 from engage.directory($1, $2, $3, $4) where id = $5', ['partner', '', '', '', b.partnerOrganisationId]);
      if (!p.length) throw Errors.notFound('Development partner');
      const { rows: s } = await tx.query(`select 1 from org.organisation where id = $1 and type = 'smme'`, [b.smmeOrganisationId]);
      if (!s.length) throw Errors.notFound('Business');
      const { rows } = await tx.query<{ id: string }>(
        `insert into engage.engagement (partner_org_id, smme_org_id, origin, referred_by_org, services, message, status, created_by)
         values ($1, $2, 'ega_referral', $3, $4, $5, 'proposed', $6) returning id`,
        [b.partnerOrganisationId, b.smmeOrganisationId, ctx.org!.id, b.services, b.message, ctx.userId],
      );
      const partner = await this.orgName(tx, b.partnerOrganisationId);
      await this.notify(tx, b.smmeOrganisationId, ['support.request'], 'engagement.referred', `EGA suggests ${partner} to support your business`,
        `EGA thinks ${partner} could help: "${b.message}" Nothing is shared with them unless you accept.`, `/app/w/${b.smmeOrganisationId}/engagements/${rows[0].id}`);
      await this.audit.record(tx, ctx, { action: 'engagement.referred', entityType: 'engagement', entityId: rows[0].id, metadata: { partner: b.partnerOrganisationId, business: b.smmeOrganisationId } });
      return this.detail(tx, ctx, rows[0].id);
    });
  }

  @Get('engagements/:id')
  @RequireOrg()
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, (tx) => this.detail(tx, ctx, id));
  }

  private async detail(tx: Queryable, ctx: RequestContext, id: string) {
    const { rows } = await tx.query<Record<string, unknown> & { partnerId: string; businessId: string; status: string; message: string }>(`${ENG_SELECT} where e.id = $1`, [id]);
    if (!rows.length) throw Errors.notFound('Engagement');
    const e = rows[0];
    const [sessions, reports, review, plan] = await Promise.all([
      tx.query(`select s.id, s.intervention_key as "interventionKey", i.name as "interventionName", s.session_type as "sessionType", s.delivered_on::text as "deliveredOn",
                       s.hours::float as hours, s.description, s.plan_item_id as "planItemId", u.full_name as "recordedBy"
                  from engage.session s join edif.intervention i on i.key = s.intervention_key left join iam."user" u on u.id = s.recorded_by
                 where s.engagement_id = $1 order by s.delivered_on desc`, [id]),
      tx.query(`select r.id, r.period_label as "periodLabel", r.progress, r.next_steps as "nextSteps", r.concerns, r.created_at as "createdAt", u.full_name as "writtenBy"
                  from engage.progress_report r left join iam."user" u on u.id = r.created_by where r.engagement_id = $1 order by r.created_at desc`, [id]),
      tx.query(`select rating, comment, partner_response as "partnerResponse", created_at as "createdAt" from engage.review where engagement_id = $1`, [id]),
      tx.query(`select id, action, gap, status, target_date::text as "targetDate", progress_note as "progressNote" from engage.plan_actions($1)`, [id]),
    ]);
    const org = ctx.org!;
    const side = org.id === e.businessId ? 'business' : org.id === e.partnerId ? 'partner' : org.type === 'ega' ? 'ega' : 'other';
    return {
      ...e,
      yourSide: side,
      sessions: sessions.rows,
      reports: reports.rows,
      review: review.rows[0] ?? null,
      planActions: e.status === 'active' || side !== 'partner' ? plan.rows : [],
      can: {
        acceptReferral: side === 'business' && e.status === 'proposed' && org.permissions.has('support.request'),
        respond: side === 'partner' && e.status === 'requested' && org.permissions.has('engagements.manage'),
        record: side === 'partner' && e.status === 'active' && org.permissions.has('engagements.manage'),
        close: e.status === 'active' && ((side === 'partner' && org.permissions.has('engagements.manage')) || (side === 'business' && org.permissions.has('support.request'))),
        withdraw: (side === 'business' && e.status === 'requested' && org.permissions.has('support.request')) || (side === 'ega' && e.status === 'proposed'),
        review: side === 'business' && e.status === 'completed' && !review.rows.length && org.permissions.has('support.request'),
        respondToReview: side === 'partner' && !!review.rows.length && !(review.rows[0] as { partnerResponse: string }).partnerResponse && org.permissions.has('engagements.manage'),
        viewPassport: side === 'partner' && e.status === 'active',
      },
    };
  }

  @Post('engagements/:id/referral-answer')
  @HttpCode(200)
  @RequirePermissions('support.request')
  @ApiOperation({ summary: 'The business accepts an EGA referral (agreeing to share with the partner if it accepts) or declines it.' })
  async answerReferral(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: AcceptReferralDto) {
    if (b.decision === 'accept' && !b.consent) throw Errors.invalid('consent_required', 'Agree to share your Business Passport with this partner for the engagement.');
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (e.yourSide !== 'business') throw Errors.notFound('Engagement');
      if (b.decision === 'accept') {
        await tx.query(`update engage.engagement set status = 'requested', share_tiers = $2 where id = $1`, [id, b.shareConfidential ? ['platform', 'shared', 'confidential'] : ['platform', 'shared']]);
        const me = await this.orgName(tx, ctx.org!.id);
        await this.notify(tx, e.partnerId, ['engagements.manage'], 'engagement.requested', `${me} asks for your support (referred by EGA)`, `EGA referred ${me} to you and the business asks for your support: "${String(e.message)}"`, `/app/w/${e.partnerId}/engagements/${id}`);
      } else {
        await tx.query(`update engage.engagement set status = 'cancelled', closed_reason = 'The business declined the referral.' where id = $1`, [id]);
      }
      await this.audit.record(tx, ctx, { action: `engagement.referral_${b.decision === 'accept' ? 'accepted' : 'declined'}`, entityType: 'engagement', entityId: id });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('engagements/:id/response')
  @HttpCode(200)
  @RequirePermissions('engagements.manage')
  @ApiOperation({ summary: 'The partner accepts (the business\'s agreement then opens its shared information to the partner for this engagement only) or declines.' })
  async respond(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: RespondDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (e.yourSide !== 'partner') throw Errors.notFound('Engagement');
      await tx.query('update engage.engagement set status = $2, response = $3 where id = $1', [id, b.decision === 'accept' ? 'active' : 'declined', b.response]);
      const me = await this.orgName(tx, ctx.org!.id);
      await this.notify(tx, e.businessId, ['support.request', 'org.profile.read'], `engagement.${b.decision === 'accept' ? 'accepted' : 'declined'}`,
        b.decision === 'accept' ? `${me} accepted your request for support` : `${me} cannot take on your request`,
        b.decision === 'accept' ? `${me} will now see the parts of your Business Passport you agreed to share, for this engagement only.${b.response ? ` Their note: "${b.response}"` : ''}` : `${me} declined.${b.response ? ` Their note: "${b.response}"` : ''} Nothing was shared.`,
        `/app/w/${e.businessId}/engagements/${id}`);
      await this.audit.record(tx, ctx, { action: `engagement.${b.decision === 'accept' ? 'accepted' : 'declined'}`, entityType: 'engagement', entityId: id });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('engagements/:id/close')
  @HttpCode(200)
  @RequireOrg()
  @ApiOperation({ summary: 'End an active engagement (completed or cancelled, with a reason), or withdraw a request. Sharing with the partner ends at once.' })
  async close(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: CloseDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (!e.can.close && !e.can.withdraw) throw Errors.forbidden('engagement');
      const to = e.status === 'active' ? b.outcome : 'cancelled';
      await tx.query('update engage.engagement set status = $2, closed_reason = $3 where id = $1', [id, to, b.reason]);
      const other = e.yourSide === 'partner' ? e.businessId : e.partnerId;
      if (e.status !== 'proposed') {
        const me = await this.orgName(tx, ctx.org!.id);
        await this.notify(tx, other, e.yourSide === 'partner' ? ['support.request', 'org.profile.read'] : ['engagements.manage'], `engagement.${to}`,
          `${me} ${to === 'completed' ? 'marked your engagement as completed' : 'ended the engagement'}`, `Reason: "${b.reason}". Sharing for this engagement has ended.`, `/app/w/${other}/engagements/${id}`);
      }
      await this.audit.record(tx, ctx, { action: `engagement.${to}`, entityType: 'engagement', entityId: id, metadata: { reason: b.reason } });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('engagements/:id/sessions')
  @RequirePermissions('engagements.manage')
  @ApiOperation({ summary: 'Record a session or intervention delivered in an active engagement. The business sees it.' })
  async addSession(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: SessionDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (!e.can.record) throw Errors.conflict('not_active', 'Sessions can be recorded while the engagement is active.');
      const { rows: iv } = await tx.query('select 1 from edif.intervention where key = $1', [b.interventionKey]);
      if (!iv.length) throw Errors.invalid('unknown_option', 'Choose a type of support from the list.');
      if (b.planItemId && !(e.planActions as { id: string }[]).some((p) => p.id === b.planItemId)) throw Errors.invalid('invalid_plan_item', 'Choose one of the plan actions the business named you for.');
      await tx.query(
        `insert into engage.session (engagement_id, intervention_key, session_type, delivered_on, hours, description, plan_item_id, recorded_by) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, b.interventionKey, b.sessionType, b.deliveredOn, b.hours, b.description, b.planItemId ?? null, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'engagement.session_recorded', entityType: 'engagement', entityId: id, metadata: { interventionKey: b.interventionKey } });
      return this.detail(tx, ctx, id);
    });
  }

  @Delete('engagement-sessions/:id')
  @RequirePermissions('engagements.manage')
  async deleteSession(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ engagement_id: string }>('delete from engage.session where id = $1 returning engagement_id', [id]);
      if (!rows.length) throw Errors.notFound('Session');
      await this.audit.record(tx, ctx, { action: 'engagement.session_removed', entityType: 'engagement', entityId: rows[0].engagement_id });
      return this.detail(tx, ctx, rows[0].engagement_id);
    });
  }

  @Post('engagements/:id/reports')
  @RequirePermissions('engagements.manage')
  @ApiOperation({ summary: 'Write a progress report for the business.' })
  async addReport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReportDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (!e.can.record) throw Errors.conflict('not_active', 'Reports can be written while the engagement is active.');
      await tx.query('insert into engage.progress_report (engagement_id, period_label, progress, next_steps, concerns, created_by) values ($1, $2, $3, $4, $5, $6)',
        [id, b.periodLabel, b.progress, b.nextSteps, b.concerns, ctx.userId]);
      const me = await this.orgName(tx, ctx.org!.id);
      await this.notify(tx, e.businessId, ['support.request', 'org.profile.read'], 'engagement.report', `New progress report from ${me}`, `${me} wrote a progress report for ${b.periodLabel}.`, `/app/w/${e.businessId}/engagements/${id}`);
      await this.audit.record(tx, ctx, { action: 'engagement.report_written', entityType: 'engagement', entityId: id });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('engagements/:id/review')
  @RequirePermissions('support.request')
  @ApiOperation({ summary: 'The business rates a completed engagement. A partner\'s average shows in the directory once it has three reviews.' })
  async review(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (!e.can.review) throw Errors.conflict('cannot_review', 'You can review an engagement once it is completed, and only once.');
      await tx.query('insert into engage.review (engagement_id, rating, comment, created_by) values ($1, $2, $3, $4)', [id, b.rating, b.comment, ctx.userId]);
      const me = await this.orgName(tx, ctx.org!.id);
      await this.notify(tx, e.partnerId, ['engagements.manage'], 'engagement.reviewed', `${me} reviewed your support`, `${me} gave ${b.rating} out of 5. You can respond once.`, `/app/w/${e.partnerId}/engagements/${id}`);
      await this.audit.record(tx, ctx, { action: 'engagement.reviewed', entityType: 'engagement', entityId: id, metadata: { rating: b.rating } });
      return this.detail(tx, ctx, id);
    });
  }

  @Post('engagements/:id/review/response')
  @RequirePermissions('engagements.manage')
  async respondToReview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewResponseDto) {
    return this.run(ctx, async (tx) => {
      const e = await this.detail(tx, ctx, id);
      if (!e.can.respondToReview) throw Errors.conflict('cannot_respond', 'You can respond to a review once.');
      await tx.query('update engage.review set partner_response = $2 where engagement_id = $1', [id, b.response]);
      return this.detail(tx, ctx, id);
    });
  }

  @Get('partner/businesses')
  @RequireOrg()
  @ApiOperation({ summary: 'For partners: every business you support, from programme assignments and direct engagements.' })
  async businesses(@Ctx() ctx: RequestContext) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query(
        `select 'engagement' as route, e.id as "routeId", e.smme_org_id as "businessId", ${NAME('e.smme_org_id')} as "businessName", null as "programmeTitle", null as "programmeId",
                (select count(*)::int from engage.session s where s.engagement_id = e.id) as sessions,
                (select max(s.delivered_on)::text from engage.session s where s.engagement_id = e.id) as "lastSession"
           from engage.engagement e where e.partner_org_id = $1 and e.status = 'active'
         union all
         select 'programme', b.id, b.org_id, ${NAME('b.org_id')}, p.title, p.id,
                (select count(*)::int from prog.delivery d where d.beneficiary_id = b.id and d.delivered_by_org = $1),
                (select max(d.delivered_on)::text from prog.delivery d where d.beneficiary_id = b.id and d.delivered_by_org = $1)
           from prog.partner_assignment a join prog.beneficiary b on b.id = a.beneficiary_id join prog.programme p on p.id = a.programme_id
          where a.partner_org_id = $1 and b.status = 'active' and p.status = 'active'
          order by 4`, [ctx.org!.id]);
      return rows;
    });
  }
}
