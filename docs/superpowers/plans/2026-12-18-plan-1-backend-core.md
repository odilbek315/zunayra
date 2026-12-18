# Plan 1 — Backend Core & Mailcow Integration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tested Express/TypeScript API (auth, RBAC, organizations/users, domains, mailboxes, aliases/distribution lists, DNS check, monitoring, statistics, audit) that manages a Mailcow server only through Mailcow's official REST API, plus an in-repo mock Mailcow for local dev/tests.

**Architecture:** npm-workspaces monorepo. `apps/server` = Express app built by `createApp(deps)` (dependency injection of prisma, mailcow service, dns resolver, clock) so tests use real PostgreSQL + in-process mock Mailcow. `apps/mailcow-mock` = in-memory Express app reproducing the documented Mailcow API contract and its quirks. Mailcow is the source of truth for mail config; PostgreSQL stores orgs, users, roles, metadata, audit, sync state.

**Tech Stack:** Node 24, TypeScript 5 (strict), Express 4, Prisma 6 + PostgreSQL 18, Zod 3, jsonwebtoken, argon2, pino (+pino-http), helmet, cors, express-rate-limit, cookie-parser, Vitest + Supertest.

**Spec:** `docs/superpowers/specs/2026-12-18-master-prompt.md` (requirements) + `docs/superpowers/specs/2026-12-18-decisions.md` (environment & coordinator decisions). **Mailcow API contract:** `docs/research/mailcow-api.md` — every Mailcow call must match it; never call an endpoint not listed there.

Follow-on plans (written after this one ships): Plan 2 — React dashboard (`apps/client`) + Playwright E2E; Plan 3 — backup module, security hardening pass, Docker/Nginx/deployment files, all `docs/*.md` from spec §19, final verification report.

## Global Constraints

- Root `package.json` workspaces: `["apps/*"]`. Packages: `@zunayra/server`, `@zunayra/mailcow-mock`. ESM (`"type": "module"`), `tsconfig.base.json` with `"strict": true`, `"module": "NodeNext"`.
- All secrets only from env (`apps/server/.env`, git-ignored; `.env.example` committed with placeholders). Mailcow API key never appears in any HTTP response, log line, or audit `details`.
- pino redaction paths: `req.headers.authorization`, `req.headers.cookie`, `req.headers["x-api-key"]`, `*.password`, `*.password2`, `*.passwordHash`, `*.currentPassword`, `*.newPassword`, `*.token`, `*.refreshToken`.
- Error response shape everywhere: `{ "error": { "code": string, "message": string, "details"?: unknown } }`. Codes → HTTP: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `CONFIRMATION_REQUIRED` 400, `MAILCOW_REJECTED` 422, `RATE_LIMITED` 429, `MAILCOW_UNAVAILABLE` 503, `INTERNAL` 500.
- List endpoints: query `page` (default 1), `pageSize` (default 20, max 100), `search`; response `{ items, total, page, pageSize }`.
- Destructive endpoints (`DELETE` domain/mailbox/alias/distribution-list/user/org) require body `{ "confirm": "<exact name/address>" }`; mismatch → 400 `CONFIRMATION_REQUIRED`.
- Every mutating endpoint writes one `AuditLog` row with `result` SUCCESS or FAILURE (failures include the error code, never secrets).
- Mailcow writes: quotas sent in **MiB**, reads return **bytes**; HTTP 200 bodies with `type` `danger`/`error` are failures; empty reads `{}` normalized to `[]`; aliases always sent with explicit `active`; `add/domain` sends `restart_sogo: 1`, `dkim_selector: "dkim"`, `key_size: 2048`.
- Tests: Vitest, `fileParallelism: false`, real PostgreSQL test DB from `DATABASE_URL_TEST`, mock Mailcow started in-process on port 0. No test may hit the internet or real DNS.
- Commit after every task (local only, no push). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Cross-tenant access:** a user of org A requesting org B's domain/mailbox/alias by id must get 404 (not 403, to avoid leaking existence) — tested in Tasks 7, 9, 10.
2. **Mailcow says "success" with HTTP 200 but local DB write fails** (and the reverse): the row must end `syncStatus=FAILED` with `lastSyncError`, not silently diverge; `POST /api/domains/:id/sync` repairs it — tested in Tasks 7, 9.
3. **Mailcow down / timeout mid-request:** API returns 503 `MAILCOW_UNAVAILABLE` within ~timeout, no local row created, audit FAILURE written — tested in Tasks 6, 7, 9.
4. **Refresh-token reuse after rotation** (stolen cookie replay): whole token family revoked, next refresh 401 — tested in Task 3.
5. **Mixed-case / whitespace input** (`" Info@Company.UZ "`): addresses and domains are trimmed + lowercased before validation, uniqueness, and Mailcow calls — tested in Tasks 7, 9, 10.

---

