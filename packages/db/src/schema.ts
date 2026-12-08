import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * AssetNest Drizzle schema.
 * Conventions:
 *  - Tenant-scoped tables carry workspace_id (uuid, indexed).
 *  - UUID primary keys; UTC timestamptz; amounts numeric(18,2) with ISO currency.
 *  - Serial numbers are text (preserve leading zeros).
 *  - Additive migrations only; never edit a migration that has been deployed.
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

// ─── Migration 001 — identities & workspaces ─────────────────────────────────

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    // NULL for passwordless (e.g. OIDC subject-only) accounts
    passwordHash: text('password_hash'),
    authSubject: text('auth_subject'),
    status: text('status').notNull().default('active'),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_unique').on(sql`lower(${t.email})`),
    uniqueIndex('users_auth_subject_unique').on(t.authSubject),
  ],
);

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    mode: text('mode').notNull().default('office'), // 'home' | 'office' (check constraint in SQL)
    slug: text('slug').notNull(),
    settingsJson: jsonb('settings_json').notNull().default({}),
    // ─── P6-01 workspace policies ────────────────────────────────────────
    // NULL = retain audit history indefinitely (default; never destroy by surprise).
    auditRetentionDays: integer('audit_retention_days'),
    // { enabled: boolean, maxAgeDays: number | null }
    exportPolicyJson: jsonb('export_policy_json').notNull().default({ enabled: true, maxAgeDays: null }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('workspaces_slug_unique').on(t.slug),
    check(
      'workspaces_audit_retention_days_check',
      sql`${t.auditRetentionDays} is null or ${t.auditRetentionDays} between 1 and 3650`,
    ),
  ],
);

// Built-in role catalog. workspace_id is reserved for future workspace-custom roles;
// built-ins have NULL workspace_id and a globally unique key.
export const roles = pgTable('roles', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: timestamps.createdAt,
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roleKey: text('role_key')
      .notNull()
      .references(() => roles.key, { onDelete: 'cascade' }),
    permissionKey: text('permission_key').notNull(),
  },
  (t) => [uniqueIndex('role_permissions_pair_unique').on(t.roleKey, t.permissionKey)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleKey: text('role_key')
      .notNull()
      .references(() => roles.key),
    status: text('status').notNull().default('active'), // 'invited' | 'active' | 'suspended'
    ...timestamps,
  },
  (t) => [
    uniqueIndex('memberships_workspace_user_unique').on(t.workspaceId, t.userId),
    index('memberships_user_idx').on(t.userId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamps.createdAt,
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_unique').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_idx').on(t.expiresAt),
  ],
);

// ─── Maintenance ────────────────────────────────────────────────────────────

export const maintenancePlans = pgTable(
  'maintenance_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    cadence: text('cadence').notNull(), // 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'once'
    nextDueAt: date('next_due_at').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('maintenance_plans_workspace_due_idx').on(t.workspaceId, t.nextDueAt),
    index('maintenance_plans_workspace_asset_idx').on(t.workspaceId, t.assetId),
  ],
);

export const maintenanceRecords = pgTable(
  'maintenance_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => maintenancePlans.id, { onDelete: 'set null' }),
    performedAt: date('performed_at').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    cost: numeric('cost', { precision: 18, scale: 2 }),
    currency: text('currency'),
    notes: text('notes'),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('maintenance_records_workspace_asset_date_idx').on(t.workspaceId, t.assetId, t.performedAt)],
);

// ─── Imports (CSV/JSON bulk ingest jobs) ───────────────────────────────────

export const imports = pgTable(
  'imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    objectKey: text('object_key').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'running' | 'completed' | 'partial' | 'failed'
    countsJson: jsonb('counts_json').notNull().default({}),
    validationJson: jsonb('validation_json').notNull().default({}),
    ...timestamps,
  },
  (t) => [index('imports_workspace_status_idx').on(t.workspaceId, t.status)],
);

// ─── Exports (generated report files) ───────────────────────────────────────

export const exports = pgTable(
  'exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    report: text('report').notNull(), // 'assets' | 'warranties' | 'maintenance'
    objectKey: text('object_key').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'completed' | 'failed'
    ...timestamps,
  },
  (t) => [index('exports_workspace_time_idx').on(t.workspaceId, t.createdAt)],
);

