import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { APPLICATION_STATUS, closingLabel, formatDate } from '@/lib/format';
import type { ApplicationSummary } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Applications' };

export default async function Applications({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="Applications are made by SMMEs" />;
  const apps = await api<ApplicationSummary[]>('/v1/applications', { orgId });
  return (
    <>
      <PageHeader title="Applications" lead="Everything your business has applied to, and where each one stands." />
      {apps.length ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Opportunity</th><th scope="col">Status</th><th scope="col">Submitted</th><th scope="col">Deadline</th></tr></thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.id}>
                    <td><Link href={`/app/w/${orgId}/applications/${a.id}`} className="strong">{a.opportunity.title}</Link><div className="muted small">{a.opportunity.provider.name}</div></td>
                    <td><span className={APPLICATION_STATUS[a.status].tone}>{APPLICATION_STATUS[a.status].label}</span></td>
                    <td className="muted">{a.submittedAt ? formatDate(a.submittedAt) : '—'}</td>
                    <td className="muted">{a.status === 'draft' ? closingLabel(a.opportunity.closesAt) : formatDate(a.opportunity.closesAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState title="No applications yet" action={{ href: `/app/w/${orgId}/opportunities`, label: 'Browse opportunities' }}>
          Apply with your Business Passport: your details and documents are filled in for you.
        </EmptyState>
      )}
    </>
  );
}
