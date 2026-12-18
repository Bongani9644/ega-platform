import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { ASSESSMENT_STATUS, formatDate, ROUND_LABEL } from '@/lib/format';
import type { EdifAssessment, EdifFramework } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { startAssessment } from '@/app/app/edif-actions';

export const metadata = { title: 'Assessment' };

export default async function AssessmentHome({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="EDIF assessments are taken by SMMEs" />;
  const [current, list] = await Promise.all([
    api<EdifFramework | Record<string, never>>('/v1/edif/current', { orgId }),
    api<EdifAssessment[]>('/v1/edif/assessments?scope=mine', { orgId }),
  ]);
  const fw = 'id' in current ? (current as EdifFramework) : null;
  const canTake = w.can('assessment.take');
  const openSelf = list.find((a) => a.kind === 'self' && a.status === 'in_progress');
  const openIndependent = list.find((a) => a.kind === 'independent' && ['requested', 'assigned'].includes(a.status));
  const base = `/app/w/${orgId}/assessment`;

  return (
    <>
      <PageHeader
        eyebrow={fw ? `${fw.title} · version ${fw.version}` : 'EGA Enterprise Development Impact Framework'}
        title="Business maturity assessment"
        lead="Eight dimensions, each scored from 1 (Foundational) to 5 (Growth Ready). The result shapes your development plan."
      />
      {!fw ? (
        <EmptyState title="The assessment is not open yet">
          EGA is finalising the assessment questions and having them reviewed by experts. You will be able to take it here once EGA publishes it.
        </EmptyState>
      ) : (
        <div className="grid-2">
          <div className="card stack">
            <h2 className="section-title">Assess yourself</h2>
            <p className="muted">Answer the questions for each dimension. Attach documents from your Passport where you can: answers with evidence carry more weight.</p>
            {openSelf ? (
              <Link href={`${base}/${openSelf.id}`} className="btn btn-primary">Continue your self-assessment</Link>
            ) : canTake ? (
              <ActionForm action={startAssessment.bind(null, orgId, 'self')} className="stack">
                <div className="field" style={{ maxWidth: 260 }}>
                  <label htmlFor="round">Which assessment is this?</label>
                  <select id="round" name="round" className="select">{Object.entries(ROUND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </div>
                <div><SubmitButton pendingText="Starting…">Start self-assessment</SubmitButton></div>
              </ActionForm>
            ) : <p className="muted small">Ask your organisation&apos;s owner to start the assessment.</p>}
          </div>
          <div className="card stack">
            <h2 className="section-title">Ask for an independent assessment</h2>
            <p className="muted">An assessor from EGA or a development partner verified by EGA scores your business from evidence and explains each score. You can ask for factual corrections afterwards.</p>
            {openIndependent ? (
              <Link href={`${base}/${openIndependent.id}`} className="btn btn-secondary">View your request ({ASSESSMENT_STATUS[openIndependent.status].label.toLowerCase()})</Link>
            ) : canTake ? (
              <ActionForm action={startAssessment.bind(null, orgId, 'independent')} className="stack">
                <label className="choice" style={{ padding: 12 }}>
                  <input type="checkbox" name="consent" />
                  <span className="small">I agree that the assigned assessor may see our whole Business Passport and documents while assessing, and for 30 days after, to handle corrections.</span>
                </label>
                <div><SubmitButton className="btn btn-secondary" pendingText="Sending…">Request independent assessment</SubmitButton></div>
              </ActionForm>
            ) : null}
          </div>
        </div>
      )}
      {list.length ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Assessment</th><th scope="col">Status</th><th scope="col">Overall</th><th scope="col">Framework</th><th scope="col">Date</th></tr></thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id}>
                    <td><Link href={`${base}/${a.id}`} className="strong">{ROUND_LABEL[a.round]} · {a.kind === 'self' ? 'self-assessed' : 'independent'}</Link>{a.assessor?.name ? <div className="muted small">Assessor: {a.assessor.name}</div> : null}</td>
                    <td><span className={ASSESSMENT_STATUS[a.status].tone}>{ASSESSMENT_STATUS[a.status].label}</span></td>
                    <td className="strong">{a.overallScore !== null ? `${a.overallScore.toFixed(2)} / 5` : '—'}</td>
                    <td className="muted">{a.frameworkVersion}</td>
                    <td className="muted">{formatDate(a.completedAt ?? a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {fw?.disclaimer ? <p className="muted small">{fw.disclaimer}</p> : null}
    </>
  );
}
