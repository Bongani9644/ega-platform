import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, Public, RequirePermissions } from '../auth/auth.decorators';
import { AppError, Errors } from '../common/errors';
import { DATABASE, type Database, type Queryable } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { cleanFileName, detectFileType, MAX_UPLOAD_BYTES } from '../documents/file-types';
import { SCANNER_PORT, type ScannerPort } from '../documents/scanner.port';
import { STORAGE_PORT, type StoragePort } from '../documents/storage.port';
import { patchSchema } from '../common/patch-schema';

export const RESEARCH_KINDS = ['report', 'insight', 'policy_commentary'] as const;
export const MEDIA_KINDS = ['article', 'interview', 'podcast', 'video', 'news', 'case_study', 'success_story', 'announcement'] as const;
const KIND = z.enum([...RESEARCH_KINDS, ...MEDIA_KINDS]);
const words = z.array(z.string().trim().min(1).max(60)).max(20);

const Fields = z.object({
  kind: KIND,
  seriesKey: z.string().max(40).nullable().optional(),
  title: z.string().trim().min(5).max(200),
  summary: z.string().trim().max(400).default(''),
  body: z.string().max(100000).default(''),
  transcript: z.string().max(200000).default(''),
  mediaUrl: z.string().trim().url().startsWith('https://', 'Use a secure (https) link.').max(500).nullable().optional(),
  topics: words.default([]),
  tags: words.default([]),
  sectors: words.default([]),
  authorName: z.string().trim().max(120).default(''),
  guestConsent: z.enum(['not_needed', 'received', 'not_received']).default('not_needed'),
  sponsorName: z.string().trim().min(2).max(120).nullable().optional(),
  seoDescription: z.string().trim().max(160).default(''),
  slug: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower-case letters, numbers and hyphens.').max(120).optional(),
});
class CreateDto extends createZodDto(Fields) {}
const Update = patchSchema(Fields).extend({ correctionNote: z.string().trim().min(10).max(1000).optional() });
class UpdateDto extends createZodDto(Update) {}

const Review = z.object({
  decision: z.enum(['publish', 'schedule', 'return']),
  publishAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().trim().max(2000).default(''),
});
class ReviewDto extends createZodDto(Review) {}

const ListQuery = z.object({ area: z.enum(['research', 'media']).optional(), status: z.enum(['draft', 'in_review', 'scheduled', 'published', 'archived']).optional() });
class ListQueryDto extends createZodDto(ListQuery) {}

const PublicQuery = z.object({
  area: z.enum(['research', 'media']).default('media'),
  kind: KIND.optional(),
  series: z.string().max(40).optional(),
  topic: z.string().max(60).optional(),
  sector: z.string().max(60).optional(),
  year: z.preprocess((v) => (v ? Number(v) : undefined), z.number().int().min(2000).max(2100).optional()),
  q: z.string().trim().max(100).default(''),
  limit: z.preprocess((v) => (v ? Number(v) : undefined), z.number().int().min(1).max(100).default(50)),
});
class PublicQueryDto extends createZodDto(PublicQuery) {}

const AREA_OF = (kind: string) => ((RESEARCH_KINDS as readonly string[]).includes(kind) ? 'research' : 'media');

export function slugify(title: string) {
  return title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'item';
}

const COLUMNS = `i.id, i.area, i.kind, i.series_key as "seriesKey", s.name as "seriesName", i.title, i.slug, i.summary, i.body, i.transcript,
  i.media_url as "mediaUrl", i.topics, i.tags, i.sectors, i.author_name as "authorName", i.guest_consent as "guestConsent",
  i.sponsor_name as "sponsorName", i.seo_description as "seoDescription", i.status, i.publish_at as "publishAt",
  coalesce(i.published_at, case when content.is_live(i.status, i.publish_at) then i.publish_at end) as "publishedAt",
  i.updated_at as "updatedAt"`;
const FROM = 'content.item i left join content.series s on s.key = i.series_key';

function mapRule(err: unknown): never {
  const m = (err as Error).message ?? '';
  const code = (err as { code?: string; constraint?: string }).code;
  if (m.includes('invalid_transition')) throw Errors.conflict('invalid_transition', 'That change is not possible at this stage.');
  if (m.includes('reviewer_must_differ')) throw Errors.conflict('reviewer_must_differ', 'Someone other than the person who submitted it must review and publish it.');
  if (m.includes('guest_consent_missing')) throw Errors.conflict('guest_consent_missing', 'A guest\'s signed release must be on file before this can go for review or be published.');
  if (code === '23505' && m.includes('slug')) throw Errors.conflict('slug_taken', 'Another item already uses that web address. Choose a different one.');
  throw err;
}

