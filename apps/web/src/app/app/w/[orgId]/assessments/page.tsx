import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { ASSESSMENT_STATUS, formatDate, ROUND_LABEL } from '@/lib/format';
import type { EdifAssessment } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { assignAssessment } from '@/app/app/edif-actions';

export const metadata = { title: 'Assessments' };

/** EGA: the queue of requested independent assessments and all assessments. Partners: those assigned to them. */
export default async function Assessments({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const isEga = w.org.type === 'ega';
  if (!w.can('edif.assess') && !w.can('edif.assign')) return <EmptyState title="Your role does not carry out assessments" />;
  const [assigned, queue, all, assessors] = await Promise.all([
    w.can('edif.assess') ? api<EdifAssessment[]>('/v1/edif/assessments?scope=assigned', { orgId }) : Promise.resolve([]),
    isEga && w.can('edif.assign') ? api<EdifAssessment[]>('/v1/edif/assessments?scope=queue', { orgId }) : Promise.resolve([]),
    isEga ? api<EdifAssessment[]>('/v1/edif/assessments?scope=all', { orgId }) : Promise.resolve([]),
    isEga && w.can('edif.assign') ? api<{ id: string; name: string; type: string; isDemo: boolean }[]>('/v1/edif/assessors', { orgId }) : Promise.resolve([]),
  ]);
  const base = `/app/w/${orgId}/assessments`;

  const table = (rows: EdifAssessment[]) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th scope="col">Business</th><th scope="col">Assessment</th><th scope="col">Status</th><th scope="col">Overall</th><th scope="col">Date</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>
                {a.assessor?.id === orgId ? <Link href={`${base}/${a.id}`} className="strong">{a.organisation.name}</Link> : <span className="strong">{a.organisation.name}</span>}
                {a.organisation.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demonstration</span> : null}
              </td>
              <td>{ROUND_LABEL[a.round]} · {a.kind === 'self' ? 'self-assessed' : `independent${a.assessor?.name ? ` (${a.assessor.name})` : ''}`}</td>
              <td><span className={ASSESSMENT_STATUS[a.status].tone}>{ASSESSMENT_STATUS[a.status].label}</span></td>
              <td>{a.overallScore !== null ? a.overallScore.toFixed(2) : '—'}</td>
              <td className="muted">{formatDate(a.completedAt ?? a.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <PageHeader title="Assessments" lead="Independent EDIF assessments are carried out by EGA or a development partner EGA has verified. Organisations that commission or fund work never score it." />
      {isEga && w.can('edif.assign') ? (
        <section className="card stack" aria-labelledby="queue">
          <h2 id="queue" className="section-title">Waiting for an assessor</h2>
          {queue.length ? queue.map((a) => (
            <div key={a.id} className="between" style={{ alignItems: 'center', borderTop: '1px solid var(--grey-200)', paddingTop: 12 }}>
              <div>
                <p className="strong">{a.organisation.name}{a.organisation.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demonstration</span> : null}</p>
                <p className="muted small">{ROUND_LABEL[a.round]} · requested {formatDate(a.createdAt)} · framework {a.frameworkVersion}</p>
              </div>
              <ActionForm action={assignAssessment.bind(null, orgId, a.id)} className="row" aria-label={`Assign ${a.organisation.name}`}>
                <label htmlFor={`as-${a.id}`} className="sr-only">Assessor</label>
                <select id={`as-${a.id}`} name="assessor" className="select" style={{ width: 'auto' }} required>
                  {assessors.map((x) => <option key={x.id} value={x.id}>{x.name}{x.type === 'ega' ? ' (EGA)' : ''}{x.isDemo ? ' · demonstration' : ''}</option>)}
                </select>
                <SubmitButton className="btn btn-primary btn-small" pendingText="Assigning…">Assign</SubmitButton>
              </ActionForm>
            </div>
          )) : <p className="muted">No requests waiting.</p>}
        </section>
      ) : null}
      {w.can('edif.assess') ? (
        <section className="card stack" aria-labelledby="mine">
          <h2 id="mine" className="section-title">Assigned to {isEga ? 'EGA' : 'your organisation'}</h2>
          {assigned.length ? table(assigned) : <p className="muted">Nothing assigned yet.</p>}
        </section>
      ) : null}
      {isEga && all.length ? (
        <section className="card stack" aria-labelledby="all">
          <h2 id="all" className="section-title">All assessments</h2>
          {table(all)}
        </section>
      ) : null}
    </>
  );
}
