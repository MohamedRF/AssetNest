import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as schema from '@assetnest/db/schema';
import type { Database } from '@assetnest/db';
import { loadConfig, type AppConfig } from '@assetnest/config';
import { seedRoles } from '@assetnest/db';
import type { EmailTransport, MailMessage } from './email.js';
import { deliverOutboxEvent } from './consumer.js';
import { produceReminders } from './reminders.js';
import { evaluateAutomations } from './automation.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(here, '../../../packages/db/migrations');

let client: PGlite;
let db: Database;

class RecordingTransport implements EmailTransport {
  readonly kind = 'recording';
  readonly messages: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
  }
}

const testConfig: AppConfig = loadConfig({
  NODE_ENV: 'test',
  PUBLIC_APP_URL: 'https://assets.example.com',
  DATABASE_URL: 'postgresql://pglite-embedded/assetnest-worker-reminders',
  SESSION_SECRET: 'test-secret-that-is-long-enough-to-be-safe-0000',
  ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
  MAIL_TRANSPORT: 'log',
});

function isoDaysFromNow(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

async function seedWorkspace() {
  const workspaceId = crypto.randomUUID();
  await db.execute(
    sql`insert into workspaces (id, name, mode, slug) values (${workspaceId}, 'Reminder WS', 'office', ${`rem-${workspaceId.slice(0, 8)}`})`,
  );
  const ownerId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await db.execute(
    sql`insert into users (id, email, display_name, password_hash)
        values (${ownerId}, 'owner@mail.test', 'Owner', 'hash'), (${memberId}, 'member@mail.test', 'Member', 'hash')`,
  );
  await db.execute(
    sql`insert into memberships (workspace_id, user_id, role_key, status)
        values (${workspaceId}, ${ownerId}, 'owner', 'active'), (${workspaceId}, ${memberId}, 'member', 'active')`,
  );
  return { workspaceId, ownerId, memberId };
}

async function seedAsset(workspaceId: string, tag: string): Promise<string> {
  const assetId = crypto.randomUUID();
  await db.execute(
    sql`insert into assets (id, workspace_id, asset_tag, display_name, status, condition)
        values (${assetId}, ${workspaceId}, ${tag}, ${`Asset ${tag}`}, 'available', 'good')`,
  );
  return assetId;
}

beforeAll(async () => {
  client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, { migrationsFolder });
  db = pgliteDb as unknown as Database;
}, 90_000);

beforeEach(async () => {
  await db.execute(
    sql`truncate alerts, automation_rules, maintenance_records, maintenance_plans, warranties,
               notification_deliveries, notification_preferences, outbox_events, assets,
               memberships, users, workspaces cascade`,
  );
  await seedRoles(db);
});

afterAll(async () => {
  await client?.close();
});

describe('reminder producer', () => {
  it('emits warranty-expiring outbox + per-member alerts exactly once', async () => {
    const { workspaceId } = await seedWorkspace();
    const assetId = await seedAsset(workspaceId, 'LAP-0001');
    const expiresOn = isoDaysFromNow(10);
    await db.execute(
      sql`insert into warranties (workspace_id, asset_id, provider, starts_on, expires_on)
          values (${workspaceId}, ${assetId}, 'Dell', ${isoDaysFromNow(-300)}, ${expiresOn})`,
    );

    const first = await produceReminders(db);
    expect(first.emitted).toBe(1);
    expect(first.alertsCreated).toBe(2);

    const second = await produceReminders(db);
    expect(second.emitted).toBe(0);

    const outbox = await db.execute<{ kind: string }>(
      sql`select kind from outbox_events where workspace_id = ${workspaceId}`,
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0]!.kind).toBe('warranty.expiring');

    const alerts = await db.execute<{ kind: string }>(
      sql`select kind from alerts where workspace_id = ${workspaceId}`,
    );
    expect(alerts.rows).toHaveLength(2);
    expect(alerts.rows[0]!.kind).toBe('warranty.expiring');
  });

  it('emits expired, maintenance-due and maintenance-overdue reminders', async () => {
    const { workspaceId } = await seedWorkspace();
    const assetId = await seedAsset(workspaceId, 'SRV-0001');
    await db.execute(
      sql`insert into warranties (workspace_id, asset_id, provider, starts_on, expires_on)
          values (${workspaceId}, ${assetId}, 'HP', ${isoDaysFromNow(-400)}, ${isoDaysFromNow(-2)})`,
    );
    await db.execute(
      sql`insert into maintenance_plans (workspace_id, asset_id, title, cadence, next_due_at, enabled)
          values (${workspaceId}, ${assetId}, 'Fan cleaning', 'monthly', ${isoDaysFromNow(5)}, true),
                 (${workspaceId}, ${assetId}, 'Filter swap', 'monthly', ${isoDaysFromNow(-3)}, true)`,
    );

    const summary = await produceReminders(db);
    expect(summary.emitted).toBe(3);

    const kinds = await db.execute<{ kind: string }>(
      sql`select distinct kind from outbox_events where workspace_id = ${workspaceId} order by kind`,
    );
    expect(kinds.rows.map((row) => row.kind)).toEqual([
      'maintenance.due',
      'maintenance.overdue',
      'warranty.expired',
    ]);
  });

  it('delivers reminder emails through the outbox consumer templates', async () => {
    const { workspaceId } = await seedWorkspace();
    const assetId = await seedAsset(workspaceId, 'LAP-0002');
    await db.execute(
      sql`insert into warranties (workspace_id, asset_id, provider, starts_on, expires_on)
          values (${workspaceId}, ${assetId}, 'Dell', ${isoDaysFromNow(-300)}, ${isoDaysFromNow(3)})`,
    );
    const produced = await produceReminders(db);
    expect(produced.emitted).toBe(1);

    const event = await db.execute<{
      id: string;
      kind: string;
      aggregate_id: string;
      payload_json: Record<string, unknown>;
    }>(
      sql`select id, kind, aggregate_id, payload_json from outbox_events where workspace_id = ${workspaceId} limit 1`,
    );
    const row = event.rows[0]!;
    const transport = new RecordingTransport();
    await deliverOutboxEvent(
      db,
      {
        id: row.id,
        workspaceId,
        kind: row.kind,
        aggregateId: row.aggregate_id,
        payloadJson: row.payload_json,
      },
      transport,
      testConfig,
    );
    expect(transport.messages).toHaveLength(2);
    expect(transport.messages[0]!.subject).toContain('LAP-0002');
    expect(transport.messages[0]!.text).toContain('Dell');
  });
});

