'use client';

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type ReactNode } from 'react';
import { initialState, type ActionState } from '@/lib/action-state';

type Action = (state: ActionState, formData: FormData) => Promise<ActionState>;

const PendingContext = createContext(false);

/**
 * A form bound to a Server Action, with plain-language success and error messages.
 * It submits through a transition rather than the form `action` prop, so what people typed
 * stays in the form when the server returns an error (React resets forms after an `action`).
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  confirm,
  'aria-label': ariaLabel,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Ask before submitting, for actions that remove access or data. */
  confirm?: string;
  'aria-label'?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, initialState);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      className={className}
      aria-label={ariaLabel}
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        if (confirm && !window.confirm(confirm)) return;
        // Include the button that was pressed, so one form can offer, say, Save draft and Submit.
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const data = new FormData(e.currentTarget, submitter);
        startTransition(() => dispatch(data));
      }}
    >
      <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
      <Feedback state={state} />
    </form>
  );
}

export function Feedback({ state }: { state: ActionState }) {
  if (!state.error && !state.ok) return null;
  return (
    <div role={state.error ? 'alert' : 'status'} className={`alert ${state.error ? 'alert-error' : 'alert-success'}`} style={{ marginTop: 12 }}>
      {state.error ?? state.ok}
      {state.detail ? (
        <div className="small" style={{ marginTop: 6, wordBreak: 'break-all' }}>
          {state.detail}
        </div>
      ) : null}
    </div>
  );
}

export function SubmitButton({ children, className = 'btn btn-primary', pendingText = 'Saving…', name, value }: { children: ReactNode; className?: string; pendingText?: string; name?: string; value?: string }) {
  const pending = useContext(PendingContext);
  return (
    <button type="submit" className={className} disabled={pending} aria-disabled={pending} name={name} value={value}>
      {pending ? pendingText : children}
    </button>
  );
}