// ─── API tokens (automation credentials) ────────────────────────────────────

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopesJson: jsonb('scopes_json').notNull().default([]),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    uniqueIndex('api_tokens_token_hash_unique').on(t.tokenHash),
    index('api_tokens_workspace_idx').on(t.workspaceId),
  ],
);

// ─── Webhooks (signed outbound integrations) ───────────────────────────────

export const webhookSubscriptions = pgTable(
  'webhook_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    description: text('description'),
    secretCiphertext: text('secret_ciphertext').notNull(),
    eventTypes: jsonb('event_types').notNull().default([]), // string[] of event kinds
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('webhook_subscriptions_workspace_idx').on(t.workspaceId)],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => webhookSubscriptions.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id').notNull(),
    kind: text('kind').notNull(),
    attempt: integer('attempt').notNull().default(1),
    responseCode: integer('response_code'),
    status: text('status').notNull().default('pending'), // 'pending' | 'delivered' | 'failed'
    error: text('error'),
    createdAt: timestamps.createdAt,
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (t) => [
    index('webhook_deliveries_subscription_time_idx').on(t.subscriptionId, t.createdAt),
    index('webhook_deliveries_event_idx').on(t.eventId, t.subscriptionId),
  ],
);

// ─── AI provider connections ────────────────────────────────────────────────

const aiProviderKinds = ['openai', 'anthropic', 'gemini', 'openai_compatible', 'ollama'] as const;
const aiTasks = [
  'invoice_extraction',
  'image_tagging',
  'natural_language_search',
  'maintenance_assistant',
  'asset_chat',
] as const;
const aiTaskValues = sql.raw(aiTasks.map((task) => `'${task}'`).join(', '));

export const aiConnections = pgTable(
  'ai_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: aiProviderKinds }).notNull(),
    name: text('name').notNull(),
    endpoint: text('endpoint'),
    credentialMode: text('credential_mode', { enum: ['api_key', 'none'] })
      .notNull()
      .default('none'),
    encryptedCredential: text('encrypted_credential'),
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('ai_connections_workspace_name_unique').on(t.workspaceId, t.name),
    uniqueIndex('ai_connections_workspace_id_unique').on(t.workspaceId, t.id),
    check(
      'ai_connections_kind_check',
      sql`${t.kind} IN ('openai', 'anthropic', 'gemini', 'openai_compatible', 'ollama')`,
    ),
    check('ai_connections_name_check', sql`length(btrim(${t.name})) BETWEEN 1 AND 120`),
    check(
      'ai_connections_endpoint_check',
      sql`(
        (${t.kind} IN ('openai', 'anthropic', 'gemini') AND ${t.endpoint} IS NULL)
        OR (${t.kind} IN ('openai_compatible', 'ollama') AND ${t.endpoint} IS NOT NULL AND length(btrim(${t.endpoint})) > 0)
      )`,
    ),
    check(
      'ai_connections_credential_check',
      sql`(
        (${t.credentialMode} = 'api_key' AND ${t.encryptedCredential} IS NOT NULL AND ${t.encryptedCredential} <> '')
        OR (${t.kind} IN ('openai_compatible', 'ollama') AND ${t.credentialMode} = 'none' AND ${t.encryptedCredential} IS NULL)
      )`,
    ),
  ],
);

export const aiModels = pgTable(
  'ai_models',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    modelId: text('model_id').notNull(),
    label: text('label').notNull(),
    capabilities: jsonb('capabilities').notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedConnectionUpdatedAt: timestamp('verified_connection_updated_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('ai_models_workspace_id_unique').on(t.workspaceId, t.id),
    uniqueIndex('ai_models_workspace_connection_model_unique').on(t.workspaceId, t.connectionId, t.modelId),
    foreignKey({
      name: 'ai_models_workspace_connection_fk',
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [aiConnections.workspaceId, aiConnections.id],
    }).onDelete('cascade'),
    check('ai_models_model_id_check', sql`length(btrim(${t.modelId})) BETWEEN 1 AND 255`),
    check('ai_models_label_check', sql`length(btrim(${t.label})) BETWEEN 1 AND 255`),
    check('ai_models_capabilities_check', sql`jsonb_typeof(${t.capabilities}) = 'object'`),
  ],
);

