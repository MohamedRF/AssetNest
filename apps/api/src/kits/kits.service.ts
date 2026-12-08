import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { assetKitItems, assetKits, assets } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { DATABASE } from '../common/tokens.js';
import { writeAuditLog } from '../common/audit.js';
import { httpCode, isUniqueViolation } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import type { AddKitItemInput, CreateKitInput, UpdateKitInput, UpdateKitItemInput } from './kits.dto.js';

/** Collections/kits: named groupings of assets (e.g. a camera bag + contents). */
@Injectable()
export class KitsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  private async ensureAsset(ctx: WorkspaceContext, assetId: string) {
    const [asset] = await this.db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.workspaceId, ctx.workspaceId), isNull(assets.deletedAt)))
      .limit(1);
    if (!asset) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Asset not found', 'ASSET_NOT_FOUND');
    }
    return asset;
  }

  private async findKit(ctx: WorkspaceContext, kitId: string) {
    const [kit] = await this.db
      .select()
      .from(assetKits)
      .where(and(eq(assetKits.id, kitId), eq(assetKits.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!kit) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Kit not found', 'KIT_NOT_FOUND');
    }
    return kit;
  }

  async list(ctx: WorkspaceContext) {
    const rows = await this.db
      .select({
        id: assetKits.id,
        workspaceId: assetKits.workspaceId,
        name: assetKits.name,
        description: assetKits.description,
        containerAssetId: assetKits.containerAssetId,
        createdBy: assetKits.createdBy,
        createdAt: assetKits.createdAt,
        updatedAt: assetKits.updatedAt,
        itemCount: count(assetKitItems.id),
      })
      .from(assetKits)
      .leftJoin(assetKitItems, eq(assetKitItems.kitId, assetKits.id))
      .where(eq(assetKits.workspaceId, ctx.workspaceId))
      .groupBy(assetKits.id)
      .orderBy(asc(assetKits.name));
    return { kits: rows };
  }

  async create(ctx: WorkspaceContext, actorId: string, input: CreateKitInput) {
    if (input.containerAssetId) {
      await this.ensureAsset(ctx, input.containerAssetId);
    }
    try {
      const [row] = await this.db
        .insert(assetKits)
        .values({
          workspaceId: ctx.workspaceId,
          name: input.name,
          description: input.description ?? null,
          containerAssetId: input.containerAssetId ?? null,
          createdBy: actorId,
        })
        .returning();
      await writeAuditLog(this.db, {
        workspaceId: ctx.workspaceId,
        actorId,
        action: 'kit.created',
        resource: 'asset_kit',
        resourceId: row!.id,
        metadata: { name: input.name },
      });
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw httpCode(HttpStatus.CONFLICT, `A kit named '${input.name}' already exists`, 'KIT_EXISTS');
      }
      throw error;
    }
  }

  async get(ctx: WorkspaceContext, kitId: string) {
    const kit = await this.findKit(ctx, kitId);
    const items = await this.db
      .select({
        id: assetKitItems.id,
        assetId: assetKitItems.assetId,
        assetTag: assets.assetTag,
        displayName: assets.displayName,
        status: assets.status,
        quantity: assetKitItems.quantity,
        notes: assetKitItems.notes,
      })
      .from(assetKitItems)
      .innerJoin(assets, eq(assets.id, assetKitItems.assetId))
      .where(and(eq(assetKitItems.kitId, kitId), eq(assetKitItems.workspaceId, ctx.workspaceId)))
      .orderBy(asc(assets.assetTag));
    return { ...kit, items };
  }

  async update(ctx: WorkspaceContext, actorId: string, kitId: string, input: UpdateKitInput) {
    await this.findKit(ctx, kitId);
    if (input.containerAssetId) {
      await this.ensureAsset(ctx, input.containerAssetId);
    }
    try {
      const [row] = await this.db
        .update(assetKits)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.containerAssetId !== undefined ? { containerAssetId: input.containerAssetId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(assetKits.id, kitId))
        .returning();
      await writeAuditLog(this.db, {
        workspaceId: ctx.workspaceId,
        actorId,
        action: 'kit.updated',
        resource: 'asset_kit',
        resourceId: kitId,
        metadata: { fields: Object.keys(input) },
      });
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw httpCode(HttpStatus.CONFLICT, `A kit named '${input.name}' already exists`, 'KIT_EXISTS');
      }
      throw error;
    }
  }

  async remove(ctx: WorkspaceContext, actorId: string, kitId: string) {
    await this.findKit(ctx, kitId);
    await this.db.delete(assetKits).where(eq(assetKits.id, kitId));
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'kit.deleted',
      resource: 'asset_kit',
      resourceId: kitId,
    });
    return { ok: true };
  }

  async addItem(ctx: WorkspaceContext, actorId: string, kitId: string, input: AddKitItemInput) {
    await this.findKit(ctx, kitId);
    await this.ensureAsset(ctx, input.assetId);
    try {
      const [row] = await this.db
        .insert(assetKitItems)
        .values({
          workspaceId: ctx.workspaceId,
          kitId,
          assetId: input.assetId,
          quantity: input.quantity,
          notes: input.notes ?? null,
        })
        .returning();
      await writeAuditLog(this.db, {
        workspaceId: ctx.workspaceId,
        actorId,
        action: 'kit.item_added',
        resource: 'asset_kit',
        resourceId: kitId,
        metadata: { assetId: input.assetId, quantity: input.quantity },
      });
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw httpCode(HttpStatus.CONFLICT, 'Asset is already in this kit', 'KIT_ITEM_EXISTS');
      }
      throw error;
    }
  }

  private async findItem(ctx: WorkspaceContext, kitId: string, itemId: string) {
    await this.findKit(ctx, kitId);
    const [item] = await this.db
      .select()
      .from(assetKitItems)
      .where(
        and(
          eq(assetKitItems.id, itemId),
          eq(assetKitItems.kitId, kitId),
          eq(assetKitItems.workspaceId, ctx.workspaceId),
        ),
      )
      .limit(1);
    if (!item) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Kit item not found', 'KIT_ITEM_NOT_FOUND');
    }
    return item;
  }

  async updateItem(
    ctx: WorkspaceContext,
    actorId: string,
    kitId: string,
    itemId: string,
    input: UpdateKitItemInput,
  ) {
    await this.findItem(ctx, kitId, itemId);
    const [row] = await this.db
      .update(assetKitItems)
      .set({
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      })
      .where(eq(assetKitItems.id, itemId))
      .returning();
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'kit.item_updated',
      resource: 'asset_kit',
      resourceId: kitId,
      metadata: { itemId },
    });
    return row!;
  }

  async removeItem(ctx: WorkspaceContext, actorId: string, kitId: string, itemId: string) {
    await this.findItem(ctx, kitId, itemId);
    await this.db.delete(assetKitItems).where(eq(assetKitItems.id, itemId));
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'kit.item_removed',
      resource: 'asset_kit',
      resourceId: kitId,
      metadata: { itemId },
    });
    return { ok: true };
  }
}
