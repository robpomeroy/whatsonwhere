function Write-DeployLog {
  param([string]$Message)
  $Timestamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  Write-Host "[$Timestamp] $Message"
}

function Import-DeployEnv {
  param([string]$Path = '.env')
  if (-not (Test-Path $Path)) { return }
  Get-Content $Path | ForEach-Object {
    $Line = $_.Trim()
    if (-not $Line -or $Line.StartsWith('#')) { return }
    $Parts = $Line.Split('=', 2)
    if ($Parts.Count -eq 2) {
      $Key = $Parts[0].Trim()
      if ($Key -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { return }
      $Val = $Parts[1].Trim().Trim('"').Trim("'")
      if (-not [Environment]::GetEnvironmentVariable($Key, 'Process')) {
        [Environment]::SetEnvironmentVariable($Key, $Val, 'Process')
      }
    }
  }
}

function Get-ValidatedDeployConfig {
  $DeployHost = $env:DEPLOY_HOST
  $DeployUser = $env:DEPLOY_USER
  $DeployPath = $env:DEPLOY_PATH

  if (-not $DeployHost -or -not $DeployUser -or -not $DeployPath) {
    throw 'DEPLOY_HOST, DEPLOY_USER, and DEPLOY_PATH must be set in .env or environment.'
  }
  if ($DeployHost -notmatch '^([A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:]+\])$') {
    throw 'Invalid DEPLOY_HOST.'
  }
  if ($DeployUser -notmatch '^[A-Za-z_][A-Za-z0-9._-]*$') {
    throw 'Invalid DEPLOY_USER.'
  }

  $CleanPath = $DeployPath.TrimEnd('/')
  if (
    $CleanPath -notmatch '^/[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$' -or
    $CleanPath -match '(^|/)\.\.?(/|$)'
  ) {
    throw 'DEPLOY_PATH must be an absolute path with at least two segments and no . or .. segments.'
  }

  $SshPort = if ($env:DEPLOY_SSH_PORT) { $env:DEPLOY_SSH_PORT } else { '22' }
  if ($SshPort -notmatch '^\d+$' -or [int]$SshPort -lt 1 -or [int]$SshPort -gt 65535) {
    throw 'DEPLOY_SSH_PORT must be between 1 and 65535.'
  }

  if (-not (Get-Command rsync -ErrorAction SilentlyContinue)) {
    throw 'rsync is not installed or not on PATH. Install rsync (e.g. via cwRsync or WSL) to publish from Windows.'
  }

  $SshCmd = "ssh -p $SshPort -o BatchMode=yes -o StrictHostKeyChecking=yes"
  if ($env:DEPLOY_SSH_KEY) {
    if ($env:DEPLOY_SSH_KEY -match '[''"`\s$;|&<>()]') {
      throw 'Invalid characters in DEPLOY_SSH_KEY path.'
    }
    if (-not (Test-Path $env:DEPLOY_SSH_KEY)) {
      throw "DEPLOY_SSH_KEY not found at $($env:DEPLOY_SSH_KEY)"
    }
    $SshCmd = "$SshCmd -i '$($env:DEPLOY_SSH_KEY)'"
  }

  return @{
    Host      = $DeployHost
    User      = $DeployUser
    CleanPath = $CleanPath
    SshCmd    = $SshCmd
  }
}
