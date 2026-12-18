import Link from 'next/link';
import { cookies } from 'next/headers';
import { PublicFooter, PublicHeader } from '@/components/ui';
import { CONTENT_KIND, formatDate } from '@/lib/format';
import { publicGet } from '@/lib/public-api';
import { readSession } from '@/lib/session';
import type { ContentCard, ContentReference } from '@/lib/types';

export const metadata = { title: 'EGA Media', description: 'Podcasts, interviews, videos and articles with entrepreneurs, corporate ESD teams, funders and experts. Editorially independent.' };
export const dynamic = 'force-dynamic';

const FORMATS = ['podcast', 'video', 'interview', 'article', 'news', 'case_study', 'success_story', 'announcement'];

export default async function MediaHub({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ref = await publicGet<ContentReference>('/v1/content-reference');
  const qs = new URLSearchParams({ area: 'media' });
  const series = ref?.series.find((s) => s.key === sp.series);
  if (series) qs.set('series', series.key);
  if (sp.kind && FORMATS.includes(sp.kind)) qs.set('kind', sp.kind);
  if (sp.q) qs.set('q', sp.q.slice(0, 100));
  const [items, seriesCounts, session] = await Promise.all([
    publicGet<ContentCard[]>(`/v1/public/content?${qs}`),
    publicGet<{ key: string; name: string; description: string; formats: string[]; published: number }[]>('/v1/public/series'),
    readSession(await cookies()),
  ]);
  const list = items ?? [];
  const link = (k: Record<string, string | undefined>) => {
    const x = new URLSearchParams();
    for (const [a, b] of Object.entries({ series: series?.key, kind: qs.get('kind') ?? undefined, ...k })) if (b) x.set(a, b);
    return `/media${x.size ? `?${x}` : ''}`;
  };
  return (
    <>
      <PublicHeader signedIn={!!session} />
      <main id="content" className="container stack-lg" style={{ padding: '48px 32px 64px' }}>
        <div>
          <p className="eyebrow">EGA Media</p>
          <h1 className="page-title" style={{ fontSize: 36 }}>{series ? series.name : 'Stories and conversations from the business ground'}</h1>
          <p className="lead">{series ? series.description : 'Podcasts, interviews, videos and articles with entrepreneurs, corporate ESD teams, funders and experts. Editorially independent.'}</p>
        </div>
        {!series ? (
          <section aria-labelledby="m-series" className="stack">
            <h2 id="m-series" className="section-title">Series</h2>
            <div className="series-grid">
              {(seriesCounts ?? []).map((s) => (
                <Link key={s.key} href={`/media?series=${s.key}`} className="card stack" style={{ gap: 6, textDecoration: 'none', color: 'inherit' }}>
                  <p className="eyebrow">{s.formats.map((f) => CONTENT_KIND[f]).join(' · ').toUpperCase()}</p>
                  <p className="section-title">{s.name}</p>
                  <p className="muted small">{s.description}</p>
                  <p className="small strong" style={{ color: 'var(--green-700)' }}>{s.published ? `${s.published} ${s.published === 1 ? 'item' : 'items'}` : 'Coming soon'}</p>
                </Link>
              ))}
            </div>
          </section>
        ) : <p><Link href="/media">← All of EGA Media</Link></p>}
        <section aria-labelledby="m-latest" className="stack">
          <div className="between">
            <h2 id="m-latest" className="section-title">Latest</h2>
            <nav aria-label="Format" className="row" style={{ gap: 6 }}>
              <Link href={link({ kind: undefined })} className={`btn btn-small ${!qs.get('kind') ? 'btn-primary' : 'btn-secondary'}`}>All</Link>
              {['podcast', 'video', 'article', 'interview', 'news'].map((k) => (
                <Link key={k} href={link({ kind: k })} className={`btn btn-small ${qs.get('kind') === k ? 'btn-primary' : 'btn-secondary'}`}>{CONTENT_KIND[k]}</Link>
              ))}
            </nav>
          </div>
          {list.length ? (
            <div className="grid-2">
              {list.map((m) => (
                <article key={m.slug} className="card stack" style={{ gap: 8 }} aria-labelledby={`m-${m.slug}`}>
                  <p className="eyebrow">{CONTENT_KIND[m.kind]}{m.seriesName ? ` · ${m.seriesName}` : ''}</p>
                  <h3 id={`m-${m.slug}`} className="section-title"><Link href={`/media/${m.slug}`} style={{ color: 'inherit' }}>{m.title}</Link></h3>
                  <p>{m.summary}</p>
                  <p className="muted small">{formatDate(m.publishedAt)}{m.authorName ? ` · ${m.authorName}` : ''}{m.sponsorName ? ` · Sponsored by ${m.sponsorName}` : ''}</p>
                </article>
              ))}
            </div>
          ) : (
            <div className="card" style={{ textAlign: 'center', padding: 40 }}>
              <p className="section-title">{series ? 'Coming soon' : 'Nothing published yet'}</p>
              <p className="muted">EGA Media stories, episodes and articles will appear here as they are published.</p>
            </div>
          )}
        </section>
        <p className="muted small">EGA Media is editorially independent. Partners and sponsors cannot edit or approve EGA Media content, and sponsored content is always labelled with the sponsor&apos;s name.</p>
      </main>
      <PublicFooter />
    </>
  );
}
