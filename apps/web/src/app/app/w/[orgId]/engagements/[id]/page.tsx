import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader, TierBadge } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { ENGAGEMENT_STATUS, formatDate, PLAN_STATUS, SESSION_TYPE } from '@/lib/format';
import type { EngagementDetail, Opportunity, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import {
  addReport, addSession, answerReferral, closeEngagement, deleteSession, respondEngagement, respondToReview, reviewEngagement, suggestFunding,
} from '@/app/app/support-actions';

export const metadata = { title: 'Engagement' };
export const dynamic = 'force-dynamic';

export default async function EngagementPage({ params }: { params: Promise<{ orgId: string; id: string }> }) {
  const { orgId, id } = await params;
  const w = await workspace(orgId);
  let e: EngagementDetail;
  try {
    e = await api<EngagementDetail>(`/v1/engagements/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const base = `/app/w/${orgId}`;
  const interventions = await api<{ key: string; name: string; isActive: boolean }[]>('/v1/edif/interventions', { orgId });
  const iname = (k: string) => interventions.find((i) => i.key === k)?.name ?? k;
  const counterpart = e.yourSide === 'partner' ? e.businessName : e.yourSide === 'business' ? e.partnerName : `${e.businessName} and ${e.partnerName}`;
  const fundingOpps = e.can.record && w.can('funding.refer') ? await api<Opportunity[]>('/v1/opportunities?kind=funding', { orgId }).catch(() => []) : [];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader
        eyebrow={<Link href={`${base}/engagements`}>{w.org.type === 'partner' ? 'Businesses and referrals' : w.org.type === 'smme' ? 'Support' : 'Engagements'}</Link>}
        title={counterpart}
        lead={`${e.origin === 'ega_referral' ? `Referred by ${e.referredBy ?? 'EGA'}` : 'Requested by the business'} on ${formatDate(e.createdAt)}${e.acceptedAt ? ` · accepted ${formatDate(e.acceptedAt)}` : ''}${e.closedAt ? ` · ended ${formatDate(e.closedAt)}` : ''}`}
        actions={<>
          <span className={ENGAGEMENT_STATUS[e.status].tone}>{ENGAGEMENT_STATUS[e.status].label}</span>
          {e.can.viewPassport ? <Link href={`${base}/shared/${e.businessId}`} className="btn btn-secondary">Business Passport</Link> : null}
        </>}
      />
      {e.businessIsDemo ? <div role="note" className="alert alert-warn">Demonstration business. Its information is fictional.</div> : null}

      <section className="card stack" aria-labelledby="eg-req" style={{ gap: 8 }}>
        <h2 id="eg-req" className="section-title">{e.origin === 'ega_referral' ? 'EGA\'s reason for the referral' : 'What the business asked for'}</h2>
        <p style={{ whiteSpace: 'pre-wrap' }}>{e.message}</p>
        {e.services.length ? <p className="small"><span className="strong">Support: </span>{e.services.map(iname).join(', ')}</p> : null}
        <p className="small row" style={{ gap: 6 }}>
          <span className="strong">Shared with the partner while active:</span>{e.shareTiers.map((t) => <TierBadge key={t} tier={t as Tier} />)}
        </p>
        {e.response ? <p className="small"><span className="strong">Partner&apos;s answer: </span>{e.response}</p> : null}
        {e.closedReason ? <p className="small"><span className="strong">Why it ended: </span>{e.closedReason}</p> : null}
      </section>

      {e.can.acceptReferral ? (
        <ActionForm action={answerReferral.bind(null, orgId, e.id)} className="card stack" aria-label="Answer the referral">
          <h2 className="section-title">Would you like {e.partnerName}&apos;s support?</h2>
          <p className="muted small">If you accept, we send your request to {e.partnerName}. They see your information only if they accept, and only while the engagement is active.</p>
          <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="confidential" /> Also share my confidential information (financials and ownership)</label>
          <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="consent" /> I agree to share my Business Passport with {e.partnerName} for this engagement.</label>
          <div className="row"><SubmitButton name="decision" value="accept">Accept and send</SubmitButton><SubmitButton name="decision" value="decline" className="btn btn-secondary">No, thank you</SubmitButton></div>
        </ActionForm>
      ) : null}

      {e.can.respond ? (
        <ActionForm action={respondEngagement.bind(null, orgId, e.id)} className="card stack" aria-label="Answer the request">
          <h2 className="section-title">Will you take this on?</h2>
          <p className="muted small">Accepting opens the business&apos;s shared information to you for this engagement only.</p>
          <div className="field"><label htmlFor="eg-resp">Note to the business <span className="muted">(optional)</span></label><textarea id="eg-resp" name="response" className="textarea" style={{ minHeight: 70 }} maxLength={2000} /></div>
          <div className="row"><SubmitButton name="decision" value="accept">Accept engagement</SubmitButton><SubmitButton name="decision" value="decline" className="btn btn-secondary">Decline</SubmitButton></div>
        </ActionForm>
      ) : null}

      {e.planActions.length ? (
        <section className="card stack" aria-labelledby="eg-plan">
          <h2 id="eg-plan" className="section-title">Development plan actions with {e.partnerName}</h2>
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
            {e.planActions.map((p) => (
              <li key={p.id} className="between" style={{ alignItems: 'center' }}>
                <span><span className="strong">{p.action}</span><span className="muted small"> · {p.gap}{p.targetDate ? ` · by ${formatDate(p.targetDate)}` : ''}</span></span>
                <span className={PLAN_STATUS[p.status].tone}>{PLAN_STATUS[p.status].label}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">Only actions where the business named this partner are shown.</p>
        </section>
      ) : null}

      {e.status !== 'proposed' && e.status !== 'requested' ? (
        <section className="card stack" aria-labelledby="eg-sess">
          <h2 id="eg-sess" className="section-title">Sessions and interventions</h2>
          {e.sessions.length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col">Hours</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>{e.sessions.map((s) => (
                <tr key={s.id}>
                  <td className="small">{formatDate(s.deliveredOn)}</td>
                  <td><span className="strong">{SESSION_TYPE[s.sessionType]}: {s.interventionName}</span><div className="small">{s.description}</div>{s.planItemId ? <div className="muted small">For plan action: {e.planActions.find((p) => p.id === s.planItemId)?.action ?? 'a plan action'}</div> : null}</td>
                  <td>{s.hours}</td>
                  <td>{e.can.record ? <ActionForm action={deleteSession.bind(null, orgId, s.id)} confirm="Remove this session?"><SubmitButton className="btn btn-link small" pendingText="…">Remove</SubmitButton></ActionForm> : null}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="muted">No sessions recorded yet.</p>}
          {e.can.record ? (
            <ActionForm action={addSession.bind(null, orgId, e.id)} className="stack" aria-label="Record a session" resetOnSuccess>
              <h3 className="strong">Record a session</h3>
              <div className="form-grid">
                <div className="field"><label htmlFor="s-type">Type</label><select id="s-type" name="sessionType" className="select">{Object.entries(SESSION_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                <div className="field"><label htmlFor="s-iv">Support</label><select id="s-iv" name="interventionKey" className="select" defaultValue={e.services[0]}>{interventions.filter((i) => i.isActive).map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</select></div>
                <div className="field"><label htmlFor="s-date">Date</label><input id="s-date" name="deliveredOn" type="date" className="input" required defaultValue={today} /></div>
                <div className="field"><label htmlFor="s-hours">Hours</label><input id="s-hours" name="hours" type="number" min={0} max={1000} step={0.25} className="input" defaultValue={1} /></div>
                {e.planActions.length ? <div className="field"><label htmlFor="s-plan">Plan action <span className="muted">(optional)</span></label><select id="s-plan" name="planItemId" className="select"><option value="">None</option>{e.planActions.map((p) => <option key={p.id} value={p.id}>{p.action}</option>)}</select></div> : null}
              </div>
              <div className="field"><label htmlFor="s-desc">What was done and agreed</label><textarea id="s-desc" name="description" className="textarea" style={{ minHeight: 80 }} required minLength={3} maxLength={3000} /></div>
              <div><SubmitButton className="btn btn-secondary">Save session</SubmitButton></div>
            </ActionForm>
          ) : null}
        </section>
      ) : null}

      {e.reports.length || e.can.record ? (
        <section className="card stack" aria-labelledby="eg-rep">
          <h2 id="eg-rep" className="section-title">Progress reports</h2>
          {e.reports.map((r) => (
            <article key={r.id} className="stack" style={{ gap: 4, borderTop: '1px solid var(--grey-200)', paddingTop: 10 }}>
              <p className="strong">{r.periodLabel} <span className="muted small">· {formatDate(r.createdAt)}{r.writtenBy ? ` · ${r.writtenBy}` : ''}</span></p>
              <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{r.progress}</p>
              {r.nextSteps ? <p className="small"><span className="strong">Next steps: </span>{r.nextSteps}</p> : null}
              {r.concerns ? <p className="small"><span className="strong">Concerns: </span>{r.concerns}</p> : null}
            </article>
          ))}
          {!e.reports.length ? <p className="muted">No reports yet.</p> : null}
          {e.can.record ? (
            <ActionForm action={addReport.bind(null, orgId, e.id)} className="stack" aria-label="Write a progress report" resetOnSuccess>
              <h3 className="strong">Write a progress report</h3>
              <div className="field" style={{ maxWidth: 300 }}><label htmlFor="r-p">Period</label><input id="r-p" name="periodLabel" className="input" required minLength={2} maxLength={60} placeholder="For example: January 2027" /></div>
              <div className="field"><label htmlFor="r-g">Progress</label><textarea id="r-g" name="progress" className="textarea" required minLength={10} maxLength={4000} /></div>
              <div className="form-grid">
                <div className="field"><label htmlFor="r-n">Next steps</label><textarea id="r-n" name="nextSteps" className="textarea" style={{ minHeight: 70 }} maxLength={2000} /></div>
                <div className="field"><label htmlFor="r-c">Concerns</label><textarea id="r-c" name="concerns" className="textarea" style={{ minHeight: 70 }} maxLength={2000} /></div>
              </div>
              <div><SubmitButton className="btn btn-secondary">Share with the business</SubmitButton></div>
            </ActionForm>
          ) : null}
        </section>
      ) : null}

      {fundingOpps.length ? (
        <ActionForm action={suggestFunding.bind(null, orgId, e.businessId)} className="card stack" aria-label="Suggest funding" resetOnSuccess>
          <h2 className="section-title">Suggest a funding opportunity</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="f-o">Opportunity</label><select id="f-o" name="opportunityId" className="select">{fundingOpps.map((o) => <option key={o.id} value={o.id}>{o.title} ({o.provider.name})</option>)}</select></div>
            <div className="field"><label htmlFor="f-n">Note</label><input id="f-n" name="note" className="input" maxLength={1000} /></div>
          </div>
          <p className="muted small">A suggestion only. The business decides whether to apply, and the funder decides on every application.</p>
          <div><SubmitButton className="btn btn-secondary">Send suggestion</SubmitButton></div>
        </ActionForm>
      ) : null}

      {e.review ? (
        <section className="card stack" aria-labelledby="eg-rev" style={{ gap: 6 }}>
          <h2 id="eg-rev" className="section-title">Review by the business</h2>
          <p className="strong">{'★'.repeat(e.review.rating)}{'☆'.repeat(5 - e.review.rating)} <span className="muted small">{e.review.rating} of 5</span></p>
          {e.review.comment ? <p className="small">&ldquo;{e.review.comment}&rdquo;</p> : null}
          {e.review.partnerResponse ? <p className="small"><span className="strong">{e.partnerName}&apos;s response: </span>{e.review.partnerResponse}</p> : null}
          {e.can.respondToReview ? (
            <ActionForm action={respondToReview.bind(null, orgId, e.id)} className="row" aria-label="Respond to the review">
              <input name="response" className="input" required minLength={3} maxLength={2000} placeholder="Your response (once)" aria-label="Response" style={{ maxWidth: 480 }} />
              <SubmitButton className="btn btn-secondary btn-small">Respond</SubmitButton>
            </ActionForm>
          ) : null}
        </section>
      ) : e.can.review ? (
        <ActionForm action={reviewEngagement.bind(null, orgId, e.id)} className="card stack" aria-label="Review the support">
          <h2 className="section-title">How was {e.partnerName}&apos;s support?</h2>
          <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="sr-only">Rating</legend>
            {[1, 2, 3, 4, 5].map((n) => <label key={n} className="small" style={{ display: 'flex', gap: 4 }}><input type="radio" name="rating" value={n} required /> {n}</label>)}
            <span className="muted small">1 poor · 5 excellent</span>
          </fieldset>
          <div className="field"><label htmlFor="rv-c">Comment <span className="muted">(optional)</span></label><textarea id="rv-c" name="comment" className="textarea" style={{ minHeight: 70 }} maxLength={2000} /></div>
          <p className="muted small">Your review is shown with your business name to EGA and the partner. Averages are shown in the directory once a partner has three reviews.</p>
          <div><SubmitButton className="btn btn-secondary">Submit review</SubmitButton></div>
        </ActionForm>
      ) : null}

      {e.can.close || e.can.withdraw ? (
        <details className="card">
          <summary className="strong" style={{ cursor: 'pointer' }}>{e.can.close ? 'End this engagement' : e.yourSide === 'ega' ? 'Withdraw the referral' : 'Withdraw the request'}</summary>
          <ActionForm action={closeEngagement.bind(null, orgId, e.id)} className="stack" aria-label="End the engagement">
            {e.can.close ? (
              <div className="row" style={{ marginTop: 12 }}>
                <label className="small" style={{ display: 'flex', gap: 6 }}><input type="radio" name="outcome" value="completed" defaultChecked /> The support is completed</label>
                <label className="small" style={{ display: 'flex', gap: 6 }}><input type="radio" name="outcome" value="cancelled" /> End it early</label>
              </div>
            ) : <input type="hidden" name="outcome" value="cancelled" />}
            <div className="field"><label htmlFor="cl-r">Reason</label><input id="cl-r" name="reason" className="input" required minLength={5} maxLength={2000} /></div>
            <p className="muted small">Sharing with the partner for this engagement ends straight away.</p>
            <div><SubmitButton className="btn btn-secondary">Save</SubmitButton></div>
          </ActionForm>
        </details>
      ) : null}
    </>
  );
}