### Task 1: Monorepo foundation & server skeleton

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore` (node_modules, dist, .env, coverage, `*.log`, `backups/`), `.editorconfig`, `.nvmrc` (`24`)
- Create: `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/vitest.config.ts`, `apps/server/.env.example`
- Create: `apps/server/src/config.ts`, `src/logger.ts`, `src/lib/errors.ts`, `src/lib/http.ts`, `src/app.ts`, `src/server.ts`
- Test: `apps/server/test/config.test.ts`, `apps/server/test/app.test.ts`

**Interfaces:**
- Produces:
  - `loadConfig(env: NodeJS.ProcessEnv): AppConfig` — Zod-parsed; throws `Error` listing invalid keys. `AppConfig = { nodeEnv: 'development'|'test'|'production'; port: number (default 4000); databaseUrl: string; jwtAccessSecret: string (min 32); jwtRefreshSecret: string (min 32, must differ from access); accessTokenTtlSec: number (default 900); refreshTokenTtlSec: number (default 604800); corsOrigins: string[] (comma-split CORS_ORIGIN); mailcow: { baseUrl: string (url); apiKey: string (min 16); timeoutMs: number (default 10000); retries: number (default 2) }; mailHostname: string (MAIL_HOSTNAME, e.g. mail.company.uz); serverIpv4?: string; dnsServers?: string[]; webmailUrl: string (default `https://${mailHostname}/SOGo`); logLevel: string (default 'info') }`.
  - `AppError(code: ErrorCode, message: string, details?: unknown)` with `.status` derived from the code table in Global Constraints; helpers `notFound(msg?)`, `forbidden(msg?)`, `conflict(msg)`, `validation(details)`.
  - `asyncHandler(fn)`; `validate({ body?, query?, params? }: ZodSchemas)` middleware storing parsed values on `req.valid.{body,query,params}`.
  - `createApp(deps: AppDeps): express.Express` where `AppDeps = { config: AppConfig; prisma: PrismaClient; mailcow: MailcowService; dns: DnsResolver; now?: () => Date }` (later tasks add routers here). Middleware order: pino-http → helmet → cors(origins, credentials:true) → express.json({limit:'100kb'}) → cookie-parser → global rate limit (300 req / 15 min / IP, disabled when nodeEnv==='test') → routers → 404 handler → error handler.
  - `GET /api/health` → `200 { status: "ok" }` (liveness only; no DB call).
- Root scripts: `dev` (server + mock via `npm run dev -w ...`), `test` (`npm test --workspaces --if-present`), `typecheck`, `build`.

- [ ] **Step 1: Write failing tests**
  - `config.test.ts`: `loadConfig(validEnv)` returns `mailcow.timeoutMs === 10000`, `corsOrigins` equals `['http://localhost:5173','http://localhost:4173']` for `CORS_ORIGIN="http://localhost:5173, http://localhost:4173"`; throws mentioning `JWT_ACCESS_SECRET` when it has 10 chars; throws when access and refresh secrets are equal.
  - `app.test.ts`: `GET /api/health` → 200 `{status:'ok'}` and response has `x-content-type-options: nosniff`; `GET /api/nope` → 404 `{error:{code:'NOT_FOUND'}}`; malformed JSON body to any route → 400 `VALIDATION_ERROR`; the error handler turns a plain thrown `Error` into 500 `{error:{code:'INTERNAL'}}` without leaking its message (test by calling the exported error handler directly with a fake req/res).
- [ ] **Step 2: Run** `npm test -w @zunayra/server` → FAIL (modules missing).
- [ ] **Step 3: Implement** the files above. `apps/server/.env.example` lists every env key from `AppConfig` plus `DATABASE_URL_TEST`, placeholder values only. `server.ts` loads dotenv, builds real deps, listens; graceful shutdown on SIGINT/SIGTERM (`prisma.$disconnect`). For this task, `createApp` may accept partial deps (routers added later).
- [ ] **Step 4: Run** `npm test -w @zunayra/server` and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `chore: scaffold monorepo and server skeleton`.

---

### Task 2: Prisma schema, migrations, test DB harness

**Files:**
- Create: `apps/server/prisma/schema.prisma`, `apps/server/src/db/prisma.ts`, `apps/server/test/setup/global-setup.ts`, `apps/server/test/helpers/db.ts`, `apps/server/test/db.test.ts`
- Modify: `apps/server/vitest.config.ts` (globalSetup), `apps/server/package.json` (scripts `prisma:migrate`, `prisma:generate`, `db:test:reset`)

**Interfaces:**
- Produces Prisma models (all ids `String @id @default(uuid())`, all have `createdAt @default(now())`, mutable ones `updatedAt @updatedAt`):
  - enums: `Role {SUPER_ADMIN ADMIN DOMAIN_ADMIN VIEWER}`, `SyncStatus {SYNCED PENDING FAILED ORPHANED}`, `MailboxStatus {ACTIVE DISABLED LOGIN_DISABLED}` (Mailcow active 1/0/2), `AuditResult {SUCCESS FAILURE}`, `BackupType {PLATFORM_DB MAILCOW}`, `BackupStatus {PENDING RUNNING SUCCESS FAILED}`, `BackupTrigger {MANUAL SCHEDULED}`.
  - `Organization { name @unique, slug @unique, isActive Boolean @default(true), users, domains }`
  - `User { email @unique, passwordHash, name, role Role, organizationId String? (null only for SUPER_ADMIN), isActive @default(true), lastLoginAt DateTime?, domainMemberships DomainMember[], refreshTokens }`
  - `Domain { name @unique, organizationId, description String?, isActive @default(true), maxMailboxes Int, maxAliases Int, totalQuotaMiB Int, defaultMailboxQuotaMiB Int, maxMailboxQuotaMiB Int, syncStatus @default(PENDING), lastSyncedAt?, lastSyncError? }`
  - `DomainMember { userId, domainId, @@unique([userId, domainId]) }` (onDelete Cascade both sides)
  - `Mailbox { address @unique, localPart, domainId, displayName, quotaMiB Int, usedBytes BigInt @default(0), messageCount Int @default(0), status MailboxStatus @default(ACTIVE), mailcowCreatedAt DateTime?, syncStatus, lastSyncedAt?, lastSyncError? }`
  - `MailAlias { address @unique, domainId, goto String[], isActive Boolean, mailcowId Int? @unique, publicComment String?, syncStatus, lastSyncedAt?, lastSyncError?, distributionList DistributionList? }`
  - `DistributionList { name, description String?, domainId, aliasId String @unique (→ MailAlias, onDelete Cascade), @@unique([domainId, name]) }`
  - `AuditLog { actorId String?, actorEmail String, organizationId String?, action String (e.g. "mailbox.create"), entityType String, entityId String?, result AuditResult, details Json?, ip String?, @@index([createdAt]), @@index([organizationId, createdAt]) }` (no FK on actorId so logs survive user deletion)
  - `RefreshToken { userId (Cascade), tokenHash String @unique (sha256 hex), familyId String, expiresAt, revokedAt DateTime?, replacedById String?, userAgent String?, ip String?, @@index([familyId]) }`
  - `ServerStatus { checkedAt @default(now()), mailcowReachable Boolean, mailcowVersion String?, containers Json?, vmail Json?, host Json?, error String?, @@index([checkedAt]) }`
  - `BackupRecord { type BackupType, status BackupStatus, trigger BackupTrigger, startedAt DateTime?, finishedAt DateTime?, filePath String?, sizeBytes BigInt?, sha256 String?, integrityVerifiedAt DateTime?, error String?, createdById String? }`
- `test/helpers/db.ts`: `resetDb(prisma): Promise<void>` (TRUNCATE all tables CASCADE), `testPrisma` singleton bound to `DATABASE_URL_TEST`.
- Global setup runs `prisma migrate reset --force --skip-seed` with `DATABASE_URL=$DATABASE_URL_TEST`.

- [ ] **Step 1: Write failing test** `db.test.ts`: create org → user → domain → DomainMember; second DomainMember with same pair rejects with Prisma code `P2002`; deleting the domain cascades its DomainMember; `Mailbox.usedBytes` round-trips `5368709120n`.
- [ ] **Step 2: Run** → FAIL (no schema).
- [ ] **Step 3: Write schema, run** `npx prisma migrate dev --name init -w @zunayra/server` against the dev DB (requires `DATABASE_URL` in `.env`; create databases `zunayra_dev` and `zunayra_test` if absent with `createdb` or `psql -c "CREATE DATABASE ..."`). If DB credentials are unavailable, STOP and report BLOCKED — do not invent credentials.
- [ ] **Step 4: Run** `npm test -w @zunayra/server` → PASS.
- [ ] **Step 5: Commit** `feat(db): prisma schema and test database harness`.

---

### Task 3: Authentication (register-bootstrap, login, refresh rotation, logout, me, password change, sessions)

**Files:**
- Create: `apps/server/src/modules/auth/{password.ts, tokens.ts, auth.service.ts, auth.routes.ts, auth.schemas.ts, middleware.ts}`, `src/modules/audit/audit.service.ts`
- Test: `apps/server/test/auth/password.test.ts`, `test/auth/tokens.test.ts`, `test/auth/auth.routes.test.ts`, `test/helpers/auth.ts`

**Interfaces:**
- Produces:
  - `hashPassword(pw): Promise<string>` (argon2id), `verifyPassword(hash, pw): Promise<boolean>`; `passwordPolicy` Zod: min 12, max 128, ≥1 letter, ≥1 digit.
  - `signAccessToken(user: {id, role, organizationId}, cfg): string` (HS256, `sub`, `role`, `org`, `exp`=ttl); `verifyAccessToken(token, cfg): AccessClaims` (throws `AppError('UNAUTHORIZED')`).
  - `issueRefreshToken(prisma, userId, familyId|null, meta): Promise<{token: string, record}>` — token = 32 random bytes base64url; store sha256 hash only.
  - `rotateRefreshToken(prisma, token, meta): Promise<{user, token}>` — if record revoked/replaced → revoke every token with same `familyId`, throw UNAUTHORIZED (reuse detection); if expired → UNAUTHORIZED; else mark `revokedAt`, `replacedById`, issue new in same family.
  - `requireAuth` middleware: reads `Authorization: Bearer`, loads user, rejects inactive users (401), sets `req.user: AuthUser = { id, email, role, organizationId }`.
  - `audit.record(prisma, { actor: AuthUser|null, actorEmail?, action, entityType, entityId?, organizationId?, result, details?, ip? }): Promise<void>` — never throws (logs on failure); strips keys matching `/pass|secret|token|key/i` from `details`.
- Routes (`/api/auth`):
  - `POST /register` `{email, password, name, organizationName}` → only if `prisma.user.count()===0`: creates Organization + SUPER_ADMIN (organizationId = that org) → 201 `{user}`; otherwise 403 `FORBIDDEN` "Registration is closed".
  - `POST /login` `{email, password}` → 200 `{accessToken, user}` + cookie `refresh_token` (httpOnly, sameSite strict, secure when production, path `/api/auth`, maxAge refresh ttl). Wrong password / unknown email / inactive → identical 401 message "Invalid email or password". Rate limit 10 / 15 min keyed `ip+email` (active in tests via injected limiter config so a test can assert 429 on the 11th try). Audit `auth.login` SUCCESS/FAILURE.
  - `POST /refresh` (cookie) → 200 `{accessToken}` + new cookie.
  - `POST /logout` → revokes current refresh token, clears cookie, 204.
  - `GET /me` → `{user}` (never includes passwordHash).
  - `POST /change-password` `{currentPassword, newPassword}` → 204; revokes all user's refresh tokens except none (forces re-login everywhere).
  - `GET /sessions` → active (non-revoked, unexpired) refresh tokens of the user `[{id, userAgent, ip, createdAt, expiresAt}]`; `DELETE /sessions/:id` → revoke (own only, else 404).

- [ ] **Step 1: Write failing tests** — password: hash ≠ plain, verify true/false, policy rejects `"short1"` and `"allletterslong"`. tokens: expired access token → UNAUTHORIZED; rotation returns new token and old becomes unusable; **replaying the old token after rotation revokes the family so the new token also fails (Review Focus 4)**. routes: register twice → second 403; login sets httpOnly cookie and body has no `passwordHash`; wrong password and unknown email give identical body; 11th failed login → 429; `/me` without token → 401; change-password then old refresh cookie → 401; audit rows exist for login success and failure.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Mount router in `createApp`.
- [ ] **Step 4: Run** `npm test -w @zunayra/server` → PASS.
- [ ] **Step 5: Commit** `feat(auth): jwt auth with refresh rotation and audit`.

---

### Task 4: Authorization (RBAC + tenant scoping), organizations & users management, audit-log API

**Files:**
- Create: `apps/server/src/modules/authz/{permissions.ts, scope.ts}`, `src/modules/organizations/{org.routes.ts, org.schemas.ts}`, `src/modules/users/{users.routes.ts, users.schemas.ts}`, `src/modules/audit/audit.routes.ts`
- Test: `test/authz/permissions.test.ts`, `test/authz/scope.test.ts`, `test/organizations.routes.test.ts`, `test/users.routes.test.ts`, `test/audit.routes.test.ts`; extend `test/helpers/auth.ts` with `createUserAndLogin(role, orgId?) → {user, token}`

**Interfaces:**
- Produces:
  - `type Action = 'org:manage'|'user:manage'|'domain:read'|'domain:create'|'domain:update'|'domain:delete'|'mailbox:read'|'mailbox:write'|'alias:read'|'alias:write'|'monitoring:read'|'statistics:read'|'security:read'|'audit:read'|'backup:manage'|'settings:manage'`.
  - `can(role: Role, action: Action): boolean` — matrix:
    - SUPER_ADMIN: all.
    - ADMIN: all except `org:manage`, `security:read`, `backup:manage`, `settings:manage`.
    - DOMAIN_ADMIN: `domain:read`, `mailbox:*`, `alias:*`, `monitoring:read`, `statistics:read`.
    - VIEWER: `domain:read`, `mailbox:read`, `alias:read`, `monitoring:read`, `statistics:read`.
  - `requirePermission(action)` middleware → 403 FORBIDDEN.
  - `domainScope(prisma, user): Promise<Prisma.DomainWhereInput>` — SUPER_ADMIN `{}`; ADMIN and DOMAIN_ADMIN `{ organizationId: user.organizationId, members: { some: { userId: user.id } } }`; VIEWER `{ organizationId: user.organizationId }`.
  - `loadScopedDomain(prisma, user, domainId): Promise<Domain>` → throws `NOT_FOUND` when outside scope (Review Focus 1).
  - ADMIN creating a domain is auto-added as DomainMember.
- Routes:
  - `/api/organizations` (`org:manage`): GET list, POST `{name}` (slug auto from name), GET `/:id`, PUT `/:id` `{name?, isActive?}`, DELETE `/:id` `{confirm: name}` → 409 `CONFLICT` if org still has domains.
  - `/api/users` (`user:manage`): GET list (SUPER_ADMIN all; ADMIN own org), POST `{email, name, password, role, organizationId?, domainIds?: string[]}` — ADMIN may only create DOMAIN_ADMIN/VIEWER in own org and only grant domains in own scope (else 403); PUT `/:id` `{name?, role?, isActive?, domainIds?}`; DELETE `/:id` `{confirm: email}`; cannot delete/deactivate self (409). Deactivating a user revokes their refresh tokens.
  - `GET /api/audit-logs` (`audit:read`): filters `action`, `entityType`, `actorId`, `result`, `from`, `to`; SUPER_ADMIN all, others `organizationId = own`; newest first.

- [ ] **Step 1: Write failing tests** — `can()` table-driven over every role×action (expected values exactly per matrix); VIEWER `POST /api/users` → 403; ADMIN creating SUPER_ADMIN → 403; ADMIN of org A `GET /api/users/:idOfOrgBUser` → 404; deleting org with domains → 409; `DELETE /api/users/:id` with wrong confirm → 400 `CONFIRMATION_REQUIRED`; audit-logs for ADMIN contain only own-org rows.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(authz): rbac, tenant scoping, org/user management, audit api`.

