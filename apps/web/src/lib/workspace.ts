import 'server-only';
import { cache } from 'react';
import { api, ApiError } from './api';
import type { Me, Organisation } from './types';

export type WorkspaceResult =
  | { ok: true; me: Me; org: Organisation; role: Me['workspaces'][number]; permissions: string[] }
  | { ok: false; reason: 'mfa_required' | 'not_a_member'; me: Me };

/** The signed-in user and the organisation workspace in the URL. Cached for one request. */
export const getWorkspace = cache(async (orgId: string): Promise<WorkspaceResult> => {
  const me = await api<Me>('/v1/me');
  const role = me.workspaces.find((w) => w.organisationId === orgId);
  if (!role) return { ok: false, reason: 'not_a_member', me };
  try {
    const org = await api<Organisation>('/v1/organisations/current', { orgId });
    const roles = await api<{ key: string; permissions: string[] }[]>('/v1/organisations/current/roles', { orgId });
    return { ok: true, me, org, role, permissions: roles.find((r) => r.key === role.roleKey)?.permissions ?? [] };
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'mfa_required' || err.code === 'not_a_member')) return { ok: false, reason: err.code, me };
    throw err;
  }
});

/** For pages: the workspace, which the layout has already checked. */
export async function workspace(orgId: string) {
  const w = await getWorkspace(orgId);
  if (!w.ok) throw new Error('workspace not available');
  return { ...w, can: (p: string) => w.permissions.includes(p) };
}
