import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { LISTING_DISCLAIMER, MatchList, SourceBadge } from '@/components/opportunity';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { APPLICATION_STATUS, closingLabel, formatDate, KIND_LABEL, OPPORTUNITY_STATUS } from '@/lib/format';
import { regions } from '@/lib/reference';
import type { Opportunity } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { toggleSaved } from '@/app/app/actions';

export const metadata = { title: 'Opportunities' };

const KINDS = ['programme', 'procurement', 'funding', 'support'] as const;

export default async function Opportunities({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ kind?: string; q?: string; region?: string; saved?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  const base = `/app/w/${orgId}/opportunities`;

  if (w.org.type !== 'smme') {
    // Providers manage their own listings here.
    const mine = await api<Opportunity[]>('/v1/opportunities/mine', { orgId });
    const canPublish = w.can('opportunities.publish');
    return (
      <>
        <PageHeader
          title="Opportunities"
          lead="Programmes, procurement, funding and support you offer SMMEs. Only organisations verified by EGA can publish."
          actions={canPublish ? <Link href={`${base}/new`} className="btn btn-primary">Create an opportunity</Link> : null}
        />
        {w.org.verificationStatus !== 'verified' ? (
          <div role="note" className="alert alert-warn">You can prepare drafts now. Publishing opens once EGA has verified your organisation.</div>
        ) : null}
        {mine.length ? (
          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Opportunity</th><th scope="col">Status</th><th scope="col">Closes</th><th scope="col">Applications</th></tr></thead>
                <tbody>
                  {mine.map((o) => (
                    <tr key={o.id}>
                      <td><Link href={`${base}/${o.id}`} className="strong">{o.title}</Link><div className="muted small">{KIND_LABEL[o.kind]}</div></td>
                      <td><span className={OPPORTUNITY_STATUS[o.status].tone}>{OPPORTUNITY_STATUS[o.status].label}</span></td>
                      <td className="muted">{formatDate(o.closesAt)}</td>
                      <td>{o.applications ?? 0}{o.newApplications ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>{o.newApplications} new</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <EmptyState title="No opportunities yet" action={canPublish ? { href: `${base}/new`, label: 'Create an opportunity' } : undefined}>
            Describe what you offer, who it is for and what you need from applicants. SMMEs apply with their Business Passport.
          </EmptyState>
        )}
      </>
    );
  }

  const kind = KINDS.find((k) => k === sp.kind);
  const qs = new URLSearchParams();
  if (kind) qs.set('kind', kind);
  if (sp.q) qs.set('q', sp.q.slice(0, 100));
  if (sp.region) qs.set('region', sp.region.slice(0, 10));
  if (sp.saved === 'true') qs.set('saved', 'true');
  const [list, rs] = await Promise.all([api<Opportunity[]>(`/v1/opportunities?${qs}`, { orgId }), regions(w.org.countryCode)]);
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    return `${base}${p.size ? `?${p}` : ''}`;
  };

  return (
    <>
      <PageHeader title="Opportunities" lead="Programmes, procurement, funding and support from across the ecosystem." />
      <form className="card card-tight row" role="search" aria-label="Find opportunities">
        <label htmlFor="q" className="sr-only">Search opportunities</label>
        <input id="q" name="q" className="input" style={{ flex: '1 1 260px' }} placeholder="Search by title or provider" defaultValue={sp.q ?? ''} />
        <label htmlFor="region" className="sr-only">Region</label>
        <select id="region" name="region" className="select" style={{ width: 'auto' }} defaultValue={sp.region ?? ''}>
          <option value="">Any province</option>
          {rs.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select>
        {kind ? <input type="hidden" name="kind" value={kind} /> : null}
        {sp.saved === 'true' ? <input type="hidden" name="saved" value="true" /> : null}
        <button className="btn btn-secondary" type="submit">Search</button>
      </form>
      <nav aria-label="Type of opportunity" className="row" style={{ gap: 8 }}>
        <Link href={link({ kind: undefined })} className={`btn btn-small ${!kind ? 'btn-primary' : 'btn-secondary'}`}>All</Link>
        {KINDS.map((k) => <Link key={k} href={link({ kind: k })} className={`btn btn-small ${kind === k ? 'btn-primary' : 'btn-secondary'}`}>{KIND_LABEL[k]}</Link>)}
        <Link href={link({ saved: sp.saved === 'true' ? undefined : 'true' })} className={`btn btn-small ${sp.saved === 'true' ? 'btn-primary' : 'btn-secondary'}`}>Saved only</Link>
      </nav>
      <p className="muted small" role="status">{list.length} {list.length === 1 ? 'opportunity' : 'opportunities'} open</p>
      {list.length ? (
        list.map((o) => (
          <article key={o.id} className="card stack" aria-labelledby={`t-${o.id}`}>
            <div className="row" style={{ gap: 8 }}>
              <SourceBadge o={o} />
              <span className="badge">{KIND_LABEL[o.kind]}</span>
              {o.provider.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}
              {o.application ? <span className={APPLICATION_STATUS[o.application.status].tone}>Your application: {APPLICATION_STATUS[o.application.status].label}</span> : null}
            </div>
            <div>
              <h2 id={`t-${o.id}`} className="section-title"><Link href={`${base}/${o.id}`} style={{ color: 'inherit' }}>{o.title}</Link></h2>
              <p className="muted small">{o.provider.name}</p>
            </div>
            <p>{o.summary}</p>
            {o.match ? <MatchList match={o.match} compact /> : null}
            <div className="between" style={{ alignItems: 'center' }}>
              <p className="small muted">{[o.duration, o.places ? `${o.places} places` : '', closingLabel(o.closesAt)].filter(Boolean).join(' · ')}</p>
              <div className="row" style={{ gap: 8 }}>
                <ActionForm action={toggleSaved.bind(null, orgId, o.id, !!o.saved)}>
                  <SubmitButton className="btn btn-secondary btn-small" pendingText="…">{o.saved ? 'Saved ✓' : 'Save'}</SubmitButton>
                </ActionForm>
                <Link href={`${base}/${o.id}`} className="btn btn-primary btn-small">{o.application ? 'View' : 'View and apply'}</Link>
              </div>
            </div>
          </article>
        ))
      ) : (
        <EmptyState title={sp.saved === 'true' ? 'Nothing saved yet' : 'No open opportunities match'}>
          {sp.saved === 'true' ? 'Save opportunities to come back to them.' : 'Try fewer filters. New opportunities appear here as providers publish them.'}
        </EmptyState>
      )}
      <p className="muted small">{LISTING_DISCLAIMER}</p>
    </>
  );
}
