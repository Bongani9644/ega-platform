import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { CriteriaList, KeyFacts, LISTING_DISCLAIMER, SourceBadge } from '@/components/opportunity';
import { PublicFooter, PublicHeader, TierBadge } from '@/components/ui';
import { formatDate, KIND_LABEL } from '@/lib/format';
import { publicGet } from '@/lib/public-api';
import { documentCategories, industries, regions } from '@/lib/reference';
import { readSession } from '@/lib/session';
import type { Opportunity } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const o = /^[0-9a-f-]{36}$/i.test(id) ? await publicGet<Opportunity>(`/v1/public/opportunities/${id}`) : null;
  return { title: o?.title ?? 'Opportunity', description: o?.summary };
}

export default async function PublicOpportunity({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [o, session, rs, inds, cats] = await Promise.all([publicGet<Opportunity>(`/v1/public/opportunities/${id}`), readSession(await cookies()), regions('ZA'), industries(), documentCategories()]);
  if (!o) notFound();
  const apply = `/app/go/opportunity/${o.id}`;
  return (
    <>
      <PublicHeader signedIn={!!session} />
      <main id="content" className="container stack-lg" style={{ padding: '40px 32px 64px' }}>
        <p className="small"><Link href="/opportunities">← Opportunities</Link></p>
        <div className="row" style={{ gap: 8 }}><SourceBadge o={o} /><span className="badge">{KIND_LABEL[o.kind]}</span>{o.provider.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}</div>
        <div>
          <h1 className="page-title" style={{ fontSize: 34 }}>{o.title}</h1>
          <p className="lead">Offered by {o.provider.name}{o.publishedAt ? ` · listed ${formatDate(o.publishedAt)}` : ''}</p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div className="stack-lg" style={{ flex: '999 1 520px', minWidth: 0 }}>
            <section className="card stack"><h2 className="section-title">About</h2><p style={{ whiteSpace: 'pre-wrap' }}>{o.description || o.summary}</p>
              {o.benefits.length ? <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{o.benefits.map((b) => <li key={b}>{b}</li>)}</ul> : null}
            </section>
            <section className="card stack"><h2 className="section-title">Who can apply</h2>
              <CriteriaList o={o} regions={new Map(rs.map((r) => [r.code, r.name]))} industries={new Map(inds.map((i) => [i.code, i.name]))} />
              <p className="small muted">Sign in and we will compare these criteria with your Business Passport.</p>
            </section>
            <section className="card stack"><h2 className="section-title">What you will need</h2>
              {o.requiredDocuments.length ? <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{o.requiredDocuments.map((k) => <li key={k}>{cats.find((c) => c.key === k)?.name ?? k}</li>)}</ul> : <p className="muted small">No documents are required.</p>}
              <p className="small">Applicants share: {o.shareTiers.map((t) => <TierBadge key={t} tier={t} />)}. You choose and agree before anything is shared.</p>
            </section>
            {o.selectionProcess ? <section className="card stack"><h2 className="section-title">How selection works</h2><p style={{ whiteSpace: 'pre-wrap' }}>{o.selectionProcess}</p></section> : null}
          </div>
          <aside className="card stack" style={{ flex: '1 1 280px' }} aria-label="Apply">
            <KeyFacts o={o} />
            {o.status === 'published' ? (
              session ? (
                <Link href={apply} className="btn btn-primary">Apply with your Business Passport</Link>
              ) : (
                <>
                  <Link href={`/auth/login?register=1&returnTo=${encodeURIComponent(apply)}`} className="btn btn-primary">Register free to apply</Link>
                  <Link href={`/auth/login?returnTo=${encodeURIComponent(apply)}`} className="btn btn-secondary">Sign in to apply</Link>
                </>
              )
            ) : <p className="muted">This opportunity is closed.</p>}
            <p className="muted small">{LISTING_DISCLAIMER}</p>
          </aside>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
