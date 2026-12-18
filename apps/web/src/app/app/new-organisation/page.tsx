import Link from 'next/link';
import { ActionForm, SubmitButton } from '@/components/forms';
import { OrgFields } from '@/components/org-fields';
import { PlainShell } from '@/components/plain-shell';
import { api } from '@/lib/api';
import { countries, industryOptions, regions } from '@/lib/reference';
import type { Me } from '@/lib/types';
import { registerOrganisation } from '../actions';

export const metadata = { title: 'Register your organisation' };

const TYPES = [
  ['smme', 'Small or growing business (SMME)', 'Build your Business Passport, find opportunities and apply.'],
  ['corporate', 'Corporate', 'Run enterprise and supplier development programmes and find suppliers.'],
  ['partner', 'Development partner', 'Advise, mentor and train businesses on programmes.'],
  ['funder', 'Funder', 'Offer finance and review applications.'],
] as const;

export default async function NewOrganisation() {
  const [me, cs, rs, inds] = await Promise.all([api<Me>('/v1/me'), countries(), regions('ZA'), industryOptions()]);
  const za = cs.find((c) => c.code === 'ZA')!;
  const comingSoon = cs.filter((c) => !c.isActive).map((c) => c.name);
  return (
    <PlainShell email={me.user.email}>
      <div className="stack-lg">
        <div>
          <p className="eyebrow">{me.workspaces.length ? <Link href="/app">← Your workspaces</Link> : 'Welcome to EGA Connect'}</p>
          <h1 className="page-title">Register your organisation</h1>
          <p className="lead">You will be its owner and can invite your team afterwards. EGA verifies organisations before others rely on their details.</p>
        </div>
        <ActionForm action={registerOrganisation} className="card stack-lg">
          <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="section-title" style={{ marginBottom: 12 }}>What kind of organisation is it?</legend>
            <div className="grid-2" style={{ gap: 12 }}>
              {TYPES.map(([value, label, help], i) => (
                <label key={value} className="choice">
                  <input type="radio" name="type" value={value} defaultChecked={i === 0} required />
                  <span>
                    <span className="strong" style={{ display: 'block' }}>{label}</span>
                    <span className="muted small">{help}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <hr className="rule" />
          <div className="stack">
            <h2 className="section-title">Organisation details</h2>
            <input type="hidden" name="countryCode" value="ZA" />
            <p className="muted small">
              Country: South Africa. {comingSoon.length ? `${comingSoon.join(', ')} will open later.` : ''}
            </p>
            <OrgFields regions={rs} industries={inds} regionsLabel={za.regionsLabel} registrationExample={za.registrationNumberExample} />
          </div>
          <div className="row">
            <SubmitButton pendingText="Registering…">Register organisation</SubmitButton>
          </div>
        </ActionForm>
      </div>
    </PlainShell>
  );
}
