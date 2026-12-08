import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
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
  DATABASE_URL: 'postgresql://pglite-embedded/assetnest-e2e-kits',
  SESSION_SECRET: 'e2e-secret-that-is-long-enough-to-be-safe-000000',
  ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  STORAGE_DRIVER: 'local',
  STORAGE_ROOT: './var/e2e-kits',
  MAIL_TRANSPORT: 'log',
  AI_ENABLED: 'false',
  MCP_ENABLED: 'false',
  WEBHOOKS_ENABLED: 'false',
} satisfies NodeJS.ProcessEnv;

const http = () => request(app.getHttpServer());

interface Session {
  cookie: string;
  csrfToken: string;
}

let owner: Session;
let workspaceId: string;

function withOwner<T extends request.Test>(req: T): T {
  return req.set('Cookie', owner.cookie).set('x-csrf-token', owner.csrfToken as string) as T;
}

async function createAsset(
  assetTag: string,
  extra: Record<string, unknown> = {},
): Promise<{ id: string; [key: string]: unknown }> {
  const res = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/assets`)).send({
    assetTag,
    displayName: `Asset ${assetTag}`,
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body as { id: string };
}

beforeAll(async () => {
  client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, { migrationsFolder });
  const testDb = pgliteDb as unknown as Database;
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
    .send({ displayName: 'Owner', email: 'kits-owner@example.com', password: 'owner-passphrase-123' });
  owner = { cookie: sessionCookieOf(registered), csrfToken: registered.body.csrfToken as string };
  const created = await withOwner(http().post('/api/v1/workspaces')).send({
    name: 'Kits Test WS',
    slug: 'kits-test',
    mode: 'office',
  });
  workspaceId = (created.body as { id: string }).id;
}, 90_000);

afterAll(async () => {
  await app?.close();
  await client?.close();
});

describe('asset models (e2e)', () => {
  it('CRUDs models and validates model references on assets', async () => {
    const created = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/asset-models`)).send({
      maker: 'Dell',
      modelName: 'Latitude 7440',
    });
    expect(created.status).toBe(201);
    const modelId = created.body.id as string;

    const list = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/asset-models`));
    expect(list.body.assetModels).toHaveLength(1);

    const patched = await withOwner(
      http().patch(`/api/v1/workspaces/${workspaceId}/asset-models/${modelId}`),
    ).send({ modelName: 'Latitude 7450' });
    expect(patched.status).toBe(200);
    expect(patched.body.modelName).toBe('Latitude 7450');

    // A bogus model id is rejected instead of stored.
    const bogus = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/assets`)).send({
      assetTag: 'BOGUS-MODEL-1',
      displayName: 'Bogus',
      modelId: '00000000-0000-0000-0000-000000000000',
    });
    expect(bogus.status).toBe(400);
    expect(bogus.body.code).toBe('MODEL_NOT_FOUND');

    const asset = await createAsset('MODEL-OK-1', { modelId });
    expect(asset['modelId']).toBe(modelId);

    const removed = await withOwner(
      http().delete(`/api/v1/workspaces/${workspaceId}/asset-models/${modelId}`),
    );
    expect(removed.status).toBe(200);

    // The asset survives with a cleared model reference (FK set null).
    const after = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/assets/${asset.id}`));
    expect(after.body.modelId).toBeNull();
  });
});

describe('kits (e2e)', () => {
  it('groups assets with quantities and rejects duplicates', async () => {
    const bag = await createAsset('BAG-0001');
    const camera = await createAsset('CAM-0001');
    const lens = await createAsset('LENS-0001');

    const kit = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/kits`)).send({
      name: 'Camera kit A',
      containerAssetId: bag.id,
    });
    expect(kit.status).toBe(201);
    const kitId = kit.body.id as string;

    const duplicateKit = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/kits`)).send({
      name: 'camera kit a',
    });
    expect(duplicateKit.status).toBe(409);

    const item = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/kits/${kitId}/items`)).send({
      assetId: camera.id,
      quantity: 2,
    });
    expect(item.status).toBe(201);

    const duplicateItem = await withOwner(
      http().post(`/api/v1/workspaces/${workspaceId}/kits/${kitId}/items`),
    ).send({ assetId: camera.id });
    expect(duplicateItem.status).toBe(409);
    expect(duplicateItem.body.code).toBe('KIT_ITEM_EXISTS');

    await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/kits/${kitId}/items`)).send({
      assetId: lens.id,
    });

    const detail = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/kits/${kitId}`));
    expect(detail.status).toBe(200);
    expect(detail.body.items).toHaveLength(2);
    const cameraItem = (
      detail.body.items as Array<{ assetId: string; assetTag: string; quantity: number }>
    ).find((entry) => entry.assetId === camera.id);
    expect(cameraItem?.assetTag).toBe('CAM-0001');
    expect(cameraItem?.quantity).toBe(2);

    const list = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/kits`));
    const listed = (list.body.kits as Array<{ id: string; itemCount: number }>).find(
      (entry) => entry.id === kitId,
    );
    expect(listed?.itemCount).toBe(2);

    const itemId = cameraItem!.quantity.toString() && (detail.body.items[0].id as string);
    const patched = await withOwner(
      http().patch(`/api/v1/workspaces/${workspaceId}/kits/${kitId}/items/${itemId}`),
    ).send({ quantity: 1 });
    expect(patched.status).toBe(200);
    expect(patched.body.quantity).toBe(1);

    const removedItem = await withOwner(
      http().delete(`/api/v1/workspaces/${workspaceId}/kits/${kitId}/items/${itemId}`),
    );
    expect(removedItem.status).toBe(200);
  });
});

describe('bulk actions (e2e)', () => {
  it('applies per-asset actions and reports individual failures', async () => {
    const a = await createAsset('BULK-0001');
    const b = await createAsset('BULK-0002');

    const conditioned = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/assets/bulk`)).send({
      assetIds: [a.id, b.id],
      action: 'set-condition',
      condition: 'poor',
    });
    expect(conditioned.status).toBe(200);
    expect(conditioned.body.succeeded).toHaveLength(2);
    expect(conditioned.body.failed).toHaveLength(0);

    // available -> disposed is not a legal transition: reported, not fatal.
    const disposed = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/assets/bulk`)).send({
      assetIds: [a.id],
      action: 'set-status',
      status: 'disposed',
    });
    expect(disposed.body.succeeded).toHaveLength(0);
    expect(disposed.body.failed).toHaveLength(1);
    expect(disposed.body.failed[0].code).toBe('INVALID_TRANSITION');

    // Unknown asset id is a per-asset 404 failure.
    const mixed = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/assets/bulk`)).send({
      assetIds: [b.id, '00000000-0000-0000-0000-000000000000'],
      action: 'archive',
    });
    expect(mixed.body.succeeded).toEqual([b.id]);
    expect(mixed.body.failed).toHaveLength(1);
    expect(mixed.body.failed[0].code).toBe('ASSET_NOT_FOUND');

    const after = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/assets/${b.id}`));
    expect(after.body.status).toBe('archived');
    expect(after.body.condition).toBe('poor');
  });
});

describe('depreciation (e2e)', () => {
  it('derives straight-line book value from category useful life', async () => {
    const category = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/categories`)).send({
      name: 'Laptops',
      usefulLifeYears: 4,
    });
    expect(category.status).toBe(201);

    const purchasedAt = new Date(Date.now() - 730 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const asset = await createAsset('DEPR-0001', {
      categoryId: category.body.id,
      purchasedAt,
      amount: '4000.00',
      currency: 'USD',
    });

    const detail = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/assets/${asset.id}`));
    expect(detail.body.derived).toMatchObject({
      usefulLifeYears: 4,
      bookValue: '2000.00',
      depreciatedAmount: '2000.00',
      fullyDepreciated: false,
    });

    // No category life configured → derived is null, never invented.
    const plain = await createAsset('DEPR-0002', { purchasedAt, amount: '100.00', currency: 'USD' });
    const plainDetail = await withOwner(http().get(`/api/v1/workspaces/${workspaceId}/assets/${plain.id}`));
    expect(plainDetail.body.derived).toBeNull();
  });
});

describe('audit extra sightings (e2e)', () => {
  it('records scans of out-of-scope assets as extra, rejects them for present', async () => {
    const inScope = await createAsset('AUD-0001');
    const audit = await withOwner(http().post(`/api/v1/workspaces/${workspaceId}/audits`)).send({
      label: 'Extra scan test',
      scope: {},
    });
    expect(audit.status).toBe(201);
    const auditId = audit.body.id as string;

    // Created after the snapshot → not an audit item.
    const late = await createAsset('AUD-0002');

    const present = await withOwner(
      http().post(`/api/v1/workspaces/${workspaceId}/audits/${auditId}/verify`),
    ).send({ assetId: late.id, observation: 'present' });
    expect(present.status).toBe(404);
    expect(present.body.code).toBe('AUDIT_ITEM_NOT_FOUND');

    const extra = await withOwner(
      http().post(`/api/v1/workspaces/${workspaceId}/audits/${auditId}/verify`),
    ).send({ assetId: late.id, observation: 'extra' });
    expect(extra.status).toBe(200);
    expect(extra.body.observation).toBe('extra');

    const presentInScope = await withOwner(
      http().post(`/api/v1/workspaces/${workspaceId}/audits/${auditId}/verify`),
    ).send({ assetId: inScope.id, observation: 'present' });
    expect(presentInScope.status).toBe(200);
    expect(presentInScope.body.observation).toBe('present');
  });
});
