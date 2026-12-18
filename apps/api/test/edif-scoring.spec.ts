import { describe, expect, it } from 'vitest';
import { bandLevel, overallScore, scoreDimension, type Answer } from '../src/edif/scoring';

const a = (level: number, evidenceQuality: Answer['evidenceQuality'] = 'self_reported', evidenceFromLevel: number | null = null): Answer =>
  ({ indicatorId: String(Math.random()), dimensionId: 'd', level, evidenceQuality, evidenceFromLevel });

describe('EDIF scoring', () => {
  it('reproduces the worked example in the methodology (2.75, Developing)', () => {
    const overall = overallScore([3, 2, 2, 3, 4, 3, 3, 2].map((score) => ({ score, weight: 1 })));
    expect(overall).toBe(2.75);
    expect(bandLevel(overall)).toBe(2);
  });

  it('averages the answers in a dimension', () => {
    expect(scoreDimension('d', [a(2), a(3), a(3)]).calculated).toBe(2.67);
  });

  it('rates confidence from the quality of evidence', () => {
    expect(scoreDimension('d', [a(3), a(3)]).confidence).toBe('low');
    expect(scoreDimension('d', [a(3, 'documented'), a(3)]).confidence).toBe('medium');
    expect(scoreDimension('d', [a(3, 'independently_verified'), a(3, 'independently_verified'), a(3)]).confidence).toBe('high');
    expect(scoreDimension('d', [a(3, 'estimated'), a(3, 'estimated')]).confidence).toBe('low');
  });

  it('caps confidence when a high answer has no evidence', () => {
    const r = scoreDimension('d', [a(5, 'self_reported', 4), a(3, 'independently_verified'), a(3, 'independently_verified')]);
    expect(r.unsupported).toBe(1);
    expect(r.confidence).toBe('low');
  });

  it('keeps bands within 1 to 5', () => {
    expect(bandLevel(1)).toBe(1);
    expect(bandLevel(4.99)).toBe(4);
    expect(bandLevel(5)).toBe(5);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { loadEdifDraft } from '../src/database/setup';
import { createHarness, type Harness } from './helpers';

describe('draft EDIF question set', () => {
  let h: Harness;
  const file = JSON.parse(readFileSync(resolve(__dirname, '../../../packages/db/seed/edif-1.0-draft-indicators.json'), 'utf8'));
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());

  it('loads 40 questions into the 1.0 draft, five per dimension, and never twice', async () => {
    const r = await loadEdifDraft(h.db, file);
    expect(r).toEqual({ version: '1.0', loaded: 40 });
    const { rows } = await h.db.query<{ key: string; n: number }>(
      `select d.key, count(i.id)::int as n from edif.dimension d left join edif.indicator i on i.dimension_id = d.id group by d.key`,
    );
    expect(rows.every((x) => x.n === 5)).toBe(true);
    await expect(loadEdifDraft(h.db, file)).rejects.toThrow(/already has questions/);
    const { rows: fw } = await h.db.query<{ status: string }>('select status from edif.framework');
    expect(fw[0].status).toBe('draft'); // still needs review and sign-off
  });
});
