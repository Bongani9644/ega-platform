/// <reference types="multer" />
import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Ctx, RequireOrg, RequirePermissions } from '../auth/auth.decorators';
import { AppError, Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';
import { withContext, type RequestContext } from '../database/request-context';
import { logDataAccess } from '../passport/passport.controller';
import { TIERS } from '../passport/passport.service';
import { cleanFileName, detectFileType, MAX_UPLOAD_BYTES } from './file-types';
import { SCANNER_PORT, type ScannerPort } from './scanner.port';
import { STORAGE_PORT, type StoragePort } from './storage.port';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.');

const UploadFields = z.object({
  categoryKey: z.string().min(2).max(40),
  title: z.string().trim().min(2).max(150).optional(),
  tier: z.enum(TIERS).optional(),
  expiresOn: dateString.optional(),
  supersedesId: z.string().uuid().optional(),
});
class UploadFieldsDto extends createZodDto(UploadFields) {}

const UpdateSchema = z
  .object({
    title: z.string().trim().min(2).max(150).optional(),
    tier: z.enum(TIERS).optional(),
    expiresOn: dateString.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to change.');
class UpdateDto extends createZodDto(UpdateSchema) {}

const DOC_COLUMNS = `d.id, d.category_key as "categoryKey", c.name as "categoryName", d.title, d.file_name as "fileName",
  d.content_type as "contentType", d.size_bytes::int as "sizeBytes", d.tier, d.scan_status as "scanStatus",
  d.verification_status as "verificationStatus", d.expires_on as "expiresOn", d.supersedes_id as "supersedesId",
  d.created_at as "createdAt", u.full_name as "uploadedBy"`;
const DOC_FROM = `doc.document d join config.document_category c on c.key = d.category_key left join iam."user" u on u.id = d.uploaded_by`;

@ApiTags('Documents')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Org-Id', required: true })
@Controller('v1/documents')
export class DocumentsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(SCANNER_PORT) private readonly scanner: ScannerPort,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions('org.profile.read')
  @ApiOperation({ summary: "The organisation's documents (newest first), with the categories that apply to it." })
  async list(@Ctx() ctx: RequestContext) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: documents } = await tx.query(`select ${DOC_COLUMNS} from ${DOC_FROM} where d.org_id = $1 and d.deleted_at is null order by d.created_at desc`, [ctx.org!.id]);
      const { rows: categories } = await tx.query(
        `select c.key, c.name, c.default_tier as "defaultTier", c.is_required as required, c.has_expiry as "hasExpiry"
           from config.document_category c, org.organisation o
          where o.id = $1 and (c.country_code is null or c.country_code = o.country_code) order by c.position`,
        [ctx.org!.id],
      );
      return { documents, categories, scanning: this.scanner.configured, storage: this.storage.configured };
    });
  }

  @Post()
  @RequirePermissions('documents.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, categoryKey: { type: 'string' }, title: { type: 'string' }, tier: { type: 'string' }, expiresOn: { type: 'string' }, supersedesId: { type: 'string' } }, required: ['file', 'categoryKey'] } })
  @ApiOperation({ summary: 'Upload a document (PDF, PNG, JPG, DOCX or XLSX, up to 15 MB). It is scanned for malware before it is stored.' })
  async upload(@Ctx() ctx: RequestContext, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: UploadFieldsDto) {
    if (!file) throw Errors.invalid('file_required', 'Choose a file to upload.');
    const fileName = cleanFileName(file.originalname);
    const type = detectFileType(fileName, file.buffer);
    if (!type) throw Errors.invalid('file_type_not_allowed', 'Upload a PDF, PNG, JPG, DOCX or XLSX file. The file content must match its extension.');
    if (!this.storage.configured) {
      throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'storage_not_configured', 'Document storage is not set up yet. An administrator must configure it.');
    }

    const scan = await this.scanner.scan(file.buffer);
    if (scan.status === 'infected') {
      await withContext(this.db, ctx, (tx) =>
        this.audit.record(tx, ctx, { action: 'document.rejected_malware', entityType: 'document', metadata: { fileName, signature: scan.signature } }),
      );
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'malware_detected', 'This file was flagged by the virus scanner and was not uploaded.');
    }

    const id = randomUUID();
    const storageKey = `${ctx.org!.id}/${id}`;
    return withContext(this.db, ctx, async (tx) => {
      const { rows: cat } = await tx.query<{ name: string; default_tier: string }>(
        `select c.name, c.default_tier from config.document_category c, org.organisation o
          where c.key = $1 and o.id = $2 and (c.country_code is null or c.country_code = o.country_code)`,
        [body.categoryKey, ctx.org!.id],
      );
      if (!cat.length) throw Errors.invalid('invalid_category', 'Choose a document type from the list.');
      if (body.supersedesId) {
        const { rows } = await tx.query('select 1 from doc.document where id = $1 and org_id = $2 and deleted_at is null', [body.supersedesId, ctx.org!.id]);
        if (!rows.length) throw Errors.notFound('Document to replace');
      }
      await tx.query(
        `insert into doc.document (id, org_id, category_key, title, file_name, content_type, size_bytes, sha256, storage_key, tier, scan_status, expires_on, supersedes_id, uploaded_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [id, ctx.org!.id, body.categoryKey, body.title ?? cat[0].name, fileName, type.contentType, file.size,
         createHash('sha256').update(file.buffer).digest('hex'), storageKey, body.tier ?? cat[0].default_tier, scan.status,
         body.expiresOn ?? null, body.supersedesId ?? null, ctx.userId],
      );
      if (body.supersedesId) {
        // The newer version replaces the old one; the old one leaves the Passport but stays in the audit trail.
        await tx.query('update doc.document set deleted_at = now(), deleted_by = $2 where id = $1', [body.supersedesId, ctx.userId]);
        await tx.query('update passport.field_value set evidence_document_id = $1 where org_id = $2 and evidence_document_id = $3', [id, ctx.org!.id, body.supersedesId]);
      }
      // Stored last: if the database write fails, nothing is left behind in storage.
      await this.storage.put(storageKey, file.buffer, type.contentType);
      await this.audit.record(tx, ctx, { action: 'document.uploaded', entityType: 'document', entityId: id, metadata: { category: body.categoryKey, scan: scan.status } });
      const { rows } = await tx.query(`select ${DOC_COLUMNS} from ${DOC_FROM} where d.id = $1`, [id]);
      return rows[0];
    });
  }

  @Patch(':id')
  @RequirePermissions('documents.manage')
  @ApiOperation({ summary: 'Rename a document, change who can see it, or set its expiry date.' })
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateDto) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        `update doc.document set title = coalesce($3, title), tier = coalesce($4, tier),
                expires_on = case when $5 then $6::date else expires_on end
          where id = $1 and org_id = $2 and deleted_at is null returning id`,
        [id, ctx.org!.id, body.title ?? null, body.tier ?? null, body.expiresOn !== undefined, body.expiresOn ?? null],
      );
      if (!rows.length) throw Errors.notFound('Document');
      await this.audit.record(tx, ctx, { action: 'document.updated', entityType: 'document', entityId: id, metadata: { fields: Object.keys(body) } });
      const { rows: doc } = await tx.query(`select ${DOC_COLUMNS} from ${DOC_FROM} where d.id = $1`, [id]);
      return doc[0];
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('documents.manage')
  @ApiOperation({ summary: 'Remove a document from the Passport. Other organisations lose access immediately.' })
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query(
        'update doc.document set deleted_at = now(), deleted_by = $3 where id = $1 and org_id = $2 and deleted_at is null returning id',
        [id, ctx.org!.id, ctx.userId],
      );
      if (!rows.length) throw Errors.notFound('Document');
      await tx.query('update passport.field_value set evidence_document_id = null where org_id = $1 and evidence_document_id = $2', [ctx.org!.id, id]);
      await this.audit.record(tx, ctx, { action: 'document.deleted', entityType: 'document', entityId: id });
    });
  }

  @Post(':id/verification')
  @HttpCode(201)
  @RequirePermissions('org.verification.submit')
  @ApiOperation({ summary: 'Ask EGA to verify a document.' })
  async requestVerification(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return withContext(this.db, ctx, async (tx) => {
      const { rows: doc } = await tx.query<{ verification_status: string }>('select verification_status from doc.document where id = $1 and org_id = $2 and deleted_at is null', [id, ctx.org!.id]);
      if (!doc.length) throw Errors.notFound('Document');
      if (doc[0].verification_status === 'verified') throw Errors.conflict('already_verified', 'This document is already verified.');
      if (doc[0].verification_status === 'pending') throw Errors.conflict('verification_in_progress', 'This document is already with EGA for verification.');
      const { rows } = await tx.query<{ id: string }>(`insert into org.verification_case (org_id, item, document_id) values ($1, 'document', $2) returning id`, [ctx.org!.id, id]);
      await tx.query(`select doc.set_verification_status($1, 'pending')`, [id]);
      await this.audit.record(tx, ctx, { action: 'verification.requested', entityType: 'verification_case', entityId: rows[0].id, metadata: { documentId: id } });
      return { id: rows[0].id, status: 'open' };
    });
  }

  @Get(':id/download')
  @RequireOrg()
  @ApiOperation({ summary: 'Download a document: your own, or one an SMME shares with you (logged for the SMME).' })
  async download(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await withContext(this.db, ctx, async (tx) => {
      const { rows } = await tx.query<{ org_id: string; storage_key: string; file_name: string; content_type: string; tier: string }>(
        'select org_id, storage_key, file_name, content_type, tier from doc.document where id = $1 and deleted_at is null',
        [id],
      );
      if (!rows.length) throw Errors.notFound('Document');
      const d = rows[0];
      const own = d.org_id === ctx.org!.id;
      if (!own && !ctx.org!.permissions.has('passport.view_shared')) throw Errors.forbidden('passport.view_shared');
      if (own && !ctx.org!.permissions.has('org.profile.read')) throw Errors.forbidden('org.profile.read');
      await logDataAccess(tx, ctx, d.org_id, [d.tier], `document:${id}`, 'Document downloaded');
      await this.audit.record(tx, ctx, { action: 'document.downloaded', entityType: 'document', entityId: id, orgId: ctx.org!.id });
      return d;
    });
    const bytes = await this.storage.get(doc.storage_key);
    res.setHeader('Content-Type', doc.content_type);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', `attachment; filename="${doc.file_name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(bytes);
  }
}
