import Link from 'next/link';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Shared with us' };

interface Row { organisationId: string; name: string; verificationStatus: string; isDemo: boolean; tiers: Tier[]; since: string; purposes: string[] }

export default async function SharedWithUs({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (!w.can('passport.view_shared')) return <EmptyState title="Your role cannot view SMME Passports">Ask your organisation&apos;s administrator.</EmptyState>;
  const rows = await api<Row[]>('/v1/passports/shared-with-us', { orgId });
  return (
    <>
      <PageHeader title="Shared with us" lead="SMMEs that currently share their Business Passport with your organisation. Every view of shared or confidential information is shown to the SMME." />
      {rows.length ? (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Business</th><th scope="col">Shared</th><th scope="col">Purpose</th><th scope="col">Since</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.organisationId}>
                    <td>
                      <Link href={`/app/w/${orgId}/shared/${r.organisationId}`} className="strong">{r.name}</Link>
                      <div className="row" style={{ gap: 6, marginTop: 4 }}><VerificationBadge status={r.verificationStatus} />{r.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}</div>
                    </td>
                    <td><div className="row" style={{ gap: 6 }}>{r.tiers.map((t) => <TierBadge key={t} tier={t} />)}</div></td>
                    <td>{r.purposes.join('; ')}</td>
                    <td className="muted">{formatDate(r.since)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState title="No SMME shares its Passport with you yet">
          {w.org.verificationStatus === 'verified'
            ? 'SMMEs choose who to share with. Once your programmes and opportunities are live, applicants will share as they apply.'
            : 'SMMEs can only find and share with verified organisations. Ask EGA to verify your organisation from your dashboard.'}
        </EmptyState>
      )}
    </>
  );
}
