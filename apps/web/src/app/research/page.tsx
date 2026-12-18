import Link from 'next/link';
import { cookies } from 'next/headers';
import { PublicFooter, PublicHeader } from '@/components/ui';
import { CONTENT_KIND, formatDate } from '@/lib/format';
import { publicGet } from '@/lib/public-api';
import { readSession } from '@/lib/session';
import type { ContentCard, ContentReference } from '@/lib/types';

export const metadata = { title: 'EGA Research', description: 'Reports, insights and commentary on enterprise development, SMME growth, access to finance, market access and corporate ESD.' };
export const dynamic = 'force-dynamic';

export default async function ResearchLibrary({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ref = await publicGet<ContentReference>('/v1/content-reference');
  const qs = new URLSearchParams({ area: 'research' });
  if (sp.kind && ref?.researchKinds.includes(sp.kind)) qs.set('kind', sp.kind);
  if (sp.topic && ref?.topics.some((t) => t.key === sp.topic)) qs.set('topic', sp.topic);
  if (sp.year && /^\d{4}$/.test(sp.year)) qs.set('year', sp.year);
  if (sp.sector) qs.set('sector', sp.sector.slice(0, 60));
  if (sp.q) qs.set('q', sp.q.slice(0, 100));
  const [items, session] = await Promise.all([publicGet<ContentCard[]>(`/v1/public/content?${qs}`), readSession(await cookies())]);
  const list = items ?? [];
  const filtered = ['kind', 'topic', 'year', 'sector', 'q'].some((k) => qs.has(k));
  const thisYear = new Date().getFullYear();
  return (
    <>
      <PublicHeader signedIn={!!session} />
      <main id="content" className="container stack-lg" style={{ padding: '48px 32px 64px' }}>
        <div>
          <p className="eyebrow">EGA Research</p>
          <h1 className="page-title" style={{ fontSize: 36 }}>Independent research on enterprise development</h1>
          <p className="lead">Reports, insights and commentary on SMME growth, access to finance, market access, technology adoption and corporate ESD.</p>
        </div>
        <form className="card row" role="search" aria-label="Find research" style={{ alignItems: 'flex-end' }}>
          <div className="field"><label htmlFor="rq">Search</label><input id="rq" name="q" className="input" defaultValue={sp.q ?? ''} style={{ minWidth: 240 }} /></div>
          <div className="field">
            <label htmlFor="rtopic">Topic</label>
            <select id="rtopic" name="topic" className="select" defaultValue={sp.topic ?? ''}><option value="">All topics</option>{ref?.topics.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select>
          </div>
          <div className="field">
            <label htmlFor="rkind">Type</label>
            <select id="rkind" name="kind" className="select" defaultValue={sp.kind ?? ''}><option value="">All types</option>{ref?.researchKinds.map((k) => <option key={k} value={k}>{CONTENT_KIND[k]}</option>)}</select>
          </div>
          <div className="field"><label htmlFor="rsector">Sector</label><input id="rsector" name="sector" className="input" defaultValue={sp.sector ?? ''} placeholder="For example Manufacturing" /></div>
          <div className="field">
            <label htmlFor="ryear">Year</label>
            <select id="ryear" name="year" className="select" defaultValue={sp.year ?? ''}><option value="">Any year</option>{[0, 1, 2, 3].map((d) => <option key={d} value={thisYear - d}>{thisYear - d}</option>)}</select>
          </div>
          <button className="btn btn-primary" type="submit">Search</button>
          {filtered ? <Link href="/research" className="btn btn-link small">Clear</Link> : null}
        </form>
        {list.length ? (
          <div className="stack">
            {list.map((p) => (
              <article key={p.slug} className="card stack" style={{ gap: 8 }} aria-labelledby={`r-${p.slug}`}>
                <p className="eyebrow">{CONTENT_KIND[p.kind]}{p.topics.length ? ` · ${p.topics.map((t) => ref?.topics.find((x) => x.key === t)?.name ?? t).join(', ')}` : ''}</p>
                <h2 id={`r-${p.slug}`} className="section-title"><Link href={`/research/${p.slug}`} style={{ color: 'inherit' }}>{p.title}</Link></h2>
                <p>{p.summary}</p>
                <div className="row small muted" style={{ gap: 12 }}>
                  <span>{formatDate(p.publishedAt)}{p.authorName ? ` · ${p.authorName}` : ''}</span>
                  {p.sponsorName ? <span className="badge">Sponsored by {p.sponsorName}</span> : null}
                  {p.hasFile ? <a href={`/research/${p.slug}/download`} className="btn btn-secondary btn-small">Download PDF</a> : null}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="card" style={{ textAlign: 'center', padding: 40 }}>
            <p className="section-title">{filtered ? 'Nothing matches these filters' : 'Our first publications are on their way'}</p>
            <p className="muted">{filtered ? 'Try fewer filters.' : 'EGA Research publications will appear here as they are released.'}</p>
          </div>
        )}
        <p className="muted small">EGA research based on platform data describes businesses on EGA Connect, not all SMMEs, unless a report states its sampling method. Individual businesses are never identified without their permission.</p>
      </main>
      <PublicFooter />
    </>
  );
}
