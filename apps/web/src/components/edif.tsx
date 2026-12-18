import Link from 'next/link';
import { ActionForm, SubmitButton } from './forms';
import { CONFIDENCE, EVIDENCE_QUALITY } from '@/lib/format';
import type { DocumentItem, EdifAssessmentDetail, EdifFramework } from '@/lib/types';
import { saveAnswers } from '@/app/app/edif-actions';

export function levelName(fw: Pick<EdifFramework, 'levels'>, score: number) {
  return fw.levels.find((l) => l.level === Math.min(5, Math.max(1, Math.floor(score + 1e-9))))?.name ?? '';
}

/** Scores per dimension as bars on a 1 to 5 scale, with the gap threshold marked. */
export function ResultsView({ a, reference }: { a: EdifAssessmentDetail; reference?: Map<string, number> }) {
  const fw = a.framework;
  const pct = (s: number) => `${((s - 1) / 4) * 100}%`;
  return (
    <div className="stack" style={{ gap: 14 }}>
      {fw.dimensions.map((d) => {
        const s = a.scores.find((x) => x.dimensionId === d.id);
        if (!s) return null;
        const below = s.score < fw.gapThreshold;
        return (
          <div key={d.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(170px, 230px) 1fr auto', gap: 14, alignItems: 'center' }}>
            <div>
              <p className="strong small">{d.name}</p>
              <p className="muted small">{levelName(fw, s.score)}{s.calculated !== null && s.calculated !== s.score ? ` · adjusted from ${s.calculated.toFixed(2)}` : ''}</p>
            </div>
            <div aria-hidden="true" style={{ position: 'relative', height: 12, background: 'var(--grey-50)', borderRadius: 6 }}>
              <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pct(s.score), background: below ? '#C25E00' : 'var(--green-700)', borderRadius: 6, minWidth: 6 }} />
              <span title="Gap threshold" style={{ position: 'absolute', left: pct(fw.gapThreshold), top: -4, bottom: -4, width: 2, background: 'var(--navy-900)' }} />
              {reference?.has(d.id) ? <span title="Self-assessment" style={{ position: 'absolute', left: `calc(${pct(reference.get(d.id)!)} - 5px)`, top: 1, width: 10, height: 10, borderRadius: 5, border: '2px solid var(--navy-900)', background: 'var(--white)' }} /> : null}
            </div>
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <span className="strong" style={{ minWidth: 34, textAlign: 'right' }}>{s.score.toFixed(2)}</span>
              <span className={CONFIDENCE[s.confidence].tone}>{CONFIDENCE[s.confidence].label}</span>
              <span className="sr-only">{below ? 'Below the gap threshold' : ''}</span>
            </div>
            {s.rationale ? <p className="small muted" style={{ gridColumn: '1 / -1', marginTop: -6 }}>Assessor&apos;s note: “{s.rationale}”</p> : null}
          </div>
        );
      })}
      <p className="muted small">
        Bars run from 1 to 5. The dark line marks {fw.gapThreshold.toFixed(1)}, below which a dimension is treated as a development gap.
        {reference?.size ? ' The ring shows the business’s own self-assessment.' : ''}
      </p>
    </div>
  );
}

export function DimensionNav({ fw, current, base, answered }: { fw: EdifFramework; current: string; base: string; answered: Set<string> }) {
  return (
    <nav aria-label="Dimensions" className="card" style={{ padding: '16px 10px' }}>
      <ul className="secs">
        {fw.dimensions.map((d) => {
          const done = d.indicators.filter((i) => answered.has(i.id)).length;
          return (
            <li key={d.id}>
              <Link href={`${base}?dim=${d.key}`} aria-current={d.key === current ? 'true' : undefined}>
                <span>{d.name}</span>
                <span className={`small ${done === d.indicators.length ? 'strong' : 'muted'}`}>{done}/{d.indicators.length}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The questions of one dimension, answered by the business (self) or the assessor (independent). */
export function DimensionQuestions({
  orgId, a, dimKey, documents, asAssessor, nextHref,
}: {
  orgId: string; a: EdifAssessmentDetail; dimKey: string; documents: Pick<DocumentItem, 'id' | 'title'>[]; asAssessor: boolean; nextHref: string | null;
}) {
  const d = a.framework.dimensions.find((x) => x.key === dimKey) ?? a.framework.dimensions[0];
  const answers = new Map((a.responses ?? []).map((r) => [r.indicatorId, r]));
  return (
    <ActionForm action={saveAnswers.bind(null, orgId, a.id, d.indicators.map((i) => i.id), nextHref)} className="stack-lg" aria-label={d.name}>
      <div>
        <p className="eyebrow">{d.name}</p>
        <p className="muted small">{d.focus}</p>
      </div>
      {d.indicators.map((q, n) => {
        const r = answers.get(q.id);
        return (
          <fieldset key={q.id} className="card stack" style={{ margin: 0 }}>
            <legend className="sr-only">{q.question}</legend>
            <p className="muted small">{q.code} · question {n + 1} of {d.indicators.length}</p>
            <p className="section-title" style={{ fontSize: 17 }}>{q.question}</p>
            {q.help ? <p className="small muted">{q.help}</p> : null}
            <div className="stack" style={{ gap: 8 }}>
              {q.options.map((label, i) => (
                <label key={i} className="choice" style={{ padding: '10px 14px' }}>
                  <input type="radio" name={`level:${q.id}`} value={i + 1} defaultChecked={r?.level === i + 1} />
                  <span><span className="strong">{i + 1}.</span> {label}</span>
                </label>
              ))}
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`note-${q.id}`}>Note <span className="muted">(optional)</span></label>
                <textarea id={`note-${q.id}`} name={`note:${q.id}`} className="textarea" style={{ minHeight: 60 }} maxLength={2000} defaultValue={r?.note ?? ''} />
              </div>
              <div className="field">
                <label htmlFor={`docs-${q.id}`}>Evidence {q.evidenceFromLevel ? <span className="muted">(needed for answers {q.evidenceFromLevel} and above)</span> : <span className="muted">(recommended)</span>}</label>
                {q.evidenceGuidance ? <span className="hint">{q.evidenceGuidance}</span> : null}
                <select id={`docs-${q.id}`} name={`docs:${q.id}`} className="select" multiple size={Math.min(4, Math.max(2, documents.length))} defaultValue={r?.documentIds ?? []}>
                  {documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
                </select>
                {!documents.length ? <span className="hint">No documents in the Passport yet.</span> : null}
              </div>
              {asAssessor ? (
                <div className="field">
                  <label htmlFor={`quality-${q.id}`}>Evidence quality</label>
                  <select id={`quality-${q.id}`} name={`quality:${q.id}`} className="select" defaultValue={r?.evidenceQuality ?? ''}>
                    <option value="">Decide from the evidence</option>
                    {Object.entries(EVIDENCE_QUALITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
              ) : null}
            </div>
            {r ? <p className="small muted">Saved · {EVIDENCE_QUALITY[r.evidenceQuality]}</p> : null}
          </fieldset>
        );
      })}
      <div className="row">
        <SubmitButton name="intent" value="save" className="btn btn-secondary" pendingText="Saving…">Save answers</SubmitButton>
        {nextHref ? <SubmitButton name="intent" value="next" pendingText="Saving…">Save and next dimension</SubmitButton> : null}
      </div>
      {!asAssessor ? <p className="muted small">There are no wrong answers. Your answers shape your development plan; they never stop you applying for anything.</p> : null}
    </ActionForm>
  );
}