export const aiTaskRoutes = pgTable(
  'ai_task_routes',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    task: text('task', { enum: aiTasks }).notNull(),
    modelId: uuid('model_id').notNull(),
    fallbackModelId: uuid('fallback_model_id'),
    timeoutMs: integer('timeout_ms').notNull().default(10_000),
    maxOutputTokens: integer('max_output_tokens').notNull().default(512),
    dailyTokenBudget: integer('daily_token_budget').notNull().default(50_000),
    allowProviderData: boolean('allow_provider_data').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'ai_task_routes_workspace_task_pk', columns: [t.workspaceId, t.task] }),
    // A model deletion must explicitly replace or remove routes that reference it.
    foreignKey({
      name: 'ai_task_routes_workspace_model_fk',
      columns: [t.workspaceId, t.modelId],
      foreignColumns: [aiModels.workspaceId, aiModels.id],
    }),
    foreignKey({
      name: 'ai_task_routes_workspace_fallback_fk',
      columns: [t.workspaceId, t.fallbackModelId],
      foreignColumns: [aiModels.workspaceId, aiModels.id],
    }),
    check('ai_task_routes_task_check', sql`${t.task} IN (${aiTaskValues})`),
    check(
      'ai_task_routes_fallback_check',
      sql`${t.fallbackModelId} IS NULL OR ${t.fallbackModelId} <> ${t.modelId}`,
    ),
    check('ai_task_routes_timeout_check', sql`${t.timeoutMs} BETWEEN 1000 AND 30000`),
    check('ai_task_routes_output_limit_check', sql`${t.maxOutputTokens} BETWEEN 16 AND 4096`),
    check('ai_task_routes_budget_check', sql`${t.dailyTokenBudget} BETWEEN 32 AND 1000000`),
  ],
);

export const aiJobs = pgTable(
  'ai_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').notNull(),
    task: text('task', { enum: aiTasks }).notNull(),
    // Keep provenance if a user, model configuration, or source document is removed.
    modelId: uuid('model_id'),
    providerKind: text('provider_kind', { enum: aiProviderKinds }).notNull(),
    providerModelId: text('provider_model_id').notNull(),
    status: text('status', { enum: ['running', 'succeeded', 'failed'] })
      .notNull()
      .default('running'),
    reservedTokens: integer('reserved_tokens').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms'),
    sourceDocumentId: uuid('source_document_id'),
    output: jsonb('output'),
    createdAt: timestamps.createdAt,
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('ai_jobs_workspace_task_created_idx').on(t.workspaceId, t.task, t.createdAt),
    index('ai_jobs_workspace_id_idx').on(t.workspaceId, t.id),
    uniqueIndex('ai_jobs_id_workspace_unique').on(t.id, t.workspaceId),
    check('ai_jobs_task_check', sql`${t.task} IN (${aiTaskValues})`),
    check(
      'ai_jobs_provider_kind_check',
      sql`${t.providerKind} IN ('openai', 'anthropic', 'gemini', 'openai_compatible', 'ollama')`,
    ),
    check('ai_jobs_provider_model_check', sql`length(btrim(${t.providerModelId})) BETWEEN 1 AND 255`),
    check('ai_jobs_status_check', sql`${t.status} IN ('running', 'succeeded', 'failed')`),
    check('ai_jobs_token_reservation_check', sql`${t.reservedTokens} BETWEEN 1 AND 1000000`),
    check('ai_jobs_input_tokens_check', sql`${t.inputTokens} >= 0`),
    check('ai_jobs_output_tokens_check', sql`${t.outputTokens} >= 0`),
    check('ai_jobs_duration_check', sql`${t.durationMs} >= 0`),
  ],
);

export const aiApprovalActions = pgTable(
  'ai_approval_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    jobId: uuid('ai_job_id').notNull(),
    actorId: uuid('actor_id').notNull(),
    decision: text('decision', { enum: ['approved'] }).notNull(),
    assetIds: uuid('asset_ids').array().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ai_approval_actions_workspace_job_unique').on(t.workspaceId, t.jobId),
    foreignKey({
      name: 'ai_approval_actions_job_workspace_fk',
      columns: [t.jobId, t.workspaceId],
      foreignColumns: [aiJobs.id, aiJobs.workspaceId],
    }).onDelete('cascade'),
    check('ai_approval_actions_decision_check', sql`${t.decision} = 'approved'`),
    check(
      'ai_approval_actions_assets_check',
      sql`cardinality(${t.assetIds}) BETWEEN 1 AND 100 AND array_position(${t.assetIds}, NULL) IS NULL`,
    ),
  ],
);

