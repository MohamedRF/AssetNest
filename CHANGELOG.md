# Changelog

All notable changes to AssetNest are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Reminders that fire**: a worker producer now evaluates warranty expiry and
  maintenance due/overdue daily, emitting deduplicated outbox events (email +
  webhooks) and per-member in-app alerts with an unread-count bell in the top bar.
- **Password reset**: enumeration-safe `forgot-password`/`reset-password` flow
  (hashed single-use tokens, sessions revoked on reset, mailed via SMTP or the
  log transport) with web pages linked from sign-in.
- **Rate limiting**: Redis-backed (in-memory fallback) fixed-window throttling
  on register/login/forgot/reset endpoints with `429` + `Retry-After`.
- **S3-compatible storage**: `STORAGE_DRIVER=s3` for documents and exports
  (AWS SDK v3, custom endpoints/path-style for MinIO-style stores), verified
  live against S3Mock.
- **Saved views & bulk actions** on the asset list (owner-scoped views; bulk
  archive/condition/status with per-asset results and full transition/approval
  enforcement).
- **Automation rules**: trigger → condition → notify/webhook actions evaluated
  by the worker on outbox events, with a management page.
- **Scheduled exports** (daily/weekly/monthly, CSV or PDF) claimed atomically
  by an API-side scheduler; **PDF reports** for all three templates.
- **Kits/collections** of assets with quantities, **asset model catalog**
  (API + form select + Settings management), category useful-life with
  informational straight-line book value on asset detail.
- **Audit scan-to-verify**: camera/manual scan marks in-scope assets present
  and records out-of-scope sightings as `extra`.
- **Metrics**: Prometheus `GET /api/v1/metrics` (opt-in via `METRICS_ENABLED`).
- **Scheduled backup sidecar** Compose profile (`--profile backup`) plus a
  documented PITR procedure. Web routes are now code-split (main bundle
  ~634 kB → ~332 kB). Browser custody coverage now includes Firefox.

### Fixed

- Compose: a `files-init` job chowns the `private_files` volume so the API
  (uid 1000) can write documents/exports on a fresh stack.
- Exports: a storage failure during generation no longer crashes the API
  process via an unhandled PassThrough `error` event.
- Dependencies: override `cross-spawn` to 7.1.1 (Windows command-injection
  advisories via `@modelcontextprotocol/client`).

## [0.1.0] - 2026-11-21

First public self-hostable release. Web-only; core operation never requires AI
or a public cloud service.

### Added

- **Identity & workspaces:** local Argon2id login, opaque HttpOnly sessions with
  CSRF, workspace CRUD, invites, roles (owner/admin/manager/member/auditor),
  audit trail.
- **Inventory:** assets with optimistic version control, immutable history,
  categories, nested locations, vendors, tags, custom fields, search and
  pagination, opaque QR codes, private documents with content validation.
- **Lifecycle:** assignment/return/transfer, warranties, maintenance plans and
  service records, physical audits with immutable close, transactional outbox,
  retries and idempotent notifications.
- **Reporting:** CSV import with per-row verdicts, CSV exports (assets,
  warranties, maintenance) with private downloads and formula-injection
  protection.
- **Integrations:** scoped API tokens (`anst_`), signed HMAC webhooks with SSRF
  protection and a dead-letter ledger, optional MCP server (Streamable HTTP,
  scoped tools/resources/prompts), typed OpenAPI SDK.
- **AI (optional):** provider-neutral adapters (native OpenAI, Anthropic,
  Gemini, generic OpenAI-compatible, local Ollama, optional LiteLLM), per-task
  routing, budgets, consent, invoice/photo drafts with explicit approval, and an
  AI-disabled offline mode.
- **Enterprise hardening:** fine-grained permissions, workspace-scoped audit
  retention and export policy, configurable approval workflows, OIDC SSO
  (authorization code + PKCE), idle/absolute session timeouts.
- **Operations:** Docker Compose reference stack, PostgreSQL 17 migrations,
  backup/restore/drill scripts, load probe, quality-gate documentation, CI and
  release workflows.

### Security

- Server-side tenant isolation on every REST, token, MCP, worker and export
  path; no public document/export links.
- Secrets encrypted at rest (`ENCRYPTION_KEY`), hashed API tokens, no secrets in
  logs, exports or browser responses.
- OIDC id_tokens verified against provider JWKS with issuer/audience/expiry/
  nonce checks; verified-email account linking; optional domain allowlist.
- Security headers, strict CORS, RFC 7807 `application/problem+json` errors.

### Known limitations

- No native mobile app (web-only by design).
- Live third-party OIDC, LiteLLM/native AI provider runs and Docker image
  publishing are documented but not executed in this release's development
  environment.
- No WAL/PITR, SCIM, or scheduled backup sidecar; see `DEPLOYMENT_OPERATIONS.md`.
