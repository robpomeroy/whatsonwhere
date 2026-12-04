$ErrorActionPreference = 'Stop'

$RepoDir = Split-Path -Parent $PSScriptRoot
Set-Location $RepoDir

. "$PSScriptRoot\lib\deploy-common.ps1"

Import-DeployEnv '.env'
$Config = Get-ValidatedDeployConfig

$env:ASTRO_TELEMETRY_DISABLED = '1'
$env:ASTRO_OUT_DIR = './dist'

Write-DeployLog 'Building static Astro site...'
npm run build
if ($LASTEXITCODE -ne 0) {
  throw "build failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path 'dist/index.html') -or (Get-Item 'dist/index.html').Length -eq 0) {
  throw 'dist/index.html is missing or empty; aborting rsync.'
}

$Target = "$($Config.User)@$($Config.Host):$($Config.CleanPath)/"
Write-DeployLog "Deploying static site shell (excluding data/) to $Target via rsync..."
& rsync -az --delay-updates --delete-after --exclude='data/' --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e $Config.SshCmd -- 'dist/' $Target
if ($LASTEXITCODE -ne 0) {
  throw "rsync failed with exit code $LASTEXITCODE"
}

Write-DeployLog 'Static site deployment completed successfully.'
