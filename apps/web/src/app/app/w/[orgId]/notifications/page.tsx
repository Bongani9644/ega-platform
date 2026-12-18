import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { NotificationItem } from '@/lib/types';
import { markAllRead, openNotification } from '@/app/app/actions';

export const metadata = { title: 'Notifications' };

export default async function Notifications({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const { unread, items } = await api<{ unread: number; items: NotificationItem[] }>('/v1/notifications?limit=100', { orgId });
  return (
    <>
      <PageHeader
        title="Notifications"
        lead="Updates from all your workspaces. Each one is also sent by email once EGA's email service is connected."
        actions={unread ? <ActionForm action={markAllRead}><SubmitButton className="btn btn-secondary btn-small" pendingText="…">Mark all as read</SubmitButton></ActionForm> : null}
      />
      {items.length ? (
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 10 }}>
          {items.map((n) => (
            <li key={n.id} className="card card-tight" style={{ borderLeft: n.readAt ? undefined : '4px solid var(--green-700)' }}>
              <ActionForm action={openNotification.bind(null, n.id, n.link)} aria-label={n.title}>
                <div className="between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ maxWidth: 820 }}>
                    <p className="strong">{n.title}{!n.readAt ? <span className="sr-only"> (unread)</span> : null}</p>
                    <p className="small">{n.body}</p>
                    <p className="muted small">{n.organisationName ? `${n.organisationName} · ` : ''}{formatDateTime(n.createdAt)}</p>
                  </div>
                  <SubmitButton className="btn btn-secondary btn-small" pendingText="…">{n.link ? 'Open' : 'Mark as read'}</SubmitButton>
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No notifications yet">You will be told here about applications, messages and decisions.</EmptyState>
      )}
    </>
  );
}
