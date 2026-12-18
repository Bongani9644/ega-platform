'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="content" style={{ maxWidth: 560, margin: '80px auto', padding: 24 }} className="stack">
      <h1 className="page-title">Something went wrong</h1>
      <p className="muted">Please try again. If it keeps happening, contact EGA support.</p>
      <div><button className="btn btn-primary" onClick={reset}>Try again</button></div>
    </main>
  );
}
