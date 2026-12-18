import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { EVIDENCE_QUALITY, formatDate, PLAN_STATUS } from '@/lib/format';
import type { EdifFramework, Plan, PlanItem } from '@/lib/types';
import { addPlanItem, deletePlanItem, updatePlanItem } from '@/app/app/edif-actions';

export const metadata = { title: 'Development plan' };

interface Intervention { key: string; name: string; isActive: boolean }

function ItemFields({ item, dims, interventions, providers }: { item?: PlanItem; dims: EdifFramework['dimensions']; interventions: Intervention[]; providers: { id: string; name: string }[] }) {
  const p = item?.id ?? 'new';
  return (
    <div className="form-grid">
      <div className="field"><label htmlFor={`action-${p}`}>Action</label><input id={`action-${p}`} name="action" className="input" required minLength={3} maxLength={1000} defaultValue={item?.action} /></div>
      <div className="field"><label htmlFor={`gap-${p}`}>Gap it addresses</label><input id={`gap-${p}`} name="gap" className="input" required minLength={3} maxLength={1000} defaultValue={item?.gap} /></div>
      <div className="field">
        <label htmlFor={`dim-${p}`}>Dimension</label>
        <select id={`dim-${p}`} name="dimensionId" className="select" defaultValue={item?.dimensionId ?? ''}><option value="">None</option>{dims.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
      </div>
      <div className="field">
        <label htmlFor={`int-${p}`}>Intervention</label>
        <select id={`int-${p}`} name="interventionKey" className="select" defaultValue={item?.interventionKey ?? ''}><option value="">None</option>{interventions.filter((i) => i.isActive).map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</select>
      </div>
      <div className="field">
        <label htmlFor={`prov-${p}`}>Recommended provider <span className="muted">(optional)</span></label>
        <select id={`prov-${p}`} name="provider" className="select" defaultValue={item?.providerOrganisationId ?? ''}>
          <option value="">None</option>
          {item?.providerOrganisationId && !providers.some((x) => x.id === item.providerOrganisationId) ? <option value={item.providerOrganisationId}>{item.providerName}</option> : null}
          {providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`pri-${p}`}>Priority</label>
        <select id={`pri-${p}`} name="priority" className="select" defaultValue={item?.priority ?? 'medium'}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
      </div>
      <div className="field"><label htmlFor={`resp-${p}`}>Responsible</label><input id={`resp-${p}`} name="responsible" className="input" maxLength={200} defaultValue={item?.responsible} placeholder="For example: owner, with the partner" /></div>
      <div className="field"><label htmlFor={`date-${p}`}>Target date</label><input id={`date-${p}`} name="targetDate" type="date" className="input" defaultValue={item?.targetDate?.slice(0, 10) ?? ''} /></div>
      <div className="field"><label htmlFor={`out-${p}`}>Expected outcome</label><input id={`out-${p}`} name="expectedOutcome" className="input" maxLength={1000} defaultValue={item?.expectedOutcome} /></div>
      <div className="field"><label htmlFor={`ind-${p}`}>How progress is measured</label><input id={`ind-${p}`} name="progressIndicator" className="input" maxLength={500} defaultValue={item?.progressIndicator} /></div>
    </div>
  );
}

export default async function PlanPage({ params }: { params: Promise<{ orgId: string; id: string }> }) {
  const { orgId, id } = await params;
  let plan: Plan;
  try {
    plan = await api<Plan>(`/v1/edif/plans/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const [current, interventions, providers] = await Promise.all([
    api<EdifFramework | Record<string, never>>('/v1/edif/current', { orgId }),
    api<Intervention[]>('/v1/edif/interventions', { orgId }),
    api<{ id: string; name: string }[]>('/v1/directory/organisations?q=', { orgId }).catch(() => []),
  ]);
  const dims = 'id' in current ? (current as EdifFramework).dimensions : [];
  const active = plan.items.filter((i) => i.status !== 'dropped');
  const done = active.filter((i) => i.status === 'done').length;

  return (
    <>
      <PageHeader
        eyebrow={plan.assessmentId ? <Link href={`/app/w/${orgId}/assessment/${plan.assessmentId}`}>From your assessment</Link> : undefined}
        title={plan.title}
        lead={`${done} of ${active.length} actions complete. Suggested actions come from your gaps; review them, ideally with your development partner, then confirm or change them.`}
      />
      <div className="progress"><span style={{ width: `${active.length ? (done / active.length) * 100 : 0}%` }} /></div>
      {plan.items.map((item) => (
        <article key={item.id} className="card stack" aria-label={item.action} style={{ opacity: item.status === 'dropped' ? 0.6 : 1 }}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <p className="strong">{item.action}</p>
              <p className="muted small">{item.gap}{item.providerName ? ` · with ${item.providerName}` : ''}{item.targetDate ? ` · by ${formatDate(item.targetDate)}` : ''}</p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className={item.priority === 'high' ? 'badge badge-red' : 'badge'}>{item.priority === 'high' ? 'High priority' : item.priority === 'low' ? 'Low priority' : 'Medium priority'}</span>
              <span className={PLAN_STATUS[item.status].tone}>{PLAN_STATUS[item.status].label}</span>
            </div>
          </div>
          {item.expectedOutcome ? <p className="small">Expected: {item.expectedOutcome}</p> : null}
          {item.progressNote ? <p className="small">Progress: {item.progressNote}{item.outcomeEvidence ? ` (${EVIDENCE_QUALITY[item.outcomeEvidence].toLowerCase()})` : ''}</p> : null}
          <details>
            <summary className="btn btn-secondary btn-small">{item.status === 'proposed' ? 'Review and confirm' : 'Update'}</summary>
            <ActionForm action={updatePlanItem.bind(null, orgId, item.id)} className="stack" aria-label={`Update ${item.action}`}>
              <div style={{ marginTop: 12 }}><ItemFields item={item} dims={dims} interventions={interventions} providers={providers} /></div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor={`st-${item.id}`}>Status</label>
                  <select id={`st-${item.id}`} name="status" className="select" defaultValue={item.status === 'proposed' ? 'not_started' : item.status}>
                    {['not_started', 'in_progress', 'done', 'dropped'].map((s) => <option key={s} value={s}>{PLAN_STATUS[s].label}</option>)}
                  </select>
                </div>
                <div className="field"><label htmlFor={`pn-${item.id}`}>Progress note</label><input id={`pn-${item.id}`} name="progressNote" className="input" maxLength={2000} defaultValue={item.progressNote} /></div>
                <div className="field">
                  <label htmlFor={`oe-${item.id}`}>Evidence of the outcome</label>
                  <select id={`oe-${item.id}`} name="outcomeEvidence" className="select" defaultValue={item.outcomeEvidence ?? ''}><option value="">None yet</option>{Object.entries(EVIDENCE_QUALITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </div>
              </div>
              <div className="row"><SubmitButton className="btn btn-primary btn-small">Save</SubmitButton></div>
            </ActionForm>
            <ActionForm action={deletePlanItem.bind(null, orgId, item.id)} confirm="Remove this action from the plan?">
              <SubmitButton className="btn btn-link small" pendingText="…">Remove this action</SubmitButton>
            </ActionForm>
          </details>
        </article>
      ))}
      <ActionForm action={addPlanItem.bind(null, orgId, plan.id)} resetOnSuccess className="card stack" aria-label="Add an action">
        <h2 className="section-title">Add an action</h2>
        <ItemFields dims={dims} interventions={interventions} providers={providers} />
        <div><SubmitButton className="btn btn-secondary">Add action</SubmitButton></div>
      </ActionForm>
      <p className="muted small">Report outcomes as self-reported, documented, independently verified or estimated. Growth is not attributed to an action without evidence.</p>
    </>
  );
}
