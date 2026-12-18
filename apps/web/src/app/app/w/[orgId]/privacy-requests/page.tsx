import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { workspace } from '@/lib/workspace';
import { answerPrivacyRequest, eraseForRequest } from '@/app/app/privacy-actions';

export const metadata = { title: 'Privacy requests' };
export const dynamic = 'force-dynamic';

interface Req { id: string; scope: string; organisationName: string | null; kind: string; details: string; status: string; response: string; dueOn: string; createdAt: string; completedAt: string | null; requestedBy: string | null; requesterEmail: string | null; handledBy: string | null; overdue: boolean }

const STATUS: Record<string, string> = { received: 'Received', in_progress: 'Being handled', completed: 'Completed', declined: 'Declined' };
const KIND: Record<string, string> = { correction: 'Correction', objection: 'Objection', deletion: 'Deletion', other: 'Other' };

export default async function PrivacyRequests({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ status?: string }> }) {
  const { orgId } = await params;
  const all = (await searchParams).status === 'all';
  const w = await workspace(orgId);
  if (!w.can('admin.privacy.manage')) return <EmptyState title="Privacy requests are handled by EGA's Information Officer" />;
  const list = await api<Req[]>(`/v1/admin/privacy-requests?status=${all ? 'all' : 'open'}`, { orgId });
  return (
    <>
      <PageHeader title="Privacy requests" lead="Requests to correct, stop using or delete data, oldest due first. Answer each within 30 days; the requester sees your written answer." actions={<a className="btn btn-secondary" href={all ? '?' : '?status=all'}>{all ? 'Open requests only' : 'Show answered requests too'}</a>} />
      {list.length ? list.map((r) => (
        <article key={r.id} className="card stack" aria-label={`${KIND[r.kind]} request`} style={{ gap: 10 }}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <p className="strong">{KIND[r.kind]} · {r.scope === 'personal' ? `${r.requestedBy ?? 'A person'} personally` : r.organisationName}</p>
              <p className="muted small">From {r.requestedBy} ({r.requesterEmail}) on {formatDate(r.createdAt)} · due {formatDate(r.dueOn)}{r.handledBy ? ` · handled by ${r.handledBy}` : ''}</p>
            </div>
            <div className="row" style={{ gap: 6 }}>{r.overdue ? <span className="badge badge-red">Overdue</span> : null}<span className="badge">{STATUS[r.status] ?? r.status}</span></div>
          </div>
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.details}</p>
          {r.response ? <p className="small"><span className="strong">Answer: </span>{r.response}</p> : null}
          {r.status === 'received' || r.status === 'in_progress' ? (
            <>
              <ActionForm action={answerPrivacyRequest.bind(null, orgId, r.id)} className="stack" aria-label="Answer">
                <div className="field"><label htmlFor={`pr-${r.id}`}>Answer to the requester</label><textarea id={`pr-${r.id}`} name="response" className="textarea" style={{ minHeight: 70 }} maxLength={4000} /></div>
                <div className="row">
                  {r.status === 'received' ? <SubmitButton name="status" value="in_progress" className="btn btn-secondary btn-small">Mark as being handled</SubmitButton> : null}
                  <SubmitButton name="status" value="completed" className="btn btn-primary btn-small">Completed</SubmitButton>
                  <SubmitButton name="status" value="declined" className="btn btn-secondary btn-small">Decline</SubmitButton>
                </div>
              </ActionForm>
              {r.kind === 'deletion' ? (
                <details>
                  <summary className="btn btn-danger btn-small">Erase {r.scope === 'personal' ? 'this person\'s account' : 'this organisation\'s data'}</summary>
                  <ActionForm action={eraseForRequest.bind(null, orgId, r.id)} className="card stack" aria-label="Erase">
                    <p className="small">{r.scope === 'personal'
                      ? 'Removes their name and email and ends all their memberships. Refused while they are the only person who can manage an organisation.'
                      : 'Removes the Business Passport, documents and files, sharing, listings, profiles and team, clears application answers, renames the organisation "Closed organisation" and closes the workspace. The audit trail, access log and records EGA must keep by law remain.'} This cannot be undone.</p>
                    <div className="field"><label htmlFor={`er-${r.id}`}>Answer to the requester</label><textarea id={`er-${r.id}`} name="response" className="textarea" style={{ minHeight: 70 }} required minLength={10} maxLength={4000} defaultValue="Your data has been deleted as you asked. We keep only the records the law requires, which no longer identify you." /></div>
                    <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="confirm" /> I have checked the request is genuine and confirm the erasure.</label>
                    <div><SubmitButton className="btn btn-danger" pendingText="Erasing…">Erase now</SubmitButton></div>
                  </ActionForm>
                </details>
              ) : null}
            </>
          ) : null}
        </article>
      )) : <EmptyState title={all ? 'No privacy requests yet' : 'No open requests'} />}
    </>
  );
}
