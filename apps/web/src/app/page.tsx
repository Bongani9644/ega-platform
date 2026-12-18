import Link from 'next/link';
import { cookies } from 'next/headers';
import { PublicFooter, PublicHeader } from '@/components/ui';
import { readSession } from '@/lib/session';

// Text on this page comes from EGA's brand board (purpose, vision, mission, values, ecosystem).
// The full public website (About, Connect, Advisory, Research, Media, Events) follows in Stage 2.
export default async function Home() {
  const signedIn = !!(await readSession(await cookies()));
  return (
    <>
      <PublicHeader signedIn={signedIn} />
      <main id="content">
        <section style={{ background: 'var(--navy-900)', color: 'var(--white)' }}>
          <div className="container" style={{ padding: '72px 32px 80px', display: 'grid', gap: 40, gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', alignItems: 'center' }}>
            <div className="stack-lg">
              <p style={{ color: 'var(--green-300)', fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', fontSize: 13 }}>EGA Connect</p>
              <h1 style={{ fontSize: 48, fontWeight: 800, lineHeight: 1.08 }}>Building Businesses. Connecting Opportunities. Creating Impact.</h1>
              <p style={{ fontSize: 18, color: '#C9D3DE', maxWidth: 560 }}>
                One platform where small and growing businesses, corporates, development partners and funders find each other, and where your business information is yours to share.
              </p>
              <div className="row">
                <Link href="/auth/login?register=1&returnTo=/app/new-organisation" className="btn btn-on-navy">Register your organisation</Link>
                <Link href="/sign-in" className="btn btn-secondary">Sign in</Link>
              </div>
            </div>
            <div className="card" style={{ color: 'var(--navy-900)' }}>
              <p className="section-title" style={{ marginBottom: 12 }}>Your EGA Business Passport</p>
              <ul className="stack" style={{ margin: 0, paddingLeft: 20, gap: 10 }}>
                <li>Complete your business profile once and reuse it for every programme, funder and buyer.</li>
                <li>Upload your compliance documents once, and keep them up to date in one place.</li>
                <li>Decide who sees what: public, platform members, or only the organisations you approve.</li>
                <li>See every time someone views your shared or confidential information.</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="container" style={{ padding: '64px 32px', display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {[
            ['Our purpose', 'To bridge the gap between opportunity and enterprise growth, driving inclusive economic development.'],
            ['Our vision', 'A thriving, innovative and inclusive economy powered by growing enterprises.'],
            ['Our mission', 'To connect, support and empower businesses with the opportunities, resources, knowledge and partnerships they need to grow and succeed.'],
          ].map(([t, d]) => (
            <div key={t} className="card">
              <h2 className="section-title" style={{ marginBottom: 8 }}>{t}</h2>
              <p className="muted">{d}</p>
            </div>
          ))}
        </section>

        <section style={{ background: 'var(--grey-50)' }}>
          <div className="container" style={{ padding: '56px 32px' }}>
            <h2 style={{ fontSize: 30, fontWeight: 700, marginBottom: 24 }}>The EGA ecosystem</h2>
            <div className="grid-3">
              {[
                ['EGA Connect', 'Technology and opportunity marketplace.'],
                ['EGA Advisory', 'Enterprise development solutions.'],
                ['EGA Research', 'Insights for sustainable growth.'],
                ['EGA Media', 'Stories. Insights. Engagement.'],
              ].map(([t, d]) => (
                <div key={t} className="card">
                  <p className="strong" style={{ fontSize: 17 }}>{t}</p>
                  <p className="muted">{d}</p>
                </div>
              ))}
            </div>
            <p className="muted small" style={{ marginTop: 24 }}>
              Our values: Collaboration · Integrity · Innovation · Impact · Inclusivity · Independence
            </p>
          </div>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
