import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatValue, FUNDING_TYPE, PARTNER_KIND } from '@/lib/format';
import { regions } from '@/lib/reference';
import type { DirectoryEntry } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { requestSupport } from '@/app/app/support-actions';

export const metadata = { title: 'Find support' };
export const dynamic = 'force-dynamic';

export default async function Support({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  const qs = new URLSearchParams();
  for (const k of ['kind', 'service', 'region', 'q']) if (sp[k]) qs.set(k, sp[k]!.slice(0, 100));
  const [list, interventions, rs] = await Promise.all([
    api<DirectoryEntry[]>(`/v1/support-directory?${qs}`, { orgId }),
    api<{ key: string; name: string; isActive: boolean }[]>('/v1/edif/interventions', { orgId }),
    regions(w.org.countryCode),
  ]);
  const iname = (k: string) => interventions.find((i) => i.key === k)?.name ?? k;
  const rname = (k: string) => rs.find((r) => r.code === k)?.name ?? k;
  const canRequest = w.org.type === 'smme' && w.can('support.request');
  return (
    <>
      <PageHeader title="Find support" lead="Development partners and funders verified by EGA. Ask a partner for support; apply for funding through its published opportunities." />
      <form method="get" className="card row" aria-label="Filters" style={{ alignItems: 'flex-end' }}>
        <div className="field"><label htmlFor="dq">Search</label><input id="dq" name="q" className="input" defaultValue={sp.q ?? ''} /></div>
        <div className="field">
          <label htmlFor="dk">Type</label>
          <select id="dk" name="kind" className="select" defaultValue={sp.kind ?? ''}>
            <option value="">Partners and funders</option><option value="partner">All development partners</option>
            {Object.entries(PARTNER_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            <option value="funder">All funders</option>
            {Object.entries(FUNDING_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ds">Support needed</label>
          <select id="ds" name="service" className="select" defaultValue={sp.service ?? ''}><option value="">Any</option>{interventions.filter((i) => i.isActive).map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</select>
        </div>
        <div className="field">
          <label htmlFor="dr">Region</label>
          <select id="dr" name="region" className="select" defaultValue={sp.region ?? ''}><option value="">Anywhere</option>{rs.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</select>
        </div>
        <button type="submit" className="btn btn-primary">Search</button>
      </form>
      {list.length ? list.map((d) => (
        <article key={d.id} className="card stack" aria-label={d.name} style={{ gap: 10 }}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <h2 className="section-title">{d.name}</h2>
              <p className="muted small">
                {d.partner ? d.partner.kinds.map((k) => PARTNER_KIND[k]).join(' · ') : d.funder?.fundingTypes.map((k) => FUNDING_TYPE[k]).join(' · ')}
                {(d.partner?.regions ?? d.funder?.regions ?? []).length ? ` · ${(d.partner?.regions ?? d.funder?.regions ?? []).map(rname).join(', ')}` : ' · Works everywhere'}
              </p>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {d.isDemo ? <span className="badge badge-yellow">Demo</span> : null}
              <span className="badge badge-green">Verified by EGA</span>
              <span className="badge">{d.type === 'partner' ? 'Development partner' : 'Funder'}</span>
              {d.partner ? <span className="badge">{d.partner.rating !== null ? `${d.partner.rating.toFixed(1)} of 5 · ${d.partner.reviews} reviews` : d.partner.reviews ? `${d.partner.reviews} ${d.partner.reviews === 1 ? 'review' : 'reviews'} so far` : 'No reviews yet'}</span> : null}
            </div>
          </div>
          {(d.partner?.description ?? d.funder?.description) ? <p>{d.partner?.description ?? d.funder?.description}</p> : null}
          {d.partner ? (
            <>
              {d.partner.services.length ? <p className="small"><span className="strong">Services: </span>{d.partner.services.map(iname).join(', ')}</p> : null}
              {d.partner.specialisations ? <p className="small"><span className="strong">Specialises in: </span>{d.partner.specialisations}</p> : null}
              {d.partner.fees ? <p className="small"><span className="strong">Fees: </span>{d.partner.fees}</p> : null}
              {canRequest ? (
                d.partner.accepting ? (
                  <details>
                    <summary className="btn btn-primary btn-small">Ask for support</summary>
                    <ActionForm action={requestSupport.bind(null, orgId, d.id)} className="card stack" aria-label={`Ask ${d.name} for support`}>
                      {d.partner.services.length ? (
                        <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack">
                          <legend className="strong small">What do you need help with?</legend>
                          <div className="row" style={{ gap: 12 }}>{d.partner.services.map((s) => <label key={s} className="small" style={{ display: 'flex', gap: 6 }}><input type="checkbox" name="services" value={s} /> {iname(s)}</label>)}</div>
                        </fieldset>
                      ) : null}
                      <div className="field"><label htmlFor={`m-${d.id}`}>Message</label><textarea id={`m-${d.id}`} name="message" className="textarea" required minLength={10} maxLength={2000} placeholder="What your business needs and by when." /></div>
                      <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="confidential" /> Also share my confidential information (financials and ownership)</label>
                      <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="consent" required /> If {d.name} accepts, they may see my Business Passport (platform and shared information{''}) for this engagement only. I can end it at any time.</label>
                      <div><SubmitButton pendingText="Sending…">Send request</SubmitButton></div>
                    </ActionForm>
                  </details>
                ) : <p className="muted small">Not taking on new businesses at the moment.</p>
              ) : null}
            </>
          ) : d.funder ? (
            <>
              <p className="small"><span className="strong">Amounts: </span>{d.funder.minAmount !== null || d.funder.maxAmount !== null ? `${d.funder.minAmount !== null ? formatValue('money', d.funder.minAmount) : 'any'} to ${d.funder.maxAmount !== null ? formatValue('money', d.funder.maxAmount) : 'any'}` : 'Not stated'}{d.funder.sectors.length ? ` · Sectors: ${d.funder.sectors.join(', ')}` : ''}</p>
              {d.funder.readinessGuidance ? <details><summary className="small strong" style={{ cursor: 'pointer' }}>How to get ready to apply</summary><p className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{d.funder.readinessGuidance}</p></details> : null}
              <p><Link href={`/app/w/${orgId}/opportunities?kind=funding&q=${encodeURIComponent(d.name)}`}>See {d.name}&apos;s funding opportunities</Link></p>
            </>
          ) : null}
        </article>
      )) : <EmptyState title="No partners or funders match">Try fewer filters. Only organisations verified by EGA with a profile are listed.</EmptyState>}
      <p className="muted small">Listing here is not an endorsement or a guarantee of outcomes. Funding decisions are each funder&apos;s alone. Reviews come only from businesses that completed an engagement; averages show after three reviews.</p>
    </>
  );
}
