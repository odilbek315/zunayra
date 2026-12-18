# Zunayra

Mail administration panel for a Mailcow server (domains, mailboxes, aliases, distribution lists, monitoring, statistics, security, audit log).

Stack: Express + Prisma/PostgreSQL API (`apps/server`), React client (`apps/client`), and a mock Mailcow for development (`apps/mailcow-mock`).

> **Honest status.** Development and tests use the **mock Mailcow**. Docker and Mailcow could NOT be run on the development machine (Windows, no Docker), so the Dockerfiles, `docker-compose.yml`, nginx config and cron script are **untested**. Real email delivery needs a public IP, open port 25, a PTR record and provider permission, and was **not verified**.

## Prerequisites

- Node.js 24
- PostgreSQL (a development database and a separate test database, e.g. `zunayra_dev` and `zunayra_test`)

## Setup

```bash
npm install
cp apps/server/.env.example apps/server/.env
```

Edit `apps/server/.env`:

- `DATABASE_URL` and `DATABASE_URL_TEST` point at your two databases (the test database name must end with `_test`; it is wiped by the test run).
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`: two different random strings of 32+ characters.
- For local dev set `MAILCOW_BASE_URL=http://localhost:8899` and `MAILCOW_API_KEY=mock-dev-api-key-0123456789` (the mock started by `npm run dev`).
- `SEED_ADMIN_PASSWORD`: password for the seeded admin and mailboxes.

## Database

```bash
npm run db:migrate
```

Run this yourself in a terminal. It is interactive and Prisma's consent guard blocks AI agents from running it.

## Seed demo data (optional)

With the mock running (`npm run dev`), in another terminal:

```bash
npm run db:seed -w @zunayra/server
```

Creates the org "Demo Company", the super admin `admin@demo.local` (password from `SEED_ADMIN_PASSWORD`), the domain `company.uz`, 3 mailboxes, the alias `info@company.uz` and the distribution list `support@company.uz`. Safe to re-run; refuses to run in production or against a `*_test` database.

## Run

```bash
npm run dev
```

Starts the mock Mailcow on port 8899 and the API server on the `PORT` from `.env` (default 4000). Check it with `curl http://localhost:4000/api/health`.

## Test

```bash
npm test
npm run typecheck
```

## Documentation
[Architecture](docs/ARCHITECTURE.md) | [Mailcow installation](docs/MAILCOW-INSTALLATION.md) | [DNS](docs/DNS-CONFIGURATION.md) | [Mailbox management](docs/MAILBOX-MANAGEMENT.md) | [API](docs/API.md) | [Security](docs/SECURITY.md) | [Backup/restore](docs/BACKUP-RESTORE.md) | [Deployment](docs/DEPLOYMENT.md) | [Troubleshooting](docs/TROUBLESHOOTING.md)

## Deployment (summary)
Mailcow runs as its own stack (`mail.company.uz`); the platform is a separate compose project (`docker-compose.yml`, `docker/`, `infrastructure/`) on port 8443 (`admin.company.uz`). Copy `.env.production.example` to `.env.production`, then `docker compose --env-file .env.production up -d --build`. The server runs `prisma migrate deploy` on start. Details and caveats: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Known limitations
- A mailbox address cannot be renamed (create a new mailbox and migrate).
- After logout or a password change, an access token stays valid until it expires (up to 15 minutes).
- Deactivating an organization does not block its existing users.
- Domains that exist only in Mailcow are not adopted automatically; IDN (punycode) domains are rejected.
- Quota and limit checks are not atomic under concurrent requests; Mailcow's own limits are the final guard.
- Statistics and the overview read Mailcow logs and load data in memory; on very busy servers they can be slow.
- DNS check: SPF must match the expected form exactly (extra mechanisms show as INVALID).
- Some login attempts rejected early (400/429) and middleware-level 403s are not written to the audit log.
- Mailcow API behaviour on versions older than `2026-12a` was not checked.
- No restore was ever tested; there is no restore endpoint.
