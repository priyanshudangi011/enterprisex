# EnterpriseX backup and restore

The backup command pipes a PostgreSQL custom archive through memory and saves it using AES-256-GCM with a new salt and nonce. Node scrypt derives the archive key from `BACKUP_ENCRYPTION_KEY`. Use a random passphrase of at least 32 characters and store it separately from the encrypted archive.

On Windows with the EnterpriseX database container, run `./scripts/backup.ps1 -Container enterprisex-postgres -DbName enterprisex_db`. On a host with PostgreSQL client tools, set `DATABASE_URL` and run `bash scripts/backup.sh`.

To restore, point `DATABASE_URL` at an explicitly named empty database, or set `BACKUP_POSTGRES_CONTAINER`, `BACKUP_POSTGRES_USER`, and `BACKUP_POSTGRES_DB`. Run `node scripts/database-backup.mjs restore path/to/enterprisex_backup.exbackup`. Authentication completes before PostgreSQL starts restoring. The restore is a single transaction. The archive has a 256 MiB memory limit. Role ownership, grants and external files require separate backups.

## Verification on 19 December 2026

A backup of the freshly migrated and seeded `enterprisex_takeover_verify` database rejected an incorrect key and restored with the correct key into empty `enterprisex_takeover_restore`. Both databases had the same normalized schema and data digest from `pg_dump --inserts --no-owner --no-privileges`. Normalization removed PostgreSQL's random restrict markers.

- Logical SHA-256 `649b29995db449a06d24d938b101d9c7dfb4f250de7282b65c3f6e8afd178e64`
- Encrypted archive SHA-256 `3cfffcf62e185ef08b8dc81b88be24beb44abf72e78d00b7fd3d78cc5f22b6b3`

A second restore into `enterprisex_takeover_restore_v3` included the tenant-scoped payment migration and the completed accounting integration fixtures. Its source and target normalized digests matched.

- Logical SHA-256 `3ba6aa7f88c5058fb04f1c308d8d0a737e40abc54582139f761afde1c8422fe1`
- Encrypted archive SHA-256 `71a0be7ace597ead99b22a0b93816cd5e6f83fd7bc8528cae67ec6eea688dc39`
