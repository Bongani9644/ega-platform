import Link from 'next/link';
import { describe } from '@/components/activity-list';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { AuditEvent } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Activity log' };

export default async function Activity({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ before?: string }> }) {
  const { orgId } = await params;
  const { before } = await searchParams;
  const w = await workspace(orgId);
  if (!w.can('org.audit.read') && !w.can('admin.audit.read')) {
    return <EmptyState title="The activity log is not available for your role">Ask your organisation&apos;s owner or administrator.</EmptyState>;
  }
  const qs = new URLSearchParams({ limit: '50' });
  if (before && /^\d+$/.test(before)) qs.set('before', before);
  const events = await api<AuditEvent[]>(`/v1/audit-events?${qs}`, { orgId });
  return (
    <>
      <PageHeader
        title="Activity log"
        lead={w.org.type === 'ega' ? 'Everything that happens on the platform. Records cannot be changed or deleted.' : 'Everything done in and to your organisation. Records cannot be changed or deleted.'}
      />
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">When</th><th scope="col">What happened</th><th scope="col">Reference</th></tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.occurredAt)}</td>
                  <td>{describe(e)}{e.actorOrganisationId && e.actorOrganisationId !== orgId ? <span className="muted small"> · by another organisation</span> : null}</td>
                  <td className="muted small">{e.entityType}{e.entityId ? ` ${e.entityId.slice(0, 8)}` : ''}</td>
                </tr>
              ))}
              {!events.length ? <tr><td colSpan={3} className="muted">No activity yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
      {events.length === 50 ? <p><Link href={`?before=${events[events.length - 1].id}`}>Older entries →</Link></p> : null}
    </>
  );
}
