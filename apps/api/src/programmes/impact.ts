import type { Queryable } from '../database/database';

export interface ImpactQuery {
  from: string;
  to?: string;
  evidence: 'all' | 'documented';
  edifFrom: string;
  edifTo: string;
}

/** The fewest businesses behind a figure before the report shows it. */
export const MIN_GROUP = 3;

const QUALITIES = ['independently_verified', 'documented', 'self_reported', 'estimated'] as const;

/**
 * Builds the impact report for one programme, following EGA-EDIF section 9.
 * Every figure carries the number of businesses behind it and the quality of its evidence.
 * Change is reported as change among the participants; it is not attributed to the programme.
 */
export async function buildImpactReport(tx: Queryable, programme: { id: string; title: string; indicatorKeys: string[]; [k: string]: unknown }, q: ImpactQuery) {
  const id = programme.id;
  const { rows: periods } = await tx.query<{ period: string }>(
    `select distinct period from prog.indicator_report where programme_id = $1 order by period`, [id]);
  const available = periods.map((p) => p.period);
  const latest = available.filter((p) => p !== q.from).at(-1) ?? null;
  const to = q.to ?? latest;

  const [ben, demo, outputs, hours, ms, indicators] = await Promise.all([
    tx.query<{ status: string; n: number }>('select status, count(*)::int as n from prog.beneficiary where programme_id = $1 group by status', [id]),
    tx.query<{ n: number }>(
      `select count(*)::int as n from prog.beneficiary b join org.organisation o on o.id = b.org_id where b.programme_id = $1 and o.is_demo`, [id]),
    tx.query<{ key: string; name: string; sessions: number; businesses: number; hours: string }>(
      `select d.intervention_key as key, i.name, count(*)::int as sessions, count(distinct d.beneficiary_id)::int as businesses, coalesce(sum(d.hours), 0) as hours
         from prog.delivery d join edif.intervention i on i.key = d.intervention_key where d.programme_id = $1 group by 1, 2 order by sessions desc`, [id]),
    tx.query<{ hours: string; sessions: number }>('select coalesce(sum(hours), 0) as hours, count(*)::int as sessions from prog.delivery where programme_id = $1', [id]),
    tx.query<{ total: number; done: number }>(
      `select (select count(*) from prog.milestone m join prog.beneficiary b on b.programme_id = m.programme_id where m.programme_id = $1)::int as total,
              (select count(*) from prog.milestone_progress mp join prog.milestone m on m.id = mp.milestone_id where m.programme_id = $1 and mp.status = 'done')::int as done`, [id]),
    tx.query<{ key: string; name: string; unit: string }>('select key, name, unit from prog.indicator order by position'),
  ]);

  const byStatus = Object.fromEntries(ben.rows.map((r) => [r.status, r.n]));
  const enrolled = (byStatus.active ?? 0) + (byStatus.completed ?? 0) + (byStatus.exited ?? 0);

  let outcomes: Array<Record<string, unknown>> = [];
  if (to && to !== q.from) {
    const { rows } = await tx.query<{ indicator_key: string; beneficiaries: number; from_total: string; to_total: string; verified: number; documented: number; self_reported: number; estimated: number }>(
      'select * from prog.indicator_change($1, $2, $3, $4)', [id, q.from, to, q.evidence]);
    const shown = new Map(rows.map((r) => [r.indicator_key, r]));
    const { rows: reported } = await tx.query<{ indicator_key: string; n: number }>(
      `select indicator_key, count(distinct beneficiary_id)::int as n from prog.indicator_report where programme_id = $1 and period in ($2, $3) group by 1`, [id, q.from, to]);
    const reportedBy = new Map(reported.map((r) => [r.indicator_key, r.n]));
    outcomes = indicators.rows
      .filter((i) => programme.indicatorKeys.includes(i.key))
      .map((i) => {
        const r = shown.get(i.key);
        if (!r) {
          return { key: i.key, name: i.name, unit: i.unit, shown: false, businesses: 0, reportedBy: reportedBy.get(i.key) ?? 0 };
        }
        const from = Number(r.from_total);
        const toV = Number(r.to_total);
        return {
          key: i.key, name: i.name, unit: i.unit, shown: true, businesses: r.beneficiaries, from, to: toV,
          change: toV - from, changePercent: from > 0 ? Math.round(((toV - from) / from) * 1000) / 10 : null,
          evidence: { independently_verified: r.verified, documented: r.documented, self_reported: r.self_reported, estimated: r.estimated },
        };
      });
  }

  const { rows: edifRows } = await tx.query<{ dimension_name: string; beneficiaries: number; from_avg: string; to_avg: string; framework_version: string }>(
    'select * from prog.edif_change($1, $2, $3)', [id, q.edifFrom, q.edifTo]);

  const evidenceFilter = q.evidence === 'documented' ? `and evidence_quality in ('documented', 'independently_verified')` : '';
  const { rows: res } = await tx.query<{ kind: string; n: number; businesses: number; total: string | null; verified: number; documented: number; self_reported: number; estimated: number }>(
    `select kind, count(*)::int as n, count(distinct beneficiary_id)::int as businesses, sum(amount) as total,
            count(*) filter (where evidence_quality = 'independently_verified')::int as verified,
            count(*) filter (where evidence_quality = 'documented')::int as documented,
            count(*) filter (where evidence_quality = 'self_reported')::int as self_reported,
            count(*) filter (where evidence_quality = 'estimated')::int as estimated
       from prog.result where programme_id = $1 ${evidenceFilter} group by kind`, [id]);
  const resultOf = (kind: string) => {
    const r = res.find((x) => x.kind === kind);
    return r
      ? { count: r.n, businesses: r.businesses, amount: r.total === null ? null : Number(r.total), evidence: { independently_verified: r.verified, documented: r.documented, self_reported: r.self_reported, estimated: r.estimated } }
      : { count: 0, businesses: 0, amount: null, evidence: { independently_verified: 0, documented: 0, self_reported: 0, estimated: 0 } };
  };

  const { rows: mix } = await tx.query<{ q: string; n: number }>(
    `select evidence_quality as q, count(*)::int as n from prog.indicator_report where programme_id = $1 and period in ($2, $3) group by 1`, [id, q.from, to ?? q.from]);

  return {
    programme,
    generatedAt: new Date().toISOString(),
    query: { from: q.from, to, evidence: q.evidence, edifFrom: q.edifFrom, edifTo: q.edifTo },
    periods: available,
    containsDemoData: demo.rows[0].n > 0,
    outputs: {
      enrolled,
      active: byStatus.active ?? 0,
      completed: byStatus.completed ?? 0,
      exited: byStatus.exited ?? 0,
      sessions: hours.rows[0].sessions,
      supportHours: Number(hours.rows[0].hours),
      mentorshipHours: Number(outputs.rows.find((o) => o.key === 'mentorship')?.hours ?? 0),
      milestones: { done: ms.rows[0].done, total: ms.rows[0].total },
      byIntervention: outputs.rows.map((o) => ({ key: o.key, name: o.name, sessions: o.sessions, businesses: o.businesses, hours: Number(o.hours) })),
    },
    outcomes,
    edif: {
      from: q.edifFrom,
      to: q.edifTo,
      dimensions: edifRows.map((r) => ({ name: r.dimension_name, businesses: r.beneficiaries, from: Number(r.from_avg), to: Number(r.to_avg), frameworkVersion: r.framework_version })),
    },
    results: {
      fundingAppliedFor: resultOf('funding_applied'),
      fundingApproved: resultOf('funding_approved'),
      fundingPaidOut: resultOf('funding_disbursed'),
      contractOpportunities: resultOf('contract_opportunity'),
      contractsAwarded: resultOf('contract_awarded'),
      certifications: resultOf('certification_obtained'),
    },
    evidenceMix: Object.fromEntries(QUALITIES.map((k) => [k, mix.find((m) => m.q === k)?.n ?? 0])),
    notes: [
      `Figures are shown only when at least ${MIN_GROUP} businesses reported for both periods, so that no single business can be identified and one business does not dominate the result.`,
      'Changes describe what happened among participating businesses over the period. They are not attributed to the programme alone; other factors also affect business performance (EGA-EDIF section 9).',
      'EDIF change compares businesses that completed both rounds on the same framework version. Independent assessments are used where available, otherwise self-assessments.',
      'Approved funding and funding paid out are counted separately.',
      ...(q.evidence === 'documented' ? ['Only documented and independently verified figures are included.'] : ['Self-reported and estimated figures are included; see the evidence mix for each figure.']),
    ],
  };
}

