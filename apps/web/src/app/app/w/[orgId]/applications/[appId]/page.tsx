import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Messages, Timeline } from '@/components/application-parts';
import { ActionForm, SubmitButton } from '@/components/forms';
import { MatchList } from '@/components/opportunity';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { APPLICATION_STATUS, closingLabel, displayValue, formatDate, formatValue } from '@/lib/format';
import type { ApplicationDetail, DocumentItem, FundingStatus, Passport, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { saveOrSubmitApplication, withdrawApplication } from '@/app/app/actions';

export const metadata = { title: 'Application' };

const FACTS = ['company.description', 'company.year_established', 'company.employees_full_time', 'company.town', 'products.summary'];

export default async function ApplicationPage({ params }: { params: Promise<{ orgId: string; appId: string }> }) {
  const { orgId, appId } = await params;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="Applications are made by SMMEs" />;
  let a: ApplicationDetail;
  try {
    a = await api<ApplicationDetail>(`/v1/applications/${appId}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const [passport, docs] = await Promise.all([api<Passport>('/v1/passport', { orgId }), api<{ documents: DocumentItem[] }>('/v1/documents', { orgId })]);
  const fields = passport.sections.flatMap((s) => s.fields);
  const draft = a.status === 'draft';
  const open = draft && a.opportunity.status === 'published' && new Date(a.opportunity.closesAt) > new Date();
  const canEdit = open && w.can('applications.prepare');
  const canSubmit = open && w.can('applications.submit');
  const keys = a.questions.map((q) => q.key);
  const chosen = new Set(a.documents.map((d) => d.id));
  const docTiers = a.documents.map((d) => d.tier).filter((t) => t !== 'public');
  const tiers = [...new Set<Tier>([...a.shareTiers, ...docTiers])];
  const provider = a.opportunity.provider.name;
  const final = ['successful', 'unsuccessful', 'withdrawn'].includes(a.status);

  const business = (
    <section className="card stack" aria-labelledby="s1">
      <div className="between" style={{ alignItems: 'center' }}>
        <h2 id="s1" className="section-title">1. Your business</h2>
        <span className="badge">From your Passport</span>
      </div>
      <dl className="stack small" style={{ margin: 0, gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 12 }}><dt className="muted">Business</dt><dd style={{ margin: 0 }}>{w.org.legalName}</dd></div>
        {FACTS.map((k) => fields.find((f) => f.key === k)).filter((f) => f).map((f) => (
          <div key={f!.key} style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 12 }}>
            <dt className="muted">{f!.label}</dt>
            <dd style={{ margin: 0 }}>{f!.hasValue ? displayValue(f!.type, f!.value, f!.options) : <span className="muted">Not answered</span>}</dd>
          </div>
        ))}
      </dl>
      {draft ? <p className="small"><Link href={`/app/w/${orgId}/passport`}>Update your Passport →</Link></p> : null}
      {a.match ? <MatchList match={a.match} /> : null}
    </section>
  );

  const funding = a.opportunity.kind === 'funding' ? await api<FundingStatus>(`/v1/funding/applications/${appId}`, { orgId }).catch(() => null) : null;
  const questions = (
    <section className="card stack" aria-labelledby="s2">
      <h2 id="s2" className="section-title">2. Questions</h2>
      {a.opportunity.kind === 'funding' ? (
        <div className="field" style={{ maxWidth: 320 }}>
          <label htmlFor="a-amount">Amount you are asking for (rand)</label>
          {canEdit ? <input id="a-amount" name="requestedAmount" className="input" inputMode="decimal" defaultValue={a.requestedAmount ?? ''} /> : <p id="a-amount">{a.requestedAmount !== null && a.requestedAmount !== undefined ? formatValue('money', a.requestedAmount) : <span className="muted">Not given</span>}</p>}
        </div>
      ) : null}
      {a.questions.length ? a.questions.map((q) => (
        <div key={q.key} className="field">
          <label htmlFor={`a-${q.key}`}>{q.label} {q.required ? null : <span className="muted">(optional)</span>}</label>
          {q.help ? <span className="hint">{q.help}</span> : null}
          {canEdit ? (
            <textarea id={`a-${q.key}`} name={`a:${q.key}`} className="textarea" maxLength={4000} defaultValue={a.answers[q.key] ?? ''} />
          ) : (
            <p id={`a-${q.key}`} style={{ whiteSpace: 'pre-wrap' }}>{a.answers[q.key] || <span className="muted">No answer</span>}</p>
          )}
        </div>
      )) : <p className="muted small">This opportunity has no questions.</p>}
    </section>
  );

  const fundingCard = funding && (funding.approved || funding.paid > 0 || a.status === 'successful') ? (
    <section className="card stack" aria-labelledby="sf">
      <h2 id="sf" className="section-title">Funding</h2>
      <div className="kpis">
        <div className="kpi"><div className="v">{funding.requested !== null ? formatValue('money', funding.requested) : '—'}</div><div className="l">You asked for</div></div>
        <div className="kpi"><div className="v">{funding.approved ? formatValue('money', funding.approved.amount) : 'Not recorded yet'}</div><div className="l">Approved{funding.approved ? ` on ${formatDate(funding.approved.decidedOn)}` : ''}</div></div>
        <div className="kpi"><div className="v">{formatValue('money', funding.paid)}</div><div className="l">Paid out so far ({funding.payments.length} {funding.payments.length === 1 ? 'payment' : 'payments'})</div></div>
      </div>
      {funding.approved?.conditions ? <p className="small"><span className="strong">Conditions: </span>{funding.approved.conditions}</p> : null}
      {funding.payments.length ? <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{funding.payments.map((p) => <li key={p.id}>{formatDate(p.paidOn)}: {formatValue('money', p.amount)}{p.reference ? ` (${p.reference})` : ''}</li>)}</ul> : null}
      <p className="muted small">{funding.notice} An approval is not a payment; amounts are as recorded by the funder.</p>
    </section>
  ) : null;

  const documents = (
    <section className="card stack" aria-labelledby="s3">
      <h2 id="s3" className="section-title">3. Documents</h2>
      {a.requiredDocuments.length ? (
        <p className="small">Required: {a.requiredDocuments.map((c) => c.name).join(', ')}.</p>
      ) : null}
      {canEdit ? (
        docs.documents.length ? (
          <fieldset style={{ border: 0, margin: 0, padding: 0 }} className="stack">
            <legend className="sr-only">Documents to attach</legend>
            {docs.documents.map((d) => (
              <label key={d.id} className="choice" style={{ padding: 12, alignItems: 'center' }}>
                <input type="checkbox" name="documentIds" value={d.id} defaultChecked={chosen.has(d.id) || a.requiredDocuments.some((c) => c.key === d.categoryKey) && !a.documents.length} />
                <span style={{ flex: 1 }}><span className="strong">{d.title}</span>{d.title !== d.categoryName ? <span className="muted small"> · {d.categoryName}</span> : null}</span>
                <TierBadge tier={d.tier} /> <VerificationBadge status={d.verificationStatus} />
              </label>
            ))}
          </fieldset>
        ) : <p className="muted small">You have no documents yet.</p>
      ) : a.documents.length ? (
        <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{a.documents.map((d) => <li key={d.id}>{d.title} · {d.fileName}</li>)}</ul>
      ) : <p className="muted small">No documents attached.</p>}
      {canEdit ? <p className="small"><Link href={`/app/w/${orgId}/documents`}>Upload a document to your Passport →</Link> <span className="muted">(save your draft first)</span></p> : null}
    </section>
  );

  const sharing = (
    <section className="card stack" aria-labelledby="s4">
      <h2 id="s4" className="section-title">4. What you share</h2>
      <p>
        {provider}&apos;s team will see these parts of your Business Passport: {tiers.map((t) => <TierBadge key={t} tier={t} />)}, your answers and the documents you attach.
        {draft ? ' This includes the level of each document you attach.' : ''} Every view is recorded in your access log. You can end their access by withdrawing your application.
      </p>
      {!draft ? <p className="small">{a.sharingActive ? <span className="badge badge-green">Sharing active</span> : <span className="badge">Sharing ended</span>}</p> : null}
      {canSubmit ? (
        <label className="choice" style={{ padding: 12 }}>
          <input type="checkbox" name="consent" />
          <span className="strong">I agree to share this information with {provider} for this application.</span>
        </label>
      ) : null}
    </section>
  );

  return (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/applications`}>← Applications</Link></p>
      <PageHeader
        eyebrow={`${provider} · ${draft ? closingLabel(a.opportunity.closesAt) : `closes ${formatDate(a.opportunity.closesAt)}`}`}
        title={a.opportunity.title}
        actions={<span className={APPLICATION_STATUS[a.status].tone}>{APPLICATION_STATUS[a.status].label}</span>}
      />
      {a.status === 'unsuccessful' || a.status === 'successful' ? (
        <div role="note" className={`alert ${a.status === 'successful' ? 'alert-success' : 'alert-warn'}`}>
          {a.status === 'successful' ? 'Your application was successful.' : 'Your application was not successful.'}
          {a.decisionReason ? ` ${provider} said: “${a.decisionReason}”` : ''}
        </div>
      ) : null}
      {a.opportunity.status === 'cancelled' ? <div role="note" className="alert alert-warn">The provider cancelled this opportunity. Their access to what you shared has ended.</div> : null}
      {draft && !open ? <div role="note" className="alert alert-warn">This opportunity is no longer taking applications.</div> : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div className="stack-lg" style={{ flex: '999 1 560px', minWidth: 0 }}>
          {canEdit ? (
            <ActionForm action={saveOrSubmitApplication.bind(null, orgId, appId, keys)} className="stack-lg" aria-label="Application">
              {business}{questions}{documents}{sharing}
              <div className="card stack">
                <h2 className="section-title">{canSubmit ? 'Ready to submit?' : 'Save your work'}</h2>
                <div className="row">
                  {canSubmit ? <SubmitButton name="intent" value="submit" pendingText="Working…">Submit application</SubmitButton> : null}
                  <SubmitButton name="intent" value="save" className="btn btn-secondary" pendingText="Working…">Save draft</SubmitButton>
                </div>
                <p className="muted small">
                  {canSubmit
                    ? 'Submitting saves your answers and document choices first. If you have not submitted, you will be reminded 7 days and 1 day before the closing date.'
                    : 'Only your organisation’s owner can submit, because submitting shares your information.'}
                </p>
              </div>
            </ActionForm>
          ) : (
            <>{fundingCard}{business}{questions}{documents}{sharing}</>
          )}
        </div>
        <aside className="stack-lg" style={{ flex: '1 1 300px' }}>
          <section className="card stack" aria-labelledby="progress">
            <h2 id="progress" className="section-title">Progress</h2>
            <Timeline a={a} />
          </section>
          <Messages a={a} orgId={orgId} canSend={w.can('applications.prepare')} otherName={provider} />
          {!final && w.can('applications.submit') ? (
            <ActionForm action={withdrawApplication.bind(null, orgId, appId)} confirm={`Withdraw this application? ${provider} loses access to your shared information straight away. This cannot be undone.`}>
              <SubmitButton className="btn btn-danger" pendingText="Withdrawing…">Withdraw application</SubmitButton>
            </ActionForm>
          ) : null}
        </aside>
      </div>
    </>
  );
}
