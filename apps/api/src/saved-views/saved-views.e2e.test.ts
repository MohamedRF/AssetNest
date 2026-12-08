import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import argon2 from 'argon2';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { loadConfig, type AppConfig } from '@assetnest/config';
import { seedRoles, type Database } from '@assetnest/db';
import * as schema from '@assetnest/db/schema';
import { AppModule } from '../app.module.js';
import { configureApp } from '../bootstrap.js';
import { APP_CONFIG, DATABASE } from '../common/tokens.js';
import { SESSION_COOKIE } from '../auth/auth.constants.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(here, '../../../../packages/db/migrations');

let client: PGlite;
let testDb: Database;
let app: INestApplication;

function asStringArray(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function sessionCookieOf(res: { headers: Record<string, unknown> }): string {
  const cookie = asStringArray(res.headers['set-cookie'] as string | string[] | undefined).find((c) =>
    c.startsWith(`${SESSION_COOKIE}=`),
  );
  if (!cookie) throw new Error('expected a session cookie to be set');
  return cookie.split(';')[0]!;
}

const testEnv = {
  NODE_ENV: 'test',
  PUBLIC_APP_URL: 'http://localhost:5173',
  API_PORT: '3001',
  DATABASE_URL: 'postgresql://pglite-embedded/assetnest-e2e-views',
  SESSION_SECRET: 'e2e-secret-that-is-long-enough-to-be-safe-000000',
  ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  STORAGE_DRIVER: 'local',
  STORAGE_ROOT: './var/e2e-views',
  MAIL_TRANSPORT: 'log',
  AI_ENABLED: 'false',
  MCP_ENABLED: 'false',
  WEBHOOKS_ENABLED: 'false',
} satisfies NodeJS.ProcessEnv;

const http = () => request(app.getHttpServer());

interface Session {
  cookie: string;
  csrfToken: string;
  userId: string;
}

let owner: Session;
let member: Session;
let workspaceId: string;

async function login(email: string, password: string): Promise<Session> {
  const res = await http().post('/api/v1/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return {
    cookie: sessionCookieOf(res),
    csrfToken: res.body.csrfToken as string,
    userId: res.body.user.id as string,
  };
}

beforeAll(async () => {
  client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, { migrationsFolder });
  testDb = pgliteDb as unknown as Database;
  await seedRoles(testDb);

  const config: AppConfig = loadConfig(testEnv);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(DATABASE)
    .useValue(testDb)
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app, config);
  await app.init();

  const registered = await http()
    .post('/api/v1/auth/register')
    .send({ displayName: 'Owner', email: 'views-owner@example.com', password: 'owner-passphrase-123' });
  owner = {
    cookie: sessionCookieOf(registered),
    csrfToken: registered.body.csrfToken as string,
    userId: registered.body.user.id as string,
  };
  const created = await http()
    .post('/api/v1/workspaces')
    .set('Cookie', owner.cookie)
    .set('x-csrf-token', owner.csrfToken)
    .send({ name: 'Views Test WS', slug: 'views-test', mode: 'office' });
  workspaceId = (created.body as { id: string }).id;

  // Second user seeded directly (member role) for owner-scoping checks.
  const passwordHash = await argon2.hash('member-passphrase-123');
  const [memberUser] = await testDb
    .insert(schema.users)
    .values({ email: 'views-member@example.com', displayName: 'Member', passwordHash })
    .returning({ id: schema.users.id });
  await testDb.insert(schema.memberships).values({
    workspaceId,
    userId: memberUser!.id,
    roleKey: 'member',
    status: 'active',
  });
  member = await login('views-member@example.com', 'member-passphrase-123');
}, 90_000);

afterAll(async () => {
  await app?.close();
  await client?.close();
});

