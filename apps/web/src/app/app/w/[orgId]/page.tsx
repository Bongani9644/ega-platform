import Link from 'next/link';
import { ActivityList } from '@/components/activity-list';
import { VerificationCard } from '@/components/verification-card';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { ORG_TYPE_LABEL } from '@/lib/format';
import type { AuditEvent, DocumentItem, Grant, Passport } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Dashboard' };

export default async function Dashboard({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const base = `/app/w/${orgId}`;
  const name = w.org.tradingName ?? w.org.legalName;
  const canAudit = w.can('org.audit.read') || w.can('admin.audit.read');
  const events = canAudit ? await api<AuditEvent[]>('/v1/audit-events?limit=6', { orgId }) : [];
  const lastDecision = events.find((e) => e.action === 'verification.rejected' || e.action === 'verification.info_requested');
  const header = <PageHeader eyebrow={`${ORG_TYPE_LABEL[w.org.type]} workspace`} title={name} lead={`Signed in as ${w.me.user.fullName || w.me.user.email} · ${w.role.roleName}`} />;

  if (w.org.type === 'smme') {
    const [passport, docs, grants] = await Promise.all([
      api<Passport>('/v1/passport', { orgId }),
      api<{ documents: DocumentItem[] }>('/v1/documents', { orgId }),
      api<{ given: Grant[] }>('/v1/consent-grants', { orgId }),
    ]);
    const active = grants.given.filter((g) => g.status === 'active');
    return (
      <>
        {header}
        <div className="grid-3">
          <div className="card stack">
            <p className="muted small strong">Business Passport</p>
            <p style={{ fontSize: 34, fontWeight: 800 }}>{passport.completeness.percent}%</p>
            <div className="progress" aria-hidden="true"><span style={{ width: `${passport.completeness.percent}%` }} /></div>
            <Link href={`${base}/passport`}>{passport.completeness.percent === 100 ? 'Review your Passport' : 'Continue your Passport'} →</Link>
          </div>
          <div className="card stack">
            <p className="muted small strong">Documents</p>
            <p style={{ fontSize: 34, fontWeight: 800 }}>{docs.documents.length}</p>
            <p className="muted small">{docs.documents.filter((d) => d.verificationStatus === 'verified').length} verified by EGA</p>
            <Link href={`${base}/documents`}>Manage documents →</Link>
          </div>
          <div className="card stack">
            <p className="muted small strong">Organisations with access</p>
            <p style={{ fontSize: 34, fontWeight: 800 }}>{active.length}</p>
            <p className="muted small">{w.org.isDiscoverable ? 'Listed in supplier search' : 'Not listed in supplier search'}</p>
            <Link href={`${base}/sharing`}>Sharing and access →</Link>
          </div>
        </div>
        <div className="grid-2">
          <VerificationCard org={w.org} canSubmit={w.can('org.verification.submit')} reason={lastDecision?.metadata.reason as string | undefined} />
          <div className="card stack">
            <h2 className="section-title">Still to complete</h2>
            {passport.completeness.missing.length ? (
              <ul style={{ margin: 0, paddingLeft: 20 }} className="stack small">
                {passport.completeness.missing.slice(0, 8).map((m) => <li key={m}>{m}</li>)}
              </ul>
            ) : (
              <p className="muted">Everything required is in place.</p>
            )}
          </div>
        </div>
        {canAudit ? (
          <div className="card stack">
            <div className="between"><h2 className="section-title">Recent activity</h2><Link href={`${base}/activity`} className="small">Full activity log →</Link></div>
            <ActivityList events={events} />
          </div>
        ) : null}
      </>
    );
  }

  if (w.org.type === 'ega') {
    const [queue, orgs, outbox] = await Promise.all([
      w.can('admin.verification.decide') ? api<unknown[]>('/v1/admin/verification-cases', { orgId }) : Promise.resolve(null),
      w.can('admin.organisations.read') ? api<{ total: number }>('/v1/admin/organisations?limit=1', { orgId }) : Promise.resolve(null),
      w.can('admin.organisations.read') ? api<{ provider: string | null; queued: number; sent: number; failed: number }>('/v1/admin/email-outbox', { orgId }) : Promise.resolve(null),
    ]);
    return (
      <>
        {header}
        <div className="grid-3">
          {queue ? (
            <div className="card stack">
              <p className="muted small strong">Waiting for verification</p>
              <p style={{ fontSize: 34, fontWeight: 800 }}>{queue.length}</p>
              <Link href={`${base}/verification`}>Open the queue →</Link>
            </div>
          ) : null}
          {orgs ? (
            <div className="card stack">
              <p className="muted small strong">Organisations on the platform</p>
              <p style={{ fontSize: 34, fontWeight: 800 }}>{orgs.total}</p>
              <Link href={`${base}/organisations`}>See all →</Link>
            </div>
          ) : null}
          {outbox ? (
            <div className="card stack">
              <p className="muted small strong">Emails waiting to send</p>
              <p style={{ fontSize: 34, fontWeight: 800 }}>{outbox.queued}</p>
              <p className="muted small">
                {outbox.provider ? `Sending through ${outbox.provider}. ${outbox.sent} sent${outbox.failed ? `, ${outbox.failed} failed` : ''}.` : 'No email provider is connected yet. Emails are kept and will be sent once one is set up; everyone still sees their notifications in the platform.'}
              </p>
            </div>
          ) : null}
        </div>
        {canAudit ? (
          <div className="card stack">
            <div className="between"><h2 className="section-title">Recent platform activity</h2><Link href={`${base}/activity`} className="small">Full activity log →</Link></div>
            <ActivityList events={events} />
          </div>
        ) : null}
      </>
    );
  }

  const shared = w.can('passport.view_shared') ? await api<{ organisationId: string; name: string }[]>('/v1/passports/shared-with-us', { orgId }) : [];
  return (
    <>
      {header}
      <div className="grid-2">
        <VerificationCard org={w.org} canSubmit={w.can('org.verification.submit')} reason={lastDecision?.metadata.reason as string | undefined} />
        <div className="card stack">
          <p className="muted small strong">SMMEs sharing their Passport with you</p>
          <p style={{ fontSize: 34, fontWeight: 800 }}>{shared.length}</p>
          <Link href={`${base}/shared`}>See who →</Link>
        </div>
      </div>
      {canAudit ? (
        <div className="card stack">
          <div className="between"><h2 className="section-title">Recent activity</h2><Link href={`${base}/activity`} className="small">Full activity log →</Link></div>
          <ActivityList events={events} />
        </div>
      ) : null}
    </>
  );
}
