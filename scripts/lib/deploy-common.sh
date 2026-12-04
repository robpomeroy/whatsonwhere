#!/bin/sh

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1"
}

load_env_file() {
  [ -f "$1" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%"$(printf '\r')"}"
    case "$line" in
      ''|\#*) continue ;;
    esac
    case "$line" in
      *=*)
        key="${line%%=*}"
        val="${line#*=}"
        key="$(printf '%s' "$key" | tr -d '[:space:]')"
        case "$key" in
          ''|[0-9]*|*[!A-Za-z0-9_]*) continue ;;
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

  if ! printf '%s' "$DEPLOY_HOST" | grep -Eq '^([A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:]+\])$'; then
    log "ERROR: Invalid DEPLOY_HOST value."
    exit 1
  fi
  if ! printf '%s' "$DEPLOY_USER" | grep -Eq '^[A-Za-z_][A-Za-z0-9._-]*$'; then
    log "ERROR: Invalid DEPLOY_USER value."
    exit 1
  fi

  # Strip all trailing slashes and require an absolute path with >= 2 segments and no '.' or '..'
  CLEAN_PATH="$DEPLOY_PATH"
  while [ "${CLEAN_PATH%/}" != "$CLEAN_PATH" ]; do
    CLEAN_PATH="${CLEAN_PATH%/}"
  done
  case "$CLEAN_PATH" in
    ''|'/'|*/./*|*/.|./*|*/../*|*/..|../*|*[[:space:]]*)
      log "ERROR: Invalid or unsafe DEPLOY_PATH value."
      exit 1
      ;;
  esac
  if ! printf '%s' "$CLEAN_PATH" | grep -Eq '^/[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$'; then
    log "ERROR: DEPLOY_PATH must be an absolute path with at least two segments."
    exit 1
  fi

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

  SSH_CMD="ssh -p $SSH_PORT -o BatchMode=yes -o StrictHostKeyChecking=yes"
  if [ -n "${DEPLOY_SSH_KEY:-}" ]; then
    case "$DEPLOY_SSH_KEY" in
      *[\"\'\`\$\;\&\|\<\>\(\)]*|*[[:space:]]*)
        log "ERROR: Invalid characters in DEPLOY_SSH_KEY path."
        exit 1
        ;;
    esac
    if [ ! -f "$DEPLOY_SSH_KEY" ]; then
      log "ERROR: DEPLOY_SSH_KEY not found at $DEPLOY_SSH_KEY"
      exit 1
    fi
    SSH_CMD="$SSH_CMD -i '$DEPLOY_SSH_KEY'"
  fi
}
