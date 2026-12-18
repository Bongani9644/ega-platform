import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { EVIDENCE_QUALITY, formatDate, formatValue, MILESTONE_STATUS, PARTICIPANT_STATUS, periodLabel, RESULT_KIND, ROUND_LABEL } from '@/lib/format';
import type { DocumentItem, ParticipantRecord, ProgrammeReference } from '@/lib/types';
import { addDelivery, addResult, deleteDelivery, deleteResult, reportIndicator, setMilestoneProgress, verifyIndicator } from '@/app/app/programme-actions';

export const metadata = { title: 'Programme participant' };
export const dynamic = 'force-dynamic';

const today = () => new Date().toISOString().slice(0, 10);

function currentPeriod(frequency: string) {
  const d = new Date();
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  if (frequency === 'monthly') return `${y}-M${String(m).padStart(2, '0')}`;
  if (frequency === 'biannual') return `${y}-H${m <= 6 ? 1 : 2}`;
  if (frequency === 'annual') return `${y}-FY`;
  return `${y}-Q${Math.ceil(m / 3)}`;
}

function suggestedPeriods(frequency: string) {
  const now = new Date();
  const y = now.getFullYear();
  const list = ['baseline'];
  for (const year of [y - 1, y, y + 1]) {
    if (frequency === 'monthly') for (let m = 1; m <= 12; m++) list.push(`${year}-M${String(m).padStart(2, '0')}`);
    else if (frequency === 'biannual') list.push(`${year}-H1`, `${year}-H2`);
    else if (frequency === 'annual') list.push(`${year}-FY`);
    else list.push(`${year}-Q1`, `${year}-Q2`, `${year}-Q3`, `${year}-Q4`);
  }
  return list;
}

