import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatValue, OPPORTUNITY_STATUS } from '@/lib/format';
import type { PipelineSummary } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Funding pipeline' };
export const dynamic = 'force-dynamic';

export default async function Funding({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (!w.can('funding.record')) return <EmptyState title="The funding pipeline is for funders" />;
  const list = await api<{ id: string; title: string; status: string; closesAt: string; summary: PipelineSummary }[]>('/v1/funding/opportunities', { orgId });
  return (
    <>
      <PageHeader title="Funding pipeline" lead="Each stage is recorded separately: referred, applied, under assessment, approved and paid out. An approval is not a payment." actions={<Link href={`/app/w/${orgId}/opportunities/new`} className="btn btn-primary">Publish a funding opportunity</Link>} />
      {list.length ? (
        <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="table">
          <thead><tr><th scope="col">Funding opportunity</th><th scope="col">Applied</th><th scope="col">Approved</th><th scope="col">Paid out</th></tr></thead>
          <tbody>{list.map((o) => (
            <tr key={o.id}>
              <td><Link className="strong" href={`/app/w/${orgId}/funding/${o.id}`}>{o.title}</Link><div className="muted small"><span className={OPPORTUNITY_STATUS[o.status]?.tone ?? 'badge'}>{OPPORTUNITY_STATUS[o.status]?.label ?? o.status}</span> · closes {formatDate(o.closesAt)}</div></td>
              <td>{o.summary.applied}{o.summary.referred ? <div className="muted small">{o.summary.referred} referred</div> : null}</td>
              <td>{o.summary.approved}<div className="muted small">{formatValue('money', o.summary.approvedAmount)}</div></td>
              <td>{o.summary.disbursed}<div className="muted small">{formatValue('money', o.summary.disbursedAmount)}</div></td>
            </tr>
          ))}</tbody>
        </table></div></div>
      ) : <EmptyState title="No funding opportunities yet" action={{ href: `/app/w/${orgId}/opportunities/new`, label: 'Publish a funding opportunity' }}>Create an opportunity of the type &ldquo;Funding&rdquo; with its eligibility and required documents. Applications then appear here.</EmptyState>}
      <p className="muted small">Funding decisions are yours alone. EGA does not guarantee funding outcomes, and platform match suggestions are never used as approvals.</p>
    </>
  );
}
