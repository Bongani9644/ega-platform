import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, PROGRAMME_CATEGORY, PROGRAMME_STATUS } from '@/lib/format';
import type { ProgrammeSummary } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Programmes' };
export const dynamic = 'force-dynamic';

const LEAD: Record<string, string> = {
  corporate: 'Enterprise and supplier development programmes you run: who is enrolled, the support they receive, and what changes.',
  funder: 'Funding and support programmes you run: who is enrolled, the support they receive, and what changes.',
  smme: 'Programmes your business is taking part in. You can see the milestones and report the figures each programme asks for.',
  partner: 'Programmes where you support businesses. You see only the businesses assigned to you.',
  ega: 'Every programme on EGA Connect. EGA reviews programme effectiveness against EGA-EDIF section 8.',
};

export default async function Programmes({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const list = await api<ProgrammeSummary[]>('/v1/programmes', { orgId });
  const base = `/app/w/${orgId}/programmes`;
  const canCreate = w.can('programmes.manage');
  return (
    <>
      <PageHeader title="Programmes" lead={LEAD[w.org.type]} actions={canCreate ? <Link href={`${base}/new`} className="btn btn-primary">Create a programme</Link> : null} />
      {list.length ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th scope="col">Programme</th>{w.org.type !== 'corporate' && w.org.type !== 'funder' ? <th scope="col">Run by</th> : null}<th scope="col">Status</th><th scope="col">Dates</th><th scope="col">Businesses</th></tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`${base}/${p.id}`} className="strong">{p.title}</Link><div className="muted small">{PROGRAMME_CATEGORY[p.category]}</div></td>
                    {w.org.type !== 'corporate' && w.org.type !== 'funder' ? <td>{p.owner.name}</td> : null}
                    <td><span className={PROGRAMME_STATUS[p.status].tone}>{PROGRAMME_STATUS[p.status].label}</span></td>
                    <td className="small">{p.startsOn ? `${formatDate(p.startsOn)}${p.endsOn ? ` to ${formatDate(p.endsOn)}` : ''}` : 'Not set'}</td>
                    <td className="small">{p.yourRole === 'owner' || p.yourRole === 'ega' ? `${p.beneficiaries.active} active${p.beneficiaries.completed ? `, ${p.beneficiaries.completed} completed` : ''}${p.places ? ` of ${p.places} places` : ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState
          title={canCreate ? 'No programmes yet' : 'No programmes to show'}
          action={canCreate ? { href: `${base}/new`, label: 'Create a programme' } : undefined}
        >
          {canCreate
            ? 'Set up a programme, link it to the opportunity you recruit through, and enrol businesses whose applications were successful.'
            : w.org.type === 'smme'
              ? 'When a programme enrols your business after a successful application, it appears here.'
              : 'Programmes appear here when a business on them is assigned to you.'}
        </EmptyState>
      )}
    </>
  );
}
