import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="content" style={{ maxWidth: 560, margin: '80px auto', padding: 24 }} className="stack">
      <h1 className="page-title">Page not found</h1>
      <p className="muted">The page does not exist, or you do not have access to it.</p>
      <p><Link href="/app">Go to your workspace</Link></p>
    </main>
  );
}
