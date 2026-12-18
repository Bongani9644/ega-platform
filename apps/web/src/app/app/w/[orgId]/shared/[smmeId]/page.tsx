import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { displayValue, EVIDENCE_LABEL, formatBytes, formatDate, TIER_LABEL } from '@/lib/format';
import type { PassportSection, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';

export const metadata = { title: 'Business Passport' };

interface View {
  organisation: { id: string; legalName: string; tradingName: string | null; registrationNumber: string | null; verificationStatus: string; isDemo: boolean; website: string | null };
  visibleTiers: Tier[];
  sections: PassportSection[];
  documents: { id: string; title: string; fileName: string; sizeBytes: number; tier: Tier; verificationStatus: string; expiresOn: string | null }[];
}

export default async function SharedPassport({ params }: { params: Promise<{ orgId: string; smmeId: string }> }) {
  const { orgId, smmeId } = await params;
  const w = await workspace(orgId);
  if (!w.can('passport.view_shared')) return <EmptyState title="Your role cannot view SMME Passports" />;
  let view: View;
  try {
    view = await api<View>(`/v1/organisations/${smmeId}/passport`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const o = view.organisation;
  return (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/shared`}>← Shared with us</Link></p>
      <PageHeader
        eyebrow="Business Passport"
        title={o.tradingName ?? o.legalName}
        lead={`${o.legalName}${o.registrationNumber ? ` · ${o.registrationNumber}` : ''}`}
        actions={<><VerificationBadge status={o.verificationStatus} />{o.isDemo ? <span className="badge badge-yellow">Demonstration</span> : null}</>}
      />
      <div role="note" className="alert alert-info">
        You can see: {(Object.keys(TIER_LABEL) as Tier[]).filter((t) => view.visibleTiers.includes(t)).map((t) => TIER_LABEL[t]).join(', ')}. This business sees that your organisation viewed its shared or confidential information.
      </div>
      {view.sections.map((s) => (
        <section key={s.key} className="card stack" aria-labelledby={`s-${s.key}`}>
          <h2 id={`s-${s.key}`} className="section-title">{s.name}</h2>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {s.fields.map((f) => (
                  <tr key={f.key}>
                    <th scope="row" style={{ width: '32%', fontWeight: 600, background: 'none', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--navy-900)' }}>{f.label}</th>
                    <td style={{ whiteSpace: 'pre-wrap' }}>{displayValue(f.type, f.value, f.options)}</td>
                    <td style={{ width: 150 }}>{f.evidence ? <span className={f.evidence.level === 'verified' ? 'badge badge-green' : 'badge'}>{EVIDENCE_LABEL[f.evidence.level]}</span> : null}</td>
                    <td style={{ width: 170 }}><TierBadge tier={f.tier} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <section className="card stack" aria-labelledby="docs">
        <h2 id="docs" className="section-title">Documents</h2>
        {view.documents.length ? (
          <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 10 }}>
            {view.documents.map((d) => (
              <li key={d.id} className="between" style={{ alignItems: 'center' }}>
                <span><span className="strong">{d.title}</span> <span className="muted small">· {d.fileName} · {formatBytes(d.sizeBytes)}{d.expiresOn ? ` · expires ${formatDate(d.expiresOn)}` : ''}</span></span>
                <span className="row" style={{ gap: 8 }}><TierBadge tier={d.tier} /><VerificationBadge status={d.verificationStatus} /><a className="btn btn-secondary btn-small" href={`/files/${orgId}/${d.id}`}>Download</a></span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">No documents shared.</p>}
      </section>
    </>
  );
}
