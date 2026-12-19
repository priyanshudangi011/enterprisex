param(
  [string]$Container = "enterprisex-postgres",
  [string]$DbUser = "enterprisex",
  [string]$DbName = "enterprisex_db",
  [string]$BackupDir = "./backups"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$dump = Join-Path $BackupDir "enterprisex_$ts.sql"

Write-Host "[1/2] Dumping PostgreSQL from container $Container..."
docker exec $Container pg_dump -U $DbUser -d $DbName --clean --if-exists --no-owner --no-privileges > $dump

$hash = (Get-FileHash -Path $dump -Algorithm SHA256).Hash
Write-Host "[2/2] Dump written: $dump (SHA256: $hash)"
Write-Host "NOTE: For encrypted storage, encrypt with AES-256 before uploading offsite."
