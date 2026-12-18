import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DimensionNav, DimensionQuestions, ResultsView } from '@/components/edif';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { ASSESSMENT_STATUS, formatDateTime, ROUND_LABEL } from '@/lib/format';
import type { EdifAssessmentDetail } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { completeAssessment, createPlan, resolveCorrection } from '@/app/app/edif-actions';

export const metadata = { title: 'Independent assessment' };

/** The assessor's workspace: answer from evidence, adjust with reasons, complete, and answer corrections. */
export default async function AssessorPage({ params, searchParams }: { params: Promise<{ orgId: string; id: string }>; searchParams: Promise<{ dim?: string }> }) {
  const { orgId, id } = await params;
  const { dim } = await searchParams;
  const w = await workspace(orgId);
  if (!w.can('edif.assess')) return <EmptyState title="Your role does not carry out assessments" />;
  let a: EdifAssessmentDetail;
  try {
    a = await api<EdifAssessmentDetail>(`/v1/edif/assessments/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (a.viewer !== 'assessor') notFound();
  const fw = a.framework;
  const base = `/app/w/${orgId}/assessments/${id}`;
  const reference = a.selfAssessmentReference ? new Map(a.selfAssessmentReference.scores.map((s) => [s.dimensionId, s.score])) : undefined;
  const header = (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/assessments`}>← Assessments</Link></p>
      <PageHeader
        eyebrow={`Independent assessment · ${ROUND_LABEL[a.round]} · framework ${fw.version}`}
        title={a.organisation.name}
        actions={<>{a.organisation.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}<span className={ASSESSMENT_STATUS[a.status].tone}>{ASSESSMENT_STATUS[a.status].label}</span></>}
      />
      <div role="note" className="alert alert-info">
        The business agreed you may see its whole Business Passport while assessing and for 30 days after. <Link href={`/app/w/${orgId}/shared/${a.organisation.id}`}>Open its Passport and documents</Link>
      </div>
    </>
  );

  if (a.status === 'assigned') {
    const answered = new Set((a.responses ?? []).map((r) => r.indicatorId));
    const total = fw.dimensions.reduce((n, d) => n + d.indicators.length, 0);
    const current = fw.dimensions.find((d) => d.key === dim) ?? fw.dimensions[0];
    const idx = fw.dimensions.indexOf(current);
    const next = fw.dimensions[idx + 1] ? `${base}?dim=${fw.dimensions[idx + 1].key}` : null;
    const passport = await api<{ documents: { id: string; title: string }[] }>(`/v1/organisations/${a.organisation.id}/passport`, { orgId }).catch(() => ({ documents: [] }));
    const avg = (dId: string) => {
      const ls = (a.responses ?? []).filter((r) => fw.dimensions.find((d) => d.id === dId)?.indicators.some((i) => i.id === r.indicatorId)).map((r) => r.level);
      return ls.length ? (ls.reduce((s, x) => s + x, 0) / ls.length).toFixed(2) : '—';
    };
    return (
      <>
        {header}
        <p className="small strong">{answered.size} of {total} questions answered</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 240px', maxWidth: 300 }} className="stack">
            <DimensionNav fw={fw} current={current.key} base={base} answered={answered} />
            {reference ? <p className="muted small" style={{ padding: '0 8px' }}>The business self-assessed {current.name} at {reference.get(current.id)?.toFixed(2) ?? '—'}.</p> : null}
          </div>
          <div style={{ flex: '999 1 520px', minWidth: 0 }}>
            <DimensionQuestions orgId={orgId} a={a} dimKey={current.key} documents={passport.documents} asAssessor nextHref={next} />
          </div>
        </div>
        <ActionForm action={completeAssessment.bind(null, orgId, id, fw.dimensions.map((d) => d.id))} className="card stack" aria-label="Complete the assessment">
          <h2 className="section-title">Complete the assessment</h2>
          <p className="muted small">Each dimension&apos;s score is the average of your answers. You may adjust a score where your professional judgement differs; the reason is shown to the business.</p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Dimension</th><th scope="col">Calculated</th><th scope="col">Adjusted score (optional)</th><th scope="col">Reason for adjusting</th></tr></thead>
              <tbody>
                {fw.dimensions.map((d) => (
                  <tr key={d.id}>
                    <th scope="row" style={{ background: 'none', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--navy-900)' }}>{d.name}</th>
                    <td>{avg(d.id)}</td>
                    <td><label className="sr-only" htmlFor={`adj-${d.id}`}>Adjusted score for {d.name}</label><input id={`adj-${d.id}`} name={`adj:${d.id}`} type="number" min={1} max={5} step={0.05} className="input" style={{ width: 110 }} /></td>
                    <td><label className="sr-only" htmlFor={`why-${d.id}`}>Reason for {d.name}</label><input id={`why-${d.id}`} name={`why:${d.id}`} className="input" maxLength={2000} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div><SubmitButton pendingText="Completing…">Complete and tell the business</SubmitButton></div>
        </ActionForm>
      </>
    );
  }

  return (
    <>
      {header}
      <section className="card stack-lg" aria-labelledby="results">
        <div className="between"><h2 id="results" className="section-title">Results</h2><p className="strong">Overall {a.overallScore?.toFixed(2)} / 5</p></div>
        <ResultsView a={a} reference={reference} />
        {a.planId ? <Link href={`/app/w/${orgId}/plan/${a.planId}`} className="btn btn-secondary">Open the development plan</Link> : (
          <ActionForm action={createPlan.bind(null, orgId, id)}><SubmitButton className="btn btn-secondary" pendingText="Preparing…">Prepare the development plan</SubmitButton></ActionForm>
        )}
      </section>
      <section className="card stack" aria-labelledby="corr">
        <h2 id="corr" className="section-title">Correction requests</h2>
        {a.corrections?.length ? a.corrections.map((c) => (
          <div key={c.id} className="card card-tight stack" style={{ gap: 8 }}>
            <p className="small muted">{c.dimensionId ? fw.dimensions.find((d) => d.id === c.dimensionId)?.name : 'Whole assessment'} · {formatDateTime(c.raisedAt)}</p>
            <p>{c.message}</p>
            {c.status === 'open' ? (
              <ActionForm action={resolveCorrection.bind(null, orgId, c.id)} className="stack" aria-label="Answer the correction request">
                <fieldset className="row" style={{ border: 0, margin: 0, padding: 0, gap: 10 }}>
                  <legend className="sr-only">Outcome</legend>
                  <label className="choice" style={{ padding: '8px 12px' }}><input type="radio" name="outcome" value="corrected" required /> <span className="strong">Correct it</span></label>
                  <label className="choice" style={{ padding: '8px 12px' }}><input type="radio" name="outcome" value="declined" /> <span className="strong">Decline</span></label>
                </fieldset>
                {c.dimensionId ? <div className="field" style={{ maxWidth: 220 }}><label htmlFor={`ns-${c.id}`}>New score <span className="muted">(if it changes)</span></label><input id={`ns-${c.id}`} name="newScore" type="number" min={1} max={5} step={0.05} className="input" /></div> : null}
                <div className="field"><label htmlFor={`rs-${c.id}`}>Your answer to the business</label><textarea id={`rs-${c.id}`} name="response" className="textarea" required minLength={10} /></div>
                <div><SubmitButton pendingText="Saving…">Send answer</SubmitButton></div>
              </ActionForm>
            ) : <p className="small"><strong>{c.status === 'corrected' ? 'Corrected' : 'Declined'}:</strong> {c.response}</p>}
          </div>
        )) : <p className="muted">None.</p>}
      </section>
    </>
  );
}
