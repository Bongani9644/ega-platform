import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/print-button';
import { EvidenceBar, EvidenceLegend } from '@/components/programme';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDateTime, formatValue, periodLabel, ROUND_LABEL } from '@/lib/format';
import type { ImpactReport } from '@/lib/types';

export const metadata = { title: 'Impact report' };
export const dynamic = 'force-dynamic';

const PERIOD = /^(baseline|\d{4}-(Q[1-4]|H[12]|M(0[1-9]|1[0-2])|FY))$/;
const ROUNDS = ['baseline', 'progress', 'completion', 'follow_up'];

export default async function ImpactPage({ params, searchParams }: { params: Promise<{ orgId: string; id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { orgId, id } = await params;
  const sp = await searchParams;
  const qs = new URLSearchParams();
  if (sp.from && PERIOD.test(sp.from)) qs.set('from', sp.from);
  if (sp.to && PERIOD.test(sp.to)) qs.set('to', sp.to);
  if (sp.evidence === 'documented') qs.set('evidence', 'documented');
  if (sp.edifFrom && ROUNDS.includes(sp.edifFrom)) qs.set('edifFrom', sp.edifFrom);
  if (sp.edifTo && ROUNDS.includes(sp.edifTo)) qs.set('edifTo', sp.edifTo);
  let r: ImpactReport;
  try {
    r = await api<ImpactReport>(`/v1/programmes/${id}/impact?${qs}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && [400, 403, 404].includes(err.status)) notFound();
    throw err;
  }
  const base = `/app/w/${orgId}/programmes/${id}`;
  const o = r.outputs;
  const res = r.results;
  const money = (v: number | null) => formatValue('money', v ?? 0);
  const exportQs = new URLSearchParams({ from: r.query.from, ...(r.query.to ? { to: r.query.to } : {}), evidence: r.query.evidence, edifFrom: r.query.edifFrom, edifTo: r.query.edifTo });

  return (
    <>
      <PageHeader
        eyebrow={<><Link href={`/app/w/${orgId}/programmes`}>Programmes</Link> · <Link href={base}>{r.programme.title}</Link></>}
        title="Impact report"
        lead={`${r.programme.title}. ${r.query.to ? `${periodLabel(r.query.from)} to ${periodLabel(r.query.to)}` : 'No reporting period after the baseline yet'}. Prepared ${formatDateTime(r.generatedAt)}.`}
        actions={
          <div className="row no-print">
            <PrintButton>PDF</PrintButton>
            <a className="btn btn-secondary" href={`/files/${orgId}/impact/${id}?${exportQs}`}>Excel (CSV)</a>
          </div>
        }
      />
      {r.containsDemoData ? <div role="note" className="alert alert-warn">This programme includes demonstration businesses. Their figures are fictional samples and must not be reported as real results.</div> : null}

      <form className="card row no-print" method="get" aria-label="Report settings">
        <div className="field">
          <label htmlFor="ir-from">Compare from</label>
          <select id="ir-from" name="from" className="select" defaultValue={r.query.from}>
            {[...new Set(['baseline', ...r.periods])].map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ir-to">to</label>
          <select id="ir-to" name="to" className="select" defaultValue={r.query.to ?? ''}>
            {r.periods.filter((p) => p !== 'baseline').map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
            {r.periods.filter((p) => p !== 'baseline').length ? null : <option value="">No later period yet</option>}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ir-ev">Evidence</label>
          <select id="ir-ev" name="evidence" className="select" defaultValue={r.query.evidence}>
            <option value="all">All evidence</option>
            <option value="documented">Documented and verified only</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="ir-ef">EDIF rounds</label>
          <div className="row" style={{ gap: 6 }}>
            <select id="ir-ef" name="edifFrom" className="select" defaultValue={r.query.edifFrom} aria-label="EDIF from round">{ROUNDS.map((k) => <option key={k} value={k}>{ROUND_LABEL[k]}</option>)}</select>
            <select name="edifTo" className="select" defaultValue={r.query.edifTo} aria-label="EDIF to round">{ROUNDS.map((k) => <option key={k} value={k}>{ROUND_LABEL[k]}</option>)}</select>
          </div>
        </div>
        <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-end' }}>Update report</button>
      </form>

      <section className="stack" aria-labelledby="ir-out">
        <h2 id="ir-out" className="section-title">Outputs: what the programme delivered</h2>
        <div className="kpis">
          <div className="kpi"><div className="v">{o.enrolled}</div><div className="l">Businesses enrolled ({o.active} active, {o.completed} completed, {o.exited} left)</div></div>
          <div className="kpi"><div className="v">{o.sessions}</div><div className="l">Support sessions</div></div>
          <div className="kpi"><div className="v">{o.supportHours}</div><div className="l">Hours of support, {o.mentorshipHours} of them mentorship</div></div>
          <div className="kpi"><div className="v">{o.milestones.done} of {o.milestones.total}</div><div className="l">Milestones achieved across businesses</div></div>
        </div>
        {o.byIntervention.length ? (
          <div className="card" style={{ padding: 0 }}>
            <table className="table">
              <thead><tr><th scope="col">Support</th><th scope="col">Sessions</th><th scope="col">Businesses</th><th scope="col">Hours</th></tr></thead>
              <tbody>{o.byIntervention.map((i) => <tr key={i.key}><td>{i.name}</td><td>{i.sessions}</td><td>{i.businesses}</td><td>{i.hours}</td></tr>)}</tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="stack" aria-labelledby="ir-outc">
        <div className="between">
          <h2 id="ir-outc" className="section-title">Outcomes: change in reported figures</h2>
          <EvidenceLegend />
        </div>
        {r.outcomes.length ? (
          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Indicator</th><th scope="col">Businesses</th><th scope="col">{periodLabel(r.query.from)}</th><th scope="col">{r.query.to ? periodLabel(r.query.to) : 'Latest'}</th><th scope="col">Change</th><th scope="col">Evidence for the latest figures</th></tr></thead>
                <tbody>
                  {r.outcomes.map((c) => c.shown ? (
                    <tr key={c.key}>
                      <td className="strong">{c.name}</td>
                      <td>{c.businesses}</td>
                      <td>{formatValue(c.unit, c.from)}</td>
                      <td>{formatValue(c.unit, c.to)}</td>
                      <td className="strong">{c.change >= 0 ? '+' : '−'}{formatValue(c.unit, Math.abs(c.change))}{c.changePercent !== null ? ` (${c.changePercent >= 0 ? '+' : ''}${c.changePercent}%)` : ''}</td>
                      <td><EvidenceBar mix={c.evidence} label={`${c.name} evidence`} /></td>
                    </tr>
                  ) : (
                    <tr key={c.key}>
                      <td className="strong">{c.name}</td>
                      <td colSpan={5} className="muted small">Not shown: {c.reportedBy} {c.reportedBy === 1 ? 'business has' : 'businesses have'} reported for these periods{r.query.evidence === 'documented' ? ' with documentary evidence' : ''}. At least 3 businesses must report both periods.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <EmptyState title="No comparison yet">Outcomes appear once businesses have reported a baseline and at least one later period.</EmptyState>
        )}
        <EvidenceBar mix={r.evidenceMix} label="All figures in these periods" />
      </section>

      <section className="stack" aria-labelledby="ir-edif">
        <h2 id="ir-edif" className="section-title">EDIF maturity: {ROUND_LABEL[r.edif.from]} to {ROUND_LABEL[r.edif.to]}</h2>
        {r.edif.dimensions.length ? (
          <div className="card" style={{ padding: 0 }}>
            <table className="table">
              <thead><tr><th scope="col">Dimension</th><th scope="col">Businesses</th><th scope="col">{ROUND_LABEL[r.edif.from]}</th><th scope="col">{ROUND_LABEL[r.edif.to]}</th><th scope="col">Average score out of 5</th></tr></thead>
              <tbody>
                {r.edif.dimensions.map((d) => (
                  <tr key={d.name}>
                    <td className="strong">{d.name}</td><td>{d.businesses}</td><td>{d.from.toFixed(2)}</td><td>{d.to.toFixed(2)}</td>
                    <td>
                      <div className="cmp" role="img" aria-label={`${d.name}: ${d.from.toFixed(2)} to ${d.to.toFixed(2)}`}>
                        <span className="b from" style={{ width: `${(d.from / 5) * 100}%` }} />
                        <span className="b to" style={{ width: `${(d.to / 5) * 100}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No EDIF comparison yet">This appears when at least 3 businesses have completed both rounds on the same framework version.</EmptyState>
        )}
      </section>

      <section className="stack" aria-labelledby="ir-res">
        <h2 id="ir-res" className="section-title">Funding and contracts facilitated</h2>
        <div className="kpis">
          <div className="kpi"><div className="v">{res.fundingAppliedFor.count}</div><div className="l">Funding applications{res.fundingAppliedFor.amount !== null ? `, ${money(res.fundingAppliedFor.amount)}` : ''}</div></div>
          <div className="kpi"><div className="v">{money(res.fundingApproved.amount)}</div><div className="l">Funding approved ({res.fundingApproved.count})</div></div>
          <div className="kpi"><div className="v">{money(res.fundingPaidOut.amount)}</div><div className="l">Funding paid out ({res.fundingPaidOut.count})</div></div>
          <div className="kpi"><div className="v">{res.contractOpportunities.count}</div><div className="l">Contract opportunities shared</div></div>
          <div className="kpi"><div className="v">{res.contractsAwarded.count}</div><div className="l">Contracts awarded{res.contractsAwarded.amount !== null ? `, ${money(res.contractsAwarded.amount)}` : ''}</div></div>
          <div className="kpi"><div className="v">{res.certifications.count}</div><div className="l">Certifications obtained</div></div>
        </div>
      </section>

      <section className="card stack" aria-labelledby="ir-notes">
        <h2 id="ir-notes" className="section-title">How to read this report</h2>
        <ul className="stack small" style={{ gap: 6, margin: 0, paddingLeft: 18 }}>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>
    </>
  );
}
