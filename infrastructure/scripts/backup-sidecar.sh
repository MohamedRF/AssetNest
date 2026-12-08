#!/bin/sh
# Scheduled backup sidecar (Compose profile: backup).
#
# Runs infrastructure/scripts/backup.sh on an interval so self-hosted stacks
# get nightly (configurable) database + private-file backups without host
# cron. Failures are logged and retried on the next interval — never fatal to
# the loop, never silent.
#
#   DATABASE_URL            required  postgres connection string
#   BACKUP_DIR              optional  default /backups
#   STORAGE_ROOT            optional  private-files directory to archive
#   RETENTION_DAYS          optional  default 30 (0 keeps everything)
#   BACKUP_INTERVAL_SECONDS optional  default 86400 (daily)
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR=${BACKUP_DIR:-/backups}
BACKUP_INTERVAL_SECONDS=${BACKUP_INTERVAL_SECONDS:-86400}

case "$BACKUP_INTERVAL_SECONDS" in
  *[!0-9]*|0) echo "[backup] BACKUP_INTERVAL_SECONDS must be a positive integer" >&2; exit 1 ;;
esac

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
mkdir -p "$BACKUP_DIR"

echo "[backup] sidecar started (interval=${BACKUP_INTERVAL_SECONDS}s, dir=${BACKUP_DIR})"
while true; do
  echo "[backup] running backup at $(date -u +%FT%TZ 2>/dev/null || date)"
  if sh "$SCRIPT_DIR/backup.sh"; then
    echo "[backup] backup completed at $(date -u +%FT%TZ 2>/dev/null || date)"
  else
    echo "[backup] backup FAILED (exit $?) — will retry next interval" >&2
  fi
  sleep "$BACKUP_INTERVAL_SECONDS"
done
