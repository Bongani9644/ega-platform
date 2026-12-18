import { ACTION_LABEL, formatDateTime } from '@/lib/format';
import type { AuditEvent } from '@/lib/types';

export function describe(e: AuditEvent) {
  const base = ACTION_LABEL[e.action] ?? e.action;
  const m = e.metadata ?? {};
  if (typeof m.reason === 'string') return `${base}: “${m.reason}”`;
  if (e.action === 'member.invited' && m.email) return `${base}: ${m.email}`;
  if (e.action === 'passport.updated' && e.entityId) return `${base} (${e.entityId.replace(/_/g, ' ')})`;
  return base;
}

export function ActivityList({ events }: { events: AuditEvent[] }) {
  if (!events.length) return <p className="muted">Nothing yet.</p>;
  return (
    <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 12 }}>
      {events.map((e) => (
        <li key={e.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 14 }}>
          <span>{describe(e)}</span>
          <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.occurredAt)}</span>
        </li>
      ))}
    </ul>
  );
}
