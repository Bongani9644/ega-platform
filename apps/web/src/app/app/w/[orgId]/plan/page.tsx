import { redirect } from 'next/navigation';
import { EmptyState } from '@/components/ui';
import { api } from '@/lib/api';

export const metadata = { title: 'Development plan' };

export default async function PlanHome({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const plans = await api<{ id: string; status: string }[]>('/v1/edif/plans', { orgId });
  const current = plans.find((p) => p.status === 'active') ?? plans[0];
  if (current) redirect(`/app/w/${orgId}/plan/${current.id}`);
  return (
    <EmptyState title="No development plan yet" action={{ href: `/app/w/${orgId}/assessment`, label: 'Go to your assessment' }}>
      Your development plan is created from a completed assessment, starting with the dimensions that most need attention.
    </EmptyState>
  );
}