---

### Task 5: Mock Mailcow server (`apps/mailcow-mock`)

**Files:**
- Create: `apps/mailcow-mock/package.json`, `tsconfig.json`, `src/state.ts`, `src/app.ts`, `src/fixtures.ts`, `src/main.ts`, `README.md` (states clearly: test double, not a mail server)
- Test: `apps/mailcow-mock/test/mock.test.ts`

**Interfaces:**
- Produces: `createMockMailcow(opts: { apiKey: string; readOnlyKey?: string; allowReset?: boolean; seed?: boolean }): { app: express.Express; state: MockState }`; `main.ts` runs it on `MOCK_PORT` (default 8899) with `MOCK_API_KEY`, `MOCK_ALLOW_RESET=1`, `seed: true`.
- Implements ONLY these routes, with request/response shapes exactly as in `docs/research/mailcow-api.md` §1–§9:
  - auth: missing/wrong `X-API-Key` → 401 `{"type":"error","msg":"authentication failed"}`; read-only key on POST → 403 `{"type":"error","msg":"API read/write access denied"}`.
  - `get/domain/{all|name}`, `add/domain`, `edit/domain`, `delete/domain` (rejects non-empty domain with `danger` `domain_not_empty`; duplicate → `domain_exists`; invalid name → `domain_invalid`).
  - `get/mailbox/{all|address}`, `get/mailbox/all/{domains}` (reproduce the unknown-domain gotcha: returns all), `add|edit|delete mailbox` (quota MiB in → bytes out; `active` 0/1/2; `object_exists`; `domain_not_found`; `max_mailbox_exceeded`; password < 8 chars → `password_complexity`). Password stored nowhere in responses.
  - `get/alias/{all|id|address}`, `get/alias/all/{domains}`, `add|edit|delete alias` (comma/space/semicolon/newline goto split; flags not sent default 0 on add; edit replaces goto; numeric `id` autoincrement).
  - `get/dkim/{domain}` (generated fake key `dkim_txt: "v=DKIM1;k=rsa;t=s;s=email;p=MOCK<domain-hash>"`, selector `dkim`; `{}` if none), `add/dkim`, `delete/dkim`.
  - `get/status/containers|vmail|version|host`, `get/logs/{type}[/{count}]` for `postfix|dovecot|rspamd-history|netfilter|api|ratelimited`, `get/logs/rspamd-stats`, `get/mailq/all`, `get/fail2ban` — from `fixtures.ts` (deterministic; version `"2026-12a"`).
  - All writes return HTTP 200 with `[{type, log, msg}]`; empty `all` reads return `{}`.
  - Test hooks (only when `allowReset`): `POST /__mock/reset`, `POST /__mock/fail-next` `{ mode: 'timeout'|'http500'|'danger' }` (next request hangs 30 s / returns 500 / returns `danger`), used by server tests and E2E.

