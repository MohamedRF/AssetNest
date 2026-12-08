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
import { SESSION_COOKIE } from './auth.constants.js';
import { PASSWORD_RESET_MAILER, type PasswordResetMail } from './password-reset-mailer.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(here, '../../../../packages/db/migrations');

let client: PGlite;
let app: INestApplication;

const sentMails: PasswordResetMail[] = [];
const capturingMailer = {
  kind: 'capture',
  send(mail: PasswordResetMail): Promise<void> {
    sentMails.push(mail);
    return Promise.resolve();
  },
};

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
  DATABASE_URL: 'postgresql://pglite-embedded/assetnest-e2e-pwreset',
  SESSION_SECRET: 'e2e-secret-that-is-long-enough-to-be-safe-000000',
  ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  STORAGE_DRIVER: 'local',
  STORAGE_ROOT: './var/e2e-pwreset',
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

const PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'brand-new-passphrase-9';

async function register(email: string): Promise<Session> {
  const res = await http()
    .post('/api/v1/auth/register')
    .send({ displayName: 'Reset User', email, password: PASSWORD });
  expect(res.status).toBe(201);
  return {
    cookie: sessionCookieOf(res),
    csrfToken: res.body.csrfToken as string,
    userId: res.body.user.id as string,
  };
}

async function login(email: string, password: string) {
  return http().post('/api/v1/auth/login').send({ email, password });
}

function tokenFromLatestMail(): string {
  const mail = sentMails[sentMails.length - 1];
  if (!mail) throw new Error('expected a password-reset mail');
  const match = /token=([A-Za-z0-9_-]+)/.exec(mail.text);
  if (!match?.[1]) throw new Error('reset mail did not contain a token link');
  return match[1];
}

let owner: Session;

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
    .overrideProvider(PASSWORD_RESET_MAILER)
    .useValue(capturingMailer)
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app, config);
  await app.init();

  owner = await register('reset-owner@example.com');
}, 90_000);

afterAll(async () => {
  await app?.close();
  await client?.close();
});

describe('password reset (e2e)', () => {
  it('forgot-password is enumeration-safe for unknown accounts (200, no mail)', async () => {
    const before = sentMails.length;
    const res = await http().post('/api/v1/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(sentMails.length).toBe(before);
  });

  it('issues a single-use token, resets the password and revokes sessions', async () => {
    const forgot = await http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset-owner@example.com' });
    expect(forgot.status).toBe(200);
    const token = tokenFromLatestMail();

    const reset = await http().post('/api/v1/auth/reset-password').send({ token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ ok: true });

    // The pre-reset session cookie is dead.
    const me = await http().get('/api/v1/auth/me').set('Cookie', owner.cookie);
    expect(me.status).toBe(401);

    // Reusing the token fails generically.
    const reuse = await http().post('/api/v1/auth/reset-password').send({ token, newPassword: NEW_PASSWORD });
    expect(reuse.status).toBe(400);
    expect(reuse.body.code).toBe('INVALID_RESET_TOKEN');

    // Old password rejected, new password accepted.
    expect((await login('reset-owner@example.com', PASSWORD)).status).toBe(401);
    expect((await login('reset-owner@example.com', NEW_PASSWORD)).status).toBe(200);
  });

  it('a second request supersedes the first token', async () => {
    await http().post('/api/v1/auth/forgot-password').send({ email: 'reset-owner@example.com' });
    const first = tokenFromLatestMail();
    await http().post('/api/v1/auth/forgot-password').send({ email: 'reset-owner@example.com' });
    const second = tokenFromLatestMail();
    expect(first).not.toBe(second);

    const stale = await http()
      .post('/api/v1/auth/reset-password')
      .send({ token: first, newPassword: NEW_PASSWORD });
    expect(stale.status).toBe(400);

    const fresh = await http()
      .post('/api/v1/auth/reset-password')
      .send({ token: second, newPassword: NEW_PASSWORD });
    expect(fresh.status).toBe(200);
  });

  it('rejects a bogus token and enforces the password policy', async () => {
    const bogus = await http()
      .post('/api/v1/auth/reset-password')
      .send({ token: 'not-a-real-token', newPassword: NEW_PASSWORD });
    expect(bogus.status).toBe(400);
    expect(bogus.body.code).toBe('INVALID_RESET_TOKEN');

    const weak = await http()
      .post('/api/v1/auth/reset-password')
      .send({ token: 'whatever', newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('VALIDATION_FAILED');
  });

  it('rate-limits repeated forgot-password requests (429 with Retry-After)', async () => {
    // Fresh email so the bucket is untouched by earlier tests in this file.
    let lastStatus = 0;
    let retryAfter: string | undefined;
    for (let i = 0; i < 6; i += 1) {
      const res = await http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'throttle-target@example.com' });
      lastStatus = res.status;
      retryAfter = res.headers['retry-after'] as string | undefined;
      if (res.status === 429) break;
    }
    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThan(0);
  });
});