// ─── Transactional outbox & notification delivery ───────────────────────────

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payloadJson: jsonb('payload_json').notNull().default({}),
    schemaVersion: integer('schema_version').notNull().default(1),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
  },
  (t) => [
    index('outbox_events_unpublished_idx')
      .on(t.occurredAt)
      .where(sql`${t.publishedAt} is null`),
  ],
);

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(), // 'log' | 'email' | 'webhook'
    event: text('event').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [uniqueIndex('notification_preferences_unique').on(t.workspaceId, t.memberId, t.channel, t.event)],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    eventKey: uuid('event_key').notNull(),
    recipient: text('recipient').notNull(),
    channel: text('channel').notNull(), // 'log' | 'email'
    status: text('status').notNull().default('pending'), // 'pending' | 'sent' | 'failed' | 'skipped'
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [uniqueIndex('notification_deliveries_unique').on(t.eventKey, t.recipient, t.channel)],
);

// ─── Warranties ─────────────────────────────────────────────────────────────

export const warranties = pgTable(
  'warranties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    startsOn: date('starts_on').notNull(),
    expiresOn: date('expires_on').notNull(),
    details: text('details'),
    ...timestamps,
  },
  (t) => [
    index('warranties_workspace_asset_idx').on(t.workspaceId, t.assetId),
    index('warranties_workspace_expiry_idx').on(t.workspaceId, t.expiresOn),
  ],
);

// ─── Audit sessions & items ─────────────────────────────────────────────────

export const auditSessions = pgTable(
  'audit_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    scopeJson: jsonb('scope_json').notNull().default({}),
    status: text('status').notNull().default('open'), // 'open' | 'closed'
    openedBy: uuid('opened_by').references(() => users.id, { onDelete: 'set null' }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('audit_sessions_workspace_status_idx').on(t.workspaceId, t.status)],
);

export const auditItems = pgTable(
  'audit_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    auditId: uuid('audit_id')
      .notNull()
      .references(() => auditSessions.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    observation: text('observation').notNull().default('unobserved'), // 'unobserved' | 'present' | 'missing' | 'moved' | 'extra'
    observedLocationId: uuid('observed_location_id').references(() => locations.id, { onDelete: 'set null' }),
    observedBy: uuid('observed_by').references(() => users.id, { onDelete: 'set null' }),
    observedAt: timestamp('observed_at', { withTimezone: true }),
    notes: text('notes'),
  },
  (t) => [
    uniqueIndex('audit_items_unique').on(t.auditId, t.assetId),
    index('audit_items_workspace_audit_idx').on(t.workspaceId, t.auditId),
  ],
);

// ─── Documents (private attachments) ────────────────────────────────────────

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'invoice' | 'warranty' | 'manual' | 'service_evidence' | 'photo' | 'other'
    originalName: text('original_name').notNull(),
    objectKey: text('object_key').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    checksum: text('checksum').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('documents_object_key_unique').on(t.objectKey),
    index('documents_workspace_asset_idx').on(t.workspaceId, t.assetId),
  ],
);

// ─── Migration 0004 — workspace invites (single-use, hashed at rest) ─────────

export const workspaceInvites = pgTable(
  'workspace_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull(), // stored lower-cased
    roleKey: text('role_key')
      .notNull()
      .references(() => roles.key),
    tokenHash: text('token_hash').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'revoked'
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamps.createdAt,
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('workspace_invites_token_hash_unique').on(t.tokenHash),
    // At most one pending invite per email per workspace
    uniqueIndex('workspace_invites_pending_unique')
      .on(t.workspaceId, sql`lower(${t.email})`)
      .where(sql`${t.status} = 'pending'`),
    index('workspace_invites_workspace_idx').on(t.workspaceId),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resource: text('resource').notNull(),
    resourceId: uuid('resource_id'),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_workspace_time_idx').on(t.workspaceId, t.occurredAt)],
);

// ─── Approval workflows (P6-02) ─────────────────────────────────────────────