- [ ] **Step 1: Write failing tests** (supertest against `createMockMailcow`): unauth 401; add domain then `get/domain/all` contains it with `max_quota_for_domain` in bytes (`quota: 10240` MiB → `10737418240`); delete domain with mailbox → 200 body `[{type:'danger', msg:['domain_not_empty', ...]}]`; empty `get/alias/all` → `{}`; alias add without `active` → read shows `active: 0`; `fail-next danger` makes next add return danger.
- [ ] **Step 2: Run** `npm test -w @zunayra/mailcow-mock` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(mock): in-memory mailcow api test double`.

---

### Task 6: `MailcowClient` + `MailcowService`

**Files:**
- Create: `apps/server/src/mailcow/{client.ts, errors.ts, types.ts, mappers.ts, service.ts}`
- Test: `apps/server/test/mailcow/client.test.ts`, `test/mailcow/service.test.ts`, `test/helpers/mock-mailcow.ts` (`startMock() → {url, apiKey, state, close}` on port 0 using `@zunayra/mailcow-mock`)

**Interfaces:**
- Produces:
  - `class MailcowError extends AppError` with `mailcowCode: 'TIMEOUT'|'UNREACHABLE'|'AUTH'|'REJECTED'|'BAD_RESPONSE'`, `mailcowMessage?: string` (first msg key, e.g. `domain_exists`). Mapping to API: TIMEOUT/UNREACHABLE/AUTH/BAD_RESPONSE → `MAILCOW_UNAVAILABLE` 503 (AUTH logs an error-level "check MAILCOW_API_KEY"), REJECTED → `MAILCOW_REJECTED` 422 except `domain_exists`/`object_exists`/`is_alias_or_mailbox` → `CONFLICT` 409.
  - `class MailcowClient({ baseUrl, apiKey, timeoutMs, retries, logger, fetchImpl? })`:
    - `get<T>(path: string): Promise<T>` — `AbortSignal.timeout`; retries `retries` times on network error/timeout/5xx with backoff 200 ms × 2^n; no retry on 4xx.
    - `getList<T>(path): Promise<T[]>` — normalizes `{}`/`null` → `[]`, object-keyed → `Object.values`.
    - `write(op: 'add'|'edit'|'delete', resource: string, body: unknown): Promise<MailcowMessage[]>` — POST, **never retried**; throws REJECTED if any message type is `danger`/`error`.
    - `status(): { state: 'connected'|'degraded'|'down'|'unknown'; lastSuccessAt: Date|null; lastError: string|null; consecutiveFailures: number }` — degraded after 1 failure, down after 3.
    - Logs each call at debug `{op, path, ms, outcome}`; never logs body for mailbox writes, never the key.
  - `class MailcowService(client)` — domain-typed methods, unit conversion in `mappers.ts`:
    - `listDomains(): Promise<McDomain[]>`, `getDomain(name): Promise<McDomain|null>`, `addDomain(i: McDomainInput)`, `editDomain(name, p: Partial<McDomainInput>)`, `deleteDomain(name)`
    - `listMailboxes(domain): Promise<McMailbox[]>` (calls `getDomain` first; unknown → `[]` — guards the gotcha), `getMailbox(addr)`, `addMailbox(i: { localPart, domain, name, password, quotaMiB, active: 0|1|2 })`, `editMailbox(addr, p: { name?, quotaMiB?, password?, active?: 0|1|2 })`, `deleteMailbox(addr)`
    - `listAliases(domain): Promise<McAlias[]>`, `getAlias(idOrAddress)`, `addAlias(i: { address, goto: string[], active: boolean, publicComment? })` (sends `goto` joined by `,`, `active` 1/0 explicit) → returns created `McAlias` by re-reading by address, `editAlias(id, p: { goto?: string[], active?: boolean, publicComment? })`, `deleteAlias(id)`
    - `getDkim(domain): Promise<{ selector: string; txt: string } | null>`
    - `getContainers(): Promise<McContainer[]>`, `getVmail()`, `getVersion(): Promise<string>`, `getHost()`, `getLogs(type: McLogType, count: number)`, `getRspamdStats()`, `getMailQueue()`, `getFail2ban()`
  - Types: `McDomain { name, description, active: boolean, maxMailboxes, maxAliases, mailboxCount, aliasCount, maxQuotaBytes, defaultMailboxQuotaBytes, maxMailboxQuotaBytes, usedBytes, createdAt: Date|null }`; `McMailbox { address, localPart, domain, name, quotaBytes, usedBytes, messages, active: 0|1|2, createdAt: Date|null, lastLogin: { imap: Date|null, smtp: Date|null, sogo: Date|null } }`; `McAlias { id: number, address, domain, goto: string[], active: boolean, groupId: number|null, createdAt: Date|null }`.

- [ ] **Step 1: Write failing tests** — client (with mock + fake fetch): timeout → `MailcowError TIMEOUT` after ≤ `timeoutMs + slack` (use `timeoutMs: 200`); GET retried on 500 then succeeds (3 calls total with retries 2); POST not retried on 500 (1 call); `danger` body → REJECTED with `mailcowMessage === 'domain_not_empty'`; bad key → AUTH; `status()` transitions unknown→connected→degraded→down. service (against mock): addDomain with `totalQuotaMiB 10240` → `getDomain` `maxQuotaBytes === 10737418240`; `listMailboxes('unknown.uz')` → `[]` even though other domains have mailboxes; addAlias goto `['a@x.uz','b@x.uz']` → read back `active: true`, `goto` same array; mailbox password never appears in any logged line (capture pino output).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(mailcow): api client with timeout/retry/error mapping and typed service`.

