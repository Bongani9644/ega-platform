import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader, TierBadge, VerificationBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatBytes, formatDate, TIER_LABEL } from '@/lib/format';
import type { DocumentItem, Tier } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { deleteDocument, requestDocumentVerification, updateDocument, uploadDocument } from '@/app/app/actions';

export const metadata = { title: 'Documents' };

interface Category { key: string; name: string; defaultTier: Tier; required: boolean; hasExpiry: boolean }

function TierSelect({ id, value, allowDefault }: { id: string; value?: Tier; allowDefault?: boolean }) {
  return (
    <select id={id} name="tier" className="select" defaultValue={value ?? ''}>
      {allowDefault ? <option value="">Default for this type of document</option> : null}
      {(Object.keys(TIER_LABEL) as Tier[]).map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}
    </select>
  );
}

export default async function Documents({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (w.org.type !== 'smme') return <EmptyState title="Documents belong to SMME workspaces" />;
  const { documents, categories, scanning, storage } = await api<{ documents: DocumentItem[]; categories: Category[]; scanning: boolean; storage: boolean }>('/v1/documents', { orgId });
  const canManage = w.can('documents.manage');
  const missingRequired = categories.filter((c) => c.required && !documents.some((d) => d.categoryKey === c.key));

  return (
    <>
      <PageHeader title="Documents" lead="Upload once, keep them current, and decide who may see each one. PDF, PNG, JPG, DOCX or XLSX, up to 15 MB." />
      {!storage ? <div role="alert" className="alert alert-warn">Document storage is not set up on this server yet, so uploads are not possible. Contact EGA.</div> : null}
      {!scanning ? (
        <div role="note" className="alert alert-info">
          Virus scanning is not connected on this server. Your documents are stored, but other organisations cannot see them until they have been scanned.
        </div>
      ) : null}
      {missingRequired.length ? <div role="note" className="alert alert-warn">Still needed: {missingRequired.map((c) => c.name).join(', ')}.</div> : null}

      {canManage && storage ? (
        <ActionForm action={uploadDocument.bind(null, orgId)} className="card stack" resetOnSuccess aria-label="Upload a document">
          <h2 className="section-title">Upload a document</h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="categoryKey">Type of document</label>
              <select id="categoryKey" name="categoryKey" className="select" required>
                {categories.map((c) => <option key={c.key} value={c.key}>{c.name}{c.required ? ' (required)' : ''}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="file">File</label>
              <input id="file" name="file" type="file" className="input" required accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" />
            </div>
            <div className="field">
              <label htmlFor="title">Title <span className="muted">(optional)</span></label>
              <input id="title" name="title" className="input" maxLength={150} />
            </div>
            <div className="field">
              <label htmlFor="tier-new">Visible to</label>
              <TierSelect id="tier-new" allowDefault />
            </div>
            <div className="field">
              <label htmlFor="expiresOn">Expiry date <span className="muted">(if it has one)</span></label>
              <input id="expiresOn" name="expiresOn" type="date" className="input" />
            </div>
          </div>
          <div><SubmitButton pendingText="Uploading and scanning…">Upload</SubmitButton></div>
        </ActionForm>
      ) : null}

      {documents.length ? (
        <div className="stack" style={{ gap: 12 }}>
          {documents.map((d) => {
            const expired = d.expiresOn && d.expiresOn < new Date().toISOString().slice(0, 10);
            return (
              <article key={d.id} className="card card-tight stack" style={{ gap: 10 }} aria-label={d.title}>
                <div className="between" style={{ alignItems: 'center' }}>
                  <div>
                    <p className="strong">{d.title}</p>
                    <p className="muted small">
                      {d.categoryName} · {d.fileName} · {formatBytes(d.sizeBytes)} · uploaded {formatDate(d.createdAt)}{d.uploadedBy ? ` by ${d.uploadedBy}` : ''}
                    </p>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <TierBadge tier={d.tier} />
                    <VerificationBadge status={d.verificationStatus} />
                    {d.scanStatus === 'not_scanned' ? <span className="badge badge-yellow">Not yet scanned</span> : null}
                    {d.expiresOn ? <span className={expired ? 'badge badge-red' : 'badge'}>{expired ? 'Expired' : 'Expires'} {formatDate(d.expiresOn)}</span> : null}
                  </div>
                </div>
                <div className="row" style={{ gap: 10 }}>
                  <a className="btn btn-secondary btn-small" href={`/files/${orgId}/${d.id}`}>Download</a>
                  {canManage && d.verificationStatus !== 'verified' && d.verificationStatus !== 'pending' && w.can('org.verification.submit') ? (
                    <ActionForm action={requestDocumentVerification.bind(null, orgId, d.id)}>
                      <SubmitButton className="btn btn-secondary btn-small" pendingText="Sending…">Ask EGA to verify</SubmitButton>
                    </ActionForm>
                  ) : null}
                  {canManage ? (
                    <>
                      <details>
                        <summary className="btn btn-secondary btn-small">Edit</summary>
                        <ActionForm action={updateDocument.bind(null, orgId, d.id)} className="stack" aria-label={`Edit ${d.title}`}>
                          <div className="form-grid" style={{ marginTop: 12 }}>
                            <div className="field"><label htmlFor={`t-${d.id}`}>Title</label><input id={`t-${d.id}`} name="title" className="input" defaultValue={d.title} /></div>
                            <div className="field"><label htmlFor={`v-${d.id}`}>Visible to</label><TierSelect id={`v-${d.id}`} value={d.tier} /></div>
                            <div className="field"><label htmlFor={`x-${d.id}`}>Expiry date</label><input id={`x-${d.id}`} name="expiresOn" type="date" className="input" defaultValue={d.expiresOn ?? ''} /></div>
                          </div>
                          <div><SubmitButton className="btn btn-primary btn-small">Save</SubmitButton></div>
                        </ActionForm>
                      </details>
                      <details>
                        <summary className="btn btn-secondary btn-small">Upload new version</summary>
                        <ActionForm action={uploadDocument.bind(null, orgId)} className="row" aria-label={`New version of ${d.title}`}>
                          <input type="hidden" name="categoryKey" value={d.categoryKey} />
                          <input type="hidden" name="supersedesId" value={d.id} />
                          <input type="hidden" name="title" value={d.title} />
                          <input type="hidden" name="tier" value={d.tier} />
                          <label className="sr-only" htmlFor={`f-${d.id}`}>File</label>
                          <input id={`f-${d.id}`} name="file" type="file" className="input" style={{ maxWidth: 320, marginTop: 12 }} required accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" />
                          <label className="sr-only" htmlFor={`fx-${d.id}`}>Expiry date</label>
                          <input id={`fx-${d.id}`} name="expiresOn" type="date" className="input" style={{ maxWidth: 180, marginTop: 12 }} />
                          <SubmitButton className="btn btn-primary btn-small" pendingText="Uploading…">Replace</SubmitButton>
                        </ActionForm>
                      </details>
                      <ActionForm action={deleteDocument.bind(null, orgId, d.id)} confirm={`Remove “${d.title}”? Organisations you shared it with lose access immediately.`}>
                        <SubmitButton className="btn btn-danger btn-small" pendingText="Removing…">Remove</SubmitButton>
                      </ActionForm>
                    </>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No documents yet">Start with your company registration documents and tax compliance status. EGA needs these to verify your business.</EmptyState>
      )}
    </>
  );
}
