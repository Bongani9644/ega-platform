import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { ProgrammeFields, ProgrammeTabs } from '@/components/programme';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDate, FREQUENCY_LABEL, PARTICIPANT_STATUS, PROGRAMME_CATEGORY, PROGRAMME_STATUS, ROUND_LABEL } from '@/lib/format';
import type { Opportunity, ProgrammeDetail, ProgrammeReference } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import {
  addMilestone, assignPartner, deleteMilestone, enrolParticipant, removeAssignment, requestEdifRound, setProgrammeStatus,
  startReview, updateMilestone, updateParticipant, updateProgramme,
} from '@/app/app/programme-actions';

export const metadata = { title: 'Programme' };
export const dynamic = 'force-dynamic';

interface Candidate { applicationId: string; organisationId: string; name: string; isDemo: boolean; decidedAt: string | null }
interface ReviewRow { id: string; status: string; overallScore: number | null; completedAt: string | null; createdAt: string; reviewer: string }

export default async function ProgrammePage({ params, searchParams }: { params: Promise<{ orgId: string; id: string }>; searchParams: Promise<{ tab?: string; notice?: string }> }) {
  const { orgId, id } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  let p: ProgrammeDetail;
  try {
    p = await api<ProgrammeDetail>(`/v1/programmes/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const base = `/app/w/${orgId}/programmes/${id}`;
  const owner = p.yourRole === 'owner';
  const manage = owner && w.can('programmes.manage');
  const open = p.status === 'draft' || p.status === 'active';
  const reference = await api<ProgrammeReference>('/v1/programme-reference', { orgId });
  const indicatorName = (k: string) => reference.indicators.find((i) => i.key === k)?.name ?? k;
  const supportName = (k: string) => reference.interventions.find((i) => i.key === k)?.name ?? k;

  const tabs =
    p.yourRole === 'owner'
      ? [{ key: 'overview', label: 'Overview' }, { key: 'participants', label: `Participants (${p.participants.length})` }, { key: 'milestones', label: 'Milestones' }, { key: 'partners', label: 'Partners' }, { key: 'reports', label: 'Reports' }, { key: 'reviews', label: 'EGA reviews' }]
      : p.yourRole === 'ega'
        ? [{ key: 'overview', label: 'Overview' }, { key: 'participants', label: `Participants (${p.participants.length})` }, { key: 'milestones', label: 'Milestones' }, { key: 'reports', label: 'Reports' }, { key: 'reviews', label: 'Effectiveness reviews' }]
        : p.yourRole === 'partner'
          ? [{ key: 'overview', label: 'Overview' }, { key: 'participants', label: `Your businesses (${p.participants.length})` }]
          : [{ key: 'overview', label: 'Overview' }];
  const tab = tabs.some((t) => t.key === sp.tab) ? sp.tab! : 'overview';

  const yourRecord = p.yourRole === 'beneficiary' ? p.participants[0] : undefined;

  return (
    <>
      <PageHeader
        eyebrow={<><Link href={`/app/w/${orgId}/programmes`}>Programmes</Link> · {PROGRAMME_CATEGORY[p.category]} · run by {p.owner.name}</>}
        title={p.title}
        lead={p.startsOn ? `${formatDate(p.startsOn)}${p.endsOn ? ` to ${formatDate(p.endsOn)}` : ''}` : 'Dates not set yet'}
        actions={
          <>
            <span className={PROGRAMME_STATUS[p.status].tone}>{PROGRAMME_STATUS[p.status].label}</span>
            {yourRecord ? <Link href={`${base}/participants/${yourRecord.id}`} className="btn btn-primary">Your progress and reporting</Link> : null}
            {owner || p.yourRole === 'ega' ? <Link href={`${base}/impact`} className="btn btn-secondary">Impact report</Link> : null}
          </>
        }
      />
      {sp.notice ? <div role="status" className="alert alert-warn">{sp.notice}</div> : null}
      <ProgrammeTabs base={base} current={tab} tabs={tabs} />

      {tab === 'overview' ? (
        <>
          <div className="kpis">
            <div className="kpi"><div className="v">{p.beneficiaries.active}</div><div className="l">Active businesses{p.places ? ` of ${p.places} places` : ''}</div></div>
            <div className="kpi"><div className="v">{p.beneficiaries.completed}</div><div className="l">Completed</div></div>
            <div className="kpi"><div className="v">{p.milestones.length}</div><div className="l">Milestones</div></div>
            <div className="kpi"><div className="v">{p.participants.reduce((s, x) => s + x.sessions, 0)}</div><div className="l">Support sessions recorded{p.yourRole === 'partner' ? ' (your businesses)' : ''}</div></div>
          </div>
          <section className="card stack" aria-labelledby="ov-about">
            <h2 id="ov-about" className="section-title">About the programme</h2>
            {p.objectives ? <p style={{ whiteSpace: 'pre-wrap' }}>{p.objectives}</p> : <p className="muted">No objectives written yet.</p>}
            <dl className="form-grid small">
              <div><dt className="muted">Recruiting through</dt><dd>{p.opportunity ? (owner ? <Link href={`/app/w/${orgId}/opportunities/${p.opportunity.id}`}>{p.opportunity.title}</Link> : p.opportunity.title) : 'Not linked'}</dd></div>
              <div><dt className="muted">Support offered</dt><dd>{p.interventionKeys.length ? p.interventionKeys.map(supportName).join(', ') : '—'}{p.supportValue ? ` · ${p.supportValue}` : ''}</dd></div>
              <div><dt className="muted">Reporting</dt><dd>{FREQUENCY_LABEL[p.reportingFrequency]}: {p.indicatorKeys.map(indicatorName).join(', ') || '—'}</dd></div>
              <div><dt className="muted">EDIF rounds</dt><dd>{p.edifRounds.map((r) => ROUND_LABEL[r]).join(', ') || 'None'}</dd></div>
            </dl>
          </section>

          {manage && open ? (
            <>
              {p.status === 'draft' ? (
                <div className="card between" style={{ alignItems: 'center' }}>
                  <p>Start the programme to enrol businesses. You need a start date and at least one reporting indicator.</p>
                  <ActionForm action={setProgrammeStatus.bind(null, orgId, id, 'active')}><SubmitButton pendingText="Starting…">Start the programme</SubmitButton></ActionForm>
                </div>
              ) : null}
              <details className="card">
                <summary className="strong" style={{ cursor: 'pointer' }}>Edit programme details</summary>
                <EditForm orgId={orgId} p={p} reference={reference} />
              </details>
              <div className="row">
                {p.status === 'active' ? (
                  <ActionForm action={setProgrammeStatus.bind(null, orgId, id, 'completed')} confirm="Complete the programme? Active participants will be marked as completed and the programme can no longer be changed.">
                    <SubmitButton className="btn btn-secondary">Complete the programme</SubmitButton>
                  </ActionForm>
                ) : null}
                <ActionForm action={setProgrammeStatus.bind(null, orgId, id, 'cancelled')} confirm="Cancel this programme? It can no longer be changed afterwards.">
                  <SubmitButton className="btn btn-danger">Cancel the programme</SubmitButton>
                </ActionForm>
              </div>
            </>
          ) : null}
        </>
      ) : null}

      {tab === 'participants' ? <Participants orgId={orgId} p={p} manage={manage} base={base} /> : null}
      {tab === 'milestones' ? <Milestones orgId={orgId} p={p} manage={manage} /> : null}
      {tab === 'partners' ? <Partners orgId={orgId} p={p} manage={manage} /> : null}
      {tab === 'reports' ? (
        <>
          <section className="card stack" aria-labelledby="rp-impact">
            <h2 id="rp-impact" className="section-title">Impact report</h2>
            <p>Outputs, changes in the figures businesses report, EDIF change between rounds, and funding and contracts facilitated, each with the quality of its evidence. Export it as a PDF or a spreadsheet.</p>
            <div><Link href={`${base}/impact`} className="btn btn-primary">Open the impact report</Link></div>
          </section>
          {manage && p.status === 'active' ? (
            <ActionForm action={requestEdifRound.bind(null, orgId, id)} className="card stack" aria-label="Ask for an EDIF round">
              <h2 className="section-title">Ask businesses to complete an EDIF round</h2>
              <p className="muted small">Each active business is asked to complete its self-assessment. You see their dimension scores, never their answers. Results never decide whether a business stays on the programme.</p>
              <div className="row">
                <label className="sr-only" htmlFor="round">Round</label>
                <select id="round" name="round" className="select" style={{ maxWidth: 240 }} defaultValue={p.edifRounds[0] ?? 'baseline'}>
                  {Object.entries(ROUND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <SubmitButton className="btn btn-secondary" pendingText="Sending…">Send the request</SubmitButton>
              </div>
            </ActionForm>
          ) : null}
        </>
      ) : null}
      {tab === 'reviews' ? <Reviews orgId={orgId} p={p} base={base} canStart={p.yourRole === 'ega' && w.can('programmes.review')} /> : null}
    </>
  );
}

async function EditForm({ orgId, p, reference }: { orgId: string; p: ProgrammeDetail; reference: ProgrammeReference }) {
  const opportunities = await api<Opportunity[]>('/v1/opportunities/mine', { orgId });
  return (
    <ActionForm action={updateProgramme.bind(null, orgId, p.id)} className="stack" aria-label="Edit programme">
      <div style={{ marginTop: 16 }}><ProgrammeFields p={p} reference={reference} opportunities={opportunities} /></div>
      <div><SubmitButton>Save changes</SubmitButton></div>
    </ActionForm>
  );
}

async function Participants({ orgId, p, manage, base }: { orgId: string; p: ProgrammeDetail; manage: boolean; base: string }) {
  const candidates = manage && p.status === 'active' ? await api<Candidate[]>(`/v1/programmes/${p.id}/candidates`, { orgId }) : [];
  return (
    <>
      {manage && p.status === 'active' ? (
        <section className="card stack" aria-labelledby="pt-cand">
          <h2 id="pt-cand" className="section-title">Ready to enrol</h2>
          {!p.opportunity ? (
            <p className="muted">Link the opportunity you recruit through (Overview, Edit programme details). Businesses with a successful application then appear here.</p>
          ) : candidates.length ? (
            <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 10 }}>
              {candidates.map((c) => (
                <li key={c.applicationId} className="between" style={{ alignItems: 'center' }}>
                  <span><span className="strong">{c.name}</span>{c.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demo</span> : null} <span className="muted small">· successful {formatDate(c.decidedAt)}</span></span>
                  <ActionForm action={enrolParticipant.bind(null, orgId, p.id, c.applicationId)}><SubmitButton className="btn btn-primary btn-small" pendingText="Enrolling…">Enrol</SubmitButton></ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No successful applications waiting. Mark applications as successful on <Link href={`/app/w/${orgId}/opportunities/${p.opportunity.id}`}>{p.opportunity.title}</Link>.</p>
          )}
        </section>
      ) : null}
      {p.participants.length ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Business</th><th scope="col">Status</th><th scope="col">Partners</th><th scope="col">Milestones</th><th scope="col">Support</th>{manage ? <th scope="col"><span className="sr-only">Change status</span></th> : null}</tr></thead>
              <tbody>
                {p.participants.map((b) => (
                  <tr key={b.id}>
                    <td><Link href={`${base}/participants/${b.id}`} className="strong">{b.organisation.name}</Link>{b.organisation.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demo</span> : null}<div className="muted small">Joined {formatDate(b.joinedAt)}</div></td>
                    <td><span className={PARTICIPANT_STATUS[b.status].tone}>{PARTICIPANT_STATUS[b.status].label}</span>{b.endReason && b.status !== 'active' ? <div className="muted small">{b.endReason}</div> : null}</td>
                    <td className="small">{b.partners.length ? b.partners.map((x) => `${x.name} (${x.role})`).join(', ') : <span className="muted">None</span>}</td>
                    <td className="small">{b.milestonesDone} of {p.milestones.length}</td>
                    <td className="small">{b.sessions} sessions · {b.hours} h</td>
                    {manage ? (
                      <td>
                        {p.status === 'active' ? (
                          <details>
                            <summary className="btn btn-link small">Change</summary>
                            <ActionForm action={updateParticipant.bind(null, orgId, b.id)} className="stack" aria-label={`Change status of ${b.organisation.name}`}>
                              <select name="status" className="select" defaultValue={b.status === 'active' ? 'completed' : 'active'} aria-label="New status">
                                <option value="active">Active</option><option value="completed">Completed</option><option value="exited">Left the programme</option>
                              </select>
                              <input name="reason" className="input" placeholder="Reason (needed unless returning to active)" maxLength={1000} aria-label="Reason" />
                              <SubmitButton className="btn btn-secondary btn-small">Save</SubmitButton>
                            </ActionForm>
                          </details>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState title="No businesses enrolled yet">{manage ? 'Start the programme and enrol businesses with a successful application.' : 'Businesses appear here once they are enrolled.'}</EmptyState>
      )}
    </>
  );
}

function Milestones({ orgId, p, manage }: { orgId: string; p: ProgrammeDetail; manage: boolean }) {
  const active = p.participants.filter((b) => b.status !== 'exited').length;
  const editable = manage && (p.status === 'draft' || p.status === 'active');
  return (
    <>
      {p.milestones.length ? (
        p.milestones.map((m) => (
          <article key={m.id} className="card stack" aria-label={m.title}>
            <div className="between" style={{ alignItems: 'flex-start' }}>
              <div>
                <p className="strong">{m.title}</p>
                <p className="muted small">{m.dueOn ? `Due ${formatDate(m.dueOn)}` : 'No due date'}{m.description ? ` · ${m.description}` : ''}</p>
              </div>
              <span className="badge">{m.done} of {active} achieved</span>
            </div>
            <div className="progress"><span style={{ width: `${active ? (m.done / active) * 100 : 0}%` }} /></div>
            {editable ? (
              <details>
                <summary className="btn btn-link small">Edit</summary>
                <ActionForm action={updateMilestone.bind(null, orgId, m.id)} className="form-grid" aria-label={`Edit ${m.title}`}>
                  <div className="field"><label htmlFor={`mt-${m.id}`}>Milestone</label><input id={`mt-${m.id}`} name="title" className="input" required minLength={3} maxLength={200} defaultValue={m.title} /></div>
                  <div className="field"><label htmlFor={`md-${m.id}`}>Due</label><input id={`md-${m.id}`} name="dueOn" type="date" className="input" defaultValue={m.dueOn ?? ''} /></div>
                  <div className="field"><label htmlFor={`mx-${m.id}`}>Description</label><input id={`mx-${m.id}`} name="description" className="input" maxLength={2000} defaultValue={m.description} /></div>
                  <div className="row"><SubmitButton className="btn btn-secondary btn-small">Save</SubmitButton></div>
                </ActionForm>
                <ActionForm action={deleteMilestone.bind(null, orgId, m.id)} confirm="Remove this milestone and the progress recorded against it?">
                  <SubmitButton className="btn btn-link small" pendingText="…">Remove milestone</SubmitButton>
                </ActionForm>
              </details>
            ) : null}
          </article>
        ))
      ) : (
        <EmptyState title="No milestones yet">{editable ? 'Add the steps businesses should reach, such as registering on a buyer portal or obtaining a certification.' : 'The programme has no milestones yet.'}</EmptyState>
      )}
      {editable ? (
        <ActionForm action={addMilestone.bind(null, orgId, p.id)} resetOnSuccess className="card stack" aria-label="Add a milestone">
          <h2 className="section-title">Add a milestone</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="nm-title">Milestone</label><input id="nm-title" name="title" className="input" required minLength={3} maxLength={200} /></div>
            <div className="field"><label htmlFor="nm-due">Due</label><input id="nm-due" name="dueOn" type="date" className="input" /></div>
            <div className="field"><label htmlFor="nm-desc">Description <span className="muted">(optional)</span></label><input id="nm-desc" name="description" className="input" maxLength={2000} /></div>
          </div>
          <div><SubmitButton className="btn btn-secondary">Add milestone</SubmitButton></div>
        </ActionForm>
      ) : null}
      <p className="muted small">Progress is recorded on each business&apos;s page by you or its assigned partner.</p>
    </>
  );
}

async function Partners({ orgId, p, manage }: { orgId: string; p: ProgrammeDetail; manage: boolean }) {
  const directory = manage ? await api<{ id: string; name: string }[]>('/v1/programme-partners', { orgId }) : [];
  const assignable = p.participants.filter((b) => b.status === 'active');
  return (
    <>
      <div role="note" className="alert alert-info">A partner sees only the businesses assigned to it, and only for this programme. Only partners verified by EGA can be assigned.</div>
      {p.participants.some((b) => b.partners.length) ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Partner</th><th scope="col">Business</th><th scope="col">Role</th>{manage ? <th scope="col"><span className="sr-only">Remove</span></th> : null}</tr></thead>
              <tbody>
                {p.participants.flatMap((b) => b.partners.map((x) => (
                  <tr key={x.assignmentId}>
                    <td className="strong">{x.name}</td><td>{b.organisation.name}</td><td>{x.role}</td>
                    {manage ? (
                      <td>
                        <ActionForm action={removeAssignment.bind(null, orgId, x.assignmentId)} confirm={`Remove ${x.name} from ${b.organisation.name}? They will stop seeing this business on the programme.`}>
                          <SubmitButton className="btn btn-link small" pendingText="…">Remove</SubmitButton>
                        </ActionForm>
                      </td>
                    ) : null}
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState title="No partners assigned yet">Assign a development partner to a business to advise, mentor or train it.</EmptyState>
      )}
      {manage && p.status === 'active' ? (
        assignable.length && directory.length ? (
          <ActionForm action={assignPartner.bind(null, orgId, p.id)} className="card stack" aria-label="Assign a partner">
            <h2 className="section-title">Assign a partner</h2>
            <div className="form-grid">
              <div className="field"><label htmlFor="as-b">Business</label><select id="as-b" name="beneficiaryId" className="select">{assignable.map((b) => <option key={b.id} value={b.id}>{b.organisation.name}</option>)}</select></div>
              <div className="field"><label htmlFor="as-p">Partner</label><select id="as-p" name="partnerId" className="select">{directory.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
              <div className="field"><label htmlFor="as-r">Role</label><input id="as-r" name="role" className="input" defaultValue="Advisor" minLength={2} maxLength={80} /></div>
            </div>
            <div><SubmitButton className="btn btn-secondary">Assign</SubmitButton></div>
          </ActionForm>
        ) : (
          <p className="muted">{assignable.length ? 'No verified development partners are registered yet.' : 'Enrol businesses first.'}</p>
        )
      ) : null}
    </>
  );
}

async function Reviews({ orgId, p, base, canStart }: { orgId: string; p: ProgrammeDetail; base: string; canStart: boolean }) {
  const reviews = await api<ReviewRow[]>(`/v1/programmes/${p.id}/reviews`, { orgId });
  return (
    <>
      <p className="muted">EGA reviews how well a programme works against ten dimensions (EGA-EDIF section 8), looking at its design, how it was run, what businesses experienced, its outputs and its outcomes. A sponsor cannot change the findings.</p>
      {reviews.length ? (
        <div className="card" style={{ padding: 0 }}>
          <table className="table">
            <thead><tr><th scope="col">Review</th><th scope="col">Status</th><th scope="col">Overall</th></tr></thead>
            <tbody>
              {reviews.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`${base}/reviews/${r.id}`} className="strong">Review by {r.reviewer}</Link><div className="muted small">Started {formatDate(r.createdAt)}{r.completedAt ? `, completed ${formatDate(r.completedAt)}` : ''}</div></td>
                  <td><span className={r.status === 'completed' ? 'badge badge-green' : 'badge badge-yellow'}>{r.status === 'completed' ? 'Completed' : 'In progress'}</span></td>
                  <td>{r.overallScore !== null ? `${r.overallScore.toFixed(2)} of 5` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No completed reviews">{canStart ? 'Start a review once the programme has been running long enough to judge.' : 'EGA has not completed a review of this programme.'}</EmptyState>
      )}
      {canStart && (p.status === 'active' || p.status === 'completed') ? (
        <ActionForm action={startReview.bind(null, orgId, p.id)}><SubmitButton pendingText="Starting…">Start or continue a review</SubmitButton></ActionForm>
      ) : null}
    </>
  );
}
