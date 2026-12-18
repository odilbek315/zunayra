# Plan 2 — Frontend Dashboard & Delivery (lean, course-project scope)

> Execution: one Sonnet implementer per task, no per-task reviewer; one light Sonnet review at the end. Keep it simple — no gold-plating.

**Goal:** A simple, clean React admin dashboard over the existing backend API, plus backup records, Docker/Nginx deployment files and the documentation set from spec §19.

**Spec:** `docs/superpowers/specs/2026-12-18-master-prompt.md` §9, §12, §14, §18, §19 + `decisions.md`. Backend API = `apps/server/src/modules/*/ *.routes.ts` (read the routes; they are the contract).

## Global Constraints
- New workspace `apps/client` (`@zunayra/client`): React 18 + TypeScript + Vite + Tailwind CSS + shadcn/ui-style components (copy-in components, no heavy UI kit) + TanStack Query + React Router + react-i18next (English strings in `src/i18n/en.json`, so Uzbek can be added as `uz.json`). Charts: `recharts`.
- Vite dev proxy `/api` → `http://localhost:4010` (dev backend port on this machine). Root `npm run dev` runs mock + server + client.
- Auth: access token kept in memory (React context), refresh via httpOnly cookie `POST /api/auth/refresh`; **single-flight refresh** (one in-flight refresh shared by all 401 retries — parallel refreshes revoke the session family). On refresh failure → /login.
- API conventions: errors `{error:{code,message}}` → toast; lists `{items,total,page,pageSize}` with `page`,`pageSize`,`search`; DELETE needs body `{confirm:"<exact name>"}` and returns 204 — UI shows a confirm dialog where the user types the name and sees the data-loss warning; `usedBytes` is a string (format with a bytes helper).
- Every page has loading, empty and error states. Dark/light toggle (Tailwind `class` strategy, saved in localStorage). Sidebar layout, responsive (collapses on mobile). Hide actions the user's role can't perform (role from `/api/auth/me`).
- No mock data in the client. Mailcow-unavailable states shown honestly ("Mail server unreachable").
- Tests: Vitest + Testing Library for a few units (auth refresh single-flight, bytes formatter, confirm dialog); Playwright: 1 spec file with the spec §17 E2E flows against `npm run dev` (mock Mailcow) — login, dashboard, add domain, create mailbox, list mailboxes, DNS check, monitoring page.
- Commits per task, trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Never run `prisma migrate reset`.

---

### Task A: Client foundation
Vite app, Tailwind, theme toggle, i18n, router, layout (sidebar + topbar with user menu, logout, theme), API client (`src/lib/api.ts`: fetch wrapper, bearer token, single-flight refresh, error mapping), AuthProvider (`/api/auth/me` incl. `organization`), Login page (and first-run Register page shown when login says no users? → simpler: Register link only on `/register`, backend allows it only when zero users), protected routes, toast system, reusable `DataTable` (search, pagination), `ConfirmDeleteDialog`, `PageState` (loading/empty/error), `formatBytes`. Unit tests for api refresh single-flight and formatBytes. Root `dev` adds client.

### Task B: Core management pages
Dashboard (cards from `/api/statistics/overview` + traffic chart from `/api/statistics/email-traffic`), Organizations (SUPER_ADMIN), Users (create/edit role/domains/deactivate/delete), Domains (list/create/edit/deactivate/delete/sync) + Domain detail with DNS tab (`dns-records` table with copy buttons + `dns-check` statuses with colored badges; text "Create these records at your DNS provider"), Mailboxes (list/filter/create/edit quota/name/status, reset password, block login, delete) + Mailbox detail (usage bar, last logins, "Open Webmail" link from `/api/webmail`), Aliases, Distribution lists (members add/remove).

### Task C: Monitoring, security, audit, settings, backups
Server monitoring (`/api/monitoring/health|services|resources|tls`), Email statistics (`/api/statistics/*` charts + top mailboxes), Security events (SUPER_ADMIN: `/api/security/events` by type + fail2ban summary), Audit logs (filters: action, result, date range), Settings (`/api/settings` read-only + Webmail link + profile/password change + sessions list with revoke), Backups page (Task D API).

### Task D: Backup module (backend, minimal)
`/api/backups` (SUPER_ADMIN, permission `backup:manage`): `GET /` list BackupRecord (paginated), `GET /:id`, `POST /` manual backup of the platform DB = run `pg_dump` (path from env `PG_DUMP_PATH`, default `pg_dump`) to `BACKUP_DIR` (env, default `./backups`, git-ignored) as `platform-<timestamp>.sql.gz`, compute sha256 + size, record SUCCESS/FAILED; `POST /:id/verify` re-hashes the file (integrity check). Mailcow backups: `GET /api/backups/mailcow-status` reads a JSON status file path from env `MAILCOW_BACKUP_STATUS_FILE` written by the host cron script (docs explain); if absent → `{ configured:false }`. Tests with pg_dump injected as a fake runner. Audit rows. No restore endpoint (restore is documented, manual).

### Task E: Deployment files & docs
`docker/` + `infrastructure/`: Dockerfiles (server, client→nginx static), `docker-compose.yml` for platform (server, client-nginx, postgres) on its own network and ports not clashing with Mailcow (Mailcow uses 80/443/25/465/587/993/995/4190); Nginx config serving the client and proxying `/api`; host cron example running Mailcow `helper-scripts/backup_and_restore.sh backup all` + writing the status JSON; `.env.production.example`. Docs per spec §19: README.md (update), docs/ARCHITECTURE.md, MAILCOW-INSTALLATION.md, DNS-CONFIGURATION.md, MAILBOX-MANAGEMENT.md, API.md (generated from the routes), SECURITY.md, BACKUP-RESTORE.md, DEPLOYMENT.md, TROUBLESHOOTING.md — concise, based on docs/research/mailcow-api.md and the real code; state clearly what was NOT tested here (no Docker/Mailcow on the dev machine; real email delivery needs public IP, port 25, PTR).

### Task F: Final verification & report
Run all tests (server, mock, client unit, Playwright E2E), typecheck, build. Write `docs/FINAL-REPORT.md` covering spec §22 items 1–13 honestly, including what is not done/not verifiable.
