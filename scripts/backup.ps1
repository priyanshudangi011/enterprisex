param(
  [string]$Container = "enterprisex-postgres",
  [string]$DbUser = "enterprisex",
  [string]$DbName = "enterprisex_db",
  [string]$BackupDir = "./backups"
)

$ErrorActionPreference = "Stop"
$env:BACKUP_POSTGRES_CONTAINER = $Container
$env:BACKUP_POSTGRES_USER = $DbUser
$env:BACKUP_POSTGRES_DB = $DbName
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$archive = Join-Path $BackupDir "enterprisex_$timestamp.exbackup"
node (Join-Path $PSScriptRoot "database-backup.mjs") backup $archive
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-FileHash -LiteralPath $archive -Algorithm SHA256
