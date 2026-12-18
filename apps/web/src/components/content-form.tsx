import { CONTENT_KIND } from '@/lib/format';
import type { ContentItem, ContentReference } from '@/lib/types';

/** The editor fields shared by "new" and "edit". */
export function ContentFields({ c, reference, area }: { c?: ContentItem; reference: ContentReference; area: 'research' | 'media' }) {
  const kinds = area === 'research' ? reference.researchKinds : reference.mediaKinds;
  const p = c?.id ?? 'new';
  return (
    <div className="stack-lg">
      <section className="card stack" aria-labelledby={`cf-main-${p}`}>
        <h2 id={`cf-main-${p}`} className="section-title">Content</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cf-kind">Type</label>
            <select id="cf-kind" name="kind" className="select" defaultValue={c?.kind ?? kinds[0]} disabled={!!c}>
              {kinds.map((k) => <option key={k} value={k}>{CONTENT_KIND[k]}</option>)}
            </select>
            {c ? <p className="muted small">The type is set when the item is created.</p> : null}
          </div>
          {area === 'media' ? (
            <div className="field">
              <label htmlFor="cf-series">Series <span className="muted">(optional)</span></label>
              <select id="cf-series" name="seriesKey" className="select" defaultValue={c?.seriesKey ?? ''}>
                <option value="">Not part of a series</option>
                {reference.series.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
            </div>
          ) : null}
          <div className="field"><label htmlFor="cf-author">Author or host</label><input id="cf-author" name="authorName" className="input" maxLength={120} defaultValue={c?.authorName} /></div>
        </div>
        <div className="field"><label htmlFor="cf-title">Title</label><input id="cf-title" name="title" className="input" required minLength={5} maxLength={200} defaultValue={c?.title} /></div>
        <div className="field"><label htmlFor="cf-summary">Summary</label><textarea id="cf-summary" name="summary" className="textarea" style={{ minHeight: 70 }} maxLength={400} defaultValue={c?.summary} /><p className="muted small">Shown in lists and at the top of the page. Up to 400 characters.</p></div>
        <div className="field">
          <label htmlFor="cf-body">{area === 'media' ? 'Article text or show notes' : 'Text'}</label>
          <textarea id="cf-body" name="body" className="textarea" style={{ minHeight: 260, fontFamily: 'inherit' }} maxLength={100000} defaultValue={c?.body} />
          <p className="muted small">Leave a blank line between paragraphs. Use ## for a heading, - for a bulleted list, **bold**, *italics* and [link text](https://…).</p>
        </div>
        {area === 'media' ? (
          <>
            <div className="field">
              <label htmlFor="cf-media">Audio or video link <span className="muted">(for podcasts and videos)</span></label>
              <input id="cf-media" name="mediaUrl" className="input" type="url" maxLength={500} defaultValue={c?.mediaUrl ?? ''} placeholder="https://www.youtube.com/watch?v=… or https://open.spotify.com/episode/…" />
              <p className="muted small">Embedded from the host; no upload needed. YouTube, Vimeo, Spotify and SoundCloud play on the page; other links open on the host&apos;s site.</p>
            </div>
            <div className="field"><label htmlFor="cf-tx">Transcript <span className="muted">(optional)</span></label><textarea id="cf-tx" name="transcript" className="textarea" style={{ minHeight: 120 }} maxLength={200000} defaultValue={c?.transcript} /></div>
          </>
        ) : null}
      </section>

      <section className="card stack" aria-labelledby={`cf-cat-${p}`}>
        <h2 id={`cf-cat-${p}`} className="section-title">Categories and search</h2>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
          <legend className="strong small" style={{ marginBottom: 6 }}>Topics</legend>
          <div className="row" style={{ gap: 14 }}>
            {reference.topics.map((t) => <label key={t.key} className="small" style={{ display: 'flex', gap: 6 }}><input type="checkbox" name="topics" value={t.key} defaultChecked={c?.topics.includes(t.key)} /> {t.name}</label>)}
          </div>
        </fieldset>
        <div className="form-grid">
          <div className="field"><label htmlFor="cf-sectors">Sectors</label><input id="cf-sectors" name="sectors" className="input" defaultValue={c?.sectors.join(', ')} placeholder="Manufacturing, Agriculture" /><p className="muted small">Separate with commas.</p></div>
          <div className="field"><label htmlFor="cf-tags">Tags</label><input id="cf-tags" name="tags" className="input" defaultValue={c?.tags.join(', ')} placeholder="procurement, supplier readiness" /></div>
        </div>
        <div className="field">
          <label htmlFor="cf-seo">Search description</label>
          <input id="cf-seo" name="seoDescription" className="input" maxLength={160} defaultValue={c?.seoDescription} />
          <p className="muted small">What search engines and social media show. Up to 160 characters.</p>
        </div>
        {c && c.status === 'draft' ? (
          <div className="field"><label htmlFor="cf-slug">Web address</label><input id="cf-slug" name="slug" className="input" defaultValue={c.slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={120} /><p className="muted small">/{area}/{c.slug}. Fixed once published.</p></div>
        ) : null}
      </section>

      <section className="card stack" aria-labelledby={`cf-ind-${p}`}>
        <h2 id={`cf-ind-${p}`} className="section-title">Consent and independence</h2>
        <div className="field">
          <label htmlFor="cf-consent">Guest release</label>
          <select id="cf-consent" name="guestConsent" className="select" defaultValue={c?.guestConsent ?? 'not_needed'} style={{ maxWidth: 420 }}>
            <option value="not_needed">No guest, or not needed</option>
            <option value="received">Signed release on file</option>
            <option value="not_received">Not yet received (cannot be reviewed or published)</option>
          </select>
        </div>
        <label className="small" style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="sponsored" defaultChecked={!!c?.sponsorName} /> This content is sponsored</label>
        <div className="field"><label htmlFor="cf-sponsor">Sponsor&apos;s name</label><input id="cf-sponsor" name="sponsorName" className="input" maxLength={120} defaultValue={c?.sponsorName ?? ''} style={{ maxWidth: 420 }} /></div>
        <p className="muted small">Readers see &ldquo;Sponsored by [name]. The sponsor had no editorial control.&rdquo; Sponsors and partners cannot edit or approve EGA content.</p>
      </section>
    </div>
  );
}
