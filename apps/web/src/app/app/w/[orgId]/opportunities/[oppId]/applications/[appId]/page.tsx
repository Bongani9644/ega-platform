import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Messages, Timeline } from '@/components/application-parts';
import { ActionForm, SubmitButton } from '@/components/forms';
import { MatchList } from '@/components/opportunity';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { APPLICATION_STATUS, formatBytes, formatDate } from '@/lib/format';
import type { ApplicationDetail } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { decideApplication } from '@/app/app/actions';

export const metadata = { title: 'Review application' };

const NEXT: Record<string, [string, string][]> = {
  submitted: [['under_review', 'Mark as under review'], ['shortlisted', 'Shortlist'], ['successful', 'Successful'], ['unsuccessful', 'Not successful']],
  under_review: [['shortlisted', 'Shortlist'], ['successful', 'Successful'], ['unsuccessful', 'Not successful']],
  shortlisted: [['under_review', 'Back to under review'], ['successful', 'Successful'], ['unsuccessful', 'Not successful']],
};

export default async function ReviewApplication({ params }: { params: Promise<{ orgId: string; oppId: string; appId: string }> }) {
  const { orgId, oppId, appId } = await params;
  const w = await workspace(orgId);
  if (!w.can('applications.review')) return <EmptyState title="Your role cannot review applications" />;
  let a: ApplicationDetail;
  try {
    a = await api<ApplicationDetail>(`/v1/applications/${appId}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (a.viewer !== 'provider' || a.opportunity.id !== oppId) notFound();
  const options = NEXT[a.status] ?? [];

  return (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/opportunities/${oppId}`}>← {a.opportunity.title}</Link></p>
      <PageHeader
        eyebrow={`Application · submitted ${formatDate(a.submittedAt)}`}
        title={a.applicant.name}
        actions={<>{a.applicant.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}<span className={APPLICATION_STATUS[a.status].tone}>{APPLICATION_STATUS[a.status].label}</span></>}
      />
      <div role="note" className="alert alert-info">
        You see only what {a.applicant.name} agreed to share for this application. Your views are recorded in their access log.
        {!a.sharingActive ? ' Their sharing has ended, so their Passport and documents are no longer available to you.' : ''}
      </div>
      {a.opportunity.kind === 'funding' && a.status === 'successful' && a.viewer === 'provider' ? (
        <div role="note" className="alert alert-success">
          Successful. <Link href={`/app/w/${orgId}/funding/${a.opportunity.id}`}>Record the approved amount and each payment in the funding pipeline</Link>. An approval is not a payment.
        </div>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div className="stack-lg" style={{ flex: '999 1 560px', minWidth: 0 }}>
          <section className="card stack" aria-labelledby="eligibility">
            <h2 id="eligibility" className="section-title">Criteria check at submission</h2>
            {a.eligibility ? <MatchList match={a.eligibility} /> : <p className="muted small">No criteria were set.</p>}
            <p className="muted small">A guide from the applicant&apos;s Passport. It must not be the only reason for your decision.</p>
            {a.sharingActive ? <p><Link href={`/app/w/${orgId}/shared/${a.applicant.id}`} className="btn btn-secondary btn-small">Open their Business Passport</Link></p> : null}
          </section>
          <section className="card stack" aria-labelledby="answers">
            <h2 id="answers" className="section-title">Answers</h2>
            {a.questions.length ? a.questions.map((q) => (
              <div key={q.key}>
                <p className="strong small">{q.label}</p>
                <p style={{ whiteSpace: 'pre-wrap' }}>{a.answers[q.key] || <span className="muted">No answer</span>}</p>
              </div>
            )) : <p className="muted small">No questions were asked.</p>}
          </section>
          <section className="card stack" aria-labelledby="docs">
            <h2 id="docs" className="section-title">Documents</h2>
            {a.documents.length ? (
              <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 10 }}>
                {a.documents.map((d) => (
                  <li key={d.id} className="between" style={{ alignItems: 'center' }}>
                    <span><span className="strong">{d.title}</span> <span className="muted small">· {d.fileName} · {formatBytes(d.sizeBytes)}</span></span>
                    <span className="row" style={{ gap: 8 }}><TierBadge tier={d.tier} /><VerificationBadge status={d.verificationStatus} /><a className="btn btn-secondary btn-small" href={`/files/${orgId}/${d.id}`}>Download</a></span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">{a.sharingActive ? 'No documents attached.' : 'Not available: sharing has ended.'}</p>}
          </section>
          {options.length ? (
            <ActionForm action={decideApplication.bind(null, orgId, appId)} className="card stack" aria-label="Decision">
              <h2 className="section-title">Next step</h2>
              <fieldset className="row" style={{ border: 0, margin: 0, padding: 0, gap: 10 }}>
                <legend className="sr-only">Move the application to</legend>
                {options.map(([v, l]) => <label key={v} className="choice" style={{ padding: '10px 14px' }}><input type="radio" name="status" value={v} required /> <span className="strong">{l}</span></label>)}
              </fieldset>
              <div className="field">
                <label htmlFor="reason">Note to the applicant <span className="muted">(required if not successful)</span></label>
                <textarea id="reason" name="reason" className="textarea" maxLength={2000} placeholder="The applicant sees this." />
              </div>
              <div><SubmitButton pendingText="Saving…">Save and tell the applicant</SubmitButton></div>
              <p className="muted small">Decisions are yours to make. Final outcomes cannot be changed afterwards.</p>
            </ActionForm>
          ) : null}
        </div>
        <aside className="stack-lg" style={{ flex: '1 1 300px' }}>
          <section className="card stack" aria-labelledby="progress"><h2 id="progress" className="section-title">Progress</h2><Timeline a={a} /></section>
          <Messages a={a} orgId={orgId} canSend={a.status !== 'withdrawn'} otherName={a.applicant.name} />
        </aside>
      </div>
    </>
  );
}
