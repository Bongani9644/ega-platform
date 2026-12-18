import { Injectable } from '@nestjs/common';
import { Errors } from '../common/errors';
import type { Queryable } from '../database/database';

export const TIERS = ['public', 'platform', 'shared', 'confidential'] as const;
export type Tier = (typeof TIERS)[number];

export interface FieldDef {
  key: string;
  section_key: string;
  label: string;
  help: string;
  field_type: 'text' | 'longtext' | 'integer' | 'percent' | 'select' | 'date' | 'url';
  options: { value: string; label: string }[] | null;
  default_tier: Tier;
  is_required: boolean;
  position: number;
}

interface SectionDef {
  key: string;
  name: string;
  description: string;
  position: number;
  is_optional: boolean;
}

interface ValueRow {
  field_key: string;
  value: unknown;
  tier: Tier;
  evidence_document_id: string | null;
  evidence_status: string | null;
  evidence_title: string | null;
  updated_at: string;
  updated_by_name: string | null;
}

export interface CategoryDef {
  key: string;
  name: string;
  default_tier: Tier;
  is_required: boolean;
  has_expiry: boolean;
}

/** Fields and document categories that apply to an organisation, given its country. */
export async function loadDefinition(tx: Queryable, countryCode: string) {
  const { rows: sections } = await tx.query<SectionDef>('select * from config.passport_section order by position');
  const { rows: fields } = await tx.query<FieldDef>(
    `select f.* from config.passport_field f
      where f.country_code is null or f.country_code = $1
      order by f.position`,
    [countryCode],
  );
  const { rows: categories } = await tx.query<CategoryDef>(
    `select key, name, default_tier, is_required, has_expiry from config.document_category
      where country_code is null or country_code = $1 order by position`,
    [countryCode],
  );
  return { sections, fields, categories };
}

/** Validates and normalises one value against its field definition. */
export function normaliseValue(def: FieldDef, raw: unknown): unknown {
  const bad = (msg: string) => Errors.invalid('invalid_value', `${def.label}: ${msg}`);
  switch (def.field_type) {
    case 'text':
    case 'longtext': {
      if (typeof raw !== 'string') throw bad('enter text.');
      const v = raw.trim();
      const max = def.field_type === 'text' ? 300 : 4000;
      if (!v) throw bad('enter text or clear the field.');
      if (v.length > max) throw bad(`keep it under ${max} characters.`);
      return v;
    }
    case 'integer': {
      const n = typeof raw === 'string' ? Number(raw) : raw;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 10_000_000) throw bad('enter a whole number.');
      if (def.key === 'company.year_established' && (n < 1800 || n > new Date().getFullYear())) throw bad('enter a year from 1800 to this year.');
      return n;
    }
    case 'percent': {
      const n = typeof raw === 'string' ? Number(raw) : raw;
      if (typeof n !== 'number' || Number.isNaN(n) || n < 0 || n > 100) throw bad('enter a percentage from 0 to 100.');
      return Math.round(n * 100) / 100;
    }
    case 'select': {
      if (typeof raw !== 'string' || !def.options?.some((o) => o.value === raw)) throw bad('choose one of the options.');
      return raw;
    }
    case 'date': {
      if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) throw bad('enter a date.');
      return raw;
    }
    case 'url': {
      if (typeof raw !== 'string') throw bad('enter a web address.');
      let u: URL;
      try {
        u = new URL(raw.trim());
      } catch {
        throw bad('enter a full web address starting with https://');
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('enter a web address starting with https://');
      return u.toString();
    }
  }
}

export function evidenceLevel(row: Pick<ValueRow, 'evidence_document_id' | 'evidence_status'>): 'self_declared' | 'documentary' | 'verified' {
  if (!row.evidence_document_id) return 'self_declared';
  return row.evidence_status === 'verified' ? 'verified' : 'documentary';
}

@Injectable()
export class PassportService {
  /**
   * The Passport of an organisation as the current workspace may see it.
   * Row-level security already removes what the viewer may not see; `onlyTiers` narrows further for previews.
   */
  async build(tx: Queryable, orgId: string, countryCode: string, onlyTiers?: Tier[]) {
    const def = await loadDefinition(tx, countryCode);
    const { rows: values } = await tx.query<ValueRow>(
      `select v.field_key, v.value, v.tier, v.evidence_document_id, v.updated_at,
              d.verification_status as evidence_status, d.title as evidence_title, u.full_name as updated_by_name
         from passport.field_value v
         left join doc.document d on d.id = v.evidence_document_id and d.deleted_at is null
         left join iam."user" u on u.id = v.updated_by
        where v.org_id = $1`,
      [orgId],
    );
    const byKey = new Map(values.filter((v) => !onlyTiers || onlyTiers.includes(v.tier)).map((v) => [v.field_key, v]));
    const { rows: docs } = await tx.query<{ category_key: string; n: number }>(
      `select category_key, count(*)::int as n from doc.document where org_id = $1 and deleted_at is null
         ${onlyTiers ? 'and tier = any($2)' : ''} group by category_key`,
      onlyTiers ? [orgId, onlyTiers] : [orgId],
    );
    const docCount = new Map(docs.map((d) => [d.category_key, d.n]));

    const missing: string[] = [];
    let required = 0;
    let done = 0;
    const sections = def.sections
      .map((s) => {
        const fields = def.fields
          .filter((f) => f.section_key === s.key)
          .map((f) => {
            const v = byKey.get(f.key);
            if (f.is_required) {
              required++;
              if (v) done++;
              else missing.push(f.label);
            }
            return {
              key: f.key,
              label: f.label,
              help: f.help,
              type: f.field_type,
              options: f.options,
              required: f.is_required,
              defaultTier: f.default_tier,
              value: v?.value ?? null,
              tier: v?.tier ?? f.default_tier,
              hasValue: !!v,
              evidence: v
                ? { level: evidenceLevel(v), documentId: v.evidence_document_id, documentTitle: v.evidence_title }
                : null,
              updatedAt: v?.updated_at ?? null,
              updatedBy: v?.updated_by_name ?? null,
            };
          });
        const requiredFields = fields.filter((f) => f.required);
        return {
          key: s.key,
          name: s.name,
          description: s.description,
          optional: s.is_optional,
          complete: requiredFields.every((f) => f.hasValue) && fields.some((f) => f.hasValue),
          started: fields.some((f) => f.hasValue),
          lastUpdated: fields.reduce<string | null>((max, f) => (f.updatedAt && (!max || f.updatedAt > max) ? f.updatedAt : max), null),
          fields,
        };
      });
    for (const c of def.categories.filter((c) => c.is_required)) {
      required++;
      if (docCount.get(c.key)) done++;
      else missing.push(c.name);
    }
    return {
      sections,
      documentCategories: def.categories.map((c) => ({
        key: c.key,
        name: c.name,
        defaultTier: c.default_tier,
        required: c.is_required,
        hasExpiry: c.has_expiry,
        count: docCount.get(c.key) ?? 0,
      })),
      completeness: { percent: required ? Math.round((done / required) * 100) : 0, missing },
    };
  }
}
