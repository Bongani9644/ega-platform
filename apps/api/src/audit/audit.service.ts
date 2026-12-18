import { Injectable } from '@nestjs/common';
import type { Queryable } from '../database/database';
import type { RequestContext } from '../database/request-context';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  /** Organisation the event belongs to. Defaults to the acting workspace. */
  orgId?: string;
  metadata?: Record<string, unknown>;
}

/** Writes to the append-only audit log inside the caller's transaction, so the record and the change commit together. */
@Injectable()
export class AuditService {
  async record(tx: Queryable, ctx: RequestContext, entry: AuditEntry): Promise<void> {
    await tx.query(
      `insert into audit.event (actor_user_id, actor_org_id, org_id, action, entity_type, entity_id, metadata, request_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        ctx.userId,
        ctx.org?.id ?? null,
        entry.orgId ?? ctx.org?.id ?? null,
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        JSON.stringify(entry.metadata ?? {}),
        ctx.requestId,
      ],
    );
  }
}