function cell(v: unknown) {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // keep spreadsheet formulas from running
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function impactCsv(r: Awaited<ReturnType<typeof buildImpactReport>>): string {
  const lines: unknown[][] = [];
  lines.push(['EGA Connect impact report'], ['Programme', r.programme.title], ['Generated', r.generatedAt], ['Periods', `${r.query.from} to ${r.query.to ?? ''}`],
    ['Evidence included', r.query.evidence === 'documented' ? 'Documented and independently verified only' : 'All evidence'],
    ...(r.containsDemoData ? [['Note', 'Contains demonstration data']] : []), []);
  lines.push(['Section', 'Measure', 'Businesses', 'From', 'To', 'Change', 'Change %', 'Independently verified', 'Documented', 'Self-reported', 'Estimated']);
  const o = r.outputs;
  lines.push(['Outputs', 'Businesses enrolled', o.enrolled], ['Outputs', 'Businesses completed', o.completed], ['Outputs', 'Businesses exited', o.exited],
    ['Outputs', 'Support sessions', '', '', o.sessions], ['Outputs', 'Support hours', '', '', o.supportHours], ['Outputs', 'Mentorship hours', '', '', o.mentorshipHours],
    ['Outputs', 'Milestones achieved', '', '', `${o.milestones.done} of ${o.milestones.total}`]);
  for (const i of o.byIntervention) lines.push(['Outputs', `Support: ${i.name} (sessions)`, i.businesses, '', i.sessions]);
  for (const c of r.outcomes as Array<Record<string, any>>) {
    if (!c.shown) lines.push(['Outcomes', c.name, c.reportedBy, '', '', '', '', '', '', '', '', `Not shown: fewer than ${MIN_GROUP} businesses reported both periods`]);
    else lines.push(['Outcomes', c.name, c.businesses, c.from, c.to, c.change, c.changePercent, c.evidence.independently_verified, c.evidence.documented, c.evidence.self_reported, c.evidence.estimated]);
  }
  for (const d of r.edif.dimensions) lines.push(['EDIF', `${d.name} (v${d.frameworkVersion}, ${r.edif.from} to ${r.edif.to})`, d.businesses, d.from, d.to, Math.round((d.to - d.from) * 100) / 100]);
  const labels: Record<string, string> = { fundingAppliedFor: 'Funding applied for', fundingApproved: 'Funding approved', fundingPaidOut: 'Funding paid out', contractOpportunities: 'Contract opportunities shared', contractsAwarded: 'Contracts awarded', certifications: 'Certifications obtained' };
  for (const [k, v] of Object.entries(r.results)) {
    lines.push(['Results', `${labels[k]} (count)`, v.businesses, '', v.count, '', '', v.evidence.independently_verified, v.evidence.documented, v.evidence.self_reported, v.evidence.estimated]);
    if (v.amount !== null) lines.push(['Results', `${labels[k]} (rand)`, v.businesses, '', v.amount]);
  }
  lines.push([]);
  for (const n of r.notes) lines.push(['Note', n]);
  return '\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
