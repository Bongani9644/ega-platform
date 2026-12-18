import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { DATABASE, type Database } from '../database/database';

/**
 * Hourly housekeeping, run as the database owner outside any request:
 *  - closes published opportunities whose closing date has passed;
 *  - reminds SMMEs about unsubmitted applications 7 days and 1 day before closing.
 * Reminders carry a dedupe key, so running the job twice (or on several API instances) never repeats one.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Jobs');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return; // tests call run() directly
    const tick = () => void this.run().catch((e) => this.logger.error(e));
    setTimeout(tick, 10_000).unref();
    this.timer = setInterval(tick, 60 * 60 * 1000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()) {
    return this.db.transaction(async (tx) => {
      const { rows: closedRows } = await tx.query(`update opp.opportunity set status = 'closed' where status = 'published' and closes_at <= $1 returning id`, [now]);
      const closed = closedRows.length;
      let reminders = 0;
      for (const [days, key] of [[7, '7d'], [1, '1d']] as const) {
        const { rows } = await tx.query<{ id: string; org_id: string; title: string; closes_at: string }>(
          `select a.id, a.org_id, o.title, o.closes_at from apply.application a join opp.opportunity o on o.id = a.opportunity_id
            where a.status = 'draft' and o.status = 'published' and o.closes_at > $1 and o.closes_at <= $1 + make_interval(days => $2)`,
          [now, days],
        );
        for (const a of rows) {
          const when = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Johannesburg' }).format(new Date(a.closes_at));
          const { rows: n } = await tx.query<{ n: number }>('select notify.send($1, $2, $3, $4, $5, $6, $7) as n', [
            a.org_id, ['applications.prepare'], 'application.reminder', `Your application to “${a.title}” is not submitted yet`,
            `Applications close on ${when} (South African time). Finish and submit it in EGA Connect.`, `/app/w/${a.org_id}/applications/${a.id}`, `reminder:${a.id}:${key}`,
          ]);
          reminders += n[0].n;
        }
      }
      // Scheduled research and media content that is due becomes published (it is already shown publicly from its publish time).
      const { rows: due } = await tx.query(`update content.item set status = 'published' where status = 'scheduled' and publish_at <= $1 returning id`, [now]);
      const published = due.length;
      if (closed || reminders || published) this.logger.log(`closed ${closed} opportunities, sent ${reminders} reminders, published ${published} scheduled items`);
      return { closed, reminders, published };
    });
  }
}
