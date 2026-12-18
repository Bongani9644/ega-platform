import { ActionForm, SubmitButton } from '@/components/forms';
import { OrgFields } from '@/components/org-fields';
import { VerificationCard } from '@/components/verification-card';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, ORG_TYPE_LABEL } from '@/lib/format';
import { countries, industryOptions, regions } from '@/lib/reference';
import type { AuditEvent } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { updateOrganisation } from '@/app/app/actions';

export const metadata = { title: 'Organisation' };

export default async function OrganisationPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const org = w.org;
  const [cs, rs, inds] = await Promise.all([countries(), regions(org.countryCode), industryOptions()]);
  const country = cs.find((c) => c.code === org.countryCode);
  const events = w.can('org.audit.read') ? await api<AuditEvent[]>('/v1/audit-events?limit=50', { orgId }) : [];
  const lastDecision = events.find((e) => e.action === 'verification.rejected' || e.action === 'verification.info_requested');

  return (
    <>
      <PageHeader title="Organisation" lead={`${ORG_TYPE_LABEL[org.type]} · ${country?.name ?? org.countryCode} · registered ${formatDate(org.createdAt)}`} />
      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)' }}>
        {w.can('org.profile.update') ? (
          <ActionForm action={updateOrganisation.bind(null, orgId)} className="card stack-lg" aria-label="Organisation details">
            <h2 className="section-title">Details</h2>
            <OrgFields
              regions={rs}
              industries={inds}
              regionsLabel={country?.regionsLabel ?? 'Region'}
              registrationExample={country?.registrationNumberExample ?? null}
              values={org}
              lockRegistration={org.verificationStatus === 'verified'}
            />
            <div><SubmitButton>Save changes</SubmitButton></div>
          </ActionForm>
        ) : (
          <div className="card stack">
            <h2 className="section-title">Details</h2>
            <dl className="stack small" style={{ margin: 0 }}>
              {[['Registered name', org.legalName], ['Trading name', org.tradingName], ['Registration number', org.registrationNumber], ['Website', org.website]].map(([k, v]) => (
                <div key={k}><dt className="muted">{k}</dt><dd style={{ margin: 0 }}>{v || '—'}</dd></div>
              ))}
            </dl>
            <p className="small muted">Only owners, members with edit rights or administrators can change these details.</p>
          </div>
        )}
        {org.type !== 'ega' ? <VerificationCard org={org} canSubmit={w.can('org.verification.submit')} reason={lastDecision?.metadata.reason as string | undefined} /> : null}
      </div>
    </>
  );
}
