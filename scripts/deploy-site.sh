#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_DIR="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

# shellcheck source=lib/deploy-common.sh
. "$SCRIPT_DIR/lib/deploy-common.sh"

load_env_file .env
validate_deploy_vars

export ASTRO_TELEMETRY_DISABLED=1
export ASTRO_OUT_DIR=./dist

log "Building static Astro site..."
npm run build

if [ ! -s dist/index.html ]; then
  log "ERROR: dist/index.html is missing or empty; aborting rsync."
  exit 1
fi

TARGET="${DEPLOY_USER}@${DEPLOY_HOST}:${CLEAN_PATH}/"
log "Deploying static site shell (excluding data/) to $TARGET via rsync..."
rsync -az --delay-updates --delete-after --exclude='data/' --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e "$SSH_CMD" -- dist/ "$TARGET"

log "Static site deployment completed successfully."
