import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A predictable error body: { error: { code, message } }.
 * The code is stable for clients; the message is plain language for people.
 */
export class AppError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, details?: unknown) {
    super({ error: { code, message, ...(details ? { details } : {}) } }, status);
  }
}

export const Errors = {
  unauthenticated: () => new AppError(HttpStatus.UNAUTHORIZED, 'unauthenticated', 'Sign in to continue.'),
  emailNotVerified: () => new AppError(HttpStatus.FORBIDDEN, 'email_not_verified', 'Verify your email address to continue.'),
  mfaRequired: () =>
    new AppError(HttpStatus.FORBIDDEN, 'mfa_required', 'This workspace needs two-step verification. Set it up in your account and sign in again.'),
  notMember: () => new AppError(HttpStatus.FORBIDDEN, 'not_a_member', 'You are not a member of this organisation.'),
  orgRequired: () =>
    new AppError(HttpStatus.BAD_REQUEST, 'organisation_required', 'Choose an organisation workspace (X-Org-Id header) for this request.'),
  forbidden: (permission: string) =>
    new AppError(HttpStatus.FORBIDDEN, 'forbidden', 'Your role does not allow this action.', { missing: permission }),
  notFound: (what: string) => new AppError(HttpStatus.NOT_FOUND, 'not_found', `${what} was not found.`),
  conflict: (code: string, message: string) => new AppError(HttpStatus.CONFLICT, code, message),
  invalid: (code: string, message: string, details?: unknown) => new AppError(HttpStatus.BAD_REQUEST, code, message, details),
};
