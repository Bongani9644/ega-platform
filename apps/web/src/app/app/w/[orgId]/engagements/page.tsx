import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { ENGAGEMENT_STATUS, formatDate } from '@/lib/format';
import type { DirectoryEntry, Engagement } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { referBusiness } from '@/app/app/support-actions';

export const metadata = { title: 'Engagements' };
export const dynamic = 'force-dynamic';

interface Assigned { route: 'engagement' | 'programme'; routeId: string; businessId: string; businessName: string; programmeTitle: string | null; programmeId: string | null; sessions: number; lastSession: string | null }

export default async function Engagements({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const base = `/app/w/${orgId}`;
  const list = await api<Engagement[]>('/v1/engagements', { orgId });
  const open = list.filter((e) => e.status === 'proposed' || e.status === 'requested');
  const active = list.filter((e) => e.status === 'active');
  const closed = list.filter((e) => !['proposed', 'requested', 'active'].includes(e.status));
  const assigned = w.org.type === 'partner' ? await api<Assigned[]>('/v1/partner/businesses', { orgId }) : [];
  const canRefer = w.org.type === 'ega' && w.can('engagements.refer');
  const suggestions = w.org.type === 'smme'
    ? await api<{ id: string; opportunityId: string; title: string; closesAt: string; status: string; referredBy: string | null; note: string; createdAt: string }[]>('/v1/funding/referrals', { orgId }).catch(() => [])
    : [];
  const [partners, smmes] = canRefer
    ? await Promise.all([
        api<DirectoryEntry[]>('/v1/support-directory?kind=partner', { orgId }),
        api<{ items: { id: string; legalName: string; tradingName: string | null; type: string; isDemo: boolean }[] }>('/v1/admin/organisations?type=smme&limit=200', { orgId }).then((r) => r.items).catch(() => []),
      ])
    : [[], []];
  const title = w.org.type === 'partner' ? 'Businesses and referrals' : w.org.type === 'smme' ? 'Support' : 'Engagements';
  const lead = w.org.type === 'partner'
    ? 'Requests for your support, and every business you work with, from programmes and direct engagements. You see a business\'s information only for engagements it agreed to.'
    : w.org.type === 'smme' ? 'Your requests to development partners, referrals from EGA and the support you receive.' : 'Support engagements between businesses and development partners.';

  const row = (e: Engagement) => (
    <tr key={e.id}>
      <td><Link href={`${base}/engagements/${e.id}`} className="strong">{w.org.type === 'partner' ? e.businessName : w.org.type === 'smme' ? e.partnerName : `${e.businessName} · ${e.partnerName}`}</Link>{e.businessIsDemo ? <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Demo</span> : null}<div className="muted small">{e.origin === 'ega_referral' ? `Referred by ${e.referredBy ?? 'EGA'}` : 'Requested by the business'} · {formatDate(e.createdAt)}</div></td>
      <td><span className={ENGAGEMENT_STATUS[e.status].tone}>{ENGAGEMENT_STATUS[e.status].label}</span></td>
      <td className="small">{e.sessions} sessions · {e.hours} h{e.lastSession ? ` · last ${formatDate(e.lastSession)}` : ''}</td>
    </tr>
  );
  const table = (rows: Engagement[]) => (
    <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="table">
      <thead><tr><th scope="col">{w.org.type === 'partner' ? 'Business' : w.org.type === 'smme' ? 'Partner' : 'Business · partner'}</th><th scope="col">Status</th><th scope="col">Support</th></tr></thead>
      <tbody>{rows.map(row)}</tbody>
    </table></div></div>
  );

  return (
    <>
      <PageHeader title={title} lead={lead} actions={w.org.type === 'smme' ? <Link href={`${base}/support`} className="btn btn-primary">Find a partner</Link> : null} />
      {open.length ? <section className="stack" aria-labelledby="eg-open"><h2 id="eg-open" className="section-title">Waiting for an answer</h2>{table(open)}</section> : null}
      {w.org.type === 'partner' ? (
        <section className="stack" aria-labelledby="eg-assigned">
          <h2 id="eg-assigned" className="section-title">Businesses you support</h2>
          {assigned.length ? (
            <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="table">
              <thead><tr><th scope="col">Business</th><th scope="col">Through</th><th scope="col">Sessions</th><th scope="col">Last session</th></tr></thead>
              <tbody>{assigned.map((a) => (
                <tr key={`${a.route}-${a.routeId}`}>
                  <td><Link className="strong" href={a.route === 'engagement' ? `${base}/engagements/${a.routeId}` : `${base}/programmes/${a.programmeId}/participants/${a.routeId}`}>{a.businessName}</Link></td>
                  <td className="small">{a.route === 'engagement' ? 'Direct engagement' : a.programmeTitle}</td>
                  <td>{a.sessions}</td>
                  <td className="small">{a.lastSession ? formatDate(a.lastSession) : 'No session yet'}</td>
                </tr>
              ))}</tbody>
            </table></div></div>
          ) : <EmptyState title="No businesses yet">Businesses appear here when you accept a request or a programme assigns them to you.</EmptyState>}
        </section>
      ) : active.length ? <section className="stack" aria-labelledby="eg-active"><h2 id="eg-active" className="section-title">Active</h2>{table(active)}</section> : null}
      {suggestions.length ? (
        <section className="card stack" aria-labelledby="eg-fund" style={{ gap: 8 }}>
          <h2 id="eg-fund" className="section-title">Funding suggested to you</h2>
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
            {suggestions.map((f) => (
              <li key={f.id}>
                {f.status === 'published' ? <Link className="strong" href={`${base}/opportunities/${f.opportunityId}`}>{f.title}</Link> : <span className="strong">{f.title}</span>}
                <span className="muted small"> · suggested by {f.referredBy ?? 'EGA'} on {formatDate(f.createdAt)}{f.status === 'published' ? ` · closes ${formatDate(f.closesAt)}` : ' · closed'}</span>
                {f.note ? <div className="small">&ldquo;{f.note}&rdquo;</div> : null}
              </li>
            ))}
          </ul>
          <p className="muted small">Suggestions are not approvals. Each funder decides on its own applications.</p>
        </section>
      ) : null}
      {closed.length ? <details><summary className="strong" style={{ cursor: 'pointer' }}>Earlier engagements ({closed.length})</summary><div style={{ marginTop: 12 }}>{table(closed)}</div></details> : null}
      {!list.length && w.org.type !== 'partner' ? <EmptyState title="Nothing here yet" action={w.org.type === 'smme' ? { href: `${base}/support`, label: 'Find a partner' } : undefined}>{w.org.type === 'smme' ? 'Ask a development partner for support, for example with your development plan.' : 'Referrals and engagements appear here.'}</EmptyState> : null}
      {canRefer ? (
        <ActionForm action={referBusiness.bind(null, orgId)} className="card stack" aria-label="Refer a business" resetOnSuccess>
          <h2 className="section-title">Refer a business to a partner</h2>
          <p className="muted small">The business decides. Nothing is shared, and the partner is not told, unless the business accepts.</p>
          <div className="form-grid">
            <div className="field"><label htmlFor="rf-s">Business</label><select id="rf-s" name="smmeId" className="select">{smmes.filter((s) => s.type === 'smme').map((s) => <option key={s.id} value={s.id}>{s.tradingName ?? s.legalName}</option>)}</select></div>
            <div className="field"><label htmlFor="rf-p">Partner</label><select id="rf-p" name="partnerId" className="select">{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="rf-m">Why this partner</label><textarea id="rf-m" name="message" className="textarea" required minLength={10} maxLength={2000} /></div>
          <div><SubmitButton>Send referral</SubmitButton></div>
        </ActionForm>
      ) : null}
    </>
  );
}
