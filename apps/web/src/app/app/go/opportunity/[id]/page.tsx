import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import type { Me } from '@/lib/types';

/** From a public listing into the right place: the person's SMME workspace, or registering one. */
export default async function GoToOpportunity({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/app');
  const me = await api<Me>('/v1/me');
  const smme = me.workspaces.find((w) => w.type === 'smme');
  redirect(smme ? `/app/w/${smme.organisationId}/opportunities/${id}` : '/app/new-organisation');
}
