# Stop local services. Use -Volumes to also delete data (database and buckets).
param([switch]$Volumes)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$composeArgs = @('-f', 'infra/docker-compose.yml')
if (Test-Path '.env') { $composeArgs += @('--env-file', '.env') }
$composeArgs += 'down'
if ($Volumes) { $composeArgs += '-v' }

docker compose @composeArgs
