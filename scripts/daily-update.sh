#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_DIR="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

# shellcheck source=lib/deploy-common.sh
. "$SCRIPT_DIR/lib/deploy-common.sh"

load_env_file .env
validate_deploy_vars

log "Starting daily EPG data fetch..."
npm run fetch-epg

if [ ! -s public/data/index.json ]; then
  log "ERROR: public/data/index.json is missing or empty; aborting rsync."
  exit 1
fi

TARGET="${DEPLOY_USER}@${DEPLOY_HOST}:${CLEAN_PATH}/data/"
log "Publishing public/data/ to $TARGET via rsync..."
rsync -az --delay-updates --delete-after --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e "$SSH_CMD" -- public/data/ "$TARGET"

log "Daily EPG data update completed successfully."
