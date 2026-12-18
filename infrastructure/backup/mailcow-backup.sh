#!/usr/bin/env bash
# Host cron job: back up Mailcow with its official script and write a status JSON for the platform.
# Run as root from cron. UNTESTED (no Mailcow on the dev machine). See docs/BACKUP-RESTORE.md.
#   0 3 * * *  /opt/zunayra/infrastructure/backup/mailcow-backup.sh >> /var/log/mailcow-backup.log 2>&1
set -u
MAILCOW_DIR="${MAILCOW_DIR:-/opt/mailcow-dockerized}"
export MAILCOW_BACKUP_LOCATION="${MAILCOW_BACKUP_LOCATION:-/var/backups/mailcow}"  # must be absolute
export THREADS="${THREADS:-2}"
KEEP_DAYS="${KEEP_DAYS:-7}"
STATUS_FILE="$MAILCOW_BACKUP_LOCATION/status.json"

mkdir -p "$MAILCOW_BACKUP_LOCATION"
chmod 755 "$MAILCOW_BACKUP_LOCATION"   # Mailcow script wants "others" permission bits 5-7 on this folder (docs/research/mailcow-api.md §11)
started=$(date -u +%FT%TZ)

cd "$MAILCOW_DIR" || exit 1           # the script must run from the mailcow directory, not a copy
./helper-scripts/backup_and_restore.sh backup all --delete-days "$KEEP_DAYS"
code=$?

finished=$(date -u +%FT%TZ)
latest=$(ls -1d "$MAILCOW_BACKUP_LOCATION"/mailcow-* 2>/dev/null | tail -n1)
size=$( [ -n "$latest" ] && du -sb "$latest" | cut -f1 || echo 0 )
state=$( [ "$code" -eq 0 ] && echo SUCCESS || echo FAILED )

tmp="$STATUS_FILE.tmp"
printf '{"status":"%s","exitCode":%d,"startedAt":"%s","finishedAt":"%s","latestBackup":"%s","sizeBytes":%s}\n' \
  "$state" "$code" "$started" "$finished" "$latest" "$size" > "$tmp" && mv "$tmp" "$STATUS_FILE"
chmod 644 "$STATUS_FILE"
exit "$code"
