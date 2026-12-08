import { sql } from 'drizzle-orm';
import { automationConditionMatches, WORKSPACE_ROLES, type WorkspaceRole } from '@assetnest/domain';
import type { Database } from '@assetnest/db';
import type { OutboxEventLike } from './templates.js';

export interface AutomationSummary {
  matched: number;
  notified: number;
  webhooksQueued: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function notifyRoles(actionJson: Record<string, unknown>): WorkspaceRole[] {
  const raw = actionJson['roles'];
  const fallback: WorkspaceRole[] = ['owner', 'admin', 'manager'];
  if (!Array.isArray(raw)) return fallback;
  const valid = raw.filter(
    (role): role is WorkspaceRole =>
      typeof role === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(role),
  );
  return valid.length > 0 ? valid : fallback;
}

/**
 * Evaluate workspace automation rules for one delivered outbox event.
 * `notify` inserts per-member inbox alerts for the configured roles;
 * `webhook` enqueues a targeted `automation.triggered` outbox event for one
 * subscription (delivered by the existing signed-webhook path with its SSRF
 * policy intact). Both actions are idempotent on (rule, source event), so
 * BullMQ retries after a partial failure never duplicate side effects.
 */
export async function evaluateAutomations(db: Database, event: OutboxEventLike): Promise<AutomationSummary> {
  const summary: AutomationSummary = { matched: 0, notified: 0, webhooksQueued: 0 };
  const rules = await db.execute<{
    id: string;
    name: string;
    condition_json: unknown;
    action_kind: string;
    action_json: unknown;
  }>(
    sql`select id, name, condition_json, action_kind, action_json
          from automation_rules
          where workspace_id = ${event.workspaceId} and enabled = true and trigger_kind = ${event.kind}`,
  );

  for (const rule of rules.rows) {
    const condition = asRecord(rule.condition_json);
    if (!automationConditionMatches(condition, event.payloadJson)) continue;
    summary.matched += 1;
    const actionJson = asRecord(rule.action_json);
    const dedupeKey = `automation:${rule.id}:${event.id}`;

    if (rule.action_kind === 'notify') {
      const roles = notifyRoles(actionJson);
      const members = await db.execute<{ user_id: string }>(
        sql`select u.id as user_id from memberships m
              join users u on u.id = m.user_id
              where m.workspace_id = ${event.workspaceId} and m.status = 'active'
                and u.status = 'active' and m.role_key in (${sql.join(
                  roles.map((role) => sql`${role}`),
                  sql`, `,
                )})`,
      );
      const title = `Automation: ${rule.name}`;
      const tag = typeof event.payloadJson['assetTag'] === 'string' ? event.payloadJson['assetTag'] : null;
      const body = `Rule “${rule.name}” fired for event ${event.kind}${tag ? ` (asset ${tag})` : ''}.`;
      for (const member of members.rows) {
        const inserted = await db.execute<{ id: string }>(
          sql`insert into alerts (workspace_id, recipient_id, kind, title, body, resource_type, resource_id, dedupe_key)
              values (${event.workspaceId}, ${member.user_id}, ${event.kind}, ${title}, ${body},
                      'event', ${event.aggregateId}, ${dedupeKey})
              on conflict (workspace_id, recipient_id, dedupe_key) do nothing
              returning id`,
        );
        if (inserted.rows.length > 0) summary.notified += 1;
      }
      continue;
    }

    if (rule.action_kind === 'webhook') {
      const subscriptionId = actionJson['subscriptionId'];
      if (typeof subscriptionId !== 'string' || subscriptionId.length === 0) continue;
      const existing = await db.execute<{ id: string }>(
        sql`select id from outbox_events
             where workspace_id = ${event.workspaceId} and kind = 'automation.triggered'
               and payload_json ->> 'dedupeKey' = ${dedupeKey}
             limit 1`,
      );
      if (existing.rows.length > 0) continue;
      await db.execute(
        sql`insert into outbox_events (workspace_id, kind, aggregate_id, payload_json, schema_version)
            values (${event.workspaceId}, 'automation.triggered', ${event.aggregateId},
                    ${JSON.stringify({
                      schemaVersion: 1,
                      dedupeKey,
                      ruleId: rule.id,
                      ruleName: rule.name,
                      sourceKind: event.kind,
                      sourceEventId: event.id,
                      targetSubscriptionId: subscriptionId,
                      assetTag: event.payloadJson['assetTag'] ?? null,
                      status: event.payloadJson['status'] ?? null,
                    })}::jsonb, 1)`,
      );
      summary.webhooksQueued += 1;
    }
  }

  return summary;
}
