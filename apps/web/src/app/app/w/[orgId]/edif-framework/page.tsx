import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, FRAMEWORK_STATUS } from '@/lib/format';
import type { EdifFramework, EdifIndicator } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { createVersion, deleteIndicator, frameworkStep, saveIndicator, updateDimension, updateFramework, updateLevel } from '@/app/app/edif-actions';

export const metadata = { title: 'EDIF framework' };

interface VersionRow { id: string; version: string; status: string; questions: number; completedAssessments: number; publishedAt: string | null }
interface Intervention { key: string; name: string; dimensionKeys: string[]; isActive: boolean }

function IndicatorForm({ orgId, dimensionId, q, interventions }: { orgId: string; dimensionId: string; q?: EdifIndicator; interventions: Intervention[] }) {
  const p = q?.id ?? `new-${dimensionId}`;
  return (
    <ActionForm action={saveIndicator.bind(null, orgId, dimensionId, q?.id ?? null)} resetOnSuccess={!q} className="stack" aria-label={q ? `Edit ${q.code}` : 'Add a question'}>
      <div className="form-grid" style={{ gridTemplateColumns: '140px 1fr' }}>
        <div className="field"><label htmlFor={`code-${p}`}>Code</label><input id={`code-${p}`} name="code" className="input" required maxLength={12} defaultValue={q?.code} placeholder="FM-1" /></div>
        <div className="field"><label htmlFor={`q-${p}`}>Question, as the business sees it</label><input id={`q-${p}`} name="question" className="input" required minLength={5} maxLength={600} defaultValue={q?.question} /></div>
      </div>
      <div className="field"><label htmlFor={`help-${p}`}>Help text <span className="muted">(optional)</span></label><input id={`help-${p}`} name="help" className="input" maxLength={1500} defaultValue={q?.help} /></div>
      <fieldset className="stack" style={{ border: 0, margin: 0, padding: 0, gap: 8 }}>
        <legend className="label" style={{ marginBottom: 6 }}>What each answer means (scoring guidance)</legend>
        {[1, 2, 3, 4, 5].map((l) => (
          <div key={l} style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 8, alignItems: 'center' }}>
            <label htmlFor={`o${l}-${p}`} className="strong">{l}</label>
            <input id={`o${l}-${p}`} name={`option${l}`} className="input" required minLength={2} maxLength={400} defaultValue={q?.options[l - 1]} />
          </div>
        ))}
      </fieldset>
      <div className="form-grid">
        <div className="field"><label htmlFor={`eg-${p}`}>Evidence guidance</label><input id={`eg-${p}`} name="evidenceGuidance" className="input" maxLength={1500} defaultValue={q?.evidenceGuidance} placeholder="For example: last three months' management accounts" /></div>
        <div className="field">
          <label htmlFor={`ef-${p}`}>Evidence needed for answers from</label>
          <select id={`ef-${p}`} name="evidenceFromLevel" className="select" defaultValue={q?.evidenceFromLevel ?? ''}><option value="">Not required</option>{[2, 3, 4, 5].map((l) => <option key={l} value={l}>Level {l}</option>)}</select>
        </div>
        <div className="field">
          <label htmlFor={`si-${p}`}>Suggested intervention if below 3</label>
          <select id={`si-${p}`} name="suggestedIntervention" className="select" defaultValue={q?.suggestedIntervention ?? ''}><option value="">None</option>{interventions.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</select>
        </div>
      </div>
      <div><SubmitButton className={q ? 'btn btn-primary btn-small' : 'btn btn-secondary'}>{q ? 'Save question' : 'Add question'}</SubmitButton></div>
    </ActionForm>
  );
}

