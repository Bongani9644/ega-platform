export const dynamic = 'force-dynamic';

import { ActionForm, SubmitButton } from '@/components/forms';
import { PlainShell } from '@/components/plain-shell';
import { currentUser } from '@/lib/api';
import { acceptInvitation } from '@/app/app/actions';

export const metadata = { title: 'Accept invitation' };

export default async function AcceptInvitation({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const user = await currentUser();
  return (
    <PlainShell email={user?.email}>
      <div className="card stack" style={{ maxWidth: 560 }}>
        <h1 className="page-title">Join an organisation</h1>
        {token ? (
          <>
            <p className="muted">
              You are signed in as <strong>{user?.email}</strong>. The invitation must have been sent to this email address.
            </p>
            <ActionForm action={acceptInvitation}>
              <input type="hidden" name="token" value={token} />
              <SubmitButton pendingText="Joining…">Accept invitation</SubmitButton>
            </ActionForm>
          </>
        ) : (
          <p className="muted">This link is incomplete. Open the link from your invitation email again.</p>
        )}
      </div>
    </PlainShell>
  );
}
