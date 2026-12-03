#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_DIR="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1"
}

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

: "${DEPLOY_HOST:?DEPLOY_HOST must be set in .env or environment}"
: "${DEPLOY_USER:?DEPLOY_USER must be set in .env or environment}"
: "${DEPLOY_PATH:?DEPLOY_PATH must be set in .env or environment}"

log "Starting daily EPG data fetch..."
npm run fetch-epg

if [ ! -f public/data/index.json ]; then
  log "ERROR: public/data/index.json not found after fetch; aborting rsync."
  exit 1
fi

SSH_PORT="${DEPLOY_SSH_PORT:-22}"
SSH_CMD="ssh -p $SSH_PORT"
if [ -n "${DEPLOY_SSH_KEY:-}" ]; then
  SSH_CMD="$SSH_CMD -i $DEPLOY_SSH_KEY"
fi

CLEAN_PATH="${DEPLOY_PATH%/}"
TARGET="${DEPLOY_USER}@${DEPLOY_HOST}:${CLEAN_PATH}/data/"
log "Publishing public/data/ to $TARGET via rsync..."
rsync -az --delete -e "$SSH_CMD" public/data/ "$TARGET"

log "Daily EPG data update completed successfully."
