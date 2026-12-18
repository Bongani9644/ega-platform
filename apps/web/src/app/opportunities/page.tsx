import Link from 'next/link';
import { cookies } from 'next/headers';
import { LISTING_DISCLAIMER, SourceBadge } from '@/components/opportunity';
import { PublicFooter, PublicHeader } from '@/components/ui';
import { closingLabel, KIND_LABEL } from '@/lib/format';
import { publicGet } from '@/lib/public-api';
import { readSession } from '@/lib/session';
import type { Opportunity } from '@/lib/types';

export const metadata = { title: 'Opportunities' };
export const dynamic = 'force-dynamic';

const KINDS = ['programme', 'procurement', 'funding', 'support'] as const;

export default async function PublicOpportunities({ searchParams }: { searchParams: Promise<{ kind?: string; q?: string }> }) {
  const sp = await searchParams;
  const kind = KINDS.find((k) => k === sp.kind);
  const qs = new URLSearchParams();
  if (kind) qs.set('kind', kind);
  if (sp.q) qs.set('q', sp.q.slice(0, 100));
  const [list, session] = await Promise.all([publicGet<Opportunity[]>(`/v1/public/opportunities?${qs}`), readSession(await cookies())]);
  const items = list ?? [];
  return (
    <>
      <PublicHeader signedIn={!!session} />
      <main id="content" className="container stack-lg" style={{ padding: '48px 32px 64px' }}>
        <div>
          <h1 className="page-title" style={{ fontSize: 36 }}>Opportunities</h1>
          <p className="lead">Programmes, procurement, funding and support for small and growing businesses, from organisations verified by EGA.</p>
        </div>
        <form className="row" role="search" aria-label="Find opportunities">
          <label htmlFor="q" className="sr-only">Search</label>
          <input id="q" name="q" className="input" style={{ maxWidth: 420 }} placeholder="Search by title or provider" defaultValue={sp.q ?? ''} />
          {kind ? <input type="hidden" name="kind" value={kind} /> : null}
          <button className="btn btn-secondary" type="submit">Search</button>
        </form>
        <nav aria-label="Type of opportunity" className="row" style={{ gap: 8 }}>
          <Link href="/opportunities" className={`btn btn-small ${!kind ? 'btn-primary' : 'btn-secondary'}`}>All</Link>
          {KINDS.map((k) => <Link key={k} href={`/opportunities?kind=${k}`} className={`btn btn-small ${kind === k ? 'btn-primary' : 'btn-secondary'}`}>{KIND_LABEL[k]}</Link>)}
        </nav>
        {items.length ? (
          <div className="grid-2">
            {items.map((o) => (
              <article key={o.id} className="card stack" aria-labelledby={`t-${o.id}`}>
                <div className="row" style={{ gap: 8 }}><SourceBadge o={o} /><span className="badge">{KIND_LABEL[o.kind]}</span>{o.provider.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}</div>
                <h2 id={`t-${o.id}`} className="section-title"><Link href={`/opportunities/${o.id}`} style={{ color: 'inherit' }}>{o.title}</Link></h2>
                <p className="muted small">{o.provider.name}</p>
                <p>{o.summary}</p>
                <p className="small muted">{[o.duration, o.places ? `${o.places} places` : '', closingLabel(o.closesAt)].filter(Boolean).join(' · ')}</p>
              </article>
            ))}
          </div>
        ) : (
          <div className="card" style={{ textAlign: 'center', padding: 40 }}>
            <p className="section-title">No open opportunities right now</p>
            <p className="muted">Register your business to be told when new ones are published.</p>
          </div>
        )}
        <p className="muted small">{LISTING_DISCLAIMER}</p>
      </main>
      <PublicFooter />
    </>
  );
}
