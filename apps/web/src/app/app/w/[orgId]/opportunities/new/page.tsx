import Link from 'next/link';
import { OpportunityForm } from '@/components/opportunity-form';
import { EmptyState, PageHeader } from '@/components/ui';
import { documentCategories, industryOptions, regions } from '@/lib/reference';
import { workspace } from '@/lib/workspace';
import { saveOpportunity } from '@/app/app/actions';

export const metadata = { title: 'New opportunity' };

export default async function NewOpportunity({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (!w.can('opportunities.publish')) return <EmptyState title="Your role cannot create opportunities" />;
  const [rs, inds, cats] = await Promise.all([regions(w.org.countryCode), industryOptions(), documentCategories()]);
  return (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/opportunities`}>← Opportunities</Link></p>
      <PageHeader title="New opportunity" lead="Saved as a draft. Nobody outside your organisation sees it until you publish." />
      <OpportunityForm action={saveOpportunity.bind(null, orgId, null, false)} locked={false} regions={rs} industries={inds} categories={cats.filter((c) => !c.countryCode || c.countryCode === w.org.countryCode)} />
    </>
  );
}
