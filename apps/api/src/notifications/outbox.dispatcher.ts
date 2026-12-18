import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { DATABASE, type Database } from '../database/database';
import { EMAIL_SENDER, type EmailSender } from './email.port';

const MAX_ATTEMPTS = 5;

/**
 * Sends queued email through the configured provider. Runs as the database owner, outside
 * any request, because the outbox is not readable by the request role. Safe to run in several
 * API instances at once (rows are claimed with SKIP LOCKED).
 */
@Injectable()
export class OutboxDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('EmailOutbox');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return; // tests call dispatch() directly
    if (!this.sender.configured) {
      this.logger.warn('No email provider configured: email stays in the outbox until one is set up.');
      return;
    }
    this.timer = setInterval(() => void this.dispatch().catch((e) => this.logger.error(e)), 30_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sends up to `limit` queued messages. Returns how many were sent. */
  async dispatch(limit = 25): Promise<number> {
    if (!this.sender.configured) return 0;
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string; to_email: string; subject: string; body_text: string; attempts: number }>(
        `select id, to_email, subject, body_text, attempts from notify.email_outbox
          where status = 'queued' order by created_at limit $1 for update skip locked`,
        [limit],
      );
      let sent = 0;
      for (const m of rows) {
        try {
          await this.sender.send({ to: m.to_email, subject: m.subject, text: m.body_text.replaceAll('{{APP_URL}}', this.env.WEB_APP_URL) });
          await tx.query(`update notify.email_outbox set status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = null where id = $1`, [m.id]);
          sent++;
        } catch (err) {
          const failed = m.attempts + 1 >= MAX_ATTEMPTS;
          await tx.query(`update notify.email_outbox set attempts = attempts + 1, last_error = $2, status = $3 where id = $1`, [
            m.id,
            String((err as Error).message).slice(0, 500),
            failed ? 'failed' : 'queued',
          ]);
        }
      }
      return sent;
    });
  }
}
