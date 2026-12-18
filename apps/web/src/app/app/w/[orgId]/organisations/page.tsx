import Link from 'next/link';
import { EmptyState, PageHeader, VerificationBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, ORG_TYPE_LABEL } from '@/lib/format';
import type { Organisation, OrgType } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Organisations' };

const TYPES: OrgType[] = ['smme', 'corporate', 'partner', 'funder', 'ega'];

export default async function Organisations({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ type?: string; page?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  if (!w.can('admin.organisations.read')) return <EmptyState title="Your role cannot list organisations" />;
  const type = TYPES.find((t) => t === sp.type);
  const page = Math.max(0, Number(sp.page) || 0);
  const qs = new URLSearchParams({ limit: '50', offset: String(page * 50) });
  if (type) qs.set('type', type);
  const { total, items } = await api<{ total: number; items: Organisation[] }>(`/v1/admin/organisations?${qs}`, { orgId });
  const base = `/app/w/${orgId}/organisations`;
  return (
    <>
      <PageHeader title="Organisations" lead={`${total} ${type ? ORG_TYPE_LABEL[type].toLowerCase() : ''} organisations on the platform.`} />
      <nav aria-label="Filter by type" className="row" style={{ gap: 8 }}>
        <Link href={base} className={`btn btn-small ${!type ? 'btn-primary' : 'btn-secondary'}`}>All</Link>
        {TYPES.map((t) => <Link key={t} href={`${base}?type=${t}`} className={`btn btn-small ${type === t ? 'btn-primary' : 'btn-secondary'}`}>{ORG_TYPE_LABEL[t]}</Link>)}
      </nav>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Organisation</th><th scope="col">Type</th><th scope="col">Registration</th><th scope="col">Status</th><th scope="col">Registered</th></tr></thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td><span className="strong">{o.legalName}</span>{o.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demonstration</span> : null}</td>
                  <td>{ORG_TYPE_LABEL[o.type]}</td>
                  <td className="muted">{o.registrationNumber ?? '—'}</td>
                  <td><VerificationBadge status={o.verificationStatus} /></td>
                  <td className="muted">{formatDate(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="row">
        {page > 0 ? <Link href={`${base}?${new URLSearchParams({ ...(type ? { type } : {}), page: String(page - 1) })}`}>← Previous</Link> : null}
        {(page + 1) * 50 < total ? <Link href={`${base}?${new URLSearchParams({ ...(type ? { type } : {}), page: String(page + 1) })}`}>Next →</Link> : null}
      </div>
    </>
  );
}