---

### Task 7: Domains module + Mailcow sync

**Files:**
- Create: `apps/server/src/modules/domains/{domains.routes.ts, domains.schemas.ts, domains.service.ts}`, `src/modules/sync/sync.service.ts`
- Test: `test/domains/domains.schemas.test.ts`, `test/domains/domains.routes.test.ts`, `test/sync/sync.service.test.ts`

**Interfaces:**
- Consumes: `MailcowService` (Task 6), `domainScope`/`loadScopedDomain`/`requirePermission` (Task 4), `audit.record` (Task 3).
- Produces:
  - `domainName` Zod: trim+lowercase, RFC-1035 labels, ≥2 labels, TLD alpha ≥2, max 253 (Review Focus 5).
  - `createDomainSchema { name, organizationId? (SUPER_ADMIN only; others forced to own), description?, maxMailboxes (1..10000, default 50), maxAliases (0..10000, default 400), totalQuotaMiB (1..10_485_760, default 10240), defaultMailboxQuotaMiB (default 1024), maxMailboxQuotaMiB (default 5120) }` with refine `defaultMailboxQuotaMiB ≤ maxMailboxQuotaMiB ≤ totalQuotaMiB`.
  - `syncDomain(deps, domainId): Promise<SyncReport>` and `syncAllDomains(deps): Promise<SyncReport>` where `SyncReport = { domains: {updated, orphaned}, mailboxes: {created, updated, orphaned}, aliases: {created, updated, orphaned}, errors: string[] }`. Rules: Mailcow wins on mail fields; local rows missing in Mailcow → `syncStatus=ORPHANED` (never deleted, never pushed back); Mailcow objects missing locally inside a known domain → created locally; Mailcow domains unknown locally are reported in `errors` as "unassigned domain <name>" (not imported — needs an org). Idempotent (second run = zero changes). Upserts by unique `address`/`name` to avoid duplicates.
