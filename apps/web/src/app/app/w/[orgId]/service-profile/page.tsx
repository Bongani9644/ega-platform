import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { FUNDING_TYPE, PARTNER_KIND } from '@/lib/format';
import { regions } from '@/lib/reference';
import { workspace } from '@/lib/workspace';
import { saveFunderProfile, savePartnerProfile } from '@/app/app/support-actions';

export const metadata = { title: 'Service profile' };
export const dynamic = 'force-dynamic';

interface PartnerProfile { kinds: string[]; services: string[]; regions: string[]; specialisations: string; description: string; fees: string; accepting: boolean }
interface FunderProfile { fundingTypes: string[]; minAmount: number | null; maxAmount: number | null; sectors: string[]; regions: string[]; description: string; readinessGuidance: string }

const check = { display: 'flex', gap: 8, alignItems: 'flex-start' } as const;

export default async function ServiceProfile({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (w.org.type !== 'partner' && w.org.type !== 'funder') return <EmptyState title="Service profiles are for development partners and funders" />;
  const rs = await regions(w.org.countryCode);
  const notice = w.org.verificationStatus !== 'verified'
    ? <div role="note" className="alert alert-warn">Your profile appears in the support directory once EGA has verified your organisation.</div> : null;

  if (w.org.type === 'partner') {
    const [p, interventions] = await Promise.all([
      api<PartnerProfile | null>('/v1/partner-profile', { orgId }),
      api<{ key: string; name: string; isActive: boolean }[]>('/v1/edif/interventions', { orgId }),
    ]);
    const can = w.can('partner.profile.manage');
    return (
      <>
        <PageHeader title="Service profile" lead="How businesses find you in the support directory: what kind of partner you are, the support you offer and where." />
        {notice}
        <ActionForm action={savePartnerProfile.bind(null, orgId)} className="stack-lg" aria-label="Service profile">
          <fieldset className="card stack" disabled={!can}>
            <legend className="section-title">What kind of partner you are</legend>
            <div className="form-grid" style={{ gap: 8 }}>{Object.entries(PARTNER_KIND).map(([k, v]) => <label key={k} className="small" style={check}><input type="checkbox" name="kinds" value={k} defaultChecked={p?.kinds.includes(k)} /> {v}</label>)}</div>
          </fieldset>
          <fieldset className="card stack" disabled={!can}>
            <legend className="section-title">Services</legend>
            <p className="muted small">These match the EDIF intervention library, so businesses whose development plan needs them can find you.</p>
            <div className="form-grid" style={{ gap: 8 }}>{interventions.filter((i) => i.isActive).map((i) => <label key={i.key} className="small" style={check}><input type="checkbox" name="services" value={i.key} defaultChecked={p?.services.includes(i.key)} /> {i.name}</label>)}</div>
          </fieldset>
          <fieldset className="card stack" disabled={!can}>
            <legend className="section-title">Where you work</legend>
            <div className="form-grid" style={{ gap: 8 }}>{rs.map((r) => <label key={r.code} className="small" style={check}><input type="checkbox" name="regions" value={r.code} defaultChecked={p?.regions.includes(r.code)} /> {r.name}</label>)}</div>
            <p className="muted small">Leave all unticked if you work everywhere, including online.</p>
          </fieldset>
          <fieldset className="card stack" disabled={!can}>
            <legend className="section-title">About your support</legend>
            <div className="field"><label htmlFor="sp-desc">Description</label><textarea id="sp-desc" name="description" className="textarea" maxLength={3000} defaultValue={p?.description} /></div>
            <div className="field"><label htmlFor="sp-spec">Areas of specialisation</label><input id="sp-spec" name="specialisations" className="input" maxLength={1000} defaultValue={p?.specialisations} placeholder="For example: costing and pricing for small manufacturers" /></div>
            <div className="field"><label htmlFor="sp-fees">Fees</label><input id="sp-fees" name="fees" className="input" maxLength={500} defaultValue={p?.fees} placeholder="For example: free through sponsored programmes; otherwise quoted" /></div>
            <label className="small" style={check}><input type="checkbox" name="accepting" defaultChecked={p ? p.accepting : true} /> We are taking on new businesses</label>
          </fieldset>
          {can ? <div><SubmitButton>Save profile</SubmitButton></div> : <p className="muted small">Only a partner admin can change the profile.</p>}
        </ActionForm>
      </>
    );
  }

  const f = await api<FunderProfile | null>('/v1/funder-profile', { orgId });
  const can = w.can('funder.profile.manage');
  return (
    <>
      <PageHeader title="Funding profile" lead="How businesses find you in the support directory: the funding you offer, typical amounts and how to get ready to apply." />
      {notice}
      <ActionForm action={saveFunderProfile.bind(null, orgId)} className="stack-lg" aria-label="Funding profile">
        <fieldset className="card stack" disabled={!can}>
          <legend className="section-title">Types of funding</legend>
          <div className="form-grid" style={{ gap: 8 }}>{Object.entries(FUNDING_TYPE).map(([k, v]) => <label key={k} className="small" style={check}><input type="checkbox" name="fundingTypes" value={k} defaultChecked={f?.fundingTypes.includes(k)} /> {v}</label>)}</div>
        </fieldset>
        <fieldset className="card stack" disabled={!can}>
          <legend className="section-title">Amounts, sectors and regions</legend>
          <div className="form-grid">
            <div className="field"><label htmlFor="fp-min">Smallest amount (rand)</label><input id="fp-min" name="minAmount" className="input" inputMode="decimal" defaultValue={f?.minAmount ?? ''} /></div>
            <div className="field"><label htmlFor="fp-max">Largest amount (rand)</label><input id="fp-max" name="maxAmount" className="input" inputMode="decimal" defaultValue={f?.maxAmount ?? ''} /></div>
            <div className="field"><label htmlFor="fp-sec">Sectors</label><input id="fp-sec" name="sectors" className="input" defaultValue={f?.sectors.join(', ')} placeholder="Manufacturing, Agriculture" /></div>
          </div>
          <div className="form-grid" style={{ gap: 8 }}>{rs.map((r) => <label key={r.code} className="small" style={check}><input type="checkbox" name="regions" value={r.code} defaultChecked={f?.regions.includes(r.code)} /> {r.name}</label>)}</div>
        </fieldset>
        <fieldset className="card stack" disabled={!can}>
          <legend className="section-title">About your funding</legend>
          <div className="field"><label htmlFor="fp-desc">Description</label><textarea id="fp-desc" name="description" className="textarea" maxLength={3000} defaultValue={f?.description} /></div>
          <div className="field"><label htmlFor="fp-ready">How to get ready to apply</label><textarea id="fp-ready" name="readinessGuidance" className="textarea" maxLength={6000} defaultValue={f?.readinessGuidance} placeholder="The documents, records and track record you look for." /></div>
        </fieldset>
        {can ? <div><SubmitButton>Save profile</SubmitButton></div> : <p className="muted small">Only a funder admin can change the profile.</p>}
      </ActionForm>
      <p className="muted small">Publish specific funding opportunities, with eligibility and required documents, on the Opportunities page.</p>
    </>
  );
}
