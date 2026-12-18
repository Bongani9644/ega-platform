import Link from 'next/link';
import { EVIDENCE_QUALITY, FREQUENCY_LABEL, PROGRAMME_CATEGORY, ROUND_LABEL } from '@/lib/format';
import type { EvidenceMix, Opportunity, ProgrammeReference, ProgrammeSummary } from '@/lib/types';

/** The fields of the programme builder, shared by "new" and "edit". */
export function ProgrammeFields({ p, reference: refData, opportunities }: { p?: ProgrammeSummary; reference: ProgrammeReference; opportunities: Opportunity[] }) {
  const linkable = opportunities.filter((o) => ['programme', 'funding', 'support'].includes(o.kind));
  return (
    <div className="stack-lg">
      <section className="card stack" aria-labelledby="pf-basics">
        <h2 id="pf-basics" className="section-title">Programme</h2>
        <div className="form-grid">
          <div className="field"><label htmlFor="pf-title">Title</label><input id="pf-title" name="title" className="input" required minLength={5} maxLength={160} defaultValue={p?.title} /></div>
          <div className="field">
            <label htmlFor="pf-cat">Type of programme</label>
            <select id="pf-cat" name="category" className="select" defaultValue={p?.category ?? 'supplier_development'}>
              {Object.entries(PROGRAMME_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="pf-obj">Objectives</label>
          <textarea id="pf-obj" name="objectives" className="textarea" maxLength={4000} defaultValue={p?.objectives} placeholder="What the programme should achieve for the businesses taking part, and how you will know." />
        </div>
      </section>

      <section className="card stack" aria-labelledby="pf-timing">
        <h2 id="pf-timing" className="section-title">Recruitment and timing</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="pf-opp">Recruiting through <span className="muted">(optional)</span></label>
            <select id="pf-opp" name="opportunityId" className="select" defaultValue={p?.opportunity?.id ?? ''}>
              <option value="">Not linked yet</option>
              {linkable.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
            <p className="muted small">Businesses join from a successful application to this opportunity. Their application already says what they share with you.</p>
          </div>
          <div className="field"><label htmlFor="pf-start">Starts</label><input id="pf-start" type="date" name="startsOn" className="input" defaultValue={p?.startsOn ?? ''} /></div>
          <div className="field"><label htmlFor="pf-end">Ends</label><input id="pf-end" type="date" name="endsOn" className="input" defaultValue={p?.endsOn ?? ''} /></div>
          <div className="field"><label htmlFor="pf-places">Places <span className="muted">(optional)</span></label><input id="pf-places" type="number" min={1} name="places" className="input" defaultValue={p?.places ?? ''} /></div>
        </div>
      </section>

      <section className="card stack" aria-labelledby="pf-support">
        <h2 id="pf-support" className="section-title">Support offered</h2>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
          <legend className="strong small" style={{ marginBottom: 8 }}>Types of support</legend>
          <div className="form-grid" style={{ gap: 8 }}>
            {refData.interventions.map((i) => (
              <label key={i.key} className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" name="interventionKeys" value={i.key} defaultChecked={p?.interventionKeys.includes(i.key)} /> {i.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field"><label htmlFor="pf-value">Value of support <span className="muted">(optional)</span></label><input id="pf-value" name="supportValue" className="input" maxLength={400} defaultValue={p?.supportValue} placeholder="For example: R150 000 of advisory support per business" /></div>
        <p className="muted small">Development partners are assigned per business once businesses are enrolled. A partner sees only the businesses assigned to it.</p>
      </section>

      <section className="card stack" aria-labelledby="pf-report">
        <h2 id="pf-report" className="section-title">Reporting</h2>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
          <legend className="strong small" style={{ marginBottom: 8 }}>Indicators businesses report</legend>
          <div className="form-grid" style={{ gap: 8 }}>
            {refData.indicators.map((i) => (
              <label key={i.key} className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" name="indicatorKeys" value={i.key} defaultChecked={p ? p.indicatorKeys.includes(i.key) : ['revenue', 'jobs'].includes(i.key)} />
                <span><span className="strong">{i.name}</span><br /><span className="muted">{i.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="pf-freq">How often</label>
            <select id="pf-freq" name="reportingFrequency" className="select" defaultValue={p?.reportingFrequency ?? 'quarterly'}>
              {Object.entries(FREQUENCY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="strong small" style={{ marginBottom: 6 }}>EDIF assessment rounds</legend>
            <div className="row">
              {Object.entries(ROUND_LABEL).map(([k, v]) => (
                <label key={k} className="row small" style={{ gap: 6 }}>
                  <input type="checkbox" name="edifRounds" value={k} defaultChecked={(p?.edifRounds ?? ['baseline', 'progress', 'completion']).includes(k)} /> {v}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className="muted small">An EDIF result never stops a business from applying or taking part. Rounds are used to measure change over the programme.</p>
      </section>
    </div>
  );
}

export function ProgrammeTabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string }[] }) {
  return (
    <nav className="tabs no-print" aria-label="Programme sections">
      {tabs.map((t) => (
        <Link key={t.key} href={t.key === 'overview' ? base : `${base}?tab=${t.key}`} aria-current={current === t.key ? 'page' : undefined}>{t.label}</Link>
      ))}
    </nav>
  );
}

const ORDER = ['independently_verified', 'documented', 'self_reported', 'estimated'] as const;

export function EvidenceBar({ mix, label }: { mix: EvidenceMix; label: string }) {
  const total = ORDER.reduce((s, k) => s + (mix[k] ?? 0), 0);
  const text = total ? ORDER.filter((k) => mix[k]).map((k) => `${mix[k]} ${EVIDENCE_QUALITY[k].toLowerCase()}`).join(', ') : 'No figures yet';
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="mix" role="img" aria-label={`${label}: ${text}`}>
        {total ? ORDER.map((k) => (mix[k] ? <span key={k} className={`q-${k}`} style={{ width: `${(mix[k] / total) * 100}%` }} /> : null)) : null}
      </div>
      <span className="muted small">{text}</span>
    </div>
  );
}

export function EvidenceLegend() {
  const color: Record<string, string> = { independently_verified: 'var(--green-700)', documented: '#6FAE8A', self_reported: '#8FA3B8', estimated: '#E0B84C' };
  return (
    <div className="row" style={{ gap: 14 }}>
      {ORDER.map((k) => <span key={k} className="legend"><i style={{ background: color[k] }} />{EVIDENCE_QUALITY[k]}</span>)}
    </div>
  );
}