- Routes `/api/domains`:
  - `GET /` (`domain:read`, scoped; filters `search`, `isActive`, `organizationId` for SUPER_ADMIN) → items include local fields + `mailboxCount`, `aliasCount`.
  - `POST /` (`domain:create`) → order: validate → local uniqueness check (409) → `mailcow.addDomain` → create local row `syncStatus=SYNCED`. If local insert fails after Mailcow success: log error, audit FAILURE, respond 500 with message "Created in Mailcow but not saved locally; run sync" (Review Focus 2). Response 201 `{domain, dnsRecords}` (`dnsRecords` from Task 8's `buildExpectedRecords` — until Task 8 lands, omit; Task 8 adds it).
  - `GET /:id` → local row + live Mailcow data (`usedBytes`, counts); if Mailcow unavailable return local data with `mailcowStatus: 'unavailable'` (200, not 503).
  - `PUT /:id` (`domain:update`) `{description?, isActive?, maxMailboxes?, maxAliases?, totalQuotaMiB?, defaultMailboxQuotaMiB?, maxMailboxQuotaMiB?}` → `mailcow.editDomain` then local update. `isActive:false` = "deactivate" (Mailcow `active:0`).
  - `DELETE /:id` (`domain:delete`) `{confirm: name}` → if local mailboxes exist → 409 with `details.mailboxCount` ("delete or move mailboxes first; this would destroy their mail"); else `mailcow.deleteDomain` then local delete.
  - `POST /:id/sync` (`domain:update`) → `SyncReport`; `POST /sync` (SUPER_ADMIN only) → `syncAllDomains`.
- [ ] **Step 1: Write failing tests** — schema: `" Company.UZ "` → `company.uz`; `"-bad.uz"`, `"nodot"` rejected; quota refine. routes: create → 201 and mock has domain with `restart_sogo` received; duplicate → 409; DOMAIN_ADMIN POST → 403; ADMIN of org B GET org A domain → 404; mock `fail-next timeout` on create → 503, no local row, audit FAILURE; mock `fail-next danger` → 422; delete with mailboxes → 409; wrong confirm → 400; local-insert-failure path (stub prisma to throw once) → 500 and a subsequent `POST /:id/sync`… (via `/api/domains/sync`) reports "unassigned domain". sync: mailbox created directly in mock appears locally after sync; mailbox deleted in mock becomes ORPHANED; second sync reports zero changes.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(domains): domain management with mailcow sync`.

---

### Task 8: DNS records & DNS check

**Files:**
- Create: `apps/server/src/modules/dns/{expected-records.ts, dns-check.ts, resolver.ts}`
- Modify: `domains.routes.ts` (add `GET /:id/dns-check`, `GET /:id/dns-records`, include `dnsRecords` in POST 201)
- Test: `test/dns/expected-records.test.ts`, `test/dns/dns-check.test.ts`, `test/dns/dns.routes.test.ts`

**Interfaces:**
- Produces:
  - `interface DnsResolver { resolveMx(n): Promise<{exchange, priority}[]>; resolveTxt(n): Promise<string[][]>; resolve4(n): Promise<string[]>; resolveCname(n): Promise<string[]>; reverse(ip): Promise<string[]> }`; `createResolver(servers?: string[]): DnsResolver` wraps `node:dns/promises` `Resolver` with 5 s timeout.
  - `type DnsRecordKind = 'MX'|'SPF'|'DKIM'|'DMARC'|'A'|'PTR'|'AUTODISCOVER'|'AUTOCONFIG'`; `type DnsStatus = 'CONFIGURED'|'MISSING'|'INVALID'|'PENDING'|'UNKNOWN'`.
  - `buildExpectedRecords({ domain, mailHostname, serverIpv4?, dkim: {selector, txt} | null }): ExpectedRecord[]` where `ExpectedRecord = { kind, type: 'MX'|'TXT'|'A'|'PTR'|'CNAME', name, value, priority?, note? }`. Values (per research §12): MX `domain` → `mailHostname` prio 10; SPF TXT `domain` = `v=spf1 mx a -all`; DKIM TXT `${selector}._domainkey.${domain}` = dkim.txt (if dkim null → value `"(key not generated yet)"`); DMARC TXT `_dmarc.${domain}` = `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}`; A `mailHostname` = serverIpv4 or `"<server public IPv4>"`; PTR `serverIpv4` → `mailHostname` (note: set at hosting provider); CNAME `autodiscover.${domain}` and `autoconfig.${domain}` → `mailHostname`.
  - `checkDns(expected: ExpectedRecord[], resolver, ctx: { mailHostname, serverIpv4? }): Promise<DnsCheckResult[]>`, `DnsCheckResult = ExpectedRecord & { status: DnsStatus; found: string[]; message: string }`. Rules:
    - Resolver error `ENOTFOUND`/`ENODATA` → MISSING; `ETIMEOUT`/`ESERVFAIL`/`ECONNREFUSED`/other → UNKNOWN.
    - MX: any exchange (trailing dot stripped, lowercased) === mailHostname → CONFIGURED else INVALID.
    - SPF: TXT strings joined per record; records starting `v=spf1`: 0 → MISSING, >1 → INVALID ("multiple SPF records"), 1 → CONFIGURED if it contains `mx` or `a:${mailHostname}` or `ip4:${serverIpv4}` AND ends with `-all` or `~all`, else INVALID.
    - DKIM: dkim null → PENDING; else compare `p=` value (whitespace removed) of found vs expected: equal → CONFIGURED, different → INVALID.
    - DMARC: one record starting `v=DMARC1` → CONFIGURED; none → MISSING; >1 → INVALID.
    - A: if serverIpv4 set: contains it → CONFIGURED else INVALID; if not set: any A → CONFIGURED with message "IP not verified (SERVER_IPV4 not configured)".
    - PTR: no serverIpv4 → UNKNOWN; reverse includes mailHostname → CONFIGURED else INVALID.
    - AUTODISCOVER/AUTOCONFIG: CNAME === mailHostname → CONFIGURED else INVALID.
  - Never claims records were created; response field `automatic: false` and message "Create these records at your DNS provider".
- Routes: `GET /api/domains/:id/dns-records` (`domain:read`) → `{records, automatic:false}`; `GET /api/domains/:id/dns-check` (`domain:read`) → `{checkedAt, results, summary: Record<DnsStatus, number>}`.
- [ ] **Step 1: Write failing tests** with a fake resolver: each rule above at least once (MX correct/incorrect/ENOTFOUND/ETIMEOUT; SPF none/two/`v=spf1 mx -all`/`v=spf1 +all`; DKIM null→PENDING, match ignoring whitespace in multi-string TXT `[['v=DKIM1;k=rsa;','p=AB CD']]`, mismatch; DMARC; A without serverIpv4; PTR without serverIpv4 → UNKNOWN); route returns summary counts; cross-tenant 404.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(dns): expected dns records and dns status check`.

---

