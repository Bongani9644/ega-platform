import Link from 'next/link';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { CONTENT_KIND, formatDate, formatDateTime } from '@/lib/format';
import { workspace } from '@/lib/workspace';
import { EmptyState } from '@/components/ui';

export const metadata = { title: 'Research and media' };
export const dynamic = 'force-dynamic';

interface Row { id: string; area: string; kind: string; seriesName: string | null; title: string; status: string; publishAt: string | null; publishedAt: string | null; updatedAt: string; sponsorName: string | null; guestConsent: string; submittedBy: string | null }

const COLS = [
  { key: 'draft', label: 'Draft' },
  { key: 'in_review', label: 'In review' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'published', label: 'Published' },
];

export default async function ContentStudio({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ area?: string }> }) {
  const { orgId } = await params;
  const { area } = await searchParams;
  const w = await workspace(orgId);
  if (!w.can('content.write')) return <EmptyState title="Your role does not include the content studio" />;
  const a = area === 'research' || area === 'media' ? area : undefined;
  const rows = await api<Row[]>(`/v1/content${a ? `?area=${a}` : ''}`, { orgId });
  const base = `/app/w/${orgId}/content`;
  const archived = rows.filter((r) => r.status === 'archived');
  return (
    <>
      <PageHeader
        title="Research and media"
        lead="Write, review and publish EGA Research and EGA Media. Every item is reviewed by a second editor before it is published or scheduled."
        actions={<><Link href={`${base}/new?area=media`} className="btn btn-primary">New media item</Link><Link href={`${base}/new?area=research`} className="btn btn-secondary">New research item</Link></>}
      />
      <nav className="tabs" aria-label="Area">
        <Link href={base} aria-current={!a ? 'page' : undefined}>All</Link>
        <Link href={`${base}?area=media`} aria-current={a === 'media' ? 'page' : undefined}>EGA Media</Link>
        <Link href={`${base}?area=research`} aria-current={a === 'research' ? 'page' : undefined}>EGA Research</Link>
      </nav>
      <div className="pipeline">
        {COLS.map((col) => {
          const items = rows.filter((r) => r.status === col.key);
          return (
            <section key={col.key} className="col" aria-label={col.label}>
              <h2>{col.label} · {items.length}</h2>
              {items.length ? items.map((r) => (
                <Link key={r.id} href={`${base}/${r.id}`} className="card" style={{ padding: 12, textDecoration: 'none', color: 'inherit' }}>
                  <p className="eyebrow" style={{ marginBottom: 4 }}>{r.area === 'research' ? 'Research' : 'Media'} · {CONTENT_KIND[r.kind]}{r.seriesName ? ` · ${r.seriesName}` : ''}</p>
                  <p className="strong small">{r.title}</p>
                  <p className="muted small" style={{ marginTop: 4 }}>
                    {r.status === 'scheduled' && r.publishAt ? `Goes live ${formatDateTime(r.publishAt)}` : r.status === 'published' ? `Published ${formatDate(r.publishedAt)}` : r.status === 'in_review' ? `Sent by ${r.submittedBy ?? 'an editor'}` : `Edited ${formatDate(r.updatedAt)}`}
                  </p>
                  <div className="row" style={{ gap: 4, marginTop: 6 }}>
                    {r.sponsorName ? <span className="badge">Sponsored</span> : null}
                    {r.guestConsent === 'not_received' ? <span className="badge badge-red">Guest release missing</span> : null}
                  </div>
                </Link>
              )) : <p className="muted small">{col.key === 'published' ? 'Nothing published yet. Series pages show “Coming soon” until the first item goes live.' : 'Nothing here.'}</p>}
            </section>
          );
        })}
      </div>
      {archived.length ? <p className="muted small">{archived.length} archived {archived.length === 1 ? 'item is' : 'items are'} off the website: {archived.map((r, i) => <span key={r.id}>{i ? ', ' : ''}<Link href={`${base}/${r.id}`}>{r.title}</Link></span>)}.</p> : null}
    </>
  );
}
