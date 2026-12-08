import { sql } from 'drizzle-orm';
import type { Database } from '@assetnest/db';

/**
 * Reminder producer (post-0.1.0). Scans warranties expiring within 30 days
 * (and already-expired ones) and maintenance plans due within 30 days (and
 * overdue ones), then — in one transaction, serialized by an advisory lock —
 * writes a transactional outbox event for email/webhook delivery plus a
 * per-member inbox alert for every active workspace member.
 *
 * Idempotency: `reminderKey` is stored in the outbox payload and used as the
 * alert dedupe key. Keys are stable per (record, due/expiry date), so repeat
 * scans never re-emit; when a maintenance plan is completed its next_due_at
 * advances and a fresh key is produced for the new cycle.
 */

export interface ReminderSummary {
  emitted: number;
  alertsCreated: number;
  skipped: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / DAY_MS);
}

interface Candidate {
  workspaceId: string;
  assetId: string;
  assetTag: string;
  kind: string;
  reminderKey: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
}

export async function produceReminders(db: Database, now: Date = new Date()): Promise<ReminderSummary> {
  const today = isoDate(now.getTime());
  const horizon = isoDate(now.getTime() + 30 * DAY_MS);

  return db.transaction(async (tx) => {
    // Serialize producers (multiple worker replicas): only one scan proceeds.
    // Embedded test engines may not support advisory locks — proceed unlocked.
    try {
      const lock = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext('assetnest-reminder-producer')) as locked`,
      );
      if (lock.rows[0]?.locked === false) {
        return { emitted: 0, alertsCreated: 0, skipped: 0 };
      }
    } catch {
      // Advisory locks unavailable on this engine; the dedupe checks below
      // still make repeat scans safe.
    }

    const candidates: Candidate[] = [];

    const warrantyRows = await tx.execute<{
      warranty_id: string;
      workspace_id: string;
      asset_id: string;
      asset_tag: string;
      provider: string;
      expires_on: string;
    }>(
      sql`select w.id as warranty_id, w.workspace_id, w.asset_id, a.asset_tag, w.provider,
                 w.expires_on::text as expires_on
            from warranties w
            join assets a on a.id = w.asset_id and a.deleted_at is null
            where w.expires_on::text <= ${horizon}
            order by w.expires_on
            limit 500`,
    );
    for (const row of warrantyRows.rows) {
      const expired = row.expires_on < today;
      const kind = expired ? 'warranty.expired' : 'warranty.expiring';
      const reminderKey = `warranty:${row.warranty_id}:${row.expires_on}:${expired ? 'expired' : 'expiring'}`;
      const days = daysBetween(today, row.expires_on);
      candidates.push({
        workspaceId: row.workspace_id,
        assetId: row.asset_id,
        assetTag: row.asset_tag,
        kind,
        reminderKey,
        title: expired ? `Warranty expired: ${row.asset_tag}` : `Warranty expiring soon: ${row.asset_tag}`,
        body: expired
          ? `The ${row.provider} warranty for asset ${row.asset_tag} expired on ${row.expires_on}.`
          : `The ${row.provider} warranty for asset ${row.asset_tag} expires on ${row.expires_on} (in ${days} day${days === 1 ? '' : 's'}).`,
        payload: {
          reminderKey,
          assetTag: row.asset_tag,
          warrantyId: row.warranty_id,
          provider: row.provider,
          expiresOn: row.expires_on,
          daysRemaining: days,
        },
      });
    }

    const planRows = await tx.execute<{
      plan_id: string;
      workspace_id: string;
      asset_id: string;
      asset_tag: string;
      title: string;
      next_due_at: string;
    }>(
      sql`select p.id as plan_id, p.workspace_id, p.asset_id, a.asset_tag, p.title,
                 p.next_due_at::text as next_due_at
            from maintenance_plans p
            join assets a on a.id = p.asset_id and a.deleted_at is null
            where p.enabled = true and p.next_due_at::text <= ${horizon}
            order by p.next_due_at
            limit 500`,
    );
    for (const row of planRows.rows) {
      const overdue = row.next_due_at < today;
      const kind = overdue ? 'maintenance.overdue' : 'maintenance.due';
      const reminderKey = `maintenance:${row.plan_id}:${row.next_due_at}:${overdue ? 'overdue' : 'due'}`;
      const days = daysBetween(today, row.next_due_at);
      candidates.push({
        workspaceId: row.workspace_id,
        assetId: row.asset_id,
        assetTag: row.asset_tag,
        kind,
        reminderKey,
        title: overdue ? `Maintenance overdue: ${row.asset_tag}` : `Maintenance due soon: ${row.asset_tag}`,
        body: overdue
          ? `“${row.title}” for asset ${row.asset_tag} was due on ${row.next_due_at} (${Math.abs(days)} day${days === -1 ? '' : 's'} overdue).`
          : `“${row.title}” for asset ${row.asset_tag} is due on ${row.next_due_at} (in ${days} day${days === 1 ? '' : 's'}).`,
        payload: {
          reminderKey,
          assetTag: row.asset_tag,
          planId: row.plan_id,
          planTitle: row.title,
          nextDueAt: row.next_due_at,
          daysRemaining: days,
        },
      });
    }

    let emitted = 0;
    let alertsCreated = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      const existing = await tx.execute<{ id: string }>(
        sql`select id from outbox_events
             where workspace_id = ${candidate.workspaceId} and kind = ${candidate.kind}
               and payload_json ->> 'reminderKey' = ${candidate.reminderKey}
             limit 1`,
      );
      if (existing.rows.length > 0) {
        skipped += 1;
        continue;
      }
      await tx.execute(
        sql`insert into outbox_events (workspace_id, kind, aggregate_id, payload_json, schema_version)
            values (${candidate.workspaceId}, ${candidate.kind}, ${candidate.assetId},
                    ${JSON.stringify({ ...candidate.payload, schemaVersion: 1 })}::jsonb, 1)`,
      );
      emitted += 1;

      const members = await tx.execute<{ user_id: string }>(
        sql`select u.id as user_id from memberships m
              join users u on u.id = m.user_id
              where m.workspace_id = ${candidate.workspaceId} and m.status = 'active' and u.status = 'active'`,
      );
      for (const member of members.rows) {
        const inserted = await tx.execute<{ id: string }>(
          sql`insert into alerts (workspace_id, recipient_id, kind, title, body, resource_type, resource_id, dedupe_key)
              values (${candidate.workspaceId}, ${member.user_id}, ${candidate.kind}, ${candidate.title},
                      ${candidate.body}, 'asset', ${candidate.assetId}, ${candidate.reminderKey})
              on conflict (workspace_id, recipient_id, dedupe_key) do nothing
              returning id`,
        );
        if (inserted.rows.length > 0) alertsCreated += 1;
      }
    }

    return { emitted, alertsCreated, skipped };
  });
}
