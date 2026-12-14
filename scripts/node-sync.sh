#!/usr/bin/env bash
set -euo pipefail

# Автосинхронизация Core-ноды (diwatch) с origin/main и запуск мгновенного
# обновления Windows-ноды (10.10.0.2) по SSH.
# Вызов вручную: scripts/node-sync.sh [--force] [--force-build]

LOCK_FILE="/tmp/wyx-api-cluster-sync.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

FORCE=0
FORCE_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --force-build) FORCE=1; FORCE_BUILD=1 ;;
  esac
done

REPO_DIR="/home/home-restored/home/hyax"
cd "$REPO_DIR"

git fetch -q origin main
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

if [ "$LOCAL" = "$REMOTE" ] && [ "$FORCE" -eq 0 ]; then
  exit 0
fi

log() {
  printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

REQ_CHANGED=""
BACKEND_CHANGED=""
NGINX_CHANGED=""
TG_CHANGED=""
if [ "$LOCAL" != "$REMOTE" ]; then
  REQ_CHANGED=$(git diff --name-only "$LOCAL" "$REMOTE" -- backend/requirements.txt backend/Dockerfile || true)
  BACKEND_CHANGED=$(git diff --name-only "$LOCAL" "$REMOTE" -- backend/ docker-compose.yml || true)
  NGINX_CHANGED=$(git diff --name-only "$LOCAL" "$REMOTE" -- nginx/ || true)
  TG_CHANGED=$(git diff --name-only "$LOCAL" "$REMOTE" -- backend/chat/telegram_mirror.py backend/chat/models.py backend/requirements.txt docker-compose.yml || true)
  log "Обновление $LOCAL -> $REMOTE"
  git merge --ff-only origin/main
else
  log "Принудительная синхронизация на $LOCAL"
fi

if [ -n "$REQ_CHANGED" ] || [ "$FORCE_BUILD" -eq 1 ]; then
  log "Пересборка образа api (изменились зависимости/Dockerfile)"
  docker compose build api
  docker compose up -d api tg
elif [ -n "$BACKEND_CHANGED" ] || [ "$FORCE" -eq 1 ]; then
  log "Применение миграций и статики"
  docker compose exec -T api python manage.py migrate --noinput
  docker compose exec -T api python manage.py collectstatic --noinput
  log "Перезапуск sux_chat_api"
  docker restart sux_chat_api
  if [ -n "$TG_CHANGED" ] || [ "$FORCE" -eq 1 ]; then
    log "Перезапуск sux_chat_tg"
    docker restart sux_chat_tg
  fi
fi

if [ ! -f "$REPO_DIR/backend/static/admin/css/base.css" ]; then
  log "Восстановление static/admin через collectstatic"
  docker compose exec -T api python manage.py collectstatic --noinput
fi

if ! docker exec sux_chat_nginx test -f /app/static/admin/css/base.css; then
  log "Пересоздание sux_chat_nginx (обновление bind-mount static)"
  docker compose up -d --force-recreate nginx
fi

if [ -n "$NGINX_CHANGED" ] || [ "$FORCE" -eq 1 ]; then
  log "Проверка и reload nginx"
  docker exec sux_chat_nginx nginx -t
  docker exec sux_chat_nginx nginx -s reload
fi

# Проверка живости локального API.
HTTP_CODE="000"
for _ in $(seq 1 25); do
  HTTP_CODE=$(curl -sk -o /dev/null -w "%{http_code}" https://huyax.e-tree.su/api/wall/ || echo "000")
  if [ "$HTTP_CODE" = "401" ]; then
    break
  fi
  sleep 1
done
log "Health check https://huyax.e-tree.su/api/wall/ -> $HTTP_CODE"
if [ "$HTTP_CODE" != "401" ]; then
  exit 1
fi

# Мгновенный триггер синхронизации на Windows-ноде (10.10.0.2), не блокируя успех Core.
WIN_KEY="/home/diwatch-deploy/.ssh/wyx_api_win_ed25519"
if [ -f "$WIN_KEY" ]; then
  ssh -i "$WIN_KEY" \
    -o BatchMode=yes \
    -o ConnectTimeout=5 \
    -o StrictHostKeyChecking=accept-new \
    Administrator@10.10.0.2 "schtasks /Run /TN wyx-api-sync" >/dev/null 2>&1 || true
  log "Отправлен триггер wyx-api-sync на 10.10.0.2"
fi
