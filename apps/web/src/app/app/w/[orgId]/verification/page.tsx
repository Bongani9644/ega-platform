import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, ORG_TYPE_LABEL } from '@/lib/format';
import type { AuditEvent, OrgType } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { decideVerification } from '@/app/app/actions';

export const metadata = { title: 'Verification queue' };

interface Case {
  id: string; item: string; status: string; createdAt: string; reason: string | null;
  organisationId: string; organisationName: string; organisationType: OrgType; isDemo: boolean; registrationNumber: string | null;
  documentId: string | null; documentTitle: string | null; documentFileName: string | null;
}

export default async function VerificationQueue({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (!w.can('admin.verification.decide')) return <EmptyState title="Your role cannot make verification decisions" />;
  const [cases, events] = await Promise.all([
    api<Case[]>('/v1/admin/verification-cases', { orgId }),
    w.can('admin.audit.read') ? api<AuditEvent[]>('/v1/audit-events?limit=100', { orgId }) : Promise.resolve([] as AuditEvent[]),
  ]);
  const decisions = events
    .filter((e) => ['verification.verified', 'verification.rejected', 'verification.info_requested'].includes(e.action) && e.actorOrganisationId === orgId)
    .slice(0, 8);
  const OUTCOME: Record<string, [string, string]> = {
    'verification.verified': ['Verified', 'badge badge-green'],
    'verification.rejected': ['Declined', 'badge badge-red'],
    'verification.info_requested': ['More information asked', 'badge badge-yellow'],
  };
  return (
    <>
      <PageHeader title="Verification queue" lead="Oldest first. Every decision needs a written reason, which the organisation sees." />
      {cases.length ? (
        cases.map((c) => (
          <article key={c.id} className="card stack" aria-label={`${c.organisationName}: ${c.item}`}>
            <div className="between" style={{ alignItems: 'flex-start' }}>
              <div>
                <p className="eyebrow">{ORG_TYPE_LABEL[c.organisationType]} · requested {formatDateTime(c.createdAt)}{c.status === 'info_requested' ? ' · waiting for more information' : ''}</p>
                <h2 className="section-title">{c.organisationName}{c.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demonstration</span> : null}</h2>
                <p className="muted small">
                  {c.item === 'document' ? `Document: ${c.documentTitle} (${c.documentFileName})` : `Organisation details · registration number ${c.registrationNumber ?? 'not given'}`}
                </p>
              </div>
              {c.documentId && w.can('passport.view_shared') ? <a className="btn btn-secondary btn-small" href={`/files/${orgId}/${c.documentId}`}>Open document</a> : null}
            </div>
            <ActionForm action={decideVerification.bind(null, orgId, c.id)} className="stack" aria-label={`Decision for ${c.organisationName}`}>
              <fieldset className="row" style={{ border: 0, margin: 0, padding: 0, gap: 12 }}>
                <legend className="label" style={{ marginBottom: 8 }}>Decision</legend>
                {[['verified', 'Verify'], ['info_requested', 'Ask for more information'], ['rejected', 'Decline']].map(([v, l]) => (
                  <label key={v} className="choice" style={{ padding: '10px 14px' }}><input type="radio" name="decision" value={v} required /> <span className="strong">{l}</span></label>
                ))}
              </fieldset>
              <div className="field">
                <label htmlFor={`r-${c.id}`}>Reason (shown to the organisation)</label>
                <textarea id={`r-${c.id}`} name="reason" className="textarea" required minLength={5} maxLength={1000} placeholder="For example: registration certificate matches the company register." />
              </div>
              <div><SubmitButton pendingText="Recording…">Record decision</SubmitButton></div>
            </ActionForm>
          </article>
        ))
      ) : (
        <EmptyState title="Nothing waiting">New verification requests appear here.</EmptyState>
      )}
      {decisions.length ? (
        <section className="card stack" aria-labelledby="recent-decisions">
          <h2 id="recent-decisions" className="section-title">Recent decisions</h2>
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 12 }}>
            {decisions.map((e) => (
              <li key={e.id} className="between" style={{ alignItems: 'flex-start', fontSize: 14 }}>
                <span>
                  <span className={OUTCOME[e.action][1]}>{OUTCOME[e.action][0]}</span>{' '}
                  <span className="strong">{String(e.metadata.organisationName ?? 'Organisation')}</span>
                  {e.metadata.item === 'document' ? ' · document' : ''}
                  <span className="muted" style={{ display: 'block' }}>“{String(e.metadata.reason)}”</span>
                </span>
                <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.occurredAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