export const workflowRules = pgTable(
  'workflow_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    requiredApprovals: integer('required_approvals').notNull().default(1),
    approverRoles: text('approver_roles').array().notNull(),
    selfApproval: boolean('self_approval').notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex('workflow_rules_workspace_action_unique').on(t.workspaceId, t.action)],
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // pending | approved | rejected | cancelled | executed
    requiredApprovals: integer('required_approvals').notNull(),
    approverRoles: text('approver_roles').array().notNull(),
    selfApproval: boolean('self_approval').notNull().default(false),
    contextJson: jsonb('context_json').notNull().default({}),
    ...timestamps,
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
  },
  (t) => [index('approval_requests_workspace_status_idx').on(t.workspaceId, t.status)],
);

export const approvalDecisions = pgTable(
  'approval_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    decision: text('decision').notNull(), // approved | rejected
    note: text('note'),
    createdAt: timestamps.createdAt,
  },
  (t) => [uniqueIndex('approval_decisions_request_actor_unique').on(t.requestId, t.actorId)],
);

// ─── Migration 002 — locations, categories, vendors, asset models ────────────

export const locations = pgTable(
  'locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'), // self-FK added via raw SQL in migration (acyclic enforcement lives in service layer)
    name: text('name').notNull(),
    type: text('type').notNull().default('room'), // 'building' | 'floor' | 'room' | 'shelf' | 'area' | 'other'
    path: text('path').notNull().default('/'),
    ...timestamps,
  },
  (t) => [
    index('locations_workspace_parent_idx').on(t.workspaceId, t.parentId),
    index('locations_workspace_path_idx').on(t.workspaceId, t.path),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    schemaJson: jsonb('schema_json').notNull().default({}),
    ...timestamps,
  },
  (t) => [uniqueIndex('categories_workspace_name_unique').on(t.workspaceId, sql`lower(${t.name})`)],
);

export const vendors = pgTable(
  'vendors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    contactJson: jsonb('contact_json').notNull().default({}),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [index('vendors_workspace_name_idx').on(t.workspaceId, t.name)],
);

export const assetModels = pgTable(
  'asset_models',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    maker: text('maker').notNull(),
    modelName: text('model_name').notNull(),
    ...timestamps,
  },
  (t) => [index('asset_models_workspace_maker_idx').on(t.workspaceId, t.maker)],
);

// ─── Migration 003 — assets, events, assignments, transfers ──────────────────

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetTag: text('asset_tag').notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    modelId: uuid('model_id').references(() => assetModels.id, { onDelete: 'set null' }),
    locationId: uuid('location_id').references(() => locations.id, { onDelete: 'set null' }),
    custodianMembershipId: uuid('custodian_membership_id').references(() => memberships.id, {
      onDelete: 'set null',
    }),
    displayName: text('display_name').notNull(),
    serialNumber: text('serial_number'), // text on purpose: leading zeros are data
    status: text('status').notNull().default('available'),
    condition: text('condition').notNull().default('good'),
    version: integer('version').notNull().default(1),
    purchasedAt: date('purchased_at'),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    currency: text('currency'),
    notes: text('notes'),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('assets_workspace_tag_unique').on(t.workspaceId, t.assetTag),
    index('assets_workspace_status_idx').on(t.workspaceId, t.status),
    index('assets_workspace_location_idx').on(t.workspaceId, t.locationId),
    index('assets_workspace_category_idx').on(t.workspaceId, t.categoryId),
  ],
);

export const assetCustomValues = pgTable(
  'asset_custom_values',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    fieldKey: text('field_key').notNull(),
    jsonValue: jsonb('json_value').notNull(),
  },
  (t) => [uniqueIndex('asset_custom_values_asset_field_unique').on(t.assetId, t.fieldKey)],
);

export const assetTags = pgTable(
  'asset_tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    tag: text('tag').notNull(), // normalized lowercase in the application layer
  },
  (t) => [
    uniqueIndex('asset_tags_asset_tag_unique').on(t.assetId, t.tag),
    index('asset_tags_workspace_tag_idx').on(t.workspaceId, t.tag),
  ],
);

export const assetEvents = pgTable(
  'asset_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    beforeJson: jsonb('before_json'),
    afterJson: jsonb('after_json'),
    correlationId: uuid('correlation_id').notNull().defaultRandom(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('asset_events_workspace_asset_time_idx').on(t.workspaceId, t.assetId, t.occurredAt)],
);

