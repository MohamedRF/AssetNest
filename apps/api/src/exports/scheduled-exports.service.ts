import { HttpStatus, Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, lte } from 'drizzle-orm';
import type { AppConfig } from '@assetnest/config';
import { memberships, scheduledExports } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { nextScheduledRun, type ExportCadence } from '@assetnest/domain';
import { APP_CONFIG, DATABASE } from '../common/tokens.js';
import { writeAuditLog } from '../common/audit.js';
import { httpCode } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import { ExportsService } from './exports.service.js';
import type { ExportFormat, ReportKind } from './dto.js';
import type { CreateScheduledExportInput, UpdateScheduledExportInput } from './scheduled-exports.dto.js';

const TICK_MS = 60_000;
const BATCH_LIMIT = 10;

/**
 * Recurring report generation. A lightweight in-process scheduler (one tick
 * per minute) claims due schedules with a conditional UPDATE — the loser of a
 * race across replicas updates 0 rows and skips generation. The first run of
 * a new schedule happens on the next tick; subsequent runs follow the cadence.
 */
@Injectable()
export class ScheduledExportsService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly exportsService: ExportsService,
  ) {}

  onModuleInit(): void {
    if (!this.config.SCHEDULED_EXPORTS_ENABLED) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(ctx: WorkspaceContext) {
    const rows = await this.db
      .select()
      .from(scheduledExports)
      .where(eq(scheduledExports.workspaceId, ctx.workspaceId))
      .orderBy(asc(scheduledExports.nextRunAt));
    return { scheduledExports: rows };
  }

  async create(ctx: WorkspaceContext, actorId: string, input: CreateScheduledExportInput) {
    const [row] = await this.db
      .insert(scheduledExports)
      .values({
        workspaceId: ctx.workspaceId,
        requestedBy: actorId,
        report: input.report,
        format: input.format,
        cadence: input.cadence,
        enabled: input.enabled,
        nextRunAt: new Date(),
      })
      .returning();
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'export.schedule_created',
      resource: 'scheduled_export',
      resourceId: row!.id,
      metadata: { report: input.report, format: input.format, cadence: input.cadence },
    });
    return row!;
  }

  private async findScoped(ctx: WorkspaceContext, id: string) {
    const [row] = await this.db
      .select()
      .from(scheduledExports)
      .where(and(eq(scheduledExports.id, id), eq(scheduledExports.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!row) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Scheduled export not found', 'SCHEDULED_EXPORT_NOT_FOUND');
    }
    return row;
  }

  async update(ctx: WorkspaceContext, actorId: string, id: string, input: UpdateScheduledExportInput) {
    const current = await this.findScoped(ctx, id);
    const nextRunAt =
      input.cadence && input.cadence !== current.cadence
        ? nextScheduledRun(input.cadence, new Date())
        : undefined;
    const [row] = await this.db
      .update(scheduledExports)
      .set({
        ...(input.report !== undefined ? { report: input.report } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.cadence !== undefined ? { cadence: input.cadence } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(nextRunAt ? { nextRunAt } : {}),
        updatedAt: new Date(),
      })
      .where(eq(scheduledExports.id, id))
      .returning();
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'export.schedule_updated',
      resource: 'scheduled_export',
      resourceId: id,
      metadata: { fields: Object.keys(input) },
    });
    return row!;
  }

  async remove(ctx: WorkspaceContext, actorId: string, id: string) {
    await this.findScoped(ctx, id);
    await this.db.delete(scheduledExports).where(eq(scheduledExports.id, id));
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'export.schedule_deleted',
      resource: 'scheduled_export',
      resourceId: id,
    });
    return { ok: true };
  }

  /** One scheduler pass. Exported for tests (tick deterministically). */
  async tick(): Promise<{ claimed: number; generated: number; failed: number }> {
    if (this.ticking) return { claimed: 0, generated: 0, failed: 0 };
    this.ticking = true;
    let claimed = 0;
    let generated = 0;
    let failed = 0;
    try {
      const now = new Date();
      const due = await this.db
        .select({ id: scheduledExports.id, cadence: scheduledExports.cadence })
        .from(scheduledExports)
        .where(and(eq(scheduledExports.enabled, true), lte(scheduledExports.nextRunAt, now)))
        .limit(BATCH_LIMIT);
      for (const candidate of due) {
        // Atomic claim: only the replica whose UPDATE matches the still-due
        // row proceeds; next_run_at advances even on generation failure so a
        // broken report cannot tight-loop. The next run is computed in JS so
        // the claim stays a plain conditional UPDATE on every engine.
        const [claimedRow] = await this.db
          .update(scheduledExports)
          .set({
            nextRunAt: nextScheduledRun(candidate.cadence as ExportCadence, now),
            lastRunAt: now,
            updatedAt: now,
          })
          .where(and(eq(scheduledExports.id, candidate.id), lte(scheduledExports.nextRunAt, now)))
          .returning();
        if (!claimedRow) continue;
        claimed += 1;
        try {
          const actorId = claimedRow.requestedBy ?? (await this.fallbackActor(claimedRow.workspaceId));
          if (!actorId) {
            failed += 1;
            continue;
          }
          const ctx: WorkspaceContext = {
            workspaceId: claimedRow.workspaceId,
            membershipId: '',
            role: 'automation',
          };
          const created = await this.exportsService.generate(
            ctx,
            actorId,
            claimedRow.report as ReportKind,
            (claimedRow.format ?? 'csv') as ExportFormat,
          );
          await this.db
            .update(scheduledExports)
            .set({ lastExportId: created.id })
            .where(eq(scheduledExports.id, claimedRow.id));
          generated += 1;
        } catch {
          failed += 1;
          await writeAuditLog(this.db, {
            workspaceId: claimedRow.workspaceId,
            actorId: claimedRow.requestedBy,
            action: 'export.schedule_failed',
            resource: 'scheduled_export',
            resourceId: claimedRow.id,
            metadata: { report: claimedRow.report, cadence: claimedRow.cadence as ExportCadence },
          }).catch(() => undefined);
        }
      }
    } finally {
      this.ticking = false;
    }
    return { claimed, generated, failed };
  }

  private async fallbackActor(workspaceId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, 'active')))
      .limit(1);
    return row?.userId ?? null;
  }
}
