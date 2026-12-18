import { ActionForm, SubmitButton } from './forms';
import { TIER_HELP, TIER_LABEL } from '@/lib/format';
import type { Opportunity, Tier } from '@/lib/types';
import type { ActionState } from '@/lib/action-state';

type Action = (state: ActionState, formData: FormData) => Promise<ActionState>;

export function OpportunityForm({
  action,
  o,
  locked,
  regions,
  industries,
  categories,
}: {
  action: Action;
  o?: Opportunity;
  locked: boolean;
  regions: { code: string; name: string }[];
  industries: { code: string; name: string }[];
  categories: { key: string; name: string }[];
}) {
  const qs = [...(o?.questions ?? []), ...Array.from({ length: Math.max(0, 6 - (o?.questions.length ?? 0)) }, () => null)];
  const closes = o ? new Date(o.closesAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }) : '';
  return (
    <ActionForm action={action} className="stack-lg" aria-label="Opportunity">
      <section className="card stack">
        <h2 className="section-title">The basics</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="kind">Type</label>
            <select id="kind" name="kind" className="select" defaultValue={o?.kind ?? 'programme'}>
              <option value="programme">Programme (enterprise or supplier development)</option>
              <option value="procurement">Procurement (supplier opportunity)</option>
              <option value="funding">Funding</option>
              <option value="support">Business support</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="closesOn">Applications close</label>
            <input id="closesOn" name="closesOn" type="date" className="input" required defaultValue={closes} aria-describedby="closesHint" />
            <span id="closesHint" className="hint">At 17:00 South African time on this day.</span>
          </div>
        </div>
        <div className="field"><label htmlFor="title">Title</label><input id="title" name="title" className="input" required minLength={5} maxLength={160} defaultValue={o?.title} /></div>
        <div className="field">
          <label htmlFor="summary">Short summary</label>
          <span className="hint">One or two sentences, shown in lists.</span>
          <textarea id="summary" name="summary" className="textarea" style={{ minHeight: 70 }} required minLength={10} maxLength={400} defaultValue={o?.summary} />
        </div>
        <div className="field"><label htmlFor="description">Full description</label><textarea id="description" name="description" className="textarea" maxLength={8000} defaultValue={o?.description} /></div>
        <div className="field">
          <label htmlFor="benefits">What applicants get</label>
          <span className="hint">One per line.</span>
          <textarea id="benefits" name="benefits" className="textarea" defaultValue={o?.benefits.join('\n')} />
        </div>
        <div className="form-grid">
          <div className="field"><label htmlFor="duration">Duration <span className="muted">(optional)</span></label><input id="duration" name="duration" className="input" maxLength={120} defaultValue={o?.duration} placeholder="For example: 12 months" /></div>
          <div className="field"><label htmlFor="places">Places <span className="muted">(optional)</span></label><input id="places" name="places" type="number" min={1} className="input" defaultValue={o?.places ?? ''} /></div>
          <div className="field"><label htmlFor="costToApplicant">Cost to applicants</label><input id="costToApplicant" name="costToApplicant" className="input" maxLength={200} defaultValue={o?.costToApplicant} placeholder="For example: Free" /></div>
          <div className="field"><label htmlFor="fundingNote">Funding <span className="muted">(optional)</span></label><input id="fundingNote" name="fundingNote" className="input" maxLength={300} defaultValue={o?.fundingNote} placeholder="For example: up to R500 000, or Not disclosed" /></div>
          <div className="field"><label htmlFor="contactEmail">Contact email <span className="muted">(optional)</span></label><input id="contactEmail" name="contactEmail" type="email" className="input" defaultValue={o?.contactEmail ?? ''} /></div>
        </div>
      </section>

      <section className="card stack">
        <div>
          <h2 className="section-title">Who can apply</h2>
          <p className="muted small">Applicants see how they match these criteria. It is a guide: anyone can still apply, and the criteria must not be the only reason to turn someone down.</p>
        </div>
        <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Provinces <span className="muted">(none ticked = anywhere)</span></legend>
          <div className="row" style={{ gap: '8px 18px' }}>
            {regions.map((r) => <label key={r.code} className="small"><input type="checkbox" name="regionCodes" value={r.code} defaultChecked={o?.criteria.regionCodes.includes(r.code)} /> {r.name}</label>)}
          </div>
        </fieldset>
        <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Industries <span className="muted">(none ticked = any)</span></legend>
          <div className="row" style={{ gap: '8px 18px' }}>
            {industries.map((i) => <label key={i.code} className="small"><input type="checkbox" name="industryCodes" value={i.code} defaultChecked={o?.criteria.industryCodes.includes(i.code)} /> {i.name}</label>)}
          </div>
        </fieldset>
        <div className="form-grid">
          <div className="field"><label htmlFor="minYearsTrading">Minimum years trading</label><input id="minYearsTrading" name="minYearsTrading" type="number" min={0} max={100} className="input" defaultValue={o?.criteria.minYearsTrading ?? ''} /></div>
          <div className="field"><label htmlFor="minEmployees">Minimum employees</label><input id="minEmployees" name="minEmployees" type="number" min={0} className="input" defaultValue={o?.criteria.minEmployees ?? ''} /></div>
          <div className="field"><label htmlFor="maxEmployees">Maximum employees</label><input id="maxEmployees" name="maxEmployees" type="number" min={0} className="input" defaultValue={o?.criteria.maxEmployees ?? ''} /></div>
        </div>
        <div className="field"><label htmlFor="otherCriteria">Other criteria, in words <span className="muted">(optional)</span></label><textarea id="otherCriteria" name="otherCriteria" className="textarea" maxLength={2000} defaultValue={o?.criteria.other} /></div>
      </section>

      <section className="card stack">
        <div>
          <h2 className="section-title">What applicants share and answer</h2>
          {locked ? <div role="note" className="alert alert-info" style={{ marginTop: 8 }}>People have already applied, so the documents, questions and sharing request below are fixed.</div> : null}
        </div>
        <fieldset disabled={locked} className="stack" style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Documents required</legend>
          <div className="row" style={{ gap: '8px 18px' }}>
            {categories.map((c) => <label key={c.key} className="small"><input type="checkbox" name="requiredDocuments" value={c.key} defaultChecked={o?.requiredDocuments.includes(c.key)} /> {c.name}</label>)}
          </div>
        </fieldset>
        <fieldset disabled={locked} className="stack" style={{ border: 0, margin: 0, padding: 0, gap: 10 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Parts of the Business Passport you need to see</legend>
          {(['platform', 'shared', 'confidential'] as Tier[]).map((t) => (
            <label key={t} className="choice" style={{ padding: 12 }}>
              <input type="checkbox" name="shareTiers" value={t} defaultChecked={o ? o.shareTiers.includes(t) : t !== 'confidential'} />
              <span><span className="strong">{TIER_LABEL[t]}</span><span className="muted small" style={{ display: 'block' }}>{TIER_HELP[t]}</span></span>
            </label>
          ))}
          <p className="muted small">Ask only for what you need to make your decision. Applicants see exactly what you ask for before they agree.</p>
        </fieldset>
        <fieldset disabled={locked} className="stack" style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Questions <span className="muted">(leave a row empty to skip it)</span></legend>
          {qs.map((q, i) => (
            <div key={i} className="form-grid" style={{ gridTemplateColumns: 'minmax(220px, 2fr) minmax(200px, 2fr) auto', alignItems: 'end', gap: 12 }}>
              {q ? <input type="hidden" name={`q${i}_key`} value={q.key} /> : null}
              <div className="field"><label htmlFor={`q${i}_label`}>Question {i + 1}</label><input id={`q${i}_label`} name={`q${i}_label`} className="input" maxLength={300} defaultValue={q?.label} /></div>
              <div className="field"><label htmlFor={`q${i}_help`}>Hint <span className="muted">(optional)</span></label><input id={`q${i}_help`} name={`q${i}_help`} className="input" maxLength={300} defaultValue={q?.help} /></div>
              <label className="small" style={{ paddingBottom: 10 }}><input type="checkbox" name={`q${i}_required`} defaultChecked={q ? q.required : true} /> Required</label>
            </div>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="selectionProcess">How selection works <span className="muted">(optional)</span></label>
          <textarea id="selectionProcess" name="selectionProcess" className="textarea" maxLength={3000} defaultValue={o?.selectionProcess} />
        </div>
      </section>
      <div className="row"><SubmitButton>{o ? 'Save changes' : 'Save as draft'}</SubmitButton><span className="muted small">You publish separately, when you are ready.</span></div>
    </ActionForm>
  );
}
