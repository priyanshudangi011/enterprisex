$ErrorActionPreference = "Stop"
$env:DATABASE_URL = "postgresql://enterprisex:enterprisex_dev_change_me@127.0.0.1:5438/enterprisex_db?schema=public"
$env:REDIS_URL = "redis://127.0.0.1:6388"
$env:API_PORT = "4080"
$env:CORS_ORIGINS = "http://localhost:3080,http://127.0.0.1:3080"
$env:COOKIE_SECURE = "false"
$env:FINANCE_ENGINE_URL = "http://127.0.0.1:8081"
$env:BI_AI_SERVICE_URL = "http://127.0.0.1:8082"
$env:SERVICE_AUTH_SECRET = "change_me_internal_service_secret_min_32_chars_0004"
$env:REQUIRE_SERVICE_AUTH = "true"
$env:AI_PROVIDER = "mock"
$env:NEXT_PUBLIC_API_URL = "http://localhost:4080/api/v1"

$root = (Get-Location).Path
$procs = @()
try {
  Write-Host "Starting Python Finance Engine (8081)..."
  $procs += Start-Process -PassThru -NoNewWindow -FilePath "python" -ArgumentList "-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8081" -WorkingDirectory "$root\services\finance-engine"

  Write-Host "Starting Python BI & AI Service (8082)..."
  $procs += Start-Process -PassThru -NoNewWindow -FilePath "python" -ArgumentList "-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8082" -WorkingDirectory "$root\services\business-intelligence"

  Write-Host "Starting Express API (4080)..."
  $procs += Start-Process -PassThru -NoNewWindow -FilePath "node" -ArgumentList "apps/api/dist/server.js" -WorkingDirectory $root

  Write-Host "Starting Next.js Web (3080)..."
  $procs += Start-Process -PassThru -NoNewWindow -FilePath "node" -ArgumentList "$root\node_modules\next\dist\bin\next","start","-p","3080" -WorkingDirectory "$root\apps\web"

  Start-Sleep -Seconds 8

  # Quick readiness probe
  Invoke-RestMethod "http://127.0.0.1:8081/health" | Out-Null
  Invoke-RestMethod "http://127.0.0.1:8082/health" | Out-Null
  $ready = Invoke-RestMethod "http://127.0.0.1:4080/api/v1/ready"
  Write-Host ("API /ready -> " + ($ready | ConvertTo-Json -Compress))

  Write-Host "Running Playwright 6-role + AI + Mobile screenshot capture..."
  node "$root\scripts\capture_screenshots.mjs"
  $exit = $LASTEXITCODE
  Write-Host "Playwright exit code: $exit"
  exit $exit
}
finally {
  foreach ($p in $procs) {
    if ($p -and -not $p.HasExited) {
      Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Host "Stopped temporary verification servers cleanly."
}
