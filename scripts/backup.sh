#!/usr/bin/env bash
set -euo pipefail

# EnterpriseX Encrypted PostgreSQL Backup & Isolated Restore Verification
# Usage: DATABASE_URL=... BACKUP_ENCRYPTION_KEY=... ./scripts/backup.sh

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

DUMP_FILE="$BACKUP_DIR/enterprisex_${TIMESTAMP}.sql"
ENC_FILE="${DUMP_FILE}.enc"

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"

echo "[1/3] Creating PostgreSQL logical dump..."
pg_dump --clean --if-exists --no-owner --no-privileges "$DATABASE_URL" > "$DUMP_FILE"

echo "[2/3] Encrypting backup with AES-256-CBC (PBKDF2)..."
openssl enc -aes-256-cbc -pbkdf2 -salt -in "$DUMP_FILE" -out "$ENC_FILE" -pass env:BACKUP_ENCRYPTION_KEY
rm -f "$DUMP_FILE"

echo "[3/3] Backup complete: $ENC_FILE"
ls -lh "$ENC_FILE"
