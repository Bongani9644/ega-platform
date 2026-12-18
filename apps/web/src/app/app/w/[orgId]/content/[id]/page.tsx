import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ContentFields } from '@/components/content-form';
import { ActionForm, SubmitButton } from '@/components/forms';
import { MediaEmbed } from '@/components/media-embed';
import { RichText } from '@/components/rich-text';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { CONTENT_KIND, CONTENT_STATUS, formatBytes, formatDate, formatDateTime, sponsorLine } from '@/lib/format';
import type { ContentItem, ContentReference } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { archiveContent, deleteContent, reviewContent, submitContent, updateContent, uploadContentFile } from '@/app/app/content-actions';

export const metadata = { title: 'Edit content' };
export const dynamic = 'force-dynamic';

export default async function EditContent({ params }: { params: Promise<{ orgId: string; id: string }> }) {
  const { orgId, id } = await params;
  const w = await workspace(orgId);
  if (!w.can('content.write')) return <EmptyState title="Your role does not include the content studio" />;
  let c: ContentItem;
  try {
    c = await api<ContentItem>(`/v1/content/${id}`, { orgId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  const reference = await api<ContentReference>('/v1/content-reference');
  const canReview = w.can('content.publish') && c.submittedById !== w.me.user.id;
  const publicUrl = `/${c.area}/${c.slug}`;
  const live = c.status === 'published' || (c.status === 'scheduled' && c.publishAt && new Date(c.publishAt) <= new Date());
  const editable = c.status !== 'in_review';
  // The date and time box takes South African time.
  const minLocal = new Date(Date.now() + 2 * 3600_000 + 5 * 60_000).toISOString().slice(0, 16);

  return (
    <>
      <PageHeader
        eyebrow={<><Link href={`/app/w/${orgId}/content`}>Research and media</Link> · {c.area === 'research' ? 'EGA Research' : 'EGA Media'} · {CONTENT_KIND[c.kind]}</>}
        title={c.title}
        lead={[
          c.createdBy ? `Created by ${c.createdBy}` : '',
          c.submittedBy ? `sent for review by ${c.submittedBy}` : '',
          c.approvedBy ? `approved by ${c.approvedBy}` : '',
          c.status === 'scheduled' && c.publishAt ? `goes live ${formatDateTime(c.publishAt)}` : '',
          c.publishedAt ? `published ${formatDate(c.publishedAt)}` : '',
        ].filter(Boolean).join(' · ')}
        actions={<><span className={CONTENT_STATUS[c.status].tone}>{CONTENT_STATUS[c.status].label}</span>{live ? <a className="btn btn-secondary" href={publicUrl} target="_blank" rel="noopener noreferrer">View on the website</a> : null}</>}
      />

      {c.status === 'draft' && c.reviewNote ? <div role="note" className="alert alert-warn"><span className="strong">Returned by the reviewer: </span>{c.reviewNote}</div> : null}
      {c.guestConsent === 'not_received' ? <div role="note" className="alert alert-error">The guest&apos;s signed release is not on file. This item cannot be sent for review or published until it is.</div> : null}

      {c.status === 'in_review' ? (
        <>
          <section className="card stack" aria-labelledby="rv-prev">
            <h2 id="rv-prev" className="section-title">Preview</h2>
            {c.summary ? <p className="lead">{c.summary}</p> : null}
            {c.mediaUrl ? <MediaEmbed url={c.mediaUrl} title={c.title} kind={c.kind} /> : null}
            {c.file ? <p className="small">Attached: <span className="strong">{c.file.fileName}</span> ({formatBytes(c.file.sizeBytes)}, {c.file.scanStatus === 'clean' ? 'virus-scanned' : 'not scanned'})</p> : null}
            {c.body ? <RichText text={c.body} /> : <p className="muted">No text.</p>}
            <p className="muted small">{sponsorLine(c.sponsorName)} · Guest release: {c.guestConsent === 'received' ? 'on file' : c.guestConsent === 'not_needed' ? 'not needed' : 'missing'} · Search description: {c.seoDescription || 'none'}</p>
          </section>
          {canReview ? (
            <ActionForm action={reviewContent.bind(null, orgId, c.id)} className="card stack" aria-label="Review">
              <h2 className="section-title">Your review</h2>
              <div className="field"><label htmlFor="rv-note">Notes <span className="muted">(needed if you return it)</span></label><textarea id="rv-note" name="note" className="textarea" style={{ minHeight: 70 }} maxLength={2000} /></div>
              <div className="field" style={{ maxWidth: 320 }}><label htmlFor="rv-at">Publish on <span className="muted">(only to schedule; South African time)</span></label><input id="rv-at" name="publishAt" type="datetime-local" className="input" min={minLocal} /></div>
              <div className="row">
                <SubmitButton name="decision" value="publish" pendingText="Publishing…">Publish now</SubmitButton>
                <SubmitButton name="decision" value="schedule" className="btn btn-secondary" pendingText="Scheduling…">Schedule</SubmitButton>
                <SubmitButton name="decision" value="return" className="btn btn-secondary" pendingText="Returning…">Return to author with notes</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <div role="note" className="alert alert-info">{c.submittedById === w.me.user.id ? 'Waiting for another editor. You cannot review an item you sent for review.' : 'Waiting for an editor who can publish.'}</div>
          )}
        </>
      ) : null}

      {editable ? (
        <ActionForm action={updateContent.bind(null, orgId, c.id)} className="stack-lg" aria-label="Edit content">
          {c.status === 'scheduled' ? <div role="note" className="alert alert-warn">Saving changes takes this item off the schedule and back to draft, so it is reviewed again.</div> : null}
          <ContentFields c={c} reference={reference} area={c.area} />
          {c.status === 'published' || c.status === 'archived' ? (
            <div className="card stack">
              <div className="field">
                <label htmlFor="cf-corr">Correction note</label>
                <textarea id="cf-corr" name="correctionNote" className="textarea" style={{ minHeight: 70 }} required minLength={10} maxLength={1000} placeholder="What changed and why. Readers see this on the page." />
              </div>
            </div>
          ) : null}
          <div><SubmitButton>{c.status === 'published' || c.status === 'archived' ? 'Save correction' : 'Save'}</SubmitButton></div>
        </ActionForm>
      ) : null}

      {c.area === 'research' && c.status === 'draft' ? (
        <ActionForm action={uploadContentFile.bind(null, orgId, c.id)} className="card stack" aria-label="Publication file">
          <h2 className="section-title">Publication file (PDF)</h2>
          {c.file ? <p className="small">Attached: <span className="strong">{c.file.fileName}</span> · {formatBytes(c.file.sizeBytes)} · {c.file.scanStatus === 'clean' ? 'virus-scanned' : 'not scanned: it cannot be made public until scanning is set up'}</p> : <p className="muted small">{c.kind === 'report' ? 'Reports need a PDF before they can be sent for review.' : 'Optional.'}</p>}
          <div className="row"><label className="sr-only" htmlFor="cf-file">PDF file</label><input id="cf-file" name="file" type="file" accept="application/pdf,.pdf" /><SubmitButton className="btn btn-secondary btn-small" pendingText="Uploading…">{c.file ? 'Replace file' : 'Upload'}</SubmitButton></div>
        </ActionForm>
      ) : null}

      <div className="row">
        {c.status === 'draft' ? (
          <>
            <ActionForm action={submitContent.bind(null, orgId, c.id)}><SubmitButton pendingText="Sending…">Send for review</SubmitButton></ActionForm>
            {!c.publishedAt ? <ActionForm action={deleteContent.bind(null, orgId, c.id)} confirm="Delete this draft? This cannot be undone."><SubmitButton className="btn btn-danger" pendingText="Deleting…">Delete draft</SubmitButton></ActionForm> : null}
          </>
        ) : null}
        {c.status === 'published' && w.can('content.publish') ? (
          <ActionForm action={archiveContent.bind(null, orgId, c.id, false)} confirm="Take this item off the website? Its address will stop working until it is put back.">
            <SubmitButton className="btn btn-secondary">Take off the website</SubmitButton>
          </ActionForm>
        ) : null}
        {c.status === 'archived' && w.can('content.publish') ? (
          <ActionForm action={archiveContent.bind(null, orgId, c.id, true)}><SubmitButton className="btn btn-secondary">Put back on the website</SubmitButton></ActionForm>
        ) : null}
      </div>

      {c.corrections.length ? (
        <section className="card stack" aria-labelledby="cf-corrs">
          <h2 id="cf-corrs" className="section-title">Corrections shown to readers</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{c.corrections.map((x) => <li key={x.createdAt}>{formatDate(x.createdAt)}: {x.note}</li>)}</ul>
        </section>
      ) : null}
    </>
  );
}
