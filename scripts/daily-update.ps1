$ErrorActionPreference = 'Stop'

$RepoDir = Split-Path -Parent $PSScriptRoot
Set-Location $RepoDir

. "$PSScriptRoot\lib\deploy-common.ps1"

Import-DeployEnv '.env'
$Config = Get-ValidatedDeployConfig

Write-DeployLog 'Starting daily EPG data fetch...'
npm run fetch-epg
if ($LASTEXITCODE -ne 0) {
  throw "fetch-epg failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path 'public/data/index.json') -or (Get-Item 'public/data/index.json').Length -eq 0) {
  throw 'public/data/index.json is missing or empty; aborting rsync.'
}

$Target = "$($Config.User)@$($Config.Host):$($Config.CleanPath)/data/"
Write-DeployLog "Publishing public/data/ to $Target via rsync..."
& rsync -az --delay-updates --delete-after --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e $Config.SshCmd -- 'public/data/' $Target
if ($LASTEXITCODE -ne 0) {
  throw "rsync failed with exit code $LASTEXITCODE"
}

Write-DeployLog 'Daily EPG data update completed successfully.'
