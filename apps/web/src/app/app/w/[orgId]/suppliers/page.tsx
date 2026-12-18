import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader, TierBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, REQUEST_STATUS, SIZE_LABEL } from '@/lib/format';
import { industries, regions } from '@/lib/reference';
import type { AccessRequest, SupplierResult } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { requestAccess, shortlistAdd, shortlistRemove, withdrawRequest } from '@/app/app/supplier-actions';

export const metadata = { title: 'Supplier search' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;
interface ShortlistItem { id: string; name: string; isDemo: boolean; stillListed: boolean; note: string; addedAt: string; addedBy: string | null; request: string | null; canView: boolean }

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const EDIF_LEVELS = ['Foundational', 'Developing', 'Established', 'Advanced', 'Growth Ready'];

export default async function Suppliers({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Search> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  const base = `/app/w/${orgId}/suppliers`;
  if (!w.can('suppliers.search')) {
    return <><PageHeader title="Supplier search" /><EmptyState title="Your role does not include supplier search">Ask an administrator in your organisation to change your role.</EmptyState></>;
  }
  const view = ['shortlist', 'requests'].includes(one(sp.view)) ? one(sp.view) : 'search';
  const tabs = [{ key: 'overview', label: 'Search' }, { key: 'shortlist', label: 'Shortlist' }, { key: 'requests', label: 'Requests sent' }];
  const header = (
    <>
      <PageHeader title="Supplier search" lead="Find businesses that chose to be listed. You see only what each business made visible to platform members; ask them to share more when you need it." />
      {w.org.verificationStatus !== 'verified' ? (
        <div role="note" className="alert alert-warn">Supplier search opens once EGA has verified your organisation. You can request verification on the Organisation page.</div>
      ) : null}
      <nav className="tabs" aria-label="Supplier search sections">
        {tabs.map((t) => {
          const key = t.key === 'overview' ? 'search' : t.key;
          return <Link key={t.key} href={key === 'search' ? base : `${base}?view=${key}`} aria-current={view === key ? 'page' : undefined}>{t.label}</Link>;
        })}
      </nav>
    </>
  );
  if (w.org.verificationStatus !== 'verified') return header;
  if (view === 'shortlist') return <>{header}<Shortlist orgId={orgId} /></>;
  if (view === 'requests') return <>{header}<Sent orgId={orgId} /></>;

  const qs = new URLSearchParams();
  for (const k of ['q', 'industry', 'size', 'minYears', 'certification', 'bbbeeMax', 'edifMin', 'verifiedOnly', 'page']) {
    const v = one(sp[k]);
    if (v) qs.set(k, v);
  }
  const regionList = (Array.isArray(sp.regions) ? sp.regions : sp.regions ? [sp.regions] : []).filter((r) => /^[A-Z]{1,4}$/.test(r));
  if (regionList.length) qs.set('regions', regionList.join(','));
  const [result, rs, inds] = await Promise.all([
    api<{ total: number; page: number; pageSize: number; results: SupplierResult[] }>(`/v1/suppliers?${qs}`, { orgId }),
    regions(w.org.countryCode),
    industries(),
  ]);
  const page = result.page;
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageLink = (p: number) => {
    const x = new URLSearchParams(qs);
    x.delete('regions');
    for (const r of regionList) x.append('regions', r);
    x.set('page', String(p));
    return `${base}?${x}`;
  };

  return (
    <>
      {header}
      <div className="row" style={{ alignItems: 'flex-start', gap: 24, flexWrap: 'nowrap' }}>
        <form method="get" className="card stack" style={{ flex: '0 0 280px', padding: 20 }} aria-label="Filters">
          <div className="field"><label htmlFor="sq">Search</label><input id="sq" name="q" className="input" defaultValue={one(sp.q)} placeholder="Product, service or name" maxLength={100} /></div>
          <div className="field">
            <label htmlFor="sind">Industry</label>
            <select id="sind" name="industry" className="select" defaultValue={one(sp.industry)}>
              <option value="">Any industry</option>
              {inds.filter((i) => !i.parentCode).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
            </select>
          </div>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="strong small" style={{ marginBottom: 6 }}>Location</legend>
            <div className="stack" style={{ gap: 4, maxHeight: 170, overflowY: 'auto' }}>
              {rs.map((r) => (
                <label key={r.code} className="small" style={{ display: 'flex', gap: 8 }}>
                  <input type="checkbox" name="regions" value={r.code} defaultChecked={regionList.includes(r.code)} /> {r.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label htmlFor="ssize">Business size</label>
            <select id="ssize" name="size" className="select" defaultValue={one(sp.size)}>
              <option value="">Any size</option>
              {Object.entries(SIZE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="syears">Trading for at least</label>
            <select id="syears" name="minYears" className="select" defaultValue={one(sp.minYears)}>
              <option value="">Any time</option>
              {[1, 2, 3, 5, 10].map((y) => <option key={y} value={y}>{y} {y === 1 ? 'year' : 'years'}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="scert">Certification</label><input id="scert" name="certification" className="input" defaultValue={one(sp.certification)} placeholder="For example ISO 9001" maxLength={60} /></div>
          {w.org.countryCode === 'ZA' ? (
            <div className="field">
              <label htmlFor="sbbbee">B-BBEE level (South Africa)</label>
              <select id="sbbbee" name="bbbeeMax" className="select" defaultValue={one(sp.bbbeeMax)}>
                <option value="">Any</option>
                {[1, 2, 3, 4].map((l) => <option key={l} value={l}>Level {l}{l > 1 ? ' or better' : ''}</option>)}
              </select>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="sedif">EDIF maturity band</label>
            <select id="sedif" name="edifMin" className="select" defaultValue={one(sp.edifMin)}>
              <option value="">Any (including not shown)</option>
              {EDIF_LEVELS.map((n, i) => <option key={n} value={i + 1}>{n}{i < 4 ? ' or higher' : ''}</option>)}
            </select>
            <p className="muted small">Only businesses that choose to show their band are included.</p>
          </div>
          <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="verifiedOnly" value="true" defaultChecked={one(sp.verifiedOnly) === 'true'} /> Verified by EGA only</label>
          <div className="row"><button type="submit" className="btn btn-primary">Search</button><Link href={base} className="btn btn-link small">Clear</Link></div>
        </form>

        <div className="stack" style={{ flex: '1 1 auto', minWidth: 0 }}>
          <p className="muted small" role="status">{result.total === 1 ? '1 business matches' : `${result.total} businesses match`} · only businesses that chose to be listed are shown</p>
          {result.results.length ? result.results.map((b) => <SupplierCard key={b.id} orgId={orgId} b={b} />) : (
            <EmptyState title="No businesses match">Try fewer filters. Businesses choose whether to be listed, and some have not filled in every detail.</EmptyState>
          )}
          {pages > 1 ? (
            <nav className="row" aria-label="Pages">
              {page > 1 ? <Link className="btn btn-secondary btn-small" href={pageLink(page - 1)}>Previous</Link> : null}
              <span className="muted small">Page {page} of {pages}</span>
              {page < pages ? <Link className="btn btn-secondary btn-small" href={pageLink(page + 1)}>Next</Link> : null}
            </nav>
          ) : null}
          <p className="muted small">Financial, ownership, contact and compliance details are never shown here. Appearing in search is not supplier approval by EGA. B-BBEE levels and certifications are as the business entered them unless marked verified on its profile.</p>
        </div>
      </div>
    </>
  );
}

function SupplierCard({ orgId, b }: { orgId: string; b: SupplierResult }) {
  const facts = [b.town ?? b.region?.name, b.industry?.name, b.sizeBand ? SIZE_LABEL[b.sizeBand].split(' (')[0] : null, b.yearEstablished ? `since ${b.yearEstablished}` : null].filter(Boolean);
  return (
    <article className="card stack" aria-label={b.name} style={{ gap: 12 }}>
      <div className="between" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2 className="section-title"><Link href={`/app/w/${orgId}/shared/${b.id}`}>{b.name}</Link></h2>
          <p className="muted small">{facts.join(' · ') || 'Few details shared yet'}</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {b.isDemo ? <span className="badge badge-yellow">Demo</span> : null}
          {b.verified ? <span className="badge badge-green">Verified by EGA</span> : <span className="badge">Not yet verified</span>}
          {b.edif ? <span className="badge" title={b.edif.independent ? 'From an independent assessment' : 'From the business\'s self-assessment'}>EDIF: {b.edif.name}{b.edif.independent ? ' (independent)' : ' (self-assessed)'}</span> : null}
        </div>
      </div>
      {b.description ? <p>{b.description}</p> : null}
      {b.products || b.categories ? <p className="small"><span className="strong">Offers: </span>{[b.categories, b.products].filter(Boolean).join(' · ')}</p> : null}
      <div className="row small" style={{ gap: 8 }}>
        {b.certifications ? <span><span className="strong">Certifications: </span>{b.certifications}</span> : null}
        {b.bbbeeLevel ? <span className="badge">{/^[1-8]$/.test(b.bbbeeLevel) ? `B-BBEE level ${b.bbbeeLevel}` : 'B-BBEE: ' + b.bbbeeLevel.replace('_', ' ')}</span> : null}
        {b.regionsServed ? <span className="muted">Serves: {b.regionsServed}</span> : null}
      </div>
      <div className="row" style={{ gap: 10 }}>
        <Link href={`/app/w/${orgId}/shared/${b.id}`} className="btn btn-secondary btn-small">View profile</Link>
        {b.shortlisted ? (
          <ActionForm action={shortlistRemove.bind(null, orgId, b.id)}><SubmitButton className="btn btn-secondary btn-small" pendingText="…">On shortlist ✓ Remove</SubmitButton></ActionForm>
        ) : (
          <ActionForm action={shortlistAdd.bind(null, orgId, b.id)}><SubmitButton className="btn btn-secondary btn-small" pendingText="…">Add to shortlist</SubmitButton></ActionForm>
        )}
        {b.request === 'requested' ? <span className={REQUEST_STATUS.requested.tone}>Request sent · waiting for the business</span>
          : b.request === 'approved' ? <span className={REQUEST_STATUS.approved.tone}>The business shared more with you</span>
          : (
            <details>
              <summary className="btn btn-primary btn-small">Ask to see more</summary>
              <ActionForm action={requestAccess.bind(null, orgId, b.id)} className="card stack" aria-label={`Ask ${b.name} to share more`}>
                <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack">
                  <legend className="strong small">What would you like to see?</legend>
                  <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="tiers" value="shared" defaultChecked /> <span><TierBadge tier="shared" /> Contacts, address, key customers, past contracts, compliance</span></label>
                  <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="tiers" value="confidential" /> <span><TierBadge tier="confidential" /> Financials and ownership</span></label>
                </fieldset>
                <div className="field"><label htmlFor={`p-${b.id}`}>Why you need it</label><textarea id={`p-${b.id}`} name="purpose" className="textarea" required minLength={10} maxLength={1000} placeholder="For example: supplier onboarding for conveyor guards on our Rustenburg site." /></div>
                <div className="field">
                  <label htmlFor={`d-${b.id}`}>For how long</label>
                  <select id={`d-${b.id}`} name="durationDays" className="select" defaultValue="90"><option value="30">30 days</option><option value="90">90 days</option><option value="180">6 months</option><option value="365">1 year</option></select>
                </div>
                <p className="muted small">The business sees your organisation, your reason and the period, and decides. It can share less than you asked for and withdraw access at any time.</p>
                <div><SubmitButton pendingText="Sending…">Send request</SubmitButton></div>
              </ActionForm>
            </details>
          )}
      </div>
    </article>
  );
}

async function Shortlist({ orgId }: { orgId: string }) {
  const list = await api<ShortlistItem[]>('/v1/suppliers/shortlist', { orgId });
  if (!list.length) return <EmptyState title="Your shortlist is empty">Add businesses from search to compare them and keep notes. Only people in your organisation see the shortlist.</EmptyState>;
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th scope="col">Business</th><th scope="col">Your note</th><th scope="col">Request</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.canView ? <Link href={`/app/w/${orgId}/shared/${s.id}`} className="strong">{s.name}</Link> : <span className="strong">{s.name}</span>}
                  {s.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demo</span> : null}
                  <div className="muted small">Added {formatDate(s.addedAt)}{s.addedBy ? ` by ${s.addedBy}` : ''}{s.stillListed ? '' : ' · no longer listed in search'}</div>
                </td>
                <td style={{ minWidth: 280 }}>
                  <ActionForm action={shortlistAdd.bind(null, orgId, s.id)} className="row" aria-label={`Note on ${s.name}`}>
                    <input name="note" className="input" defaultValue={s.note} maxLength={1000} aria-label="Note" style={{ maxWidth: 300 }} />
                    <SubmitButton className="btn btn-secondary btn-small" pendingText="…">Save</SubmitButton>
                  </ActionForm>
                </td>
                <td>{s.request ? <span className={REQUEST_STATUS[s.request].tone}>{REQUEST_STATUS[s.request].label}</span> : <span className="muted small">None</span>}</td>
                <td><ActionForm action={shortlistRemove.bind(null, orgId, s.id)}><SubmitButton className="btn btn-link small" pendingText="…">Remove</SubmitButton></ActionForm></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

async function Sent({ orgId }: { orgId: string }) {
  const list = await api<AccessRequest[]>('/v1/access-requests?box=sent', { orgId });
  if (!list.length) return <EmptyState title="No requests sent">When you ask a business to share more of its Business Passport, the request and the business&apos;s answer appear here.</EmptyState>;
  return (
    <div className="stack">
      {list.map((r) => (
        <article key={r.id} className="card stack" aria-label={`Request to ${r.businessName}`} style={{ gap: 8 }}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <p className="strong">{r.status === 'approved' ? <Link href={`/app/w/${orgId}/shared/${r.businessId}`}>{r.businessName}</Link> : r.businessName}</p>
              <p className="muted small">Sent {formatDate(r.createdAt)} · for {r.durationDays} days · {r.purpose}</p>
            </div>
            <div className="row" style={{ gap: 6 }}>{r.tiers.map((t) => <TierBadge key={t} tier={t} />)}<span className={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</span></div>
          </div>
          {r.responseNote ? <p className="small">The business wrote: “{r.responseNote}”</p> : null}
          {r.status === 'approved' ? <p className="small muted">{r.accessWithdrawnAt ? `Access withdrawn by the business on ${formatDate(r.accessWithdrawnAt)}.` : `Access until ${formatDate(r.accessEndsAt)}, unless the business withdraws it.`}</p> : null}
          {r.status === 'requested' ? (
            <ActionForm action={withdrawRequest.bind(null, orgId, r.id)} confirm="Withdraw this request?"><SubmitButton className="btn btn-link small" pendingText="…">Withdraw request</SubmitButton></ActionForm>
          ) : null}
        </article>
      ))}
    </div>
  );
}