describe('automation evaluation', () => {
  it('notify rules alert only the configured roles, idempotently', async () => {
    const { workspaceId, ownerId } = await seedWorkspace();
    await db.execute(
      sql`insert into automation_rules (workspace_id, name, trigger_kind, condition_json, action_kind, action_json, enabled)
          values (${workspaceId}, 'Lost alert', 'asset.status_changed', ${JSON.stringify({ to: 'lost' })}::jsonb,
                  'notify', ${JSON.stringify({ roles: ['owner'] })}::jsonb, true)`,
    );
    const event = {
      id: crypto.randomUUID(),
      workspaceId,
      kind: 'asset.status_changed',
      aggregateId: crypto.randomUUID(),
      payloadJson: { assetTag: 'LAP-0009', from: 'available', to: 'lost', schemaVersion: 1 },
    };

    const first = await evaluateAutomations(db, event);
    expect(first.matched).toBe(1);
    expect(first.notified).toBe(1);

    const again = await evaluateAutomations(db, event);
    expect(again.notified).toBe(0);

    const alerts = await db.execute<{ recipient_id: string }>(
      sql`select recipient_id from alerts where workspace_id = ${workspaceId}`,
    );
    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]!.recipient_id).toBe(ownerId);
  });

  it('does not fire when the condition does not match', async () => {
    const { workspaceId } = await seedWorkspace();
    await db.execute(
      sql`insert into automation_rules (workspace_id, name, trigger_kind, condition_json, action_kind, action_json, enabled)
          values (${workspaceId}, 'Lost alert', 'asset.status_changed', ${JSON.stringify({ to: 'lost' })}::jsonb,
                  'notify', ${JSON.stringify({ roles: ['owner'] })}::jsonb, true)`,
    );
    const summary = await evaluateAutomations(db, {
      id: crypto.randomUUID(),
      workspaceId,
      kind: 'asset.status_changed',
      aggregateId: crypto.randomUUID(),
      payloadJson: { from: 'available', to: 'available', schemaVersion: 1 },
    });
    expect(summary.matched).toBe(0);
  });

  it('webhook rules enqueue exactly one targeted automation.triggered event', async () => {
    const { workspaceId } = await seedWorkspace();
    const subscriptionId = crypto.randomUUID();
    await db.execute(
      sql`insert into webhook_subscriptions (id, workspace_id, url, secret_ciphertext, event_types)
          values (${subscriptionId}, ${workspaceId}, 'https://hooks.example.com/x', 'cipher', '{}'::jsonb)`,
    );
    await db.execute(
      sql`insert into automation_rules (workspace_id, name, trigger_kind, condition_json, action_kind, action_json, enabled)
          values (${workspaceId}, 'Ping hook', 'asset.archived', '{}'::jsonb,
                  'webhook', ${JSON.stringify({ subscriptionId })}::jsonb, true)`,
    );
    const event = {
      id: crypto.randomUUID(),
      workspaceId,
      kind: 'asset.archived',
      aggregateId: crypto.randomUUID(),
      payloadJson: { assetTag: 'LAP-0010', schemaVersion: 1 },
    };

    const first = await evaluateAutomations(db, event);
    expect(first.webhooksQueued).toBe(1);
    const again = await evaluateAutomations(db, event);
    expect(again.webhooksQueued).toBe(0);

    const rows = await db.execute<{ payload_json: Record<string, unknown> }>(
      sql`select payload_json from outbox_events where workspace_id = ${workspaceId} and kind = 'automation.triggered'`,
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]!.payload_json['targetSubscriptionId']).toBe(subscriptionId);
    expect(rows.rows[0]!.payload_json['sourceKind']).toBe('asset.archived');
  });
});
