import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import type { Response } from 'express';

/**
 * Every error leaves the API in one shape: { error: { code, message, details? } }.
 * Validation problems list the fields; database permission refusals become 403;
 * anything unexpected is logged and returned as a plain 500 without internals.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as { issues: { path: (string | number)[]; message: string }[] };
      const issues = zodError.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return res.status(HttpStatus.BAD_REQUEST).json({
        error: { code: 'validation_failed', message: 'Some fields need attention.', details: issues },
      });
    }

    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null && 'error' in body && typeof (body as { error: unknown }).error === 'object') {
        return res.status(exception.getStatus()).json(body);
      }
      const message = typeof body === 'string' ? body : ((body as { message?: string }).message ?? exception.message);
      if (exception.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE) {
        return res.status(413).json({ error: { code: 'file_too_large', message: 'Files can be up to 15 MB.' } });
      }
      const code = exception.getStatus() === 404 ? 'not_found' : 'http_error';
      return res.status(exception.getStatus()).json({ error: { code, message: String(message) } });
    }

    const pgCode = (exception as { code?: string })?.code;
    if (pgCode === '42501') {
      // Row-level security or a column grant refused the change.
      return res.status(HttpStatus.FORBIDDEN).json({ error: { code: 'forbidden', message: 'You do not have access to change this record.' } });
    }

    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: { code: 'internal_error', message: 'Something went wrong on our side. Try again, and contact support if it keeps happening.' },
    });
  }
}
