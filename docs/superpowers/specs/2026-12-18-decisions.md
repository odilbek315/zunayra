# Design Decisions & Environment (2026-12-18)

Source requirements: `docs/superpowers/specs/2026-12-18-master-prompt.md` (the user's master prompt, verbatim — it is the spec).
Mailcow API contract: `docs/research/mailcow-api.md` (researched from official sources). Never call a Mailcow endpoint that is not in that file.

## Development environment (verified 2026-12-18)
- Windows 11, Node v24.13.1, npm 11.8.0, git 2.55.
- PostgreSQL 18 running natively as Windows service `postgresql-x64-18` (localhost:5432).
- NO Docker, NO WSL distro. => Mailcow cannot run locally.

## Consequences (coordinator's calls — user opted out of questions and said "start")
1. The custom platform is developed and tested locally against native PostgreSQL.
2. Mailcow is reached through `MailcowClient` (HTTP). For local dev and tests we ship a **mock Mailcow server** (in-repo, implements only the official endpoints from the research file, in-memory). Selected with `MAILCOW_BASE_URL` pointing at it. Mock results are never presented as proof of real email delivery.
3. Docker / docker-compose / Nginx / Mailcow install files are authored for a real Linux server and documented, but cannot be executed here; docs say so explicitly.
4. Registration: `POST /api/auth/register` only works while zero users exist (bootstrap first SUPER_ADMIN). Afterwards users are created by SUPER_ADMIN via user management. Reason: open self-registration on a mail admin panel is a security hole.
5. Mailcow is source of truth for mail config. Write path: call Mailcow first; on success upsert local metadata row; on local failure log + mark for resync. A `sync` operation reconciles local DB from Mailcow (create missing, mark orphans `syncStatus=ORPHANED`, never delete in Mailcow).
6. "Distribution list" = Mailcow alias with multiple `goto` recipients; the local `DistributionList` model adds name/description/organization metadata on top.
7. Backups: the backend dumps its own PostgreSQL (pg_dump) and records `BackupRecord`s. Mailcow data backup uses the official `helper-scripts/backup_and_restore.sh` run by host cron; the platform records/report its status via a documented status file. The platform never claims a restore was tested unless one was.
8. Password hashing: argon2id (`argon2` npm, prebuilt Windows binaries). Access JWT 15 min; refresh token 7 days, opaque random, stored hashed, rotated on every refresh, reuse of a rotated token revokes the whole family. Refresh token in httpOnly SameSite=Strict cookie.
9. Mailbox passwords are passed through to Mailcow only; never stored locally, never logged (pino redaction).
10. UI language English, all strings through an i18n layer (react-i18next) so Uzbek can be added.
