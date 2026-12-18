import Link from 'next/link';
import { SignOutButton, PlainShell } from '@/components/plain-shell';
import { SideNav } from '@/components/side-nav';
import { DemoBanner, Logo } from '@/components/ui';
import { ORG_TYPE_LABEL } from '@/lib/format';
import type { OrgType } from '@/lib/types';
import { getWorkspace } from '@/lib/workspace';
import { api } from '@/lib/api';

function navFor(type: OrgType, base: string) {
  const common = [
    { href: `${base}/team`, label: 'Team' },
    { href: `${base}/organisation`, label: 'Organisation' },
    { href: `${base}/activity`, label: 'Activity log' },
    { href: `${base}/privacy`, label: 'Privacy and data' },
  ];
  if (type === 'smme')
    return [
      { href: base, label: 'Dashboard', exact: true },
      { href: `${base}/passport`, label: 'Business Passport' },
      { href: `${base}/assessment`, label: 'Assessment' },
      { href: `${base}/plan`, label: 'Development plan' },
      { href: `${base}/documents`, label: 'Documents' },
      { href: `${base}/opportunities`, label: 'Opportunities' },
      { href: `${base}/applications`, label: 'Applications' },
      { href: `${base}/programmes`, label: 'Programmes' },
      { href: `${base}/engagements`, label: 'Support' },
      { href: `${base}/sharing`, label: 'Sharing and access' },
      ...common,
    ];
  if (type === 'ega')
    return [
      { href: base, label: 'Dashboard', exact: true },
      { href: `${base}/verification`, label: 'Verification queue' },
      { href: `${base}/assessments`, label: 'Assessments' },
      { href: `${base}/edif-framework`, label: 'EDIF framework' },
      { href: `${base}/programmes`, label: 'Programmes' },
      { href: `${base}/organisations`, label: 'Organisations' },
      { href: `${base}/engagements`, label: 'Engagements' },
      { href: `${base}/content`, label: 'Research and media' },
      { href: `${base}/research`, label: 'Research analytics' },
      { href: `${base}/privacy-requests`, label: 'Privacy requests' },
      ...common,
    ];
  return [
    { href: base, label: 'Dashboard', exact: true },
    { href: `${base}/opportunities`, label: 'Opportunities' },
    { href: `${base}/suppliers`, label: 'Supplier search' },
    { href: `${base}/programmes`, label: 'Programmes' },
    ...(type === 'partner' ? [{ href: `${base}/engagements`, label: 'Businesses and referrals' }, { href: `${base}/assessments`, label: 'Assessments' }] : []),
    ...(type === 'funder' ? [{ href: `${base}/funding`, label: 'Funding pipeline' }] : []),
    ...(type === 'partner' || type === 'funder' ? [{ href: `${base}/service-profile`, label: type === 'partner' ? 'Service profile' : 'Funding profile' }] : []),
    { href: `${base}/shared`, label: 'Shared with us' },
    ...common,
  ];
}

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await getWorkspace(orgId);

  if (!w.ok) {
    const here = `/app/w/${orgId}`;
    const hint = encodeURIComponent(w.me.user.email);
    return (
      <PlainShell email={w.me.user.email}>
        <div className="card stack" style={{ maxWidth: 620 }}>
          {w.reason === 'mfa_required' ? (
            <>
              <h1 className="page-title">This workspace needs two-step verification</h1>
              <p className="muted">
                Corporate, partner, funder and EGA workspaces hold other organisations&apos; information, so you must sign in with a code from an authenticator app.
              </p>
              <div className="row">
                <a className="btn btn-primary" href={`/auth/login?setup=otp&hint=${hint}&returnTo=${encodeURIComponent(here)}`}>Set up an authenticator app</a>
                <a className="btn btn-secondary" href={`/auth/login?reauth=1&hint=${hint}&returnTo=${encodeURIComponent(here)}`}>I have one: sign in again</a>
              </div>
            </>
          ) : (
            <>
              <h1 className="page-title">You are not a member of this workspace</h1>
              <p className="muted">Ask one of its administrators to invite you, or choose another workspace.</p>
            </>
          )}
          <p><Link href="/app">← Your workspaces</Link></p>
        </div>
      </PlainShell>
    );
  }

  const base = `/app/w/${orgId}`;
  const { unread } = await api<{ unread: number }>('/v1/notifications?unread=true&limit=1', { orgId });
  const orgName = w.org.tradingName ?? w.org.legalName;
  return (
    <>
      <DemoBanner show={w.org.isDemo} />
      <div className="shell">
        <aside className="side">
          <Link href={base} aria-label="EGA Connect dashboard" style={{ padding: '4px 8px' }}>
            <Logo invert height={28} />
          </Link>
          <details className="switcher">
            <summary aria-label={`Current workspace: ${orgName}. Switch workspace`}>
              <span className="t">{ORG_TYPE_LABEL[w.org.type]} · {w.role.roleName}</span>
              {orgName} <span aria-hidden="true" style={{ float: 'right' }}>▾</span>
            </summary>
            <div className="menu">
              {w.me.workspaces.map((ws) => (
                <Link key={ws.organisationId} href={`/app/w/${ws.organisationId}`} aria-current={ws.organisationId === orgId ? 'true' : undefined}>
                  <span className="strong" style={{ display: 'block' }}>{ws.name}</span>
                  <span className="muted small">{ORG_TYPE_LABEL[ws.type]} · {ws.roleName}</span>
                </Link>
              ))}
              <hr className="rule" style={{ margin: '6px 0' }} />
              <Link href="/app/new-organisation">+ Register another organisation</Link>
            </div>
          </details>
          <SideNav
            items={[...navFor(w.org.type, base), { href: `${base}/notifications`, label: unread ? `Notifications (${unread} new)` : 'Notifications' }]}
            label={`${ORG_TYPE_LABEL[w.org.type]} workspace`}
          />
          <div className="foot">
            <span>{w.me.user.fullName || w.me.user.email}</span>
            <span className="small" style={{ color: '#9AA8B7' }}>{w.me.user.email}</span>
            <SignOutButton className="btn btn-link" />
          </div>
        </aside>
        <main id="content" className="main">
          <div className="main-inner">{children}</div>
        </main>
      </div>
    </>
  );
}
