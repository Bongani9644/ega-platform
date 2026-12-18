/**
 * EGA-EDIF scoring (methodology concept v1.0, sections 5 and 9).
 *
 *  - Each answer is a maturity level from 1 to 5.
 *  - A dimension's calculated score is the average of its answers.
 *  - The overall score is the weighted average of dimension scores; version 1.0 weights them equally.
 *  - Each dimension gets a confidence rating from the quality of its evidence:
 *      high    at least two thirds of answers independently verified
 *      medium  at least half of answers documented or verified
 *      low     otherwise
 *    An answer at or above the indicator's evidence level with no evidence caps confidence at low.
 *  - The band is the level name for the whole part of the score (2.75 is "Developing").
 */

export type EvidenceQuality = 'self_reported' | 'documented' | 'independently_verified' | 'estimated';
export type Confidence = 'low' | 'medium' | 'high';

export interface Answer {
  indicatorId: string;
  dimensionId: string;
  level: number;
  evidenceQuality: EvidenceQuality;
  evidenceFromLevel: number | null;
}

export interface DimensionResult {
  dimensionId: string;
  calculated: number;
  confidence: Confidence;
  unsupported: number; // answers that claim a level needing evidence but have none
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function scoreDimension(dimensionId: string, answers: Answer[]): DimensionResult {
  const mine = answers.filter((a) => a.dimensionId === dimensionId);
  if (!mine.length) throw new Error(`no answers for dimension ${dimensionId}`);
  const calculated = round2(mine.reduce((s, a) => s + a.level, 0) / mine.length);
  const verified = mine.filter((a) => a.evidenceQuality === 'independently_verified').length;
  const evidenced = mine.filter((a) => a.evidenceQuality === 'documented' || a.evidenceQuality === 'independently_verified').length;
  const unsupported = mine.filter((a) => a.evidenceFromLevel != null && a.level >= a.evidenceFromLevel && (a.evidenceQuality === 'self_reported' || a.evidenceQuality === 'estimated')).length;
  let confidence: Confidence = verified * 3 >= mine.length * 2 ? 'high' : evidenced * 2 >= mine.length ? 'medium' : 'low';
  if (unsupported > 0) confidence = 'low';
  return { dimensionId, calculated, confidence, unsupported };
}

export function overallScore(scores: { score: number; weight: number }[]): number {
  const total = scores.reduce((s, x) => s + x.weight, 0);
  return round2(scores.reduce((s, x) => s + x.score * x.weight, 0) / total);
}

export function bandLevel(score: number): number {
  return Math.min(5, Math.max(1, Math.floor(score + 1e-9)));
}