### Task 9: Mailboxes module

**Files:**
- Create: `apps/server/src/modules/mailboxes/{mailboxes.routes.ts, mailboxes.schemas.ts, mailboxes.service.ts}`
- Test: `test/mailboxes/mailboxes.schemas.test.ts`, `test/mailboxes/mailboxes.routes.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 6, 7.
- Produces:
  - `mailboxPassword` Zod: min 10, max 128, ≥1 letter, ≥1 digit (Mailcow enforces its own policy too; its `password_complexity` → 422).
  - `createMailboxSchema { domainId, localPart (trim+lowercase, `/^[a-z0-9._%+-]+$/`, 1..64, no leading/trailing/double dot), displayName (1..255), password, quotaMiB (1..domain.maxMailboxQuotaMiB, default domain.defaultMailboxQuotaMiB) }`.
  - Local precheck before Mailcow: domain active, local mailbox count < `maxMailboxes` (else 409 "Mailbox limit reached"), quota sum + new ≤ `totalQuotaMiB` (else 409 "Domain storage limit exceeded").
- Routes `/api/mailboxes`:
  - `GET /` (`mailbox:read`, scoped via domain) filters `domainId`, `status`, `search` (address/displayName contains, case-insensitive) → items `{id, address, displayName, domain: {id,name}, quotaMiB, usedBytes (string, BigInt-safe), messageCount, status, createdAt (mailcowCreatedAt ?? createdAt), syncStatus}`.
  - `POST /` (`mailbox:write`) → `mailcow.addMailbox({..., active:1})` → local row SYNCED → 201. Password never persisted/logged/audited.
  - `GET /:id` → local + live refresh from `mailcow.getMailbox` (updates `usedBytes`, `messageCount`, `status`, `lastSyncedAt`); Mailcow down → local data + `mailcowStatus:'unavailable'`; includes `lastLogin` and `webmailUrl` (config).
  - `PUT /:id` (`mailbox:write`) `{displayName?, quotaMiB?, status?: 'ACTIVE'|'DISABLED'|'LOGIN_DISABLED'}` → `editMailbox` (status → active 1/0/2) → local update. Quota lowering below current usedBytes → 409 with details.
  - `POST /:id/reset-password` `{password}` → `editMailbox({password})` → 204; audit `mailbox.reset_password` without the password.
  - `POST /:id/disable` → status DISABLED (active 0) → 200; `POST /:id/enable` → ACTIVE; `POST /:id/block-login` → LOGIN_DISABLED (temporary block: mail still received).
  - `DELETE /:id` `{confirm: address}` → `deleteMailbox` → local delete; response notes "all stored mail deleted". Local aliases whose `goto` becomes empty are marked ORPHANED and resynced.
- [ ] **Step 1: Write failing tests** — schema: `" John.Doe "` → `john.doe`, `"a..b"` rejected, password `"abcdefghij"` rejected; routes: create → mock contains mailbox with quota bytes `1024*1024*1024`; response/audit/log capture contains no password string; limit-reached 409 when `maxMailboxes: 1` and one exists; VIEWER POST → 403; DOMAIN_ADMIN not member of domain → 404; disable → mock `active: 0`; block-login → `active: 2`; reset-password with `"short"` → 400; mock `fail-next timeout` → 503 and no local row; delete wrong confirm → 400; `GET /:id` refreshes usedBytes from mock; `" Info@Company.UZ "`-style search case-insensitive.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(mailboxes): mailbox management via mailcow`.

---

### Task 10: Aliases & distribution lists

**Files:**
- Create: `apps/server/src/modules/aliases/{aliases.routes.ts, aliases.schemas.ts}`, `src/modules/distribution-lists/{dl.routes.ts, dl.schemas.ts}`
- Test: `test/aliases/aliases.routes.test.ts`, `test/distribution-lists/dl.routes.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 6, 7.
- Produces:
  - `emailAddress` Zod (trim+lowercase, RFC-ish `local@domain` with `domainName` from Task 7); `gotoList`: array 1..200 of `emailAddress`, deduplicated.
  - Alias address must belong to the selected domain (else 400); must not equal an existing local mailbox or alias (409); domain `maxAliases` enforced (409). External recipients allowed (Mailcow may reject with `external_goto_denied` → 422).
  - Aliases with Mailcow `groupId != null` are shown read-only (`managedByGroup: true`); PUT/DELETE on them → 409 "Managed by a Mailcow mailbox group".
- Routes `/api/aliases` (`alias:read` / `alias:write`, scoped): `GET /` (filters `domainId`, `search`), `POST /` `{domainId, address, goto: string[], isActive (default true), publicComment?}` → `mailcow.addAlias` (stores returned `mailcowId`) → 201; `GET /:id`; `PUT /:id` `{goto?, isActive?, publicComment?}` → `editAlias(mailcowId, …)`; `DELETE /:id` `{confirm: address}`. Alias linked to a distribution list → PUT/DELETE via alias routes → 409 "Edit via distribution list".
- Routes `/api/distribution-lists` (same permissions): `GET /`, `POST /` `{domainId, name, description?, address, members: string[]}` → creates Mailcow alias (multi-goto) + `MailAlias` + `DistributionList` in one Prisma transaction after Mailcow success; `GET /:id` → `{…, address, members}`; `PUT /:id` `{name?, description?}`; `POST /:id/members` `{add?: string[], remove?: string[]}` → computes new goto (must stay ≥1 member, else 400) → `editAlias`; `DELETE /:id` `{confirm: name}` → deletes Mailcow alias + local rows.
- [ ] **Step 1: Write failing tests** — alias with 2 recipients → mock goto `"a@company.uz,b@company.uz"`, `active: 1`; address in other domain → 400; duplicate of mailbox address → 409; DL members add/remove updates mock goto; removing last member → 400; cross-tenant 404; group-managed alias (seed mock alias with `group_id`) PUT → 409; `" Sales@Company.UZ "` normalized.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(aliases): aliases and distribution lists`.

---

### Task 11: Monitoring, statistics, security events

