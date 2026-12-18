import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatValue, FUNDING_STAGE } from '@/lib/format';
import type { PipelineApplication, PipelineSummary } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { recordApproval, recordPayment } from '@/app/app/support-actions';

export const metadata = { title: 'Funding pipeline' };
export const dynamic = 'force-dynamic';

export default async function Pipeline({ params }: { params: Promise<{ orgId: string; oppId: string }> }) {
  const { orgId, oppId } = await params;
  const w = await workspace(orgId);
  let p: { opportunity: { id: string; title: string; status: string; closesAt: string }; summary: PipelineSummary; applications: PipelineApplication[] };
  try {
    p = await api(`/v1/funding/opportunities/${oppId}/pipeline`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && [400, 403, 404].includes(err.status)) notFound();
    throw err;
  }
  const s = p.summary;
  const m = (v: number | null) => (v === null ? '—' : formatValue('money', v));
  const today = new Date().toISOString().slice(0, 10);
  const stages = [
    { l: 'Referred', v: s.referred }, { l: 'Applied', v: s.applied }, { l: 'Under assessment', v: s.underAssessment },
    { l: 'Approved', v: s.approved, sub: `${m(s.approvedAmount)} approved` }, { l: 'Paid out', v: s.disbursed, sub: `${m(s.disbursedAmount)} paid out` }, { l: 'Declined', v: s.declined },
  ];
  return (
    <>
      <PageHeader
        eyebrow={<Link href={`/app/w/${orgId}/funding`}>Funding pipeline</Link>}
        title={p.opportunity.title}
        lead="Each stage is recorded separately. An approval is not a payment."
        actions={<><Link className="btn btn-secondary" href={`/app/w/${orgId}/opportunities/${oppId}`}>Applications and decisions</Link><a className="btn btn-secondary" href={`/files/${orgId}/funding/${oppId}`}>Export outcomes (CSV)</a></>}
      />
      <div className="kpis">{stages.map((x) => <div key={x.l} className="kpi"><div className="v">{x.v}</div><div className="l">{x.l}{x.sub ? <><br />{x.sub}</> : null}</div></div>)}</div>
      <section className="card stack" aria-labelledby="fp-list" style={{ padding: 0 }}>
        <h2 id="fp-list" className="section-title" style={{ padding: '20px 24px 0' }}>Applications and funding</h2>
        <div className="table-wrap"><table className="table">
          <thead><tr><th scope="col">Business</th><th scope="col">Requested</th><th scope="col">Approved</th><th scope="col">Paid out</th><th scope="col">Stage</th><th scope="col">Next step</th></tr></thead>
          <tbody>{p.applications.map((a) => (
            <tr key={a.applicationId}>
              <td><Link className="strong" href={`/app/w/${orgId}/opportunities/${oppId}/applications/${a.applicationId}`}>{a.business.name}</Link>{a.business.isDemo ? <span className="badge badge-yellow" style={{ marginLeft: 6 }}>Demo</span> : null}<div className="muted small">{a.referred ? 'Referred · ' : ''}applied {formatDate(a.submittedAt)}</div></td>
              <td>{m(a.requested)}</td>
              <td>{m(a.approved)}{a.decidedOn ? <div className="muted small">{formatDate(a.decidedOn)}</div> : null}</td>
              <td>{formatValue('money', a.paid)}{a.tranches ? <div className="muted small">{a.tranches} {a.tranches === 1 ? 'payment' : 'payments'}, last {formatDate(a.lastPaid)}</div> : null}</td>
              <td><span className={FUNDING_STAGE[a.stage].tone}>{a.stage === 'disbursed' && a.approved !== null && a.paid < a.approved ? 'Partly paid out' : FUNDING_STAGE[a.stage].label}</span></td>
              <td style={{ minWidth: 260 }}>
                {['approved_amount_missing', 'approved', 'disbursed'].includes(a.stage) && w.can('funding.record') ? (
                  <>
                    {a.stage === 'approved_amount_missing' ? (
                      <ActionForm action={recordApproval.bind(null, orgId, a.applicationId)} className="stack" aria-label={`Approval for ${a.business.name}`}>
                        <input name="approvedAmount" className="input" inputMode="decimal" placeholder="Approved amount (rand)" defaultValue={a.requested ?? ''} aria-label="Approved amount" required />
                        <input name="decidedOn" type="date" className="input" defaultValue={today} aria-label="Approved on" required />
                        <input name="conditions" className="input" placeholder="Conditions (optional)" aria-label="Conditions" maxLength={2000} />
                        <SubmitButton className="btn btn-primary btn-small">Record approval</SubmitButton>
                      </ActionForm>
                    ) : a.approved !== null && a.paid < a.approved ? (
                      <details>
                        <summary className="btn btn-secondary btn-small">Record payment</summary>
                        <ActionForm action={recordPayment.bind(null, orgId, a.applicationId)} className="stack" aria-label={`Payment to ${a.business.name}`}>
                          <input name="amount" className="input" inputMode="decimal" placeholder={`Up to ${formatValue('money', a.approved - a.paid)}`} aria-label="Amount paid" required />
                          <input name="paidOn" type="date" className="input" defaultValue={today} aria-label="Paid on" required />
                          <input name="reference" className="input" placeholder="Reference (optional)" aria-label="Reference" maxLength={120} />
                          <SubmitButton className="btn btn-primary btn-small">Save payment</SubmitButton>
                        </ActionForm>
                      </details>
                    ) : <span className="muted small">Fully paid out</span>}
                  </>
                ) : a.stage === 'applied' || a.stage === 'under_assessment' ? <span className="muted small">Decide on the application first</span> : null}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
        {!p.applications.length ? <p className="muted" style={{ padding: '0 24px 20px' }}>No applications yet.</p> : null}
      </section>
      <p className="muted small">Funding decisions are yours alone. EGA does not guarantee funding outcomes. Mark an application successful on its page, then record the approved amount here; record each payment when it is actually made.</p>
    </>
  );
}