export const assetAssignments = pgTable(
  'asset_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    status: text('status').notNull().default('active'), // 'active' | 'returned'
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    returnedBy: uuid('returned_by').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
  },
  (t) => [
    // Invariant: at most one ACTIVE assignment per asset
    uniqueIndex('asset_assignments_one_active')
      .on(t.workspaceId, t.assetId)
      .where(sql`${t.returnedAt} is null`),
    index('asset_assignments_workspace_member_idx').on(t.workspaceId, t.memberId),
  ],
);

export const assetTransfers = pgTable(
  'asset_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    fromLocationId: uuid('from_location_id').references(() => locations.id, { onDelete: 'set null' }),
    toLocationId: uuid('to_location_id').references(() => locations.id, { onDelete: 'set null' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    movedAt: timestamp('moved_at', { withTimezone: true }).notNull().defaultNow(),
    notes: text('notes'),
  },
  (t) => [index('asset_transfers_workspace_asset_time_idx').on(t.workspaceId, t.assetId, t.movedAt)],
);

// ─── Post-0.1.0 improvements (migration 0026) ─────────────────────────────────

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    uniqueIndex('password_reset_tokens_hash_unique').on(t.tokenHash),
    index('password_reset_tokens_user_idx').on(t.userId),
  ],
);

/** Per-member in-app alert inbox (reminder producer + automation notify actions). */
export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    resourceType: text('resource_type'),
    resourceId: uuid('resource_id'),
    dedupeKey: text('dedupe_key').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    uniqueIndex('alerts_recipient_dedupe_unique').on(t.workspaceId, t.recipientId, t.dedupeKey),
    index('alerts_workspace_recipient_idx').on(t.workspaceId, t.recipientId, t.createdAt),
  ],
);

/** Owner-scoped saved asset-list filter sets. */
export const savedViews = pgTable(
  'saved_views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    queryJson: jsonb('query_json').notNull().default({}),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('saved_views_workspace_owner_name_unique').on(
      t.workspaceId,
      t.ownerId,
      sql`lower(${t.name})`,
    ),
    index('saved_views_workspace_owner_idx').on(t.workspaceId, t.ownerId),
  ],
);

/** Configurable automation: outbox trigger → condition → notify/webhook action. */
export const automationRules = pgTable(
  'automation_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    triggerKind: text('trigger_kind').notNull(),
    conditionJson: jsonb('condition_json').notNull().default({}),
    actionKind: text('action_kind').notNull(), // 'notify' | 'webhook'
    actionJson: jsonb('action_json').notNull().default({}),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('automation_rules_workspace_enabled_idx').on(t.workspaceId, t.enabled)],
);

/** Recurring report generation (API-side scheduler claims due rows). */
export const scheduledExports = pgTable(
  'scheduled_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    report: text('report').notNull(), // 'assets' | 'warranties' | 'maintenance'
    format: text('format').notNull().default('csv'), // 'csv' | 'pdf'
    cadence: text('cadence').notNull(), // 'daily' | 'weekly' | 'monthly'
    enabled: boolean('enabled').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastExportId: uuid('last_export_id').references(() => exports.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('scheduled_exports_due_idx').on(t.nextRunAt),
    index('scheduled_exports_workspace_idx').on(t.workspaceId),
    check('scheduled_exports_format_check', sql`${t.format} IN ('csv', 'pdf')`),
    check('scheduled_exports_cadence_check', sql`${t.cadence} IN ('daily', 'weekly', 'monthly')`),
  ],
);

/** Collections/kits: named groupings of assets, optionally anchored to a container asset. */
export const assetKits = pgTable(
  'asset_kits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    containerAssetId: uuid('container_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('asset_kits_workspace_name_unique').on(t.workspaceId, sql`lower(${t.name})`),
    index('asset_kits_workspace_idx').on(t.workspaceId),
  ],
);

export const assetKitItems = pgTable(
  'asset_kit_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kitId: uuid('kit_id')
      .notNull()
      .references(() => assetKits.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
    notes: text('notes'),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    uniqueIndex('asset_kit_items_kit_asset_unique').on(t.kitId, t.assetId),
    index('asset_kit_items_workspace_kit_idx').on(t.workspaceId, t.kitId),
    check('asset_kit_items_quantity_check', sql`${t.quantity} >= 1`),
  ],
);
