#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
archive="$BACKUP_DIR/enterprisex_$(date -u +%Y%m%dT%H%M%SZ).exbackup"
node "$(dirname "$0")/database-backup.mjs" backup "$archive"
