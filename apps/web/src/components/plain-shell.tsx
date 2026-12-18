import Link from 'next/link';
import { Logo } from './ui';

export function SignOutButton({ className = 'btn btn-secondary btn-small' }: { className?: string }) {
  return (
    <form action="/auth/logout" method="post">
      <button type="submit" className={className}>Sign out</button>
    </form>
  );
}

/** Chrome for signed-in pages outside a workspace (choosing or creating one, accepting an invitation). */
export function PlainShell({ children, email }: { children: React.ReactNode; email?: string }) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--grey-50)' }}>
      <header className="site-header">
        <div className="inner">
          <Link href="/app" aria-label="EGA Connect"><Logo height={34} /></Link>
          <div className="row small">
            {email ? <span className="muted">{email}</span> : null}
            <SignOutButton />
          </div>
        </div>
      </header>
      <main id="content" style={{ maxWidth: 880, margin: '0 auto', padding: '40px 24px 64px' }}>{children}</main>
    </div>
  );
}
