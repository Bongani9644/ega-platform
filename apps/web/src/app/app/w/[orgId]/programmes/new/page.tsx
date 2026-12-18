import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/forms';
import { ProgrammeFields } from '@/components/programme';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { Opportunity, ProgrammeReference } from '@/lib/types';
import { workspace } from '@/lib/workspace';
import { createProgramme } from '@/app/app/programme-actions';

export const metadata = { title: 'Create a programme' };

export default async function NewProgramme({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  if (!w.can('programmes.manage')) notFound();
  const [reference, opportunities] = await Promise.all([
    api<ProgrammeReference>('/v1/programme-reference', { orgId }),
    api<Opportunity[]>('/v1/opportunities/mine', { orgId }),
  ]);
  return (
    <>
      <PageHeader eyebrow={<Link href={`/app/w/${orgId}/programmes`}>Programmes</Link>} title="Create a programme" lead="Save it as a draft and come back, or start it now. You can enrol businesses once it is running." />
      <ActionForm action={createProgramme.bind(null, orgId)} className="stack-lg" aria-label="Programme builder">
        <ProgrammeFields reference={reference} opportunities={opportunities} />
        <div className="row">
          <SubmitButton name="intent" value="draft" className="btn btn-secondary">Save draft</SubmitButton>
          <SubmitButton name="intent" value="start" pendingText="Starting…">Save and start the programme</SubmitButton>
        </div>
      </ActionForm>
    </>
  );
}
