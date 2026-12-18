# Backup and restore

## Platform database (done by the platform)
`POST /api/backups` (Backups page, SUPER_ADMIN) runs `pg_dump` into `BACKUP_DIR` as `platform-<timestamp>.sql.gz`, stores size and sha256 and records success or failure. "Verify" re-hashes the file. In compose the files live in the `platform-backups` volume. Copy them off the host regularly. The server image contains `pg_dump`; its major version must be >= the postgres server's (compose pins postgres 17; check with `pg_dump --version`).

Restore (manual):
```bash
docker compose exec -T postgres sh -c 'dropdb -U zunayra zunayra && createdb -U zunayra zunayra'
gunzip -c platform-<timestamp>.sql.gz | docker compose exec -T postgres psql -U zunayra zunayra
```
(Stop `server` first. Untested.)

## Mailcow (done by host cron)
Mailcow has no backup API (research §10); only the official script `helper-scripts/backup_and_restore.sh` (https://docs.mailcow.email/backup_restore/b_n_r-backup/). `infrastructure/backup/mailcow-backup.sh` runs `backup all --delete-days N` from the Mailcow directory and writes `status.json` (`status`, `exitCode`, `startedAt`, `finishedAt`, `latestBackup`, `sizeBytes`) which the platform shows on the Backups page.
```
# crontab -e (root)
0 3 * * * /opt/zunayra/infrastructure/backup/mailcow-backup.sh >> /var/log/mailcow-backup.log 2>&1
```
Settings: `MAILCOW_DIR`, `MAILCOW_BACKUP_LOCATION` (absolute, default `/var/backups/mailcow`), `THREADS`, `KEEP_DAYS`. The compose file mounts `/var/backups/mailcow` read-only into the server and sets `MAILCOW_BACKUP_STATUS_FILE=/mailcow-backup/status.json`. The platform only reads this file; it cannot trigger or restore a Mailcow backup.

Mailcow restore is interactive (`./helper-scripts/backup_and_restore.sh restore`) on a freshly installed, running, empty Mailcow: https://docs.mailcow.email/backup_restore/b_n_r-restore/. Also copy the backups off the server.

## Honesty note
No restore (platform or Mailcow) was tested. Test one on a spare machine before you rely on these backups.
