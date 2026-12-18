# Zunayra

Mail administration panel for a Mailcow server (domains, mailboxes, aliases, distribution lists, monitoring, statistics, security, audit log).

Status: backend core (Plan 1). The frontend and production deployment docs come later.

> Local development uses a **mock Mailcow** (`apps/mailcow-mock`), not a real mail server. Documentation for deploying against a real Mailcow installation will be added later.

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
