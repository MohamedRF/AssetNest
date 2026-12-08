import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { alerts } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { DATABASE } from '../common/tokens.js';
import { httpCode } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';

/** Per-member alert inbox, fed by the worker reminder producer + automations. */
@Injectable()
export class AlertsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listMine(ctx: WorkspaceContext, userId: string, limit = 50) {
    const rows = await this.db
      .select()
      .from(alerts)
      .where(and(eq(alerts.workspaceId, ctx.workspaceId), eq(alerts.recipientId, userId)))
      .orderBy(desc(alerts.createdAt))
      .limit(limit);
    const unreadCount = rows.filter((row) => row.readAt === null).length;
    return { alerts: rows, unreadCount };
  }

  async markRead(ctx: WorkspaceContext, userId: string, alertId: string) {
    const [row] = await this.db
      .update(alerts)
      .set({ readAt: new Date() })
      .where(
        and(eq(alerts.id, alertId), eq(alerts.workspaceId, ctx.workspaceId), eq(alerts.recipientId, userId)),
      )
      .returning();
    if (!row) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Alert not found', 'ALERT_NOT_FOUND');
    }
    return row;
  }

  async markAllRead(ctx: WorkspaceContext, userId: string) {
    const rows = await this.db
      .update(alerts)
      .set({ readAt: new Date() })
      .where(
        and(eq(alerts.workspaceId, ctx.workspaceId), eq(alerts.recipientId, userId), isNull(alerts.readAt)),
      )
      .returning({ id: alerts.id });
    return { ok: true as const, updated: rows.length };
  }
}
