import { Logger } from '@nestjs/common';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Port for the email provider (ADR-08). All email is first written to notify.email_outbox in the
 * same transaction as the change that caused it; the dispatcher hands queued messages to this port.
 * A provider (Azure Communication Services, Amazon SES, SendGrid or SMTP) plugs in as an adapter
 * once EGA chooses one and verifies its sending domain. Until then mail waits in the outbox.
 */
export interface EmailSender {
  readonly configured: boolean;
  readonly name: string;
  send(message: OutgoingEmail): Promise<void>;
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

/** No provider yet: the dispatcher leaves everything queued. */
export class NoEmailSender implements EmailSender {
  readonly configured = false;
  readonly name = 'none';
  async send(): Promise<void> {
    throw new Error('no email provider configured');
  }
}

/** Development and tests only: records messages and writes them to the log instead of sending. */
export class LogEmailSender implements EmailSender {
  readonly configured = true;
  readonly name = 'log';
  readonly sent: OutgoingEmail[] = [];
  private readonly logger = new Logger('Email');
  async send(message: OutgoingEmail) {
    this.sent.push(message);
    this.logger.log(`[dev email] "${message.subject}" → ${message.to}`);
  }
}
