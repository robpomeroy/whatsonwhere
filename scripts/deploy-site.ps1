$ErrorActionPreference = 'Stop'

$RepoDir = Split-Path -Parent $PSScriptRoot
Set-Location $RepoDir

function Write-Log {
  param([string]$Message)
  $Timestamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  Write-Host "[$Timestamp] $Message"
}

if (Test-Path '.env') {
  Get-Content '.env' | ForEach-Object {
    $Line = $_.Trim()
    if (-not $Line -or $Line.StartsWith('#')) { return }
    $Parts = $Line.Split('=', 2)
    if ($Parts.Count -eq 2) {
      $Key = $Parts[0].Trim()
      $Val = $Parts[1].Trim().Trim('"').Trim("'")
      [Environment]::SetEnvironmentVariable($Key, $Val, 'Process')
    }
  }
}

$DeployHost = $env:DEPLOY_HOST
$DeployUser = $env:DEPLOY_USER
$DeployPath = $env:DEPLOY_PATH

if (-not $DeployHost -or -not $DeployUser -or -not $DeployPath) {
  throw 'DEPLOY_HOST, DEPLOY_USER, and DEPLOY_PATH must be set in .env or environment.'
}

$env:ASTRO_TELEMETRY_DISABLED = '1'

Write-Log 'Building static Astro site...'
npm run build
if ($LASTEXITCODE -ne 0) {
  throw "build failed with exit code $LASTEXITCODE"
}

$Rsync = Get-Command rsync -ErrorAction SilentlyContinue
if (-not $Rsync) {
  throw 'rsync is not installed or not on PATH. Install rsync (e.g. via cwRsync or WSL) to publish from Windows.'
}

$SshPort = if ($env:DEPLOY_SSH_PORT) { $env:DEPLOY_SSH_PORT } else { '22' }
$SshCmd = "ssh -p $SshPort"
if ($env:DEPLOY_SSH_KEY) {
  $SshCmd = "$SshCmd -i `"$($env:DEPLOY_SSH_KEY)`""
}

$CleanPath = $DeployPath.TrimEnd('/')
$Target = "${DeployUser}@${DeployHost}:${CleanPath}/"
Write-Log "Deploying static site shell (excluding data/) to $Target via rsync..."
& rsync -az --delete --exclude='data/' -e $SshCmd 'dist/' $Target
if ($LASTEXITCODE -ne 0) {
  throw "rsync failed with exit code $LASTEXITCODE"
}

Write-Log 'Static site deployment completed successfully.'
