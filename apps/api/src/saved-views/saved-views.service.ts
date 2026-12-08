import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { savedViews } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { DATABASE } from '../common/tokens.js';
import { writeAuditLog } from '../common/audit.js';
import { httpCode, isUniqueViolation } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import type { CreateSavedViewInput, UpdateSavedViewInput } from './saved-views.dto.js';

/** Owner-scoped saved asset-list filters. Rows belong to exactly one user. */
@Injectable()
export class SavedViewsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listMine(ctx: WorkspaceContext, userId: string) {
    const rows = await this.db
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.workspaceId, ctx.workspaceId), eq(savedViews.ownerId, userId)))
      .orderBy(asc(savedViews.name));
    return { savedViews: rows };
  }

  async create(ctx: WorkspaceContext, userId: string, input: CreateSavedViewInput) {
    try {
      const [row] = await this.db
        .insert(savedViews)
        .values({
          workspaceId: ctx.workspaceId,
          ownerId: userId,
          name: input.name,
          queryJson: input.query,
        })
        .returning();
      await writeAuditLog(this.db, {
        workspaceId: ctx.workspaceId,
        actorId: userId,
        action: 'saved_view.created',
        resource: 'saved_view',
        resourceId: row!.id,
        metadata: { name: input.name },
      });
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw httpCode(
          HttpStatus.CONFLICT,
          `A saved view named '${input.name}' already exists`,
          'SAVED_VIEW_EXISTS',
        );
      }
      throw error;
    }
  }

  private async findMine(ctx: WorkspaceContext, userId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(savedViews)
      .where(
        and(
          eq(savedViews.id, id),
          eq(savedViews.workspaceId, ctx.workspaceId),
          eq(savedViews.ownerId, userId),
        ),
      )
      .limit(1);
    if (!row) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Saved view not found', 'SAVED_VIEW_NOT_FOUND');
    }
    return row;
  }

  async update(ctx: WorkspaceContext, userId: string, id: string, input: UpdateSavedViewInput) {
    await this.findMine(ctx, userId, id);
    try {
      const [row] = await this.db
        .update(savedViews)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.query !== undefined ? { queryJson: input.query } : {}),
          updatedAt: new Date(),
        })
        .where(eq(savedViews.id, id))
        .returning();
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw httpCode(
          HttpStatus.CONFLICT,
          `A saved view named '${input.name}' already exists`,
          'SAVED_VIEW_EXISTS',
        );
      }
      throw error;
    }
  }

  async remove(ctx: WorkspaceContext, userId: string, id: string) {
    await this.findMine(ctx, userId, id);
    await this.db.delete(savedViews).where(eq(savedViews.id, id));
    return { ok: true };
  }
}
