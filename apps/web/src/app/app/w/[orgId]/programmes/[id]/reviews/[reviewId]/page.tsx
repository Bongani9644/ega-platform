import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { ProgrammeReview } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { completeReview, scoreReview } from '@/app/app/programme-actions';

export const metadata = { title: 'Programme review' };
export const dynamic = 'force-dynamic';

const ASPECTS = [
  { key: 'design', label: 'Design' },
  { key: 'implementation', label: 'How it was run' },
  { key: 'experience', label: 'What businesses experienced' },
  { key: 'outputs', label: 'Outputs' },
  { key: 'outcomes', label: 'Outcomes' },
] as const;

const SCALE = ['1 · Weak', '2 · Limited', '3 · Adequate', '4 · Strong', '5 · Exemplary'];

export default async function ReviewPage({ params }: { params: Promise<{ orgId: string; id: string; reviewId: string }> }) {
  const { orgId, id, reviewId } = await params;
  const w = await workspace(orgId);
  let r: ProgrammeReview;
  try {
    r = await api<ProgrammeReview>(`/v1/programme-reviews/${reviewId}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (r.programme.id !== id) notFound();
  const editable = r.status === 'in_progress' && w.org.type === 'ega' && w.can('programmes.review');
  const scored = r.dimensions.filter((d) => d.score !== null).length;
  const base = `/app/w/${orgId}/programmes/${id}`;

  return (
    <>
      <PageHeader
        eyebrow={<><Link href={`/app/w/${orgId}/programmes`}>Programmes</Link> · <Link href={`${base}?tab=reviews`}>{r.programme.title}</Link></>}
        title="Programme effectiveness review"
        lead={r.status === 'completed'
          ? `Completed by ${r.reviewer} on ${formatDate(r.completedAt)}. Overall ${r.overallScore?.toFixed(2)} of 5.`
          : `In progress. ${scored} of ${r.dimensions.length} dimensions scored. Each dimension considers the programme's design, how it was run, what businesses experienced, its outputs and its outcomes (EGA-EDIF section 8).`}
      />
      {r.status === 'completed' ? (
        <section className="card stack" aria-labelledby="rv-sum">
          <h2 id="rv-sum" className="section-title">Summary</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.summary}</p>
          <h3 className="strong">Limitations</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.limitations}</p>
        </section>
      ) : null}
      {r.dimensions.map((d, i) => (
        <article key={d.key} className="card stack" aria-label={d.name}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <p className="eyebrow">Dimension {i + 1}</p>
              <h2 className="section-title">{d.name}</h2>
              <p className="muted small">{d.guidance}</p>
            </div>
            {d.score !== null ? <span className="badge badge-green">{d.score} of 5</span> : <span className="badge">Not scored</span>}
          </div>
          {editable ? (
            <ActionForm action={scoreReview.bind(null, orgId, r.id, d.key)} className="stack" aria-label={`Score ${d.name}`}>
              <div className="form-grid">
                {ASPECTS.map((a) => (
                  <div key={a.key} className="field">
                    <label htmlFor={`${d.key}-${a.key}`}>{a.label}</label>
                    <textarea id={`${d.key}-${a.key}`} name={a.key} className="textarea" style={{ minHeight: 64 }} maxLength={2000} defaultValue={d[a.key]} />
                  </div>
                ))}
                <div className="field">
                  <label htmlFor={`${d.key}-score`}>Score</label>
                  <select id={`${d.key}-score`} name="score" className="select" defaultValue={d.score ?? ''} required>
                    <option value="" disabled>Choose</option>
                    {SCALE.map((s, n) => <option key={s} value={n + 1}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div><SubmitButton className="btn btn-secondary btn-small">Save</SubmitButton></div>
            </ActionForm>
          ) : (
            <dl className="form-grid small">
              {ASPECTS.filter((a) => d[a.key]).map((a) => <div key={a.key}><dt className="muted">{a.label}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{d[a.key]}</dd></div>)}
            </dl>
          )}
        </article>
      ))}
      {editable ? (
        <ActionForm action={completeReview.bind(null, orgId, r.id)} className="card stack" aria-label="Complete the review" confirm="Complete the review? The programme owner will see it and it can no longer be changed.">
          <h2 className="section-title">Complete the review</h2>
          <div className="field"><label htmlFor="rv-s">Summary of findings</label><textarea id="rv-s" name="summary" className="textarea" required minLength={20} maxLength={6000} /></div>
          <div className="field"><label htmlFor="rv-l">Limitations</label><textarea id="rv-l" name="limitations" className="textarea" required minLength={10} maxLength={4000} placeholder="For example: the periods covered, how much evidence was self-reported, what could not be checked." /></div>
          <div><SubmitButton pendingText="Completing…">Complete and share with the programme owner</SubmitButton></div>
        </ActionForm>
      ) : null}
    </>
  );
}
