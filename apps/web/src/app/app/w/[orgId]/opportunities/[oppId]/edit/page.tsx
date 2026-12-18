import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpportunityForm } from '@/components/opportunity-form';
import { EmptyState, PageHeader } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { documentCategories, industryOptions, regions } from '@/lib/reference';
import type { Opportunity } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { saveOpportunity } from '@/app/app/actions';

export const metadata = { title: 'Edit opportunity' };

export default async function EditOpportunity({ params }: { params: Promise<{ orgId: string; oppId: string }> }) {
  const { orgId, oppId } = await params;
  const w = await workspace(orgId);
  if (!w.can('opportunities.publish')) return <EmptyState title="Your role cannot change opportunities" />;
  const mine = await api<Opportunity[]>('/v1/opportunities/mine', { orgId }).catch((e) => { if (e instanceof ApiError) notFound(); throw e; });
  const o = mine.find((x) => x.id === oppId);
  if (!o) notFound();
  if (o.status === 'closed' || o.status === 'cancelled') return <EmptyState title="Closed or cancelled opportunities cannot be changed" />;
  const [rs, inds, cats] = await Promise.all([regions(w.org.countryCode), industryOptions(), documentCategories()]);
  const locked = (o.applications ?? 0) > 0;
  return (
    <>
      <p className="small"><Link href={`/app/w/${orgId}/opportunities/${oppId}`}>← {o.title}</Link></p>
      <PageHeader title="Edit opportunity" />
      <OpportunityForm action={saveOpportunity.bind(null, orgId, oppId, locked)} o={o} locked={locked} regions={rs} industries={inds} categories={cats.filter((c) => !c.countryCode || c.countryCode === w.org.countryCode)} />
    </>
  );
}
