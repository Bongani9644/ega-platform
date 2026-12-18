import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { CriteriaList, KeyFacts, LISTING_DISCLAIMER, MatchList, SourceBadge } from '@/components/opportunity';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { APPLICATION_STATUS, formatDate, KIND_LABEL, OPPORTUNITY_STATUS } from '@/lib/format';
import { documentCategories, industries, regions } from '@/lib/reference';
import type { ApplicationSummary, Opportunity } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { setOpportunityStatus, startApplication, toggleSaved } from '@/app/app/actions';

export const metadata = { title: 'Opportunity' };

export default async function OpportunityPage({ params }: { params: Promise<{ orgId: string; oppId: string }> }) {
  const { orgId, oppId } = await params;
  const w = await workspace(orgId);
  let o: Opportunity;
  try {
    o = await api<Opportunity>(`/v1/opportunities/${oppId}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const [rs, inds, cats] = await Promise.all([regions('ZA'), industries(), documentCategories()]);
  const regionNames = new Map(rs.map((r) => [r.code, r.name]));
  const industryNames = new Map(inds.map((i) => [i.code, i.name]));
  const docNames = o.requiredDocuments.map((k) => cats.find((c) => c.key === k)?.name ?? k);
  const base = `/app/w/${orgId}/opportunities`;
  const open = o.status === 'published';

  const details = (
    <div className="stack-lg" style={{ flex: '999 1 520px', minWidth: 0 }}>
      <section className="card stack" aria-labelledby="about">
        <h2 id="about" className="section-title">About this {KIND_LABEL[o.kind].toLowerCase()}</h2>
        <p style={{ whiteSpace: 'pre-wrap' }}>{o.description || o.summary}</p>
        {o.benefits.length ? (
          <>
            <h3 className="strong" style={{ fontSize: 15 }}>What you get</h3>
            <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{o.benefits.map((b) => <li key={b}>{b}</li>)}</ul>
          </>
        ) : null}
      </section>
      <section className="card stack" aria-labelledby="who">
        <h2 id="who" className="section-title">Who can apply</h2>
        <CriteriaList o={o} regions={regionNames} industries={industryNames} />
        {o.match ? <MatchList match={o.match} /> : null}
      </section>
      <section className="card stack" aria-labelledby="needed">
        <h2 id="needed" className="section-title">What you will need</h2>
        {docNames.length ? <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{docNames.map((d) => <li key={d}>{d}</li>)}</ul> : <p className="muted small">No documents are required.</p>}
        {o.questions.length ? <p className="small">{o.questions.length} {o.questions.length === 1 ? 'question' : 'questions'} to answer.</p> : null}
        <p className="small">
          Applying shares these parts of your Business Passport with {o.provider.name}: {o.shareTiers.map((t) => <TierBadge key={t} tier={t} />)}
        </p>
      </section>
      {o.selectionProcess ? (
        <section className="card stack" aria-labelledby="selection">
          <h2 id="selection" className="section-title">How selection works</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{o.selectionProcess}</p>
          <p className="muted small">Decisions are made by the provider&apos;s team, who must give a reason when an application is not successful.</p>
        </section>
      ) : null}
    </div>
  );

  // ---------------------------------------------------------------- provider managing its own opportunity
  if (o.own) {
    const canPublish = w.can('opportunities.publish');
    const apps = w.can('applications.review') ? await api<ApplicationSummary[]>(`/v1/opportunities/${oppId}/applications`, { orgId }) : [];
    return (
      <>
        <p className="small"><Link href={base}>← Opportunities</Link></p>
        <PageHeader
          eyebrow={`${KIND_LABEL[o.kind]} · updated ${formatDate(o.updatedAt)}`}
          title={o.title}
          lead={o.summary}
          actions={<span className={OPPORTUNITY_STATUS[o.status].tone}>{OPPORTUNITY_STATUS[o.status].label}</span>}
        />
        {canPublish && o.status !== 'cancelled' ? (
          <div className="card card-tight row" style={{ gap: 10 }}>
            {o.status !== 'closed' ? <Link href={`${base}/${oppId}/edit`} className="btn btn-secondary btn-small">Edit</Link> : null}
            {o.status === 'draft' ? (
              <ActionForm action={setOpportunityStatus.bind(null, orgId, oppId, 'publish')}>
                <SubmitButton className="btn btn-primary btn-small" pendingText="Publishing…">Publish</SubmitButton>
              </ActionForm>
            ) : null}
            {o.status === 'published' ? (
              <ActionForm action={setOpportunityStatus.bind(null, orgId, oppId, 'close')} confirm="Stop taking applications now? Submitted applications stay for review.">
                <SubmitButton className="btn btn-secondary btn-small" pendingText="Closing…">Close applications now</SubmitButton>
              </ActionForm>
            ) : null}
            <ActionForm action={setOpportunityStatus.bind(null, orgId, oppId, 'cancel')} confirm="Cancel this opportunity? Applicants are told and your access to what they shared ends.">
              <SubmitButton className="btn btn-danger btn-small" pendingText="Cancelling…">Cancel opportunity</SubmitButton>
            </ActionForm>
          </div>
        ) : null}
        <section className="card stack" aria-labelledby="applicants">
          <h2 id="applicants" className="section-title">Applications</h2>
          {apps.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Business</th><th scope="col">Criteria (guide)</th><th scope="col">Submitted</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  {apps.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link href={`${base}/${oppId}/applications/${a.id}`} className="strong">{a.applicant.name}</Link>
                        <div className="row" style={{ gap: 6, marginTop: 4 }}>
                          {a.applicantVerification ? <VerificationBadge status={a.applicantVerification} /> : null}
                          {a.applicant.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}
                        </div>
                      </td>
                      <td>{a.eligibility?.total ? `Meets ${a.eligibility.met} of ${a.eligibility.total}` : '—'}</td>
                      <td className="muted">{formatDate(a.submittedAt)}</td>
                      <td><span className={APPLICATION_STATUS[a.status].tone}>{APPLICATION_STATUS[a.status].label}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">{o.status === 'draft' ? 'Publish this opportunity to start receiving applications.' : 'No applications yet.'}</p>
          )}
          <p className="muted small">You see only what each applicant agreed to share. Every view is recorded in their access log. The criteria check is a guide and must not be the only reason to turn an applicant down.</p>
        </section>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          {details}
          <aside className="card" style={{ flex: '1 1 260px' }} aria-label="Key facts"><KeyFacts o={o} /></aside>
        </div>
      </>
    );
  }

  // ---------------------------------------------------------------- SMME (or another organisation) viewing
  if (w.org.type !== 'smme') {
    return <EmptyState title="Opportunities are for SMMEs to apply to">You can see your own opportunities under Opportunities.</EmptyState>;
  }
  const canApply = w.can('applications.prepare');
  return (
    <>
      <p className="small"><Link href={base}>← Opportunities</Link></p>
      <div className="row" style={{ gap: 8 }}>
        <SourceBadge o={o} />
        <span className="badge">{KIND_LABEL[o.kind]}</span>
        {o.provider.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}
      </div>
      <PageHeader title={o.title} lead={`Offered by ${o.provider.name}${o.publishedAt ? ` · listed ${formatDate(o.publishedAt)}` : ''}`} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        {details}
        <aside className="card stack" style={{ flex: '1 1 280px', position: 'sticky', top: 24 }} aria-label="Apply">
          <KeyFacts o={o} />
          {o.application ? (
            <Link href={`/app/w/${orgId}/applications/${o.application.id}`} className="btn btn-primary">
              {o.application.status === 'draft' ? 'Continue your application' : `View your application (${APPLICATION_STATUS[o.application.status].label.toLowerCase()})`}
            </Link>
          ) : open && canApply ? (
            <ActionForm action={startApplication.bind(null, orgId, oppId)}>
              <SubmitButton className="btn btn-primary" pendingText="Starting…">Apply with your Business Passport</SubmitButton>
            </ActionForm>
          ) : (
            <p className="muted small">{open ? 'Your role cannot start applications. Ask your organisation’s owner.' : 'This opportunity is not taking applications.'}</p>
          )}
          <ActionForm action={toggleSaved.bind(null, orgId, oppId, !!o.saved)}>
            <SubmitButton className="btn btn-secondary" pendingText="…">{o.saved ? 'Saved ✓ (remove)' : 'Save'}</SubmitButton>
          </ActionForm>
          {o.contactEmail ? <p className="small">Questions? <a href={`mailto:${o.contactEmail}`}>{o.contactEmail}</a></p> : null}
          <p className="muted small">{LISTING_DISCLAIMER}</p>
        </aside>
      </div>
    </>
  );
}
