import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { automationRules, webhookSubscriptions } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { DATABASE } from '../common/tokens.js';
import { writeAuditLog } from '../common/audit.js';
import { httpCode } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import {
  validateAutomationAction,
  type CreateAutomationRuleInput,
  type UpdateAutomationRuleInput,
} from './automation.dto.js';

/** Configurable automation rules, evaluated by the worker on outbox events. */
@Injectable()
export class AutomationService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  private validateAction(actionKind: string, action: Record<string, unknown>) {
    const problem = validateAutomationAction(actionKind, action);
    if (problem) {
      throw httpCode(HttpStatus.BAD_REQUEST, problem, 'VALIDATION_FAILED');
    }
  }

  private async ensureSubscription(
    ctx: WorkspaceContext,
    actionKind: string,
    action: Record<string, unknown>,
  ) {
    if (actionKind !== 'webhook') return;
    const subscriptionId = String(action['subscriptionId']);
    const [row] = await this.db
      .select({ id: webhookSubscriptions.id })
      .from(webhookSubscriptions)
      .where(
        and(
          eq(webhookSubscriptions.id, subscriptionId),
          eq(webhookSubscriptions.workspaceId, ctx.workspaceId),
          isNull(webhookSubscriptions.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw httpCode(
        HttpStatus.BAD_REQUEST,
        'Webhook subscription not found in this workspace',
        'WEBHOOK_SUBSCRIPTION_NOT_FOUND',
      );
    }
  }

  async list(ctx: WorkspaceContext) {
    const rows = await this.db
      .select()
      .from(automationRules)
      .where(eq(automationRules.workspaceId, ctx.workspaceId))
      .orderBy(asc(automationRules.name));
    return { automationRules: rows };
  }

  async create(ctx: WorkspaceContext, actorId: string, input: CreateAutomationRuleInput) {
    this.validateAction(input.actionKind, input.action);
    await this.ensureSubscription(ctx, input.actionKind, input.action);
    const [row] = await this.db
      .insert(automationRules)
      .values({
        workspaceId: ctx.workspaceId,
        name: input.name,
        triggerKind: input.triggerKind,
        conditionJson: input.condition,
        actionKind: input.actionKind,
        actionJson: input.action,
        enabled: input.enabled,
        createdBy: actorId,
      })
      .returning();
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'automation_rule.created',
      resource: 'automation_rule',
      resourceId: row!.id,
      metadata: { name: input.name, triggerKind: input.triggerKind, actionKind: input.actionKind },
    });
    return row!;
  }

  private async findScoped(ctx: WorkspaceContext, id: string) {
    const [row] = await this.db
      .select()
      .from(automationRules)
      .where(and(eq(automationRules.id, id), eq(automationRules.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!row) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Automation rule not found', 'AUTOMATION_RULE_NOT_FOUND');
    }
    return row;
  }

  async update(ctx: WorkspaceContext, actorId: string, id: string, input: UpdateAutomationRuleInput) {
    const current = await this.findScoped(ctx, id);
    const nextActionKind = input.actionKind ?? current.actionKind;
    const nextAction = input.action ?? (current.actionJson as Record<string, unknown>);
    this.validateAction(nextActionKind, nextAction);
    await this.ensureSubscription(ctx, nextActionKind, nextAction);
    const [row] = await this.db
      .update(automationRules)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.triggerKind !== undefined ? { triggerKind: input.triggerKind } : {}),
        ...(input.condition !== undefined ? { conditionJson: input.condition } : {}),
        ...(input.actionKind !== undefined ? { actionKind: input.actionKind } : {}),
        ...(input.action !== undefined ? { actionJson: input.action } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        updatedAt: new Date(),
      })
      .where(eq(automationRules.id, id))
      .returning();
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'automation_rule.updated',
      resource: 'automation_rule',
      resourceId: id,
      metadata: { fields: Object.keys(input) },
    });
    return row!;
  }

  async remove(ctx: WorkspaceContext, actorId: string, id: string) {
    await this.findScoped(ctx, id);
    await this.db.delete(automationRules).where(eq(automationRules.id, id));
    await writeAuditLog(this.db, {
      workspaceId: ctx.workspaceId,
      actorId,
      action: 'automation_rule.deleted',
      resource: 'automation_rule',
      resourceId: id,
    });
    return { ok: true };
  }
}
