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

export ASTRO_TELEMETRY_DISABLED=1

log "Building static Astro site..."
npm run build

if [ ! -d dist ]; then
  log "ERROR: dist/ directory not found after build; aborting rsync."
  exit 1
fi

SSH_PORT="${DEPLOY_SSH_PORT:-22}"
SSH_CMD="ssh -p $SSH_PORT"
if [ -n "${DEPLOY_SSH_KEY:-}" ]; then
  SSH_CMD="$SSH_CMD -i $DEPLOY_SSH_KEY"
fi

CLEAN_PATH="${DEPLOY_PATH%/}"
TARGET="${DEPLOY_USER}@${DEPLOY_HOST}:${CLEAN_PATH}/"
log "Deploying static site shell (excluding data/) to $TARGET via rsync..."
rsync -az --delete --exclude='data/' -e "$SSH_CMD" dist/ "$TARGET"

log "Static site deployment completed successfully."
