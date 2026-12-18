import { ActionForm, SubmitButton } from './forms';
import { VerificationBadge } from './ui';
import { requestVerification } from '@/app/app/actions';
import type { Organisation } from '@/lib/types';

export function VerificationCard({ org, canSubmit, reason }: { org: Organisation; canSubmit: boolean; reason?: string | null }) {
  return (
    <div className="card stack">
      <div className="between" style={{ alignItems: 'center' }}>
        <h2 className="section-title">Verification</h2>
        <VerificationBadge status={org.verificationStatus} />
      </div>
      {org.verificationStatus === 'verified' ? (
        <p className="muted">EGA has verified your organisation. Others can rely on your registered details.</p>
      ) : org.verificationStatus === 'pending' ? (
        <p className="muted">EGA is reviewing your organisation. You will see the outcome here.</p>
      ) : (
        <>
          <p className="muted">
            {org.type === 'smme'
              ? 'Verified businesses are trusted by buyers and funders. Upload your registration documents first, then ask EGA to verify you.'
              : 'Your organisation must be verified before SMMEs can find you in the directory and share their information with you.'}
          </p>
          {reason ? <div className="alert alert-warn">EGA&apos;s reason: {reason}</div> : null}
          {canSubmit ? (
            <ActionForm action={requestVerification.bind(null, org.id)}>
              <SubmitButton pendingText="Sending…">Ask EGA to verify us</SubmitButton>
            </ActionForm>
          ) : (
            <p className="small muted">Only your organisation&apos;s owner or administrator can ask for verification.</p>
          )}
        </>
      )}
    </div>
  );
}