@ApiTags('Research and media')
@Controller('v1')
export class ContentController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(SCANNER_PORT) private readonly scanner: ScannerPort,
    private readonly audit: AuditService,
  ) {}

  private run<T>(ctx: RequestContext, fn: (tx: Queryable) => Promise<T>) {
    return withContext(this.db, ctx, fn).catch(mapRule);
  }

  private async detail(tx: Queryable, id: string) {
    const { rows } = await tx.query<Record<string, unknown>>(
      `select ${COLUMNS}, i.review_note as "reviewNote", i.created_at as "createdAt",
              cu.full_name as "createdBy", su.full_name as "submittedBy", su.id as "submittedById", au.full_name as "approvedBy"
         from ${FROM} left join iam."user" cu on cu.id = i.created_by left join iam."user" su on su.id = i.submitted_by left join iam."user" au on au.id = i.approved_by
        where i.id = $1`, [id]);
    if (!rows.length) throw Errors.notFound('Content');
    const [file, corrections] = await Promise.all([
      tx.query('select file_name as "fileName", size_bytes as "sizeBytes", scan_status as "scanStatus", uploaded_at as "uploadedAt" from content.file where item_id = $1', [id]),
      tx.query('select note, created_at as "createdAt" from content.correction where item_id = $1 order by created_at', [id]),
    ]);
    return { ...rows[0], file: file.rows[0] ?? null, corrections: corrections.rows };
  }

  private async validate(tx: Queryable, b: Partial<z.infer<typeof Fields>>, kind: string) {
    const area = AREA_OF(kind);
    if (b.seriesKey) {
      if (area !== 'media') throw Errors.invalid('series_not_allowed', 'Series are for EGA Media content.');
      const { rows } = await tx.query('select 1 from content.series where key = $1 and is_active', [b.seriesKey]);
      if (!rows.length) throw Errors.invalid('unknown_series', 'Choose a series from the list.');
    }
    if (b.topics?.length) {
      const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from content.topic where key = any($1)', [b.topics]);
      if (rows[0].n !== new Set(b.topics).size) throw Errors.invalid('unknown_topic', 'Choose topics from the list.');
    }
    return area;
  }

  // ------------------------------------------------------------------ studio (EGA)
  @Get('content-reference')
  @Public()
  @ApiOperation({ summary: 'Series, topics and content types.' })
  async reference() {
    const [series, topics] = await Promise.all([
      this.db.query('select key, name, description, formats from content.series where is_active order by position'),
      this.db.query('select key, name from content.topic order by position'),
    ]);
    return { series: series.rows, topics: topics.rows, researchKinds: RESEARCH_KINDS, mediaKinds: MEDIA_KINDS };
  }

  @Get('content')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @ApiOperation({ summary: 'All research and media content, for the editorial pipeline.' })
  async list(@Ctx() ctx: RequestContext, @Query() q: ListQueryDto) {
    return this.run(ctx, async (tx) => {
      const where = ['true'];
      const params: unknown[] = [];
      if (q.area) { params.push(q.area); where.push(`i.area = $${params.length}`); }
      if (q.status) { params.push(q.status); where.push(`i.status = $${params.length}`); }
      const { rows } = await tx.query(
        `select i.id, i.area, i.kind, i.series_key as "seriesKey", s.name as "seriesName", i.title, i.slug, i.status, i.publish_at as "publishAt",
                i.published_at as "publishedAt", i.updated_at as "updatedAt", i.sponsor_name as "sponsorName", i.guest_consent as "guestConsent",
                su.full_name as "submittedBy", su.id as "submittedById"
           from ${FROM} left join iam."user" su on su.id = i.submitted_by where ${where.join(' and ')} order by i.updated_at desc limit 500`, params);
      return rows;
    });
  }

  @Post('content')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @ApiOperation({ summary: 'Create a draft.' })
  async create(@Ctx() ctx: RequestContext, @Body() b: CreateDto) {
    return this.run(ctx, async (tx) => {
      const area = await this.validate(tx, b, b.kind);
      let slug = b.slug ?? slugify(b.title);
      const { rows: taken } = await tx.query<{ slug: string }>(`select slug from content.item where slug = $1 or slug like $1 || '-%'`, [slug]);
      if (!b.slug && taken.some((t) => t.slug === slug)) {
        let n = 2;
        while (taken.some((t) => t.slug === `${slug}-${n}`)) n++;
        slug = `${slug}-${n}`;
      }
      const { rows } = await tx.query<{ id: string }>(
        `insert into content.item (area, kind, series_key, title, slug, summary, body, transcript, media_url, topics, tags, sectors, author_name, guest_consent,
           sponsor_name, seo_description, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning id`,
        [area, b.kind, b.seriesKey ?? null, b.title, slug, b.summary, b.body, b.transcript, b.mediaUrl ?? null, b.topics, b.tags, b.sectors,
          b.authorName, b.guestConsent, b.sponsorName ?? null, b.seoDescription, ctx.userId],
      );
      await this.audit.record(tx, ctx, { action: 'content.created', entityType: 'content', entityId: rows[0].id, metadata: { title: b.title, kind: b.kind } });
      return this.detail(tx, rows[0].id);
    });
  }

  @Get('content/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  async one(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, (tx) => this.detail(tx, id));
  }

  @Patch('content/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @ApiOperation({ summary: 'Edit content. Published content needs a correction note, which is shown on the page. Scheduled content goes back to draft when edited.' })
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: UpdateDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ status: string; kind: string; area: string }>('select status, kind, area from content.item where id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Content');
      const cur = rows[0];
      const kind = b.kind ?? cur.kind;
      const area = await this.validate(tx, { ...b, seriesKey: b.seriesKey }, kind);
      if (area !== cur.area) throw Errors.invalid('area_locked', 'Research content cannot become media content, or the other way round. Create a new item instead.');
      if (cur.status === 'in_review') throw Errors.conflict('in_review', 'This item is with a reviewer. Ask them to return it before editing.');
      if (cur.status === 'published' || cur.status === 'archived') {
        if (!b.correctionNote) throw Errors.invalid('correction_note_required', 'Published content can only be changed with a correction note, which readers will see.');
        if (b.slug) throw Errors.invalid('slug_locked', 'The web address of published content cannot change.');
      }
      if (b.slug && cur.status !== 'draft') throw Errors.invalid('slug_locked', 'The web address can only change while the item is a draft.');
      const cols: Record<string, unknown> = {
        kind: b.kind, series_key: b.seriesKey, title: b.title, slug: b.slug, summary: b.summary, body: b.body, transcript: b.transcript,
        media_url: b.mediaUrl, topics: b.topics, tags: b.tags, sectors: b.sectors, author_name: b.authorName, guest_consent: b.guestConsent,
        sponsor_name: b.sponsorName, seo_description: b.seoDescription,
      };
      const sets: string[] = [];
      const vals: unknown[] = [id];
      for (const [k, v] of Object.entries(cols)) {
        if (v === undefined) continue;
        vals.push(v);
        sets.push(`${k} = $${vals.length}`);
      }
      if (cur.status === 'scheduled') sets.push(`status = 'draft'`, 'publish_at = null');
      if (sets.length) await tx.query(`update content.item set ${sets.join(', ')} where id = $1`, vals);
      if (b.correctionNote && (cur.status === 'published' || cur.status === 'archived')) {
        await tx.query('insert into content.correction (item_id, note, created_by) values ($1, $2, $3)', [id, b.correctionNote, ctx.userId]);
      }
      await this.audit.record(tx, ctx, { action: b.correctionNote ? 'content.corrected' : 'content.updated', entityType: 'content', entityId: id });
      return this.detail(tx, id);
    });
  }

  @Delete('content/:id')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @ApiOperation({ summary: 'Delete a draft that was never published.' })
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ storage_key: string | null }>(
        `delete from content.item i where i.id = $1 and i.status = 'draft' and i.published_at is null
         returning (select storage_key from content.file f where f.item_id = i.id)`, [id]);
      if (!rows.length) throw Errors.conflict('not_deletable', 'Only drafts that were never published can be deleted. Archive published content instead.');
      if (rows[0].storage_key) await this.storage.remove(rows[0].storage_key).catch(() => undefined);
      await this.audit.record(tx, ctx, { action: 'content.deleted', entityType: 'content', entityId: id });
      return { ok: true };
    });
  }

  @Post('content/:id/submit')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @ApiOperation({ summary: 'Send a draft to a second editor for review.' })
  async submit(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(ctx, async (tx) => {
      const d = await this.detail(tx, id) as Record<string, unknown>;
      if (!String(d.summary ?? '').trim()) throw Errors.invalid('summary_required', 'Add a short summary before sending for review.');
      if (d.kind === 'report' && !d.file) throw Errors.invalid('file_required', 'Attach the report as a PDF before sending for review.');
      if (['podcast', 'video'].includes(String(d.kind)) && !d.mediaUrl) throw Errors.invalid('media_required', 'Add the audio or video link before sending for review.');
      await tx.query(`update content.item set status = 'in_review', review_note = '' where id = $1`, [id]);
      await tx.query('select notify.send($1, $2, $3, $4, $5, $6)', [
        ctx.org!.id, ['content.publish'], 'content.review', `Ready for review: ${d.title}`,
        'An item in the EGA Research and Media studio is waiting for a second editor.', `/app/w/${ctx.org!.id}/content/${id}`,
      ]);
      await this.audit.record(tx, ctx, { action: 'content.submitted', entityType: 'content', entityId: id });
      return this.detail(tx, id);
    });
  }

  @Post('content/:id/review')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.publish')
  @ApiOperation({ summary: 'A second editor publishes now, schedules, or returns the item with notes.' })
  async review(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewDto) {
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ status: string; file_scan: string | null }>(
        'select i.status, f.scan_status as file_scan from content.item i left join content.file f on f.item_id = i.id where i.id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Content');
      if (rows[0].status !== 'in_review') throw Errors.conflict('invalid_transition', 'This item is not waiting for review.');
      if (b.decision === 'return') {
        if (b.note.length < 3) throw Errors.invalid('note_required', 'Tell the author what to change.');
        await tx.query(`update content.item set status = 'draft', review_note = $2 where id = $1`, [id, b.note]);
      } else {
        if (rows[0].file_scan === 'not_scanned') {
          throw Errors.conflict('file_not_scanned', 'The attached file has not been virus-scanned, so it cannot be made public. Scanning must be set up, then the file uploaded again.');
        }
        if (b.decision === 'schedule') {
          if (!b.publishAt || new Date(b.publishAt) <= new Date()) throw Errors.invalid('publish_at_required', 'Choose a future date and time to publish.');
          await tx.query(`update content.item set status = 'scheduled', publish_at = $2, review_note = $3 where id = $1`, [id, b.publishAt, b.note]);
        } else {
          await tx.query(`update content.item set status = 'published', publish_at = null, review_note = $2 where id = $1`, [id, b.note]);
        }
      }
      await this.audit.record(tx, ctx, { action: `content.${b.decision === 'return' ? 'returned' : b.decision === 'schedule' ? 'scheduled' : 'published'}`, entityType: 'content', entityId: id });
      return this.detail(tx, id);
    });
  }

  @Post('content/:id/archive')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.publish')
  @ApiOperation({ summary: 'Take published content off the website, or put it back.' })
  async archive(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: { restore?: boolean }) {
    return this.run(ctx, async (tx) => {
      const to = b?.restore ? 'published' : 'archived';
      const { rows } = await tx.query('update content.item set status = $2 where id = $1 returning id', [id, to]);
      if (!rows.length) throw Errors.notFound('Content');
      await this.audit.record(tx, ctx, { action: `content.${to === 'archived' ? 'archived' : 'restored'}`, entityType: 'content', entityId: id });
      return this.detail(tx, id);
    });
  }

  @Post('content/:id/file')
  @ApiBearerAuth()
  @ApiHeader({ name: 'X-Org-Id', required: true })
  @RequirePermissions('content.write')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiOperation({ summary: 'Attach or replace the PDF of a publication (up to 15 MB). It is virus-scanned; unscanned files are never made public.' })
  async upload(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw Errors.invalid('file_required', 'Choose a PDF to upload.');
    const fileName = cleanFileName(file.originalname);
    const type = detectFileType(fileName, file.buffer);
    if (!type || type.contentType !== 'application/pdf') throw Errors.invalid('file_type_not_allowed', 'Upload a PDF.');
    if (!this.storage.configured) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'storage_not_configured', 'Document storage is not set up yet. An administrator must configure it.');
    const scan = await this.scanner.scan(file.buffer);
    if (scan.status === 'infected') throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'malware_detected', 'This file was flagged by the virus scanner and was not uploaded.');
    return this.run(ctx, async (tx) => {
      const { rows } = await tx.query<{ status: string; old_key: string | null }>(
        'select i.status, f.storage_key as old_key from content.item i left join content.file f on f.item_id = i.id where i.id = $1', [id]);
      if (!rows.length) throw Errors.notFound('Content');
      if (!['draft'].includes(rows[0].status)) throw Errors.conflict('not_editable', 'Files can be changed while the item is a draft.');
      // Stored under EGA's own organisation, like its other files.
      const key = `${ctx.org!.id}/${randomUUID()}`;
      await tx.query(
        `insert into content.file (item_id, file_name, content_type, size_bytes, sha256, storage_key, scan_status, uploaded_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (item_id) do update set file_name = excluded.file_name, size_bytes = excluded.size_bytes, sha256 = excluded.sha256,
           storage_key = excluded.storage_key, scan_status = excluded.scan_status, uploaded_by = excluded.uploaded_by, uploaded_at = now()`,
        [id, fileName, type.contentType, file.size, createHash('sha256').update(file.buffer).digest('hex'), key, scan.status, ctx.userId],
      );
      await this.storage.put(key, file.buffer, type.contentType);
      if (rows[0].old_key) await this.storage.remove(rows[0].old_key).catch(() => undefined);
      await this.audit.record(tx, ctx, { action: 'content.file_uploaded', entityType: 'content', entityId: id, metadata: { scan: scan.status } });
      return this.detail(tx, id);
    });
  }

  // ------------------------------------------------------------------ public website
  @Get('public/content')
  @Public()
  @ApiOperation({ summary: 'Published research or media, newest first, with filters (type, series, topic, sector, year, text).' })
  async publicList(@Query() q: PublicQueryDto) {
    const params: unknown[] = [q.area];
    const where = ['i.area = $1', 'content.is_live(i.status, i.publish_at)'];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    if (q.kind) add('i.kind = ?', q.kind);
    if (q.series) add('i.series_key = ?', q.series);
    if (q.topic) add('? = any(i.topics)', q.topic);
    if (q.sector) add('? = any(i.sectors)', q.sector);
    if (q.year) add('extract(year from coalesce(i.published_at, i.publish_at)) = ?', q.year);
    if (q.q) {
      params.push(`%${q.q.replace(/[%_]/g, '')}%`);
      const p = `$${params.length}`;
      where.push(`(i.title ilike ${p} or i.summary ilike ${p} or array_to_string(i.tags, ' ') ilike ${p})`);
    }
    params.push(q.limit);
    const { rows } = await this.db.query(
      `select i.kind, i.series_key as "seriesKey", s.name as "seriesName", i.title, i.slug, i.summary, i.topics, i.sectors, i.tags,
              i.author_name as "authorName", i.sponsor_name as "sponsorName", i.media_url is not null as "hasMedia",
              coalesce(i.published_at, i.publish_at) as "publishedAt",
              exists (select 1 from content.file f where f.item_id = i.id and f.scan_status = 'clean') as "hasFile"
         from ${FROM} where ${where.join(' and ')} order by coalesce(i.published_at, i.publish_at) desc limit $${params.length}`, params);
    return rows;
  }

  @Get('public/content/:slug')
  @Public()
  @ApiOperation({ summary: 'One published item, with its corrections and sponsorship disclosure.' })
  async publicOne(@Param('slug') slug: string) {
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) throw Errors.notFound('Content');
    const { rows } = await this.db.query<{ id: string } & Record<string, unknown>>(
      `select ${COLUMNS} from ${FROM} where i.slug = $1 and content.is_live(i.status, i.publish_at)`, [slug]);
    if (!rows.length) throw Errors.notFound('Content');
    const { id, ...item } = rows[0];
    const [file, corrections] = await Promise.all([
      this.db.query(`select file_name as "fileName", size_bytes as "sizeBytes" from content.file where item_id = $1 and scan_status = 'clean'`, [id]),
      this.db.query('select note, created_at as "createdAt" from content.correction where item_id = $1 order by created_at', [id]),
    ]);
    return { ...item, status: undefined, publishAt: undefined, file: file.rows[0] ?? null, corrections: corrections.rows };
  }

  @Get('public/content/:slug/file')
  @Public()
  @ApiOperation({ summary: 'Download the PDF of a published item.' })
  async publicFile(@Param('slug') slug: string, @Res() res: Response) {
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) throw Errors.notFound('File');
    const { rows } = await this.db.query<{ storage_key: string; file_name: string; content_type: string }>(
      `select f.storage_key, f.file_name, f.content_type from content.item i join content.file f on f.item_id = i.id
        where i.slug = $1 and content.is_live(i.status, i.publish_at) and f.scan_status = 'clean'`, [slug]);
    if (!rows.length) throw Errors.notFound('File');
    const bytes = await this.storage.get(rows[0].storage_key);
    res.setHeader('Content-Type', rows[0].content_type);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', `attachment; filename="${rows[0].file_name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(rows[0].file_name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.end(bytes);
  }

  @Get('public/series')
  @Public()
  @ApiOperation({ summary: 'EGA Media series, with how many items each has published.' })
  async publicSeries() {
    const { rows } = await this.db.query(
      `select s.key, s.name, s.description, s.formats,
              (select count(*) from content.item i where i.series_key = s.key and content.is_live(i.status, i.publish_at))::int as published
         from content.series s where s.is_active order by s.position`);
    return rows;
  }
}
