import Link from 'next/link';
import { Logo } from '@/components/ui';

export const metadata = { title: 'Sign in' };

const ERRORS: Record<string, string> = {
  expired: 'Your sign-in took too long. Please start again.',
  cancelled: 'Sign-in was cancelled.',
  failed: 'We could not complete your sign-in. Please try again.',
};

/** Sign-in happens on EGA's secure identity service; this page explains it and starts the journey. */
export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string; returnTo?: string }> }) {
  const { error, returnTo } = await searchParams;
  const rt = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/app';
  return (
    <main id="content" style={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))' }}>
      <section style={{ background: 'var(--navy-900)', color: 'var(--white)', padding: '48px 56px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 40 }}>
        <Link href="/" aria-label="EGA home"><Logo invert height={40} /></Link>
        <div className="stack" style={{ maxWidth: 480 }}>
          <h1 style={{ fontSize: 36, fontWeight: 800 }}>One sign-in for every EGA workspace.</h1>
          <p style={{ color: '#C9D3DE', fontSize: 16 }}>SMMEs, corporates, development partners, funders and EGA staff all use the same secure account.</p>
        </div>
        <p style={{ color: '#9AA8B7', fontSize: 14 }}>Two-step verification is required for corporate, partner, funder and EGA workspaces.</p>
      </section>
      <section style={{ padding: '48px 56px', display: 'flex', alignItems: 'center' }}>
        <div className="stack-lg" style={{ width: '100%', maxWidth: 420 }}>
          <div>
            <h2 style={{ fontSize: 28, fontWeight: 700, marginBottom: 6 }}>Sign in</h2>
            <p className="muted">
              New to EGA? <Link href={`/auth/login?register=1&returnTo=/app/new-organisation`}>Register your organisation</Link>
            </p>
          </div>
          {error && ERRORS[error] ? <div role="alert" className="alert alert-error">{ERRORS[error]}</div> : null}
          <a href={`/auth/login?returnTo=${encodeURIComponent(rt)}`} className="btn btn-primary" style={{ width: '100%', padding: '14px 18px' }}>
            Continue to secure sign-in
          </a>
          <p className="muted small">
            You will enter your email, password and, if your workspace needs it, a code from your authenticator app on EGA&apos;s secure sign-in page.
          </p>
          <p className="small muted">
            <Link href="/">Back to the EGA website</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