export default async function ParticipantPage({ params }: { params: Promise<{ orgId: string; id: string; pid: string }> }) {
  const { orgId, id, pid } = await params;
  let r: ParticipantRecord;
  try {
    r = await api<ParticipantRecord>(`/v1/programme-participants/${pid}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (r.programme.id !== id) notFound();
  const reference = await api<ProgrammeReference>('/v1/programme-reference', { orgId });
  const isBusiness = r.organisation.id === orgId;
  const docs = isBusiness ? (await api<{ documents: DocumentItem[] }>('/v1/documents', { orgId })).documents : [];
  const indicators = reference.indicators.filter((i) => r.programme.indicatorKeys.includes(i.key));
  const periods = [...new Set([...r.indicators.map((x) => x.period)])].sort((a, b) => (a === 'baseline' ? -1 : b === 'baseline' ? 1 : a.localeCompare(b)));
  const interventions = reference.interventions.filter((i) => r.programme.interventionKeys.length === 0 || r.programme.interventionKeys.includes(i.key));
  const base = `/app/w/${orgId}/programmes/${id}`;

  const evidenceFields = (prefix: string) => (
    <>
      <div className="field">
        <label htmlFor={`${prefix}-q`}>Evidence</label>
        <select id={`${prefix}-q`} name="evidenceQuality" className="select" defaultValue="self_reported">
          <option value="self_reported">Self-reported</option>
          <option value="documented">Documented (attach a document)</option>
          <option value="estimated">Estimated</option>
        </select>
      </div>
      {isBusiness ? (
        <div className="field">
          <label htmlFor={`${prefix}-d`}>Supporting document <span className="muted">(optional)</span></label>
          <select id={`${prefix}-d`} name="documentId" className="select" defaultValue="">
            <option value="">None</option>
            {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
          <p className="muted small">Upload documents in <Link href={`/app/w/${orgId}/documents`}>Documents</Link> first.</p>
        </div>
      ) : null}
    </>
  );

  return (
    <>
      <PageHeader
        eyebrow={<><Link href={`/app/w/${orgId}/programmes`}>Programmes</Link> · <Link href={base}>{r.programme.title}</Link></>}
        title={isBusiness ? 'Your progress and reporting' : r.organisation.name}
        lead={`${isBusiness ? r.programme.title : `On ${r.programme.title}`} · run by ${r.programme.owner.name}${r.partners.length ? ` · partners: ${r.partners.map((x) => `${x.name} (${x.role})`).join(', ')}` : ''}`}
        actions={<span className={PARTICIPANT_STATUS[r.status]?.tone ?? 'badge'}>{PARTICIPANT_STATUS[r.status]?.label ?? r.status}</span>}
      />
      {r.organisation.isDemo ? <div role="note" className="alert alert-warn">Demonstration business. Its figures are fictional samples.</div> : null}

      <section className="card stack" aria-labelledby="sec-ms">
        <h2 id="sec-ms" className="section-title">Milestones</h2>
        {r.milestones.length ? (
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 12 }}>
            {r.milestones.map((m) => (
              <li key={m.id} className="stack" style={{ gap: 6, borderTop: '1px solid var(--grey-200)', paddingTop: 12 }}>
                <div className="between" style={{ alignItems: 'center' }}>
                  <span><span className="strong">{m.title}</span>{m.dueOn ? <span className="muted small"> · due {formatDate(m.dueOn)}</span> : null}</span>
                  <span className={MILESTONE_STATUS[m.status].tone}>{MILESTONE_STATUS[m.status].label}</span>
                </div>
                {m.note ? <p className="small">{m.note}{m.updatedBy ? <span className="muted"> · {m.updatedBy}, {formatDate(m.updatedAt)}</span> : null}</p> : null}
                {r.can.record ? (
                  <ActionForm action={setMilestoneProgress.bind(null, orgId, m.id, pid)} className="row" aria-label={`Progress on ${m.title}`}>
                    <select name="status" className="select" style={{ maxWidth: 200 }} defaultValue={m.status} aria-label="Status">
                      {Object.entries(MILESTONE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                    <input name="note" className="input" style={{ maxWidth: 360 }} maxLength={1000} defaultValue={m.note} placeholder="Note" aria-label="Note" />
                    <SubmitButton className="btn btn-secondary btn-small">Save</SubmitButton>
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="muted">The programme has no milestones yet.</p>}
      </section>

      <section className="card stack" aria-labelledby="sec-fig">
        <div className="between">
          <h2 id="sec-fig" className="section-title">Figures reported</h2>
          <span className="muted small">Reported {r.programme.reportingFrequency === 'biannual' ? 'twice a year' : r.programme.reportingFrequency}</span>
        </div>
        {periods.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Indicator</th>{periods.map((p) => <th key={p} scope="col">{periodLabel(p)}</th>)}</tr></thead>
              <tbody>
                {indicators.map((i) => (
                  <tr key={i.key}>
                    <td className="strong">{i.name}</td>
                    {periods.map((p) => {
                      const v = r.indicators.find((x) => x.indicatorKey === i.key && x.period === p);
                      return (
                        <td key={p}>
                          {v ? (
                            <div className="stack" style={{ gap: 4 }}>
                              <span>{formatValue(i.unit, v.value)}</span>
                              <span className={v.evidenceQuality === 'independently_verified' ? 'badge badge-green' : v.evidenceQuality === 'documented' ? 'badge' : 'badge badge-yellow'}>{EVIDENCE_QUALITY[v.evidenceQuality]}</span>
                              <span className="muted small">by {v.reportedBy}{v.verifiedBy ? `, verified by ${v.verifiedBy}` : ''}</span>
                              {r.can.verify && v.evidenceQuality !== 'independently_verified' && v.documentId ? (
                                <ActionForm action={verifyIndicator.bind(null, orgId, v.id)} confirm="Confirm you have checked this figure against the attached document.">
                                  <SubmitButton className="btn btn-link small" pendingText="…">Mark verified</SubmitButton>
                                </ActionForm>
                              ) : null}
                            </div>
                          ) : <span className="muted">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">No figures reported yet. Start with the baseline: the position when the business joined.</p>}
        {r.can.report ? (
          <ActionForm action={reportIndicator.bind(null, orgId, pid)} className="stack" aria-label="Report a figure">
            <h3 className="strong">Report a figure</h3>
            <div className="form-grid">
              <div className="field"><label htmlFor="ri-k">Indicator</label><select id="ri-k" name="indicatorKey" className="select">{indicators.map((i) => <option key={i.key} value={i.key}>{i.name}{i.unit === 'money' ? ' (rand)' : ''}</option>)}</select></div>
              <div className="field">
                <label htmlFor="ri-p">Period</label>
                <select id="ri-p" name="period" className="select" defaultValue={periods.includes('baseline') ? currentPeriod(r.programme.reportingFrequency) : 'baseline'}>
                  {suggestedPeriods(r.programme.reportingFrequency).map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
                </select>
              </div>
              <div className="field"><label htmlFor="ri-v">Figure</label><input id="ri-v" name="value" className="input" inputMode="decimal" required /></div>
              {evidenceFields('ri')}
              <div className="field"><label htmlFor="ri-n">Note <span className="muted">(optional)</span></label><input id="ri-n" name="note" className="input" maxLength={1000} /></div>
            </div>
            <p className="muted small">Reporting the same indicator and period again replaces the earlier figure. Only the programme owner or EGA can mark a figure as independently verified.</p>
            <div><SubmitButton className="btn btn-secondary">Save figure</SubmitButton></div>
          </ActionForm>
        ) : null}
      </section>

      <section className="card stack" aria-labelledby="sec-sup">
        <h2 id="sec-sup" className="section-title">Support delivered</h2>
        {r.deliveries.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Date</th><th scope="col">Support</th><th scope="col">Hours</th><th scope="col">By</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {r.deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="small">{formatDate(d.deliveredOn)}</td>
                    <td><span className="strong">{d.interventionName}</span><div className="muted small">{d.description}</div></td>
                    <td>{d.hours}</td>
                    <td className="small">{d.deliveredBy}</td>
                    <td>{d.yours && r.can.record ? <ActionForm action={deleteDelivery.bind(null, orgId, d.id)} confirm="Remove this support record?"><SubmitButton className="btn btn-link small" pendingText="…">Remove</SubmitButton></ActionForm> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">No support recorded yet.</p>}
        {r.can.record ? (
          <ActionForm action={addDelivery.bind(null, orgId, pid)} resetOnSuccess className="stack" aria-label="Record support">
            <h3 className="strong">Record support</h3>
            <div className="form-grid">
              <div className="field"><label htmlFor="dl-k">Type of support</label><select id="dl-k" name="interventionKey" className="select">{interventions.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</select></div>
              <div className="field"><label htmlFor="dl-d">Date</label><input id="dl-d" name="deliveredOn" type="date" className="input" required defaultValue={today()} /></div>
              <div className="field"><label htmlFor="dl-h">Hours</label><input id="dl-h" name="hours" type="number" min={0} max={1000} step={0.25} className="input" defaultValue={1} /></div>
              <div className="field"><label htmlFor="dl-x">What was done</label><input id="dl-x" name="description" className="input" required minLength={3} maxLength={2000} /></div>
            </div>
            <div><SubmitButton className="btn btn-secondary">Record support</SubmitButton></div>
          </ActionForm>
        ) : null}
      </section>

      <section className="card stack" aria-labelledby="sec-res">
        <h2 id="sec-res" className="section-title">Funding, contracts and certifications</h2>
        {r.results.length ? (
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 10 }}>
            {r.results.map((x) => (
              <li key={x.id} className="between" style={{ alignItems: 'flex-start', borderTop: '1px solid var(--grey-200)', paddingTop: 10 }}>
                <div>
                  <p><span className="strong">{RESULT_KIND[x.kind]}</span>{x.amount !== null ? ` · ${formatValue('money', x.amount)}` : ''}{x.counterparty ? ` · ${x.counterparty}` : ''}</p>
                  <p className="muted small">{formatDate(x.occurredOn)} · {x.description} · recorded by {x.recordedBy}</p>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <span className={x.evidenceQuality === 'independently_verified' ? 'badge badge-green' : 'badge'}>{EVIDENCE_QUALITY[x.evidenceQuality]}</span>
                  {x.yours && r.can.report ? <ActionForm action={deleteResult.bind(null, orgId, x.id)} confirm="Remove this record?"><SubmitButton className="btn btn-link small" pendingText="…">Remove</SubmitButton></ActionForm> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Nothing recorded yet.</p>}
        {r.can.report ? (
          <ActionForm action={addResult.bind(null, orgId, pid)} resetOnSuccess className="stack" aria-label="Record a result">
            <h3 className="strong">Record a result</h3>
            <div className="form-grid">
              <div className="field"><label htmlFor="rs-k">What happened</label><select id="rs-k" name="kind" className="select">{Object.entries(RESULT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label htmlFor="rs-a">Amount in rand <span className="muted">(needed for funding)</span></label><input id="rs-a" name="amount" className="input" inputMode="decimal" /></div>
              <div className="field"><label htmlFor="rs-d">Date</label><input id="rs-d" name="occurredOn" type="date" className="input" required defaultValue={today()} /></div>
              <div className="field"><label htmlFor="rs-x">Description</label><input id="rs-x" name="description" className="input" required minLength={3} maxLength={1000} /></div>
              <div className="field"><label htmlFor="rs-c">Funder, buyer or certifier <span className="muted">(optional)</span></label><input id="rs-c" name="counterparty" className="input" maxLength={200} /></div>
              {evidenceFields('rs')}
            </div>
            <p className="muted small">Record approved funding and funding paid out separately; the impact report counts them apart.</p>
            <div><SubmitButton className="btn btn-secondary">Record</SubmitButton></div>
          </ActionForm>
        ) : null}
      </section>

      <section className="card stack" aria-labelledby="sec-edif">
        <h2 id="sec-edif" className="section-title">EDIF results</h2>
        {r.edif.length ? (
          <table className="table">
            <thead><tr><th scope="col">Round</th><th scope="col">Type</th><th scope="col">Overall score</th><th scope="col">Completed</th></tr></thead>
            <tbody>
              {r.edif.map((e) => (
                <tr key={e.assessmentId}>
                  <td>{ROUND_LABEL[e.round]}</td>
                  <td>{e.kind === 'independent' ? 'Independent' : 'Self-assessment'} · v{e.frameworkVersion}</td>
                  <td>{e.overallScore !== null ? `${e.overallScore.toFixed(2)} of 5` : '—'}</td>
                  <td className="small">{formatDate(e.completedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState title="No completed EDIF assessments">
            {isBusiness ? <>Complete your <Link href={`/app/w/${orgId}/assessment`}>self-assessment</Link> when the programme asks for a round.</> : 'Scores appear once the business completes an assessment.'}
          </EmptyState>
        )}
        <p className="muted small">EDIF results describe where a business is today. They are not used to remove anyone from a programme.</p>
      </section>
    </>
  );
}
