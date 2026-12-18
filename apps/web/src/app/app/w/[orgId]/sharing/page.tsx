import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader, TierBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, ORG_TYPE_LABEL, REQUEST_STATUS, TIER_HELP, TIER_LABEL } from '@/lib/format';
import type { AccessRequest, Grant, OrgType, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { grantAccess, setDiscoverable, withdrawGrant } from '@/app/app/actions';
import { decideRequest, setEdifInSearch } from '@/app/app/supplier-actions';
import { setResearchConsent } from '@/app/app/content-actions';

export const metadata = { title: 'Sharing and access' };

type GivenGrant = Grant & { recipientName: string | null };
interface Access { occurredAt: string; firstAt: string; views: number; viewerName: string | null; tier: Tier; resource: string; purpose: string | null }

export default async function Sharing({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ q?: string }> }) {
  const { orgId } = await params;
  const { q = '' } = await searchParams;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="Sharing settings are for SMME workspaces" />;
  const canShare = w.can('consent.grants.manage');
  const [grants, log, directory, requests] = await Promise.all([
    api<{ given: GivenGrant[] }>('/v1/consent-grants', { orgId }),
    canShare ? api<Access[]>('/v1/consent-grants/access-log', { orgId }) : Promise.resolve([]),
    canShare ? api<{ id: string; name: string; type: OrgType; is_demo: boolean }[]>(`/v1/directory/organisations?q=${encodeURIComponent(q.slice(0, 100))}`, { orgId }) : Promise.resolve([]),
    api<AccessRequest[]>('/v1/access-requests?box=received', { orgId }),
  ]);
  const open = requests.filter((r) => r.status === 'requested');
  const answered = requests.filter((r) => r.status !== 'requested').slice(0, 10);
  const active = grants.given.filter((g) => g.status === 'active');
  const past = grants.given.filter((g) => g.status !== 'active');

  return (
    <>
      <PageHeader title="Sharing and access" lead="You decide who sees what in your Business Passport. You can withdraw access at any time, and every view of your shared or confidential information is logged here." />

      <div className="card stack">
        <div className="between" style={{ alignItems: 'center' }}>
          <div style={{ maxWidth: 680 }}>
            <h2 className="section-title">Show my business in supplier search</h2>
            <p className="muted small">Verified corporates, partners and funders can find you and see the Public and Platform members parts of your Passport. Nothing more is shown without your agreement.</p>
          </div>
          {canShare || w.can('org.profile.update') ? (
            <ActionForm action={setDiscoverable.bind(null, orgId)} className="row">
              <input type="hidden" name="discoverable" value={w.org.isDiscoverable ? 'off' : 'on'} />
              <span className={w.org.isDiscoverable ? 'badge badge-green' : 'badge'}>{w.org.isDiscoverable ? 'Listed' : 'Not listed'}</span>
              <SubmitButton className="btn btn-secondary btn-small">{w.org.isDiscoverable ? 'Stop listing my business' : 'List my business'}</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </div>

      {w.org.isDiscoverable ? (
        <div className="card between" style={{ alignItems: 'center' }}>
          <div style={{ maxWidth: 680 }}>
            <h2 className="section-title">Show my EDIF maturity band in supplier search</h2>
            <p className="muted small">Searchers see only the band name of your latest completed assessment (for example &ldquo;Established&rdquo;) and whether it was independent, never your scores or answers.</p>
          </div>
          {w.can('org.profile.update') ? (
            <ActionForm action={setEdifInSearch.bind(null, orgId)} className="row">
              <input type="hidden" name="show" value={w.org.showEdifInSearch ? 'off' : 'on'} />
              <span className={w.org.showEdifInSearch ? 'badge badge-green' : 'badge'}>{w.org.showEdifInSearch ? 'Shown' : 'Not shown'}</span>
              <SubmitButton className="btn btn-secondary btn-small">{w.org.showEdifInSearch ? 'Stop showing it' : 'Show it'}</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      ) : null}

      <div className="card between" style={{ alignItems: 'center' }}>
        <div style={{ maxWidth: 680 }}>
          <h2 className="section-title">Help EGA&apos;s research</h2>
          <p className="muted small">Allow EGA to include your Passport and assessment information in its research, anonymised and combined with at least nine other businesses. Your business is never named. You can change this at any time; it then applies to new research.</p>
        </div>
        {w.can('consent.grants.manage') ? (
          <ActionForm action={setResearchConsent.bind(null, orgId)} className="row">
            <input type="hidden" name="consent" value={w.org.researchConsentAt ? 'off' : 'on'} />
            <span className={w.org.researchConsentAt ? 'badge badge-green' : 'badge'}>{w.org.researchConsentAt ? `Agreed ${formatDate(w.org.researchConsentAt)}` : 'Not agreed'}</span>
            <SubmitButton className="btn btn-secondary btn-small">{w.org.researchConsentAt ? 'Withdraw agreement' : 'I agree'}</SubmitButton>
          </ActionForm>
        ) : null}
      </div>

      <section className="card stack" aria-labelledby="req-title">
        <h2 id="req-title" className="section-title">Requests to see more{open.length ? ` (${open.length} waiting)` : ''}</h2>
        {open.length ? open.map((r) => (
          <article key={r.id} className="stack" style={{ gap: 8, borderTop: '1px solid var(--grey-200)', paddingTop: 12 }} aria-label={`Request from ${r.requesterName}`}>
            <div className="between" style={{ alignItems: 'flex-start' }}>
              <div>
                <p className="strong">{r.requesterName ?? 'An organisation'}</p>
                <p className="small">&ldquo;{r.purpose}&rdquo;</p>
                <p className="muted small">Asked {formatDate(r.createdAt)} for {r.durationDays} days</p>
              </div>
              <div className="row" style={{ gap: 6 }}>{r.tiers.map((t) => <TierBadge key={t} tier={t} />)}</div>
            </div>
            {canShare ? (
              <ActionForm action={decideRequest.bind(null, orgId, r.id)} className="stack" aria-label={`Answer ${r.requesterName}`}>
                <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className="sr-only">What to share</legend>
                  {r.tiers.map((t) => (
                    <label key={t} className="small" style={{ display: 'flex', gap: 6 }}><input type="checkbox" name="tiers" value={t} defaultChecked={t === 'shared'} /> {t === 'shared' ? 'Share my "Shared on request" information' : 'Share my confidential information'}</label>
                  ))}
                  <label className="small row" style={{ gap: 6 }}>for
                    <select name="durationDays" className="select" style={{ width: 'auto' }} defaultValue={String(Math.min(30, r.durationDays))} aria-label="For how long">
                      {[7, 30, 90, 180, 365].filter((d) => d <= r.durationDays).map((d) => <option key={d} value={d}>{d} days</option>)}
                    </select>
                  </label>
                </fieldset>
                <input name="note" className="input" maxLength={1000} placeholder="Note to the organisation (optional)" aria-label="Note to the organisation" />
                <div className="row">
                  <SubmitButton name="decision" value="approved" pendingText="Saving…">Approve</SubmitButton>
                  <SubmitButton name="decision" value="declined" className="btn btn-secondary" pendingText="Saving…">Decline</SubmitButton>
                </div>
              </ActionForm>
            ) : <p className="muted small">An owner of your business can approve or decline.</p>}
          </article>
        )) : <p className="muted">No one is waiting for an answer. Organisations that find you in supplier search can ask to see more; nothing is shared unless you approve.</p>}
        {answered.length ? (
          <details>
            <summary className="small strong" style={{ cursor: 'pointer' }}>Earlier requests</summary>
            <ul className="stack small" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', gap: 6 }}>
              {answered.map((r) => <li key={r.id}>{r.requesterName} · {formatDate(r.createdAt)} · <span className={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</span></li>)}
            </ul>
          </details>
        ) : null}
      </section>

      <div className="card stack">
        <h2 className="section-title">Who can see more</h2>
        {active.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Organisation</th><th scope="col">Can see</th><th scope="col">Why</th><th scope="col">Until</th>{canShare ? <th scope="col"><span className="sr-only">Actions</span></th> : null}</tr></thead>
              <tbody>
                {active.map((g) => (
                  <tr key={g.id}>
                    <td className="strong">{g.recipientName ?? 'Organisation'}</td>
                    <td><div className="row" style={{ gap: 6 }}>{g.tiers.map((t) => <TierBadge key={t} tier={t} />)}</div></td>
                    <td>{g.purpose}</td>
                    <td className="muted">{g.expiresAt ? formatDate(g.expiresAt) : 'Until you withdraw it'}</td>
                    {canShare ? (
                      <td>
                        <ActionForm action={withdrawGrant.bind(null, orgId, g.id)} confirm={`Withdraw ${g.recipientName ?? 'this organisation'}'s access now?`}>
                          <SubmitButton className="btn btn-danger btn-small" pendingText="Withdrawing…">Withdraw</SubmitButton>
                        </ActionForm>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No organisation has access beyond what supplier search shows. When you apply to a programme or for funding, you will be asked to share.</p>
        )}
        {past.length ? <p className="small muted">{past.length} earlier {past.length === 1 ? 'grant has' : 'grants have'} been withdrawn or expired.</p> : null}
      </div>

      {canShare ? (
        <div className="card stack-lg">
          <div>
            <h2 className="section-title">Share with an organisation</h2>
            <p className="muted small">Only organisations verified by EGA are listed.</p>
          </div>
          <form className="row" role="search" aria-label="Find an organisation">
            <label htmlFor="q" className="sr-only">Organisation name</label>
            <input id="q" name="q" className="input" style={{ maxWidth: 360 }} placeholder="Search by name" defaultValue={q} />
            <button className="btn btn-secondary" type="submit">Search</button>
          </form>
          {directory.length ? (
            <ActionForm action={grantAccess.bind(null, orgId)} className="stack" resetOnSuccess aria-label="Grant access">
              <div className="field">
                <label htmlFor="recipient">Organisation</label>
                <select id="recipient" name="recipient" className="select" required>
                  {directory.map((o) => <option key={o.id} value={o.id}>{o.name} ({ORG_TYPE_LABEL[o.type]}){o.is_demo ? ' · demonstration' : ''}</option>)}
                </select>
              </div>
              <fieldset className="stack" style={{ border: 0, margin: 0, padding: 0, gap: 10 }}>
                <legend className="label" style={{ marginBottom: 8 }}>What they may see, beyond your public profile</legend>
                {(['platform', 'shared', 'confidential'] as Tier[]).map((t) => (
                  <label key={t} className="choice" style={{ padding: 12 }}>
                    <input type="checkbox" name="tiers" value={t} defaultChecked={t !== 'confidential'} />
                    <span><span className="strong">{TIER_LABEL[t]}</span><span className="muted small" style={{ display: 'block' }}>{TIER_HELP[t]}</span></span>
                  </label>
                ))}
              </fieldset>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="purpose">Why are you sharing?</label>
                  <input id="purpose" name="purpose" className="input" required minLength={5} maxLength={300} placeholder="For example: supplier registration" />
                </div>
                <div className="field">
                  <label htmlFor="expiresOn">Access ends <span className="muted">(optional)</span></label>
                  <input id="expiresOn" name="expiresOn" type="date" className="input" />
                </div>
              </div>
              <div><SubmitButton pendingText="Granting…">Grant access</SubmitButton></div>
            </ActionForm>
          ) : (
            <p className="muted small">{q ? 'No verified organisation matches that name.' : 'No verified organisations yet.'}</p>
          )}
        </div>
      ) : null}

      {canShare ? (
        <div className="card stack">
          <h2 className="section-title">Access log</h2>
          {log.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Last time</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Level</th></tr></thead>
                <tbody>
                  {log.map((l, i) => (
                    <tr key={i}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(l.occurredAt)}</td>
                      <td className="strong">{l.viewerName ?? 'Organisation'}</td>
                      <td>{l.resource === 'passport' ? 'Viewed your Business Passport' : 'Downloaded a document'}{l.views > 1 ? <span className="muted small"> · {l.views} times that day, first at {new Date(l.firstAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Johannesburg' })}</span> : null}</td>
                      <td><TierBadge tier={l.tier} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No one has viewed your shared or confidential information yet.</p>
          )}
        </div>
      ) : (
        <p className="small muted">Only owners can grant or withdraw access and see the access log.</p>
      )}
    </>
  );
}
