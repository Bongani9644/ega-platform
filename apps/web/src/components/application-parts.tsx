import { ActionForm, SubmitButton } from './forms';
import { APPLICATION_STATUS, formatDateTime } from '@/lib/format';
import type { ApplicationDetail } from '@/lib/types';
import { sendMessage } from '@/app/app/actions';

export function Timeline({ a }: { a: ApplicationDetail }) {
  return (
    <ol className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 12 }}>
      {a.history.length === 0 ? <li className="small muted">Draft, not submitted yet.</li> : null}
      {a.history.map((h, i) => (
        <li key={i} className="small" style={{ borderLeft: '3px solid var(--green-700)', paddingLeft: 10 }}>
          <span className="strong">{APPLICATION_STATUS[h.to]?.label ?? h.to}</span> <span className="muted">· {formatDateTime(h.at)}</span>
          {h.reason ? <span style={{ display: 'block' }}>“{h.reason}”</span> : null}
        </li>
      ))}
    </ol>
  );
}

export function Messages({ a, orgId, canSend, otherName }: { a: ApplicationDetail; orgId: string; canSend: boolean; otherName: string }) {
  return (
    <section className="card stack" aria-labelledby="messages">
      <h2 id="messages" className="section-title">Messages with {otherName}</h2>
      {a.messages.length ? (
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 10 }}>
          {a.messages.map((m) => (
            <li key={m.id} style={{ alignSelf: m.fromUs ? 'flex-end' : 'flex-start', maxWidth: '85%', background: m.fromUs ? 'var(--green-100)' : 'var(--grey-50)', borderRadius: 10, padding: '10px 14px' }}>
              <p className="small muted" style={{ marginBottom: 4 }}>{m.fromUs ? (m.author ?? 'Your team') : otherName} · {formatDateTime(m.createdAt)}</p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{m.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No messages yet.</p>
      )}
      {a.status === 'draft' ? (
        <p className="muted small">Messages open once the application is submitted.</p>
      ) : canSend ? (
        <ActionForm action={sendMessage.bind(null, orgId, a.id)} resetOnSuccess className="stack" aria-label="Send a message">
          <label htmlFor="body" className="sr-only">Message</label>
          <textarea id="body" name="body" className="textarea" style={{ minHeight: 70 }} required maxLength={4000} placeholder="Write a message" />
          <div><SubmitButton className="btn btn-secondary btn-small" pendingText="Sending…">Send</SubmitButton></div>
        </ActionForm>
      ) : null}
    </section>
  );
}
