import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PlainShell } from '@/components/plain-shell';
import { api } from '@/lib/api';
import { ORG_TYPE_LABEL } from '@/lib/format';
import type { Me } from '@/lib/types';

export const metadata = { title: 'Choose a workspace' };

export default async function Workspaces() {
  const me = await api<Me>('/v1/me');
  if (me.workspaces.length === 0) redirect('/app/new-organisation');
  if (me.workspaces.length === 1) redirect(`/app/w/${me.workspaces[0].organisationId}`);
  return (
    <PlainShell email={me.user.email}>
      <div className="stack-lg">
        <div>
          <h1 className="page-title">Choose a workspace</h1>
          <p className="lead">You belong to more than one organisation.</p>
        </div>
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 12 }}>
          {me.workspaces.map((w) => (
            <li key={w.organisationId}>
              <Link href={`/app/w/${w.organisationId}`} className="card card-tight between" style={{ textDecoration: 'none', color: 'inherit', alignItems: 'center' }}>
                <span>
                  <span className="strong" style={{ display: 'block' }}>{w.name}</span>
                  <span className="muted small">{ORG_TYPE_LABEL[w.type]} · {w.roleName}{w.isDemo ? ' · Demonstration' : ''}</span>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="muted small">Each workspace keeps its own data. Switching never shares information between them.</p>
        <p><Link href="/app/new-organisation">Register another organisation</Link></p>
      </div>
    </PlainShell>
  );
}
