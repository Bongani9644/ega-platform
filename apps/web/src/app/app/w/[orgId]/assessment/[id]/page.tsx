import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DimensionNav, DimensionQuestions, levelName, ResultsView } from '@/components/edif';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { ASSESSMENT_STATUS, formatDate, formatDateTime, ROUND_LABEL } from '@/lib/format';
import type { DocumentItem, EdifAssessmentDetail } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { cancelAssessment, completeAssessment, createPlan, raiseCorrection } from '@/app/app/edif-actions';

export const metadata = { title: 'Assessment' };

export default async function AssessmentPage({ params, searchParams }: { params: Promise<{ orgId: string; id: string }>; searchParams: Promise<{ dim?: string }> }) {
  const { orgId, id } = await params;
  const { dim } = await searchParams;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="EDIF assessments are taken by SMMEs" />;
  let a: EdifAssessmentDetail;
  try {
    a = await api<EdifAssessmentDetail>(`/v1/edif/assessments/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (a.viewer !== 'business') notFound();
  const fw = a.framework;
  const base = `/app/w/${orgId}/assessment/${id}`;
  const canTake = w.can('assessment.take');
  const header = (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/assessment`}>← Assessment</Link></p>
      <PageHeader
        eyebrow={`${fw.title} · version ${fw.version} · ${ROUND_LABEL[a.round]}`}
        title={a.kind === 'self' ? 'Self-assessment' : 'Independent assessment'}
        lead={a.assessor?.name ? `Assessor: ${a.assessor.name}` : undefined}
        actions={<span className={ASSESSMENT_STATUS[a.status].tone}>{ASSESSMENT_STATUS[a.status].label}</span>}
      />
    </>
  );

  // ---------------------------------------------------------------- answering a self-assessment
  if (a.kind === 'self' && a.status === 'in_progress') {
    const answered = new Set((a.responses ?? []).map((r) => r.indicatorId));
    const total = fw.dimensions.reduce((n, d) => n + d.indicators.length, 0);
    const current = fw.dimensions.find((d) => d.key === dim) ?? fw.dimensions.find((d) => d.indicators.some((i) => !answered.has(i.id))) ?? fw.dimensions[0];
    const idx = fw.dimensions.indexOf(current);
    const next = fw.dimensions[idx + 1] ? `${base}?dim=${fw.dimensions[idx + 1].key}` : null;
    const docs = await api<{ documents: DocumentItem[] }>('/v1/documents', { orgId });
    return (
      <>
        {header}
        <div className="card card-tight between" style={{ alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <p className="small strong">{answered.size} of {total} questions answered</p>
            <div className="progress" style={{ marginTop: 6 }}><span style={{ width: `${(answered.size / Math.max(1, total)) * 100}%` }} /></div>
          </div>
          {canTake ? (
            <ActionForm action={completeAssessment.bind(null, orgId, id, [])}>
              <SubmitButton className={answered.size === total ? 'btn btn-primary' : 'btn btn-secondary'} pendingText="Scoring…">See my results</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 240px', maxWidth: 300 }}><DimensionNav fw={fw} current={current.key} base={base} answered={answered} /></div>
          <div style={{ flex: '999 1 520px', minWidth: 0 }}>
            {canTake ? <DimensionQuestions orgId={orgId} a={a} dimKey={current.key} documents={docs.documents} asAssessor={false} nextHref={next} /> : <p className="muted">Only owners and members can answer.</p>}
          </div>
        </div>
        {canTake ? (
          <ActionForm action={cancelAssessment.bind(null, orgId, id)} confirm="Cancel this self-assessment? Your answers are kept for the record but it will not be scored.">
            <SubmitButton className="btn btn-link" pendingText="…">Cancel this assessment</SubmitButton>
          </ActionForm>
        ) : null}
      </>
    );
  }

  // ---------------------------------------------------------------- waiting for an independent assessor
  if (a.status === 'requested' || a.status === 'assigned') {
    return (
      <>
        {header}
        <div className="card stack">
          <p>{a.status === 'requested' ? 'EGA will assign an assessor: either EGA itself or a development partner it has verified.' : `${a.assessor?.name ?? 'Your assessor'} is assessing your business and may contact you for evidence.`}</p>
          <p className="muted small">Requested {formatDate(a.createdAt)}. You will be notified when it is complete.</p>
          {canTake ? (
            <ActionForm action={cancelAssessment.bind(null, orgId, id)} confirm="Cancel this request? The assessor loses access to your Passport straight away.">
              <SubmitButton className="btn btn-danger btn-small" pendingText="…">Cancel request</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </>
    );
  }

  if (a.status === 'cancelled') return <>{header}<EmptyState title="This assessment was cancelled" /></>;

  // ---------------------------------------------------------------- results
  const reference = a.selfAssessmentReference ? new Map(a.selfAssessmentReference.scores.map((s) => [s.dimensionId, s.score])) : undefined;
  const gaps = fw.dimensions.map((d) => ({ d, s: a.scores.find((x) => x.dimensionId === d.id)!.score })).filter((x) => x.s < fw.gapThreshold).sort((x, y) => x.s - y.s);
  return (
    <>
      {header}
      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)' }}>
        <section className="card stack-lg" aria-labelledby="profile">
          <div className="between">
            <h2 id="profile" className="section-title">Your maturity profile</h2>
            <p className="muted small">Completed {formatDate(a.completedAt)}</p>
          </div>
          <ResultsView a={a} reference={reference} />
        </section>
        <aside className="stack-lg">
          <div className="card stack">
            <p className="muted small strong">Average across dimensions</p>
            <p style={{ fontSize: 40, fontWeight: 800 }}>{a.overallScore?.toFixed(2)}<span className="muted" style={{ fontSize: 18 }}> / 5</span></p>
            <p className="strong">{levelName(fw, a.overallScore ?? 1)}</p>
            <p className="muted small">The profile matters more than the average. {a.kind === 'self' ? 'Self-assessed: not reviewed by an assessor.' : 'Scored by an independent assessor.'}</p>
          </div>
          <div className="card stack">
            <h2 className="section-title">Priority gaps</h2>
            {gaps.length ? <ol className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>{gaps.map((g) => <li key={g.d.id}>{g.d.name} ({g.s.toFixed(2)})</li>)}</ol> : <p className="muted small">No dimension is below {fw.gapThreshold.toFixed(1)}.</p>}
            {a.planId ? (
              <Link href={`/app/w/${orgId}/plan/${a.planId}`} className="btn btn-primary">Open your development plan</Link>
            ) : canTake ? (
              <ActionForm action={createPlan.bind(null, orgId, id)}><SubmitButton pendingText="Preparing…">Create my development plan</SubmitButton></ActionForm>
            ) : null}
            <Link href={`/app/w/${orgId}/opportunities?kind=support`} className="small">See support opportunities →</Link>
          </div>
        </aside>
      </div>

      {a.kind === 'independent' ? (
        <section className="card stack" aria-labelledby="corrections">
          <h2 id="corrections" className="section-title">Corrections</h2>
          {a.scoreChanges?.length ? (
            <ul className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>
              {a.scoreChanges.map((c, i) => <li key={i}>{fw.dimensions.find((d) => d.id === c.dimensionId)?.name}: {c.oldScore.toFixed(2)} → {c.newScore.toFixed(2)} on {formatDate(c.changedAt)}. “{c.reason}”</li>)}
            </ul>
          ) : null}
          {a.corrections?.map((c) => (
            <div key={c.id} className="card card-tight stack" style={{ gap: 6 }}>
              <p className="small"><span className={c.status === 'open' ? 'badge badge-yellow' : c.status === 'corrected' ? 'badge badge-green' : 'badge'}>{c.status === 'open' ? 'Waiting for the assessor' : c.status === 'corrected' ? 'Corrected' : 'Declined'}</span> <span className="muted">· {formatDateTime(c.raisedAt)}</span></p>
              <p>{c.message}</p>
              {c.response ? <p className="small"><strong>Assessor:</strong> {c.response}</p> : null}
            </div>
          ))}
          {canTake ? (
            <ActionForm action={raiseCorrection.bind(null, orgId, id)} resetOnSuccess className="stack" aria-label="Ask for a correction">
              <p className="muted small">If something in this assessment is factually wrong, tell the assessor. They must answer in writing, and any score change is recorded.</p>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="dimensionId">About</label>
                  <select id="dimensionId" name="dimensionId" className="select"><option value="">The assessment as a whole</option>{fw.dimensions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                </div>
              </div>
              <div className="field"><label htmlFor="message">What is inaccurate, and what is correct?</label><textarea id="message" name="message" className="textarea" required minLength={10} maxLength={4000} /></div>
              <div><SubmitButton className="btn btn-secondary" pendingText="Sending…">Ask for a correction</SubmitButton></div>
            </ActionForm>
          ) : null}
        </section>
      ) : null}
      {fw.disclaimer ? <p className="muted small">{fw.disclaimer}</p> : null}
    </>
  );
}
