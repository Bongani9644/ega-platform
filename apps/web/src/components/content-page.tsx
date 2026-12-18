import Link from 'next/link';
import { MediaEmbed } from '@/components/media-embed';
import { RichText } from '@/components/rich-text';
import { config } from '@/lib/config';
import { CONTENT_KIND, formatBytes, formatDate, sponsorLine } from '@/lib/format';
import type { ContentPage } from '@/lib/types';

/** The public page of one research or media item. */
export function ContentArticle({ c, topicName }: { c: ContentPage; topicName: (k: string) => string }) {
  const base = c.area === 'research' ? '/research' : '/media';
  const url = `${config.appUrl}${base}/${c.slug}`;
  const share = [
    { label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}` },
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(`${c.title} ${url}`)}` },
    { label: 'X', href: `https://x.com/intent/post?url=${encodeURIComponent(url)}&text=${encodeURIComponent(c.title)}` },
    { label: 'Email', href: `mailto:?subject=${encodeURIComponent(c.title)}&body=${encodeURIComponent(url)}` },
  ];
  return (
    <article className="stack-lg" aria-labelledby="c-title">
      <div className="stack" style={{ gap: 8 }}>
        <p className="eyebrow">
          <Link href={base}>{c.area === 'research' ? 'EGA Research' : 'EGA Media'}</Link>
          {c.seriesName ? <> / <Link href={`/media?series=${c.seriesKey}`}>{c.seriesName}</Link></> : null}
          {' · '}{CONTENT_KIND[c.kind]}
        </p>
        <h1 id="c-title" className="page-title" style={{ fontSize: 34, maxWidth: '30ch' }}>{c.title}</h1>
        {c.summary ? <p className="lead" style={{ maxWidth: '70ch' }}>{c.summary}</p> : null}
        <p className="muted small">{formatDate(c.publishedAt)}{c.authorName ? ` · ${c.authorName}` : ''}{c.topics.length ? ` · ${c.topics.map(topicName).join(', ')}` : ''}</p>
      </div>
      {c.sponsorName ? <div role="note" className="alert alert-warn">{sponsorLine(c.sponsorName)}</div> : null}
      {c.mediaUrl ? <MediaEmbed url={c.mediaUrl} title={c.title} kind={c.kind} /> : null}
      {c.file ? (
        <div className="card between" style={{ alignItems: 'center' }}>
          <div><p className="strong">{c.file.fileName}</p><p className="muted small">PDF · {formatBytes(c.file.sizeBytes)}</p></div>
          <a className="btn btn-primary" href={`/research/${c.slug}/download`}>Download PDF</a>
        </div>
      ) : null}
      {c.body ? <RichText text={c.body} /> : null}
      {c.transcript ? (
        <details className="card">
          <summary className="strong" style={{ cursor: 'pointer' }}>Transcript</summary>
          <div style={{ marginTop: 12 }}><RichText text={c.transcript} /></div>
        </details>
      ) : null}
      {c.corrections.length ? (
        <section className="card stack" aria-labelledby="c-corr" style={{ gap: 8 }}>
          <h2 id="c-corr" className="section-title">Corrections</h2>
          <ul className="stack small" style={{ margin: 0, paddingLeft: 18, gap: 6 }}>
            {c.corrections.map((x) => <li key={x.createdAt}>{formatDate(x.createdAt)}: {x.note}</li>)}
          </ul>
        </section>
      ) : null}
      <div className="between" style={{ alignItems: 'center' }}>
        <p className="muted small">{sponsorLine(c.sponsorName)} {c.area === 'media' ? 'EGA Media is editorially independent.' : 'Partners and sponsors cannot edit or approve EGA Research.'}</p>
        <nav className="row small" aria-label="Share" style={{ gap: 10 }}>
          <span className="muted">Share:</span>
          {share.map((s) => <a key={s.label} href={s.href} rel="noopener noreferrer" target="_blank">{s.label}</a>)}
        </nav>
      </div>
      {c.tags.length ? <p className="row small" style={{ gap: 6 }}>{c.tags.map((t) => <span key={t} className="badge">{t}</span>)}</p> : null}
    </article>
  );
}
