import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { workspace } from '@/lib/workspace';
import { changeRole, inviteMember, removeMember } from '@/app/app/actions';

export const metadata = { title: 'Team' };

interface Member { id: string; userId: string; fullName: string; email: string; roleKey: string; roleName: string; status: string; joinedAt: string }
interface Invitation { id: string; email: string; roleKey: string; expiresAt: string }
interface Role { key: string; name: string; description: string; permissions: string[] }

export default async function Team({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const w = await workspace(orgId);
  const canManage = w.can('org.members.manage');
  const [{ members, invitations }, roles] = await Promise.all([
    w.can('org.members.read') ? api<{ members: Member[]; invitations: Invitation[] }>('/v1/organisations/current/members', { orgId }) : Promise.resolve({ members: [], invitations: [] }),
    api<Role[]>('/v1/organisations/current/roles', { orgId }),
  ]);
  const roleName = (k: string) => roles.find((r) => r.key === k)?.name ?? k;

  return (
    <>
      <PageHeader title="Team" lead="Everyone who can act for your organisation, and what each person may do." />
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Joined</th>{canManage ? <th scope="col"><span className="sr-only">Actions</span></th> : null}</tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td><span className="strong" style={{ display: 'block' }}>{m.fullName || m.email}</span><span className="muted small">{m.email}{m.userId === w.me.user.id ? ' · you' : ''}</span></td>
                  <td>
                    {canManage ? (
                      <ActionForm action={changeRole.bind(null, orgId, m.id)} className="row" aria-label={`Change role for ${m.email}`}>
                        <label className="sr-only" htmlFor={`role-${m.id}`}>Role</label>
                        <select id={`role-${m.id}`} name="roleKey" className="select" defaultValue={m.roleKey} style={{ width: 'auto' }}>
                          {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                        </select>
                        <SubmitButton className="btn btn-secondary btn-small">Change</SubmitButton>
                      </ActionForm>
                    ) : (
                      m.roleName
                    )}
                  </td>
                  <td className="muted">{formatDate(m.joinedAt)}</td>
                  {canManage ? (
                    <td>
                      <ActionForm action={removeMember.bind(null, orgId, m.id)} confirm={`Remove ${m.email} from this organisation? They lose access immediately.`}>
                        <SubmitButton className="btn btn-danger btn-small" pendingText="Removing…">Remove</SubmitButton>
                      </ActionForm>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {canManage ? (
        <div className="grid-2">
          <ActionForm action={inviteMember.bind(null, orgId)} className="card stack" resetOnSuccess aria-label="Invite someone">
            <h2 className="section-title">Invite someone</h2>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <input id="email" name="email" type="email" className="input" required autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="roleKey">Role</label>
              <select id="roleKey" name="roleKey" className="select" defaultValue={roles.find((r) => !/owner|admin/.test(r.key))?.key}>
                {roles.map((r) => <option key={r.key} value={r.key}>{r.name}: {r.description}</option>)}
              </select>
            </div>
            <div><SubmitButton pendingText="Sending…">Send invitation</SubmitButton></div>
          </ActionForm>
          <div className="card stack">
            <h2 className="section-title">Open invitations</h2>
            {invitations.length ? (
              <ul className="stack small" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
                {invitations.map((i) => <li key={i.id}><strong>{i.email}</strong> · {roleName(i.roleKey)} · expires {formatDate(i.expiresAt)}</li>)}
              </ul>
            ) : <p className="muted">None.</p>}
            {w.org.type === 'smme' ? <p className="small muted">Only owners can grant or withdraw data sharing.</p> : null}
          </div>
        </div>
      ) : (
        <p className="muted small">Only your organisation&apos;s owner or administrator can invite people or change roles.</p>
      )}
    </>
  );
}
