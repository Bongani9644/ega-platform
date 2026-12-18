import Link from 'next/link';
import { ContentFields } from '@/components/content-form';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { ContentReference } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { createContent } from '@/app/app/content-actions';

export const metadata = { title: 'New content' };

export default async function NewContent({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ area?: string }> }) {
  const { orgId } = await params;
  const area = (await searchParams).area === 'research' ? 'research' : 'media';
  const w = await workspace(orgId);
  if (!w.can('content.write')) return <EmptyState title="Your role does not include the content studio" />;
  const reference = await api<ContentReference>('/v1/content-reference');
  return (
    <>
      <PageHeader eyebrow={<Link href={`/app/w/${orgId}/content`}>Research and media</Link>} title={area === 'research' ? 'New research item' : 'New media item'} lead="It starts as a draft that only EGA editors see." />
      <ActionForm action={createContent.bind(null, orgId)} className="stack-lg" aria-label="New content">
        <ContentFields reference={reference} area={area} />
        <div><SubmitButton>Save draft</SubmitButton></div>
      </ActionForm>
    </>
  );
}
