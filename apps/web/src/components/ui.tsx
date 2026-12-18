import Link from 'next/link';
import { TIER_LABEL, VERIFICATION } from '@/lib/format';
import type { Tier } from '@/lib/types';

export function Logo({ invert = false, height = 40 }: { invert?: boolean; height?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/ega-logo.png" alt="EGA Enterprise Growth Alliance" className={`logo${invert ? ' logo-invert' : ''}`} style={{ height }} />;
}

export function TierBadge({ tier }: { tier: Tier }) {
  return <span className={`badge tier-${tier}`}>{TIER_LABEL[tier]}</span>;
}

export function VerificationBadge({ status }: { status: string }) {
  const v = VERIFICATION[status] ?? VERIFICATION.unverified;
  return <span className={v.tone}>{v.label}</span>;
}

export function DemoBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div role="note" className="demo-banner">
      Demonstration data. The organisations and people in this workspace are fictional samples.
    </div>
  );
}

export function PageHeader({ eyebrow, title, lead, actions }: { eyebrow?: React.ReactNode; title: string; lead?: string; actions?: React.ReactNode }) {
  return (
    <div className="between">
      <div>
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 className="page-title">{title}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: { href: string; label: string } }) {
  return (
    <div className="card" style={{ textAlign: 'center', padding: '40px 24px' }}>
      <p className="section-title" style={{ marginBottom: 6 }}>{title}</p>
      {children ? <div className="muted" style={{ maxWidth: 520, margin: '0 auto' }}>{children}</div> : null}
      {action ? (
        <Link href={action.href} className="btn btn-primary" style={{ marginTop: 16 }}>
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}

export function PublicHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="site-header">
      <div className="inner">
        <Link href="/" aria-label="EGA home">
          <Logo height={38} />
        </Link>
        <nav aria-label="Main" className="row" style={{ gap: 20, fontSize: 14, fontWeight: 600 }}>
          <Link href="/opportunities" style={{ color: 'var(--navy-900)', textDecoration: 'none' }}>Opportunities</Link>
          <Link href="/research" style={{ color: 'var(--navy-900)', textDecoration: 'none' }}>Research</Link>
          <Link href="/media" style={{ color: 'var(--navy-900)', textDecoration: 'none' }}>Media</Link>
          {signedIn ? (
            <Link href="/app" className="btn btn-primary">Go to my workspace</Link>
          ) : (
            <>
              <Link href="/sign-in" style={{ color: 'var(--navy-900)', textDecoration: 'none' }}>Sign in</Link>
              <Link href="/auth/login?register=1&returnTo=/app/new-organisation" className="btn btn-primary">Register your organisation</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="site-footer">
      <div className="inner">
        <div className="stack" style={{ gap: 10 }}>
          <Logo invert height={32} />
          <p>Enterprise Growth Alliance</p>
        </div>
        <p style={{ maxWidth: 420 }}>Building Businesses. Connecting Opportunities. Creating Impact.</p>
      </div>
    </footer>
  );
}
