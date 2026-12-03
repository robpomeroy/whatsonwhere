#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
REPO_DIR="$(CDPATH='' cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1"
}

load_env_file() {
  [ -f "$1" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|\#*) continue ;;
    esac
    case "$line" in
      *=*)
        key="${line%%=*}"
        val="${line#*=}"
        key="$(printf '%s' "$key" | tr -d '[:space:]')"
        case "$key" in
          ''|*[!A-Za-z0-9_]*) continue ;;
        esac
        val="${val#\"}"
        val="${val%\"}"
        val="${val#\'}"
        val="${val%\'}"
        eval "already_set=\${$key+x}"
        if [ -z "$already_set" ]; then
          export "$key=$val"
        fi
        ;;
    esac
  done < "$1"
}

validate_deploy_vars() {
  : "${DEPLOY_HOST:?DEPLOY_HOST must be set in .env or environment}"
  : "${DEPLOY_USER:?DEPLOY_USER must be set in .env or environment}"
  : "${DEPLOY_PATH:?DEPLOY_PATH must be set in .env or environment}"

  case "$DEPLOY_HOST" in
    -*|*[[:space:]]*)
      log "ERROR: Invalid DEPLOY_HOST value."
      exit 1
      ;;
  esac
  case "$DEPLOY_USER" in
    -*|*[[:space:]]*)
      log "ERROR: Invalid DEPLOY_USER value."
      exit 1
      ;;
  esac
  case "$DEPLOY_PATH" in
    ''|'/'|-*|*[[:space:]]*)
      log "ERROR: Invalid or unsafe DEPLOY_PATH value."
      exit 1
      ;;
  esac

  SSH_PORT="${DEPLOY_SSH_PORT:-22}"
  case "$SSH_PORT" in
    ''|*[!0-9]*)
      log "ERROR: DEPLOY_SSH_PORT must be numeric."
      exit 1
      ;;
  esac
  if [ "$SSH_PORT" -lt 1 ] || [ "$SSH_PORT" -gt 65535 ]; then
    log "ERROR: DEPLOY_SSH_PORT out of range (1-65535)."
    exit 1
  fi
}

load_env_file .env
validate_deploy_vars

export ASTRO_TELEMETRY_DISABLED=1

log "Building static Astro site..."
npm run build

if [ ! -s dist/index.html ]; then
  log "ERROR: dist/index.html is missing or empty; aborting rsync."
  exit 1
fi

SSH_CMD="ssh -p $SSH_PORT -o BatchMode=yes -o StrictHostKeyChecking=yes"
if [ -n "${DEPLOY_SSH_KEY:-}" ]; then
  if [ ! -f "$DEPLOY_SSH_KEY" ]; then
    log "ERROR: DEPLOY_SSH_KEY not found at $DEPLOY_SSH_KEY"
    exit 1
  fi
  SSH_CMD="$SSH_CMD -i '$DEPLOY_SSH_KEY'"
fi

CLEAN_PATH="${DEPLOY_PATH%/}"
TARGET="${DEPLOY_USER}@${DEPLOY_HOST}:${CLEAN_PATH}/"
log "Deploying static site shell (excluding data/) to $TARGET via rsync..."
rsync -az --delete --exclude='data/' --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r -e "$SSH_CMD" -- dist/ "$TARGET"

log "Static site deployment completed successfully."