describe('saved views (e2e)', () => {
  it('creates, lists, patches and deletes owner-scoped views', async () => {
    const created = await http()
      .post(`/api/v1/workspaces/${workspaceId}/saved-views`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({ name: 'Lost laptops', query: { status: 'lost', condition: 'damaged', q: 'lap' } });
    expect(created.status).toBe(201);
    expect(created.body.queryJson).toMatchObject({ status: 'lost', condition: 'damaged', q: 'lap' });
    const viewId = created.body.id as string;

    const duplicate = await http()
      .post(`/api/v1/workspaces/${workspaceId}/saved-views`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({ name: 'lost laptops', query: {} });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('SAVED_VIEW_EXISTS');

    const list = await http()
      .get(`/api/v1/workspaces/${workspaceId}/saved-views`)
      .set('Cookie', owner.cookie);
    expect(list.status).toBe(200);
    expect(list.body.savedViews).toHaveLength(1);

    // The member sees none of the owner's views and cannot delete them.
    const memberList = await http()
      .get(`/api/v1/workspaces/${workspaceId}/saved-views`)
      .set('Cookie', member.cookie);
    expect(memberList.body.savedViews).toHaveLength(0);

    const memberDelete = await http()
      .delete(`/api/v1/workspaces/${workspaceId}/saved-views/${viewId}`)
      .set('Cookie', member.cookie)
      .set('x-csrf-token', member.csrfToken);
    expect(memberDelete.status).toBe(404);

    const patched = await http()
      .patch(`/api/v1/workspaces/${workspaceId}/saved-views/${viewId}`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({ query: { status: 'available' } });
    expect(patched.status).toBe(200);
    expect(patched.body.queryJson).toMatchObject({ status: 'available' });

    const removed = await http()
      .delete(`/api/v1/workspaces/${workspaceId}/saved-views/${viewId}`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ ok: true });
  });
});

describe('alerts inbox (e2e)', () => {
  it('lists only own alerts, counts unread, and marks read scoped to the owner', async () => {
    const [ownerAlert] = await testDb
      .insert(schema.alerts)
      .values({
        workspaceId,
        recipientId: owner.userId,
        kind: 'warranty.expiring',
        title: 'Warranty expiring soon: LAP-1',
        body: 'Expires soon.',
        resourceType: 'asset',
        dedupeKey: 'views-test-1',
      })
      .returning({ id: schema.alerts.id });
    await testDb.insert(schema.alerts).values({
      workspaceId,
      recipientId: member.userId,
      kind: 'warranty.expiring',
      title: 'Member alert',
      body: 'Yours only.',
      dedupeKey: 'views-test-2',
    });

    const list = await http().get(`/api/v1/workspaces/${workspaceId}/alerts`).set('Cookie', owner.cookie);
    expect(list.status).toBe(200);
    expect(list.body.unreadCount).toBe(1);
    expect(list.body.alerts).toHaveLength(1);
    expect(list.body.alerts[0].id).toBe(ownerAlert!.id);

    // Member cannot mark the owner's alert read.
    const foreign = await http()
      .post(`/api/v1/workspaces/${workspaceId}/alerts/${ownerAlert!.id}/read`)
      .set('Cookie', member.cookie)
      .set('x-csrf-token', member.csrfToken)
      .send({});
    expect(foreign.status).toBe(404);

    const read = await http()
      .post(`/api/v1/workspaces/${workspaceId}/alerts/${ownerAlert!.id}/read`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({});
    expect(read.status).toBe(200);
    expect(read.body.readAt).toBeTruthy();

    const allRead = await http()
      .post(`/api/v1/workspaces/${workspaceId}/alerts/read-all`)
      .set('Cookie', member.cookie)
      .set('x-csrf-token', member.csrfToken)
      .send({});
    expect(allRead.status).toBe(200);
    expect(allRead.body.updated).toBe(1);
  });
});

describe('automation rules (e2e)', () => {
  it('CRUDs notify rules, validates webhook subscriptions, and gates by permission', async () => {
    // Plain members cannot manage automations.
    const forbidden = await http()
      .get(`/api/v1/workspaces/${workspaceId}/automation-rules`)
      .set('Cookie', member.cookie);
    expect(forbidden.status).toBe(403);

    const created = await http()
      .post(`/api/v1/workspaces/${workspaceId}/automation-rules`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({
        name: 'Lost asset alert',
        triggerKind: 'asset.status_changed',
        condition: { to: 'lost' },
        actionKind: 'notify',
        action: { roles: ['owner', 'admin'] },
      });
    expect(created.status).toBe(201);
    const ruleId = created.body.id as string;

    // Webhook action without a real subscription in this workspace is rejected.
    const badWebhook = await http()
      .post(`/api/v1/workspaces/${workspaceId}/automation-rules`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({
        name: 'Bad hook',
        triggerKind: 'asset.archived',
        actionKind: 'webhook',
        action: { subscriptionId: '00000000-0000-0000-0000-000000000000' },
      });
    expect(badWebhook.status).toBe(400);
    expect(badWebhook.body.code).toBe('WEBHOOK_SUBSCRIPTION_NOT_FOUND');

    // Invalid notify roles rejected.
    const badRoles = await http()
      .post(`/api/v1/workspaces/${workspaceId}/automation-rules`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({
        name: 'Bad roles',
        triggerKind: 'asset.created',
        actionKind: 'notify',
        action: { roles: ['superuser'] },
      });
    expect(badRoles.status).toBe(400);

    const list = await http()
      .get(`/api/v1/workspaces/${workspaceId}/automation-rules`)
      .set('Cookie', owner.cookie);
    expect(list.body.automationRules).toHaveLength(1);

    const paused = await http()
      .patch(`/api/v1/workspaces/${workspaceId}/automation-rules/${ruleId}`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken)
      .send({ enabled: false });
    expect(paused.status).toBe(200);
    expect(paused.body.enabled).toBe(false);

    const removed = await http()
      .delete(`/api/v1/workspaces/${workspaceId}/automation-rules/${ruleId}`)
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrfToken);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ ok: true });
  });
});