**Files:**
- Create: `apps/server/src/modules/monitoring/{monitoring.routes.ts, monitoring.service.ts, tls.ts}`, `src/modules/statistics/{statistics.routes.ts, statistics.service.ts}`, `src/modules/security/{security.routes.ts, log-sanitize.ts}`
- Test: `test/monitoring/monitoring.routes.test.ts`, `test/monitoring/tls.test.ts`, `test/statistics/statistics.service.test.ts`, `test/statistics/statistics.routes.test.ts`, `test/security/log-sanitize.test.ts`, `test/security/security.routes.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/monitoring/health` (`monitoring:read`) → `{ api: 'ok', database: 'ok'|'down' (SELECT 1), mailcow: client.status() + version }`.
  - `GET /api/monitoring/services` → containers from `getContainers()` mapped to `{ name, state, startedAt, image, group: 'smtp'|'imap'|'webmail'|'spam'|'antivirus'|'database'|'other' }` (group by container name contains `postfix`→smtp, `dovecot`→imap, `sogo`→webmail, `rspamd`→spam, `clamd`→antivirus, `mysql`→database) and per-group rollup `{group, status: 'up'|'down'|'partial'|'unknown'}`; also writes a `ServerStatus` row (at most one per 60 s).
  - `GET /api/monitoring/resources` → `{ host: {cpuCores, cpuUsagePercent, memoryTotalBytes, memoryUsagePercent, uptimeSec}, vmail: {disk, used, total, usedPercent: number|null (parsed from "66%")}}`.
  - `GET /api/monitoring/tls` → `checkTls(host: string, port: 443): Promise<{ validTo: string, daysRemaining: number, issuer: string, status: 'ok'|'expiring'|'expired'|'unreachable' }>` via `node:tls` connect (expiring < 14 days). Injected `tlsProbe` in deps so tests don't hit network.
  - `computeTrafficStats(entries: RspamdHistoryEntry[], domains: string[], now: Date): TrafficStats` — buckets by hour for last 24 h; per entry: outgoing (sender domain ∈ domains) → `sent`, incoming (any rcpt domain ∈ domains) → `received`; `action` `reject` → `rejected`; `add header`/`rewrite subject` → `spam`; domain filter applied before counting (tenant isolation). `TrafficStats = { totals: {sent, received, spam, rejected}, series: {hour: string, sent, received, spam, rejected}[] }`.
  - `GET /api/statistics/overview` (`statistics:read`, scoped) → `{ domains, mailboxes: {total, active, disabled}, aliases, storage: {quotaMiBTotal, usedBytesTotal}, queue: {total, deferred} (SUPER_ADMIN only, else null), traffic24h: totals, failedDeliveries: count of postfix log lines with `status=bounced` or `status=deferred` whose message mentions a scoped domain }`.
  - `GET /api/statistics/email-traffic?hours=24` → `TrafficStats`; `GET /api/statistics/mailboxes` → top 10 by usedBytes + per-domain `{domain, mailboxes, usedBytes, quotaMiB}`.
  - `sanitizeLogMessage(msg: string): string` — redacts `password=…`, `pass=…`, `sasl_password`, `Authorization: …`, and truncates to 500 chars. Email bodies never fetched (no `postcat` usage).
  - `GET /api/security/events` (`security:read` = SUPER_ADMIN) query `type: 'auth-failures'|'bans'|'spam'|'delivery-errors'|'ratelimited'`, `limit ≤ 500` → normalized `{time, type, source, message}` from logs `dovecot`/`sasl` (auth failures: messages containing `auth failed` or `authentication failed`), `netfilter` (priority `crit` = ban), `rspamd-history` (action ≠ `no action`), `postfix` (`status=bounced|deferred`), `ratelimited`; plus `GET /api/security/fail2ban` → active bans + settings summary (read-only).
- [ ] **Step 1: Write failing tests** — services rollup: mock with `postfix-mailcow` exited → smtp `down`; vmail `"66%"` → 66; `computeTrafficStats` table test with fixed `now` (entries outside 24 h ignored, other tenant's domain not counted, reject counted once); overview for DOMAIN_ADMIN excludes other org's mailboxes and has `queue: null`; `sanitizeLogMessage('login failed user=a password=secret')` contains no `secret`; `/api/security/events` as ADMIN → 403; Mailcow down → monitoring/services returns 200 with all groups `unknown` and `mailcow.state` `down` (not 500); tls probe expiring in 5 days → `expiring`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(monitoring): health, services, resources, statistics, security events`.

---

### Task 12: Settings endpoint, dev seed, full verification

**Files:**
- Create: `apps/server/src/modules/settings/settings.routes.ts`, `apps/server/prisma/seed.ts`, `apps/server/test/smoke.test.ts`
- Modify: root `package.json` (`dev` runs mock + server concurrently via `npm-run-all2` or `concurrently`), `README.md` (minimal: prerequisites, `.env` setup, `npm install`, `npm run db:migrate`, `npm run dev`, `npm test`; full docs come in Plan 3)

**Interfaces:**
- `GET /api/settings` (`settings:manage`) → non-secret effective config `{ mailHostname, webmailUrl, mailcow: {baseUrl, timeoutMs, retries, connection: status()}, serverIpv4, corsOrigins }` — test asserts response JSON string does not contain the API key value or JWT secrets.
- `GET /api/webmail` (any authenticated) → `{ url: webmailUrl, sso: false, note: "Sign in with your mailbox address and password" }` (spec §9: no mailbox SSO exists in Mailcow API).
- Seed (dev only, refuses when `NODE_ENV=production`): org "Demo Company", SUPER_ADMIN `admin@demo.local` with password from `SEED_ADMIN_PASSWORD` env (required), domain `company.uz` created through `MailcowService` against the mock, 3 mailboxes, alias `info@company.uz`, DL `support@company.uz`.
- [ ] **Step 1: Write failing** `smoke.test.ts`: register → login → create domain → create mailbox → create alias → dns-check → overview → audit-logs has ≥5 entries — one flow through the real app + mock.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify** `npm run typecheck`, `npm test` (all workspaces) → all PASS; start `npm run dev`, `curl http://localhost:4000/api/health` → `{"status":"ok"}`. Record exact pass counts in the commit message body.
- [ ] **Step 5: Commit** `feat: settings, webmail link, dev seed, smoke test`.

---

## Known gaps deliberately left out of Plan 1 (tracked for later plans)

- Mailbox **address rename** (`edit/rename-mbox`): research file names the route but not its body; verify against the target server's `/api` spec before implementing (Plan 3).
- Mailcow **mailbox groups** (≥2026-11) as an alternative DL backend — not used; plain multi-`goto` aliases chosen for compatibility (decisions.md §6).
- Backup module, Docker/Nginx, production docs → Plan 3. Frontend → Plan 2.
