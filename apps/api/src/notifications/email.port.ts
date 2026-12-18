import { HttpStatus, Logger } from '@nestjs/common';
import { AppError } from '../common/errors';

export interface EmailMessage {
  to: string;
  template: 'invitation' | 'verification_decision';
  data: Record<string, string>;
}

/**
 * Port for transactional email (ADR-08). Real providers (Azure Communication Services,
 * Amazon SES, SendGrid) plug in as adapters once EGA supplies credentials and a verified domain.
 */
export interface EmailPort {
  readonly configured: boolean;
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_PORT = Symbol('EMAIL_PORT');

/** Development and tests: writes the message to the log instead of sending it. Never used in production. */
export class LogEmailAdapter implements EmailPort {
  readonly configured = true;
  readonly sent: EmailMessage[] = [];
  private readonly logger = new Logger('Email');
  async send(message: EmailMessage) {
    this.sent.push(message);
    this.logger.log(`[dev email] ${message.template} → ${message.to}`);
  }
}

/** Production with no provider set up: fails clearly instead of pretending to send. */
export class NotConfiguredEmailAdapter implements EmailPort {
  readonly configured = false;
  async send(): Promise<void> {
    throw new AppError(
      HttpStatus.SERVICE_UNAVAILABLE,
      'email_not_configured',
      'Email sending is not set up yet. An administrator must configure an email provider.',
    );
  }
}
