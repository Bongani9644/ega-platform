import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { workspace } from '@/lib/workspace';
import { sendPrivacyRequest } from '@/app/app/privacy-actions';

export const metadata = { title: 'Your data and privacy' };
export const dynamic = 'force-dynamic';

interface Req { id: string; scope: string; organisationName: string | null; kind: string; details: string; status: string; response: string; dueOn: string; createdAt: string; completedAt: string | null }

const KIND: Record<string, string> = { correction: 'Correct something', objection: 'Stop using my data for a purpose', deletion: 'Delete', other: 'Something else' };
const STATUS: Record<string, { label: string; tone: string }> = {
  received: { label: 'Received', tone: 'badge badge-yellow' }, in_progress: { label: 'Being handled', tone: 'badge badge-yellow' },
  completed: { label: 'Completed', tone: 'badge badge-green' }, declined: { label: 'Declined', tone: 'badge' },
};

export default async function Privacy({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const requests = await api<Req[]>('/v1/privacy/requests', { orgId });
  const owner = w.can('privacy.request');
  return (
    <>
      <PageHeader title="Your data and privacy" lead="See and download what EGA Connect holds, and ask EGA to correct it, stop using it or delete it. EGA's Information Officer answers within 30 days." />
      <section className="card stack" aria-labelledby="pv-dl">
        <h2 id="pv-dl" className="section-title">Download your data</h2>
        <div className="row">
          {owner ? <a className="btn btn-primary" href={`/files/${orgId}/privacy-export`}>Everything about {w.org.tradingName ?? w.org.legalName}</a> : null}
          <a className="btn btn-secondary" href={`/files/${orgId}/privacy-export?scope=me`}>Everything about me</a>
        </div>
        <p className="muted small">A file you can open in any text editor or import into other software. Document files are listed in it; download them from Documents.{owner ? '' : ' Only owners and administrators can download the organisation\'s data.'}</p>
      </section>
      <ActionForm action={sendPrivacyRequest.bind(null, orgId)} className="card stack" aria-label="Make a request" resetOnSuccess>
        <h2 className="section-title">Make a request</h2>
        <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="strong small" style={{ marginBottom: 6 }}>About</legend>
          {owner && w.org.type !== 'ega' ? <label className="small" style={{ display: 'flex', gap: 6 }}><input type="radio" name="scope" value="organisation" defaultChecked /> {w.org.tradingName ?? w.org.legalName}</label> : null}
          <label className="small" style={{ display: 'flex', gap: 6 }}><input type="radio" name="scope" value="personal" defaultChecked={!owner || w.org.type === 'ega'} /> Me personally</label>
        </fieldset>
        <div className="field" style={{ maxWidth: 420 }}>
          <label htmlFor="pv-kind">What you would like</label>
          <select id="pv-kind" name="kind" className="select">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
        <div className="field"><label htmlFor="pv-det">Details</label><textarea id="pv-det" name="details" className="textarea" required minLength={10} maxLength={4000} placeholder="What should change, or why." /></div>
        <p className="muted small">Deleting an organisation removes its Business Passport, documents, sharing and team, and closes the workspace. EGA keeps its audit trail and records it must keep by law. Deleting yourself removes your name and email and ends your access to every workspace.</p>
        <div><SubmitButton>Send to EGA</SubmitButton></div>
      </ActionForm>
      {requests.length ? (
        <section className="card stack" aria-labelledby="pv-req">
          <h2 id="pv-req" className="section-title">Your requests</h2>
          {requests.map((r) => (
            <article key={r.id} className="stack" style={{ gap: 4, borderTop: '1px solid var(--grey-200)', paddingTop: 10 }}>
              <div className="between" style={{ alignItems: 'center' }}>
                <p className="strong">{KIND[r.kind]} · {r.scope === 'personal' ? 'me personally' : r.organisationName}</p>
                <span className={STATUS[r.status].tone}>{STATUS[r.status].label}</span>
              </div>
              <p className="small">{r.details}</p>
              <p className="muted small">Sent {formatDate(r.createdAt)}{r.completedAt ? ` · answered ${formatDate(r.completedAt)}` : ` · answer due by ${formatDate(r.dueOn)}`}</p>
              {r.response ? <p className="small"><span className="strong">EGA&apos;s answer: </span>{r.response}</p> : null}
            </article>
          ))}
        </section>
      ) : null}
      <p className="muted small">If you are not satisfied with EGA&apos;s answer, you may complain to the Information Regulator (South Africa).</p>
    </>
  );
}
