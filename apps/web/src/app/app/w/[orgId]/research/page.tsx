import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { ROUND_LABEL } from '@/lib/format';
import { industries } from '@/lib/reference';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Research analytics' };
export const dynamic = 'force-dynamic';

interface Cohort {
  frameworks: { id: string; version: string; status: string }[];
  frameworkId: string | null;
  coverage: { smmes: number; consented: number; consentedWithAssessment: number };
  minGroup: number;
  dimensions: { name: string; businesses: number; average: number; documentedShare: number | null }[];
  regions: { code: string; name: string; businesses: number | null; average: number | null }[];
  notes?: string[];
}

export default async function Research({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  if (!w.can('research.analyse')) return <EmptyState title="Your role does not include research analytics" />;
  const qs = new URLSearchParams();
  if (sp.frameworkId && /^[0-9a-f-]{36}$/.test(sp.frameworkId)) qs.set('frameworkId', sp.frameworkId);
  if (sp.round && ROUND_LABEL[sp.round]) qs.set('round', sp.round);
  if (sp.industry) qs.set('industry', sp.industry.slice(0, 40));
  if (sp.region) qs.set('region', sp.region.slice(0, 10));
  const [r, inds] = await Promise.all([api<Cohort>(`/v1/research/cohort?${qs}`, { orgId }), industries()]);
  const n = r.dimensions[0]?.businesses ?? 0;
  return (
    <>
      <PageHeader title="Research analytics" lead={`Anonymised, combined data only. Groups smaller than ${r.minGroup} businesses are hidden.`} />
      <div className="kpis">
        <div className="kpi"><div className="v">{r.coverage.smmes}</div><div className="l">SMMEs on the platform (excluding demonstration data)</div></div>
        <div className="kpi"><div className="v">{r.coverage.consented}</div><div className="l">Agreed to research use</div></div>
        <div className="kpi"><div className="v">{r.coverage.consentedWithAssessment}</div><div className="l">Agreed, with a completed EDIF assessment</div></div>
      </div>
      {r.frameworkId ? (
        <>
          <form className="card row" method="get" aria-label="Cohort" style={{ alignItems: 'flex-end' }}>
            <div className="field">
              <label htmlFor="rf">EDIF version</label>
              <select id="rf" name="frameworkId" className="select" defaultValue={r.frameworkId}>{r.frameworks.map((f) => <option key={f.id} value={f.id}>{f.version}{f.status === 'retired' ? ' (retired)' : ''}</option>)}</select>
            </div>
            <div className="field">
              <label htmlFor="rr">Assessment round</label>
              <select id="rr" name="round" className="select" defaultValue={sp.round ?? 'baseline'}>{Object.entries(ROUND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </div>
            <div className="field">
              <label htmlFor="ri">Sector</label>
              <select id="ri" name="industry" className="select" defaultValue={sp.industry ?? ''}><option value="">All sectors</option>{inds.filter((i) => !i.parentCode).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}</select>
            </div>
            <div className="field">
              <label htmlFor="rg">Region</label>
              <select id="rg" name="region" className="select" defaultValue={sp.region ?? ''}><option value="">All regions</option>{r.regions.map((g) => <option key={g.code} value={g.code}>{g.name}</option>)}</select>
            </div>
            <button type="submit" className="btn btn-primary">Update</button>
          </form>
          <section className="card stack" aria-labelledby="rs-dims">
            <div className="between"><h2 id="rs-dims" className="section-title">Average EDIF score by dimension</h2><span className="badge">n = {n}</span></div>
            {r.dimensions.length ? (
              <table className="table">
                <thead><tr><th scope="col">Dimension</th><th scope="col">Average (1 to 5)</th><th scope="col">Answers backed by documents or verification</th></tr></thead>
                <tbody>
                  {r.dimensions.map((d) => (
                    <tr key={d.name}>
                      <td className="strong">{d.name}</td>
                      <td><div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><div className="progress" style={{ width: 160 }}><span style={{ width: `${(d.average / 5) * 100}%` }} /></div>{d.average.toFixed(2)}</div></td>
                      <td>{d.documentedShare === null ? '—' : `${Math.round(d.documentedShare * 100)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted">Fewer than {r.minGroup} businesses match. Widen the filters.</p>}
          </section>
          <section className="card stack" aria-labelledby="rs-reg">
            <h2 id="rs-reg" className="section-title">By region</h2>
            {r.regions.length ? (
              <table className="table">
                <thead><tr><th scope="col">Region</th><th scope="col">Businesses</th><th scope="col">Average overall score</th></tr></thead>
                <tbody>{r.regions.map((g) => <tr key={g.code}><td>{g.name}</td><td>{g.businesses ?? `under ${r.minGroup}`}</td><td>{g.average === null ? 'Hidden' : g.average.toFixed(2)}</td></tr>)}</tbody>
              </table>
            ) : <p className="muted">No consenting businesses with a completed assessment yet.</p>}
          </section>
        </>
      ) : <EmptyState title="No EDIF version is published yet">Analysis starts once version 1.0 is published and businesses have completed assessments.</EmptyState>}
      <section className="card stack" aria-labelledby="rs-notes">
        <h2 id="rs-notes" className="section-title">Rules for any published use</h2>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          {(r.notes ?? [`Groups of fewer than ${r.minGroup} businesses are hidden.`, 'Only businesses that agreed to research use are included; demonstration data is excluded.', 'Businesses on EGA Connect are not a representative sample of all SMMEs. Results describe platform participants only.', 'Scores from different EDIF versions are never combined.']).map((x) => <li key={x}>{x}</li>)}
        </ul>
      </section>
    </>
  );
}
