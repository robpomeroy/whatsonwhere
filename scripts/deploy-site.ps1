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
      if ($Key -notmatch '^[A-Za-z0-9_]+$') { return }
      $Val = $Parts[1].Trim().Trim('"').Trim("'")
      if (-not [Environment]::GetEnvironmentVariable($Key, 'Process')) {
        [Environment]::SetEnvironmentVariable($Key, $Val, 'Process')
      }
    }
  }
}

$DeployHost = $env:DEPLOY_HOST
$DeployUser = $env:DEPLOY_USER
$DeployPath = $env:DEPLOY_PATH

if (-not $DeployHost -or -not $DeployUser -or -not $DeployPath) {
  throw 'DEPLOY_HOST, DEPLOY_USER, and DEPLOY_PATH must be set in .env or environment.'
}
if ($DeployHost -match '^-' -or $DeployHost -match '\s') { throw 'Invalid DEPLOY_HOST.' }
if ($DeployUser -match '^-' -or $DeployUser -match '\s') { throw 'Invalid DEPLOY_USER.' }
if ($DeployPath -eq '/' -or $DeployPath -match '^-' -or $DeployPath -match '\s') {
  throw 'Invalid or unsafe DEPLOY_PATH.'
}

$SshPort = if ($env:DEPLOY_SSH_PORT) { $env:DEPLOY_SSH_PORT } else { '22' }
if ($SshPort -notmatch '^\d+$' -or [int]$SshPort -lt 1 -or [int]$SshPort -gt 65535) {
  throw 'DEPLOY_SSH_PORT must be between 1 and 65535.'
}

$env:ASTRO_TELEMETRY_DISABLED = '1'

Write-Log 'Building static Astro site...'
npm run build
if ($LASTEXITCODE -ne 0) {
  throw "build failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path 'dist/index.html') -or (Get-Item 'dist/index.html').Length -eq 0) {
  throw 'dist/index.html is missing or empty; aborting rsync.'
}

$Rsync = Get-Command rsync -ErrorAction SilentlyContinue
if (-not $Rsync) {
  throw 'rsync is not installed or not on PATH. Install rsync (e.g. via cwRsync or WSL) to publish from Windows.'
}

$SshCmd = "ssh -p $SshPort -o BatchMode=yes -o StrictHostKeyChecking=yes"
if ($env:DEPLOY_SSH_KEY) {
  if (-not (Test-Path $env:DEPLOY_SSH_KEY)) {
    throw "DEPLOY_SSH_KEY not found at $($env:DEPLOY_SSH_KEY)"
  }
  $SshCmd = "$SshCmd -i `"$($env:DEPLOY_SSH_KEY)`""
}

$CleanPath = $DeployPath.TrimEnd('/')
$Target = "${DeployUser}@${DeployHost}:${CleanPath}/"
Write-Log "Deploying static site shell (excluding data/) to $Target via rsync..."
& rsync -az --delete --exclude='data/' --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e $SshCmd -- 'dist/' $Target
if ($LASTEXITCODE -ne 0) {
  throw "rsync failed with exit code $LASTEXITCODE"
}

Write-Log 'Static site deployment completed successfully.'
