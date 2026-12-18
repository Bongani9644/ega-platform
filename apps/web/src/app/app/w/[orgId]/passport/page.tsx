import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader, TierBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { displayValue, EVIDENCE_LABEL, formatDate, TIER_LABEL } from '@/lib/format';
import type { DocumentItem, Passport, PassportField, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { savePassportSection } from '@/app/app/actions';

export const metadata = { title: 'Business Passport' };

const PREVIEWS: { key: string; label: string }[] = [
  { key: 'public', label: 'the public' },
  { key: 'platform', label: 'platform members' },
  { key: 'shared', label: 'an organisation you share with' },
];

function FieldInput({ f }: { f: PassportField }) {
  const id = `v-${f.key}`;
  const common = { id, name: `v:${f.key}`, 'aria-describedby': f.help ? `h-${f.key}` : undefined };
  const v = f.value === null || f.value === undefined ? '' : String(f.value);
  switch (f.type) {
    case 'longtext':
      return <textarea {...common} className="textarea" defaultValue={v} maxLength={4000} />;
    case 'select':
      return (
        <select {...common} className="select" defaultValue={v}>
          <option value="">Not answered</option>
          {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    case 'integer':
      return <input {...common} className="input" type="number" min={0} step={1} defaultValue={v} inputMode="numeric" />;
    case 'percent':
      return <input {...common} className="input" type="number" min={0} max={100} step={0.01} defaultValue={v} />;
    case 'date':
      return <input {...common} className="input" type="date" defaultValue={v} />;
    case 'url':
      return <input {...common} className="input" type="url" placeholder="https://" defaultValue={v} />;
    default:
      return <input {...common} className="input" defaultValue={v} maxLength={300} />;
  }
}

function Evidence({ f }: { f: PassportField }) {
  if (!f.evidence) return null;
  const tone = f.evidence.level === 'verified' ? 'badge badge-green' : f.evidence.level === 'documentary' ? 'badge' : 'badge';
  return <span className={tone}>{EVIDENCE_LABEL[f.evidence.level]}</span>;
}

export default async function PassportPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ section?: string; as?: string }> }) {
  const { orgId } = await params;
  const sp = await searchParams;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="The Business Passport is for SMME workspaces" />;
  const preview = PREVIEWS.find((p) => p.key === sp.as);
  const [passport, docs] = await Promise.all([
    api<Passport>(`/v1/passport${preview ? `?as=${preview.key}` : ''}`, { orgId }),
    api<{ documents: DocumentItem[] }>('/v1/documents', { orgId }),
  ]);
  const base = `/app/w/${orgId}/passport`;
  const section = passport.sections.find((s) => s.key === sp.section) ?? passport.sections[0];
  const canEdit = w.can('passport.edit') && !preview;
  const name = w.org.tradingName ?? w.org.legalName;

  return (
    <>
      <PageHeader
        eyebrow={name}
        title="EGA Business Passport"
        lead="Complete it once. Reuse it for every programme, funder and buyer you choose to share with."
        actions={
          <details className="switcher" style={{ minWidth: 250 }}>
            <summary className="btn btn-secondary" style={{ background: 'var(--white)', color: 'var(--navy-900)' }}>{preview ? `Previewing as ${preview.label}` : 'Preview what others see'} ▾</summary>
            <div className="menu">
              {PREVIEWS.map((p) => <Link key={p.key} href={`${base}?as=${p.key}&section=${section.key}`}>As {p.label}</Link>)}
              {preview ? <Link href={`${base}?section=${section.key}`}>Back to editing</Link> : null}
            </div>
          </details>
        }
      />

      {preview ? (
        <div role="status" className="alert alert-info">
          You are seeing your Passport as {preview.label} would: only {preview.key === 'public' ? 'Public' : preview.key === 'platform' ? 'Public and Platform members' : 'Public, Platform members and Shared'} information. <Link href={`${base}?section=${section.key}`}>Back to editing</Link>
        </div>
      ) : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <nav aria-label="Passport sections" className="card passport-nav" style={{ flex: '1 1 240px', padding: '20px 12px' }}>
          <div style={{ padding: '0 8px 16px', borderBottom: '1px solid var(--grey-200)', marginBottom: 8 }}>
            <div className="between" style={{ fontSize: 14, marginBottom: 8, alignItems: 'center' }}><strong>Completeness</strong><strong>{passport.completeness.percent}%</strong></div>
            <div className="progress" role="progressbar" aria-valuenow={passport.completeness.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Passport completeness">
              <span style={{ width: `${passport.completeness.percent}%` }} />
            </div>
          </div>
          <ul className="secs">
            {passport.sections.map((s) => (
              <li key={s.key}>
                <Link href={`${base}?section=${s.key}${preview ? `&as=${preview.key}` : ''}`} aria-current={s.key === section.key ? 'true' : undefined}>
                  <span>{s.name}{s.optional ? <span className="muted small"> · optional</span> : null}</span>
                  <span className={`status-dot${s.complete ? ' done' : s.started ? ' started' : ''}`} aria-label={s.complete ? 'Complete' : s.started ? 'Started' : 'Not started'} role="img" />
                </Link>
              </li>
            ))}
            <li>
              <Link href={`/app/w/${orgId}/documents`}>
                <span>Documents</span>
                <span className="muted small">{docs.documents.length} {docs.documents.length === 1 ? 'file' : 'files'}</span>
              </Link>
            </li>
            <li><Link href={`/app/w/${orgId}/sharing`}><span>Sharing and access log</span><span aria-hidden="true">→</span></Link></li>
          </ul>
        </nav>

        <section aria-labelledby="section-title" className="card stack-lg" style={{ flex: '999 1 520px', minWidth: 0 }}>
          <div className="between">
            <div>
              <h2 id="section-title" style={{ fontSize: 20, fontWeight: 700 }}>{section.name}</h2>
              <p className="muted small">
                {section.description}
                {section.lastUpdated ? ` Last updated ${formatDate(section.lastUpdated)}.` : ''}
              </p>
            </div>
          </div>

          {canEdit ? (
            <ActionForm action={savePassportSection.bind(null, orgId, section.key, section.fields.map((f) => f.key))} className="stack-lg" aria-label={section.name}>
              {section.fields.map((f) => (
                <div key={f.key} className="stack" style={{ gap: 10, paddingBottom: 18, borderBottom: '1px solid var(--grey-200)' }}>
                  <div className="field">
                    <label htmlFor={`v-${f.key}`}>
                      {f.label} {f.required ? <span className="muted small">(required)</span> : null}
                    </label>
                    {f.help ? <span id={`h-${f.key}`} className="hint">{f.help}</span> : null}
                    <FieldInput f={f} />
                  </div>
                  <div className="row" style={{ gap: 16 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <label htmlFor={`t-${f.key}`} className="small strong">Visible to</label>
                      <select id={`t-${f.key}`} name={`t:${f.key}`} className="select" defaultValue={f.tier} style={{ width: 'auto', padding: '6px 10px' }}>
                        {(Object.keys(TIER_LABEL) as Tier[]).map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}
                      </select>
                    </div>
                    <div className="row" style={{ gap: 8 }}>
                      <label htmlFor={`e-${f.key}`} className="small strong">Supporting document</label>
                      <select id={`e-${f.key}`} name={`e:${f.key}`} className="select" defaultValue={f.evidence?.documentId ?? ''} style={{ width: 'auto', maxWidth: 280, padding: '6px 10px' }}>
                        <option value="">None (self-declared)</option>
                        {docs.documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                      </select>
                    </div>
                    <Evidence f={f} />
                  </div>
                </div>
              ))}
              <div className="row">
                <SubmitButton>Save section</SubmitButton>
                <span className="muted small">Clearing a field removes it from your Passport.</span>
              </div>
            </ActionForm>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Item</th><th scope="col">Answer</th><th scope="col">Evidence</th><th scope="col">Visible to</th></tr></thead>
                <tbody>
                  {section.fields.map((f) => (
                    <tr key={f.key}>
                      <th scope="row" style={{ fontWeight: 600, background: 'none', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--navy-900)' }}>{f.label}</th>
                      <td style={{ whiteSpace: 'pre-wrap' }}>{f.hasValue ? displayValue(f.type, f.value, f.options) : <span className="muted">{preview ? 'Not shown' : 'Not answered'}</span>}</td>
                      <td>{f.hasValue ? <Evidence f={f} /> : null}</td>
                      <td>{f.hasValue ? <TierBadge tier={f.tier} /> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted">
            Evidence: Self-declared · Documentary (a document is attached) · Verified by EGA. Visible to: Public · Platform members · Shared on request · Confidential.
          </p>
        </section>
      </div>
    </>
  );
}