export default async function FrameworkEditor({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ id?: string; dim?: string; tab?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  if (w.org.type !== 'ega' || (!w.can('edif.framework.manage') && !w.can('edif.framework.approve'))) return <EmptyState title="Only EGA's methodology team edits the framework" />;
  const versions = await api<VersionRow[]>('/v1/edif/frameworks', { orgId });
  if (!versions.length) return <EmptyState title="No framework versions" />;
  const selected = versions.find((v) => v.id === sp.id) ?? versions.find((v) => v.status === 'draft' || v.status === 'in_review') ?? versions[0];
  const [fw, interventions] = await Promise.all([api<EdifFramework>(`/v1/edif/frameworks/${selected.id}`, { orgId }), api<Intervention[]>('/v1/edif/interventions', { orgId })]);
  const editable = fw.status === 'draft' && w.can('edif.framework.manage');
  const base = `/app/w/${orgId}/edif-framework?id=${fw.id}`;
  const dim = fw.dimensions.find((d) => d.key === sp.dim) ?? fw.dimensions[0];
  const totalQ = fw.dimensions.reduce((n, d) => n + d.indicators.length, 0);
  const empty = fw.dimensions.filter((d) => !d.indicators.length);
  const isSubmitter = fw.submittedById === w.me.user.id;
  const hasDraft = versions.some((v) => v.status === 'draft' || v.status === 'in_review');

  return (
    <>
      <PageHeader
        eyebrow="Assessments and EDIF · Framework"
        title="EDIF framework editor"
        lead="Published versions are locked. Every assessment keeps the version it was scored under. A version is published only after someone other than its author signs it off."
      />
      <nav aria-label="Versions" className="row" style={{ gap: 8 }}>
        {versions.map((v) => (
          <Link key={v.id} href={`/app/w/${orgId}/edif-framework?id=${v.id}`} className={`btn btn-small ${v.id === fw.id ? 'btn-primary' : 'btn-secondary'}`}>
            {v.version} · {FRAMEWORK_STATUS[v.status].label.toLowerCase()}{v.completedAssessments ? ` (${v.completedAssessments} ${v.completedAssessments === 1 ? 'assessment' : 'assessments'})` : ''}
          </Link>
        ))}
      </nav>

      <section className="card stack" aria-labelledby="status">
        <div className="between" style={{ alignItems: 'center' }}>
          <div>
            <h2 id="status" className="section-title">{fw.title} · version {fw.version}</h2>
            <p className="muted small">
              {totalQ} questions across {fw.dimensions.length} dimensions.
              {fw.submittedBy ? ` Submitted by ${fw.submittedBy} on ${formatDate(fw.submittedAt)}.` : ''}
              {fw.publishedBy ? ` Signed off by ${fw.publishedBy} on ${formatDate(fw.publishedAt)}.` : ''}
            </p>
          </div>
          <span className={FRAMEWORK_STATUS[fw.status].tone}>{FRAMEWORK_STATUS[fw.status].label}</span>
        </div>
        {fw.reviewNote ? <div className="alert alert-info">Reviewer&apos;s note: {fw.reviewNote}</div> : null}
        {fw.status === 'draft' && empty.length ? <div role="note" className="alert alert-warn">Still without questions: {empty.map((d) => d.name).join(', ')}. Every dimension needs at least one before sign-off.</div> : null}
        <div className="row">
          {fw.status === 'draft' && w.can('edif.framework.manage') ? (
            <ActionForm action={frameworkStep.bind(null, orgId, fw.id, 'submit')}><SubmitButton pendingText="Submitting…">Submit for sign-off</SubmitButton></ActionForm>
          ) : null}
          {fw.status === 'in_review' && w.can('edif.framework.approve') ? (
            isSubmitter ? <p className="muted small">You submitted this version, so someone else must sign it off.</p> : (
              <>
                <ActionForm action={frameworkStep.bind(null, orgId, fw.id, 'publish')} className="row" aria-label="Sign off and publish">
                  <label htmlFor="pubnote" className="sr-only">Sign-off note</label>
                  <input id="pubnote" name="note" className="input" style={{ width: 320 }} required minLength={5} placeholder="Sign-off note, for the record" />
                  <SubmitButton pendingText="Publishing…">Sign off and publish</SubmitButton>
                </ActionForm>
                <ActionForm action={frameworkStep.bind(null, orgId, fw.id, 'return')} className="row" aria-label="Send back">
                  <label htmlFor="retnote" className="sr-only">What needs to change</label>
                  <input id="retnote" name="note" className="input" style={{ width: 280 }} required minLength={5} placeholder="What needs to change" />
                  <SubmitButton className="btn btn-secondary" pendingText="Sending…">Send back</SubmitButton>
                </ActionForm>
              </>
            )
          ) : null}
          {fw.status === 'published' && !hasDraft && w.can('edif.framework.manage') ? (
            <ActionForm action={createVersion.bind(null, orgId, fw.id)} className="row" aria-label="Start a new version">
              <label htmlFor="newv" className="sr-only">New version number</label>
              <input id="newv" name="version" className="input" style={{ width: 120 }} required placeholder="1.1" />
              <SubmitButton className="btn btn-secondary" pendingText="Copying…">Start a new version from this one</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </section>

      <nav aria-label="Editor sections" className="row" style={{ gap: 8 }}>
        {[['questions', 'Dimensions and questions'], ['settings', 'Settings and levels'], ['library', 'Intervention library']].map(([k, l]) => (
          <Link key={k} href={`${base}&tab=${k}`} className={`btn btn-small ${(sp.tab ?? 'questions') === k ? 'btn-primary' : 'btn-secondary'}`}>{l}</Link>
        ))}
      </nav>

      {sp.tab === 'settings' ? (
        <div className="grid-2">
          {editable ? (
            <ActionForm action={updateFramework.bind(null, orgId, fw.id)} className="card stack" aria-label="Version settings">
              <h2 className="section-title">Settings</h2>
              <div className="form-grid">
                <div className="field"><label htmlFor="title">Title</label><input id="title" name="title" className="input" defaultValue={fw.title} /></div>
                <div className="field"><label htmlFor="version">Version</label><input id="version" name="version" className="input" defaultValue={fw.version} /></div>
                <div className="field"><label htmlFor="gap">Gap threshold</label><input id="gap" name="gapThreshold" type="number" min={1} max={5} step={0.1} className="input" defaultValue={fw.gapThreshold} /></div>
              </div>
              <div className="field"><label htmlFor="description">Description</label><textarea id="description" name="description" className="textarea" defaultValue={fw.description} /></div>
              <div className="field"><label htmlFor="disclaimer">Disclaimer shown with results</label><textarea id="disclaimer" name="disclaimer" className="textarea" defaultValue={fw.disclaimer} /></div>
              <p className="muted small">Scoring: each dimension is the average of its answers; the overall score weights the {fw.dimensions.length} dimensions equally, as the methodology sets for this stage.</p>
              <div><SubmitButton>Save settings</SubmitButton></div>
            </ActionForm>
          ) : (
            <div className="card stack"><h2 className="section-title">Settings</h2><p>{fw.description}</p><p className="small muted">Gap threshold {fw.gapThreshold.toFixed(1)} · equal weighting · {fw.disclaimer}</p></div>
          )}
          <div className="card stack">
            <h2 className="section-title">Maturity levels</h2>
            {fw.levels.map((l) => editable ? (
              <ActionForm key={l.level} action={updateLevel.bind(null, orgId, fw.id, l.level)} className="stack" aria-label={`Level ${l.level}`}>
                <div className="form-grid" style={{ gridTemplateColumns: '60px 1fr' }}>
                  <p className="strong" style={{ paddingTop: 10 }}>{l.level}</p>
                  <div className="stack" style={{ gap: 6 }}>
                    <label className="sr-only" htmlFor={`ln-${l.level}`}>Name</label><input id={`ln-${l.level}`} name="name" className="input" defaultValue={l.name} />
                    <label className="sr-only" htmlFor={`ld-${l.level}`}>Description</label><textarea id={`ld-${l.level}`} name="description" className="textarea" style={{ minHeight: 60 }} defaultValue={l.description} />
                    <div><SubmitButton className="btn btn-secondary btn-small">Save level {l.level}</SubmitButton></div>
                  </div>
                </div>
              </ActionForm>
            ) : (
              <div key={l.level}><p className="strong">{l.level}. {l.name}</p><p className="small muted">{l.description}</p></div>
            ))}
          </div>
        </div>
      ) : sp.tab === 'library' ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Intervention</th><th scope="col">Usually addresses</th></tr></thead>
              <tbody>
                {interventions.map((i) => (
                  <tr key={i.key}><td className="strong">{i.name}</td><td className="muted">{i.dimensionKeys.map((k) => fw.dimensions.find((d) => d.key === k)?.name ?? k).join(', ')}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ padding: '12px 16px' }}>From section 7 of the methodology. Suggestions follow demonstrated needs, not what training happens to be available.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <nav aria-label="Dimensions" className="card" style={{ flex: '1 1 240px', maxWidth: 300, padding: '16px 10px' }}>
            <p className="small muted strong" style={{ padding: '0 8px 8px' }}>{fw.dimensions.length} DIMENSIONS</p>
            <ul className="secs">
              {fw.dimensions.map((d) => (
                <li key={d.id}><Link href={`${base}&dim=${d.key}`} aria-current={d.id === dim.id ? 'true' : undefined}><span>{d.name}</span><span className={d.indicators.length ? 'small' : 'small badge badge-yellow'} style={{ whiteSpace: 'nowrap' }}>{d.indicators.length} Q</span></Link></li>
              ))}
            </ul>
          </nav>
          <section className="stack-lg" style={{ flex: '999 1 520px', minWidth: 0 }} aria-labelledby="dim-name">
            <div className="card stack">
              <h2 id="dim-name" className="section-title">{dim.name}</h2>
              {editable ? (
                <ActionForm action={updateDimension.bind(null, orgId, dim.id)} className="stack" aria-label="Dimension">
                  <div className="form-grid">
                    <div className="field"><label htmlFor="dn">Name</label><input id="dn" name="name" className="input" defaultValue={dim.name} /></div>
                    <div className="field"><label htmlFor="df">Assessment focus</label><input id="df" name="focus" className="input" defaultValue={dim.focus} /></div>
                  </div>
                  <div><SubmitButton className="btn btn-secondary btn-small">Save dimension</SubmitButton></div>
                </ActionForm>
              ) : <p className="muted">{dim.focus}</p>}
            </div>
            {dim.indicators.map((q) => (
              <article key={q.id} className="card stack" aria-label={q.code}>
                <div className="between" style={{ alignItems: 'flex-start' }}>
                  <div><p className="muted small">{q.code}</p><p className="strong">{q.question}</p></div>
                  {q.evidenceFromLevel ? <span className="badge">Evidence for {q.evidenceFromLevel}+</span> : null}
                </div>
                <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>{q.options.map((o, i) => <li key={i}>{o}</li>)}</ol>
                {editable ? (
                  <details>
                    <summary className="btn btn-secondary btn-small">Edit</summary>
                    <div style={{ marginTop: 12 }}><IndicatorForm orgId={orgId} dimensionId={dim.id} q={q} interventions={interventions} /></div>
                    <ActionForm action={deleteIndicator.bind(null, orgId, q.id)} confirm={`Remove ${q.code}?`}><SubmitButton className="btn btn-link small" pendingText="…">Remove this question</SubmitButton></ActionForm>
                  </details>
                ) : null}
              </article>
            ))}
            {!dim.indicators.length ? <p className="muted">No questions yet. EGA&apos;s methodology team writes them, following the framework&apos;s design stage.</p> : null}
            {editable ? <div className="card stack"><h3 className="section-title" style={{ fontSize: 16 }}>Add a question to {dim.name}</h3><IndicatorForm orgId={orgId} dimensionId={dim.id} interventions={interventions} /></div> : null}
          </section>
        </div>
      )}
    </>
  );
}
