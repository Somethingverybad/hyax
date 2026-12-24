#!/usr/bin/env bash
set -euo pipefail

# Автосинхронизация Core-ноды (diwatch) с origin/main и запуск мгновенного
# обновления Windows-ноды (10.10.0.2) по SSH.
# Вызов вручную: scripts/node-sync.sh [--force] [--force-build]

# Cron wraps the command in wyx-api-cluster-sync.lock. Use a distinct lock for manual runs.
LOCK_FILE="/tmp/wyx-api-deploy.lock"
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

# Track completed deploys separately from checkout so a failed restart is retried.
STATE=$(git rev-parse --git-path wyx-applied)
if [ ! -s "$STATE" ]; then echo "$LOCAL" > "$STATE"; fi
APPLIED=$(cat "$STATE")
git merge-base --is-ancestor "$LOCAL" "$REMOTE"
git merge-base --is-ancestor "$APPLIED" "$REMOTE"
if [ -n "$(git status --porcelain -uno -- backend nginx scripts/node-sync.sh)" ]; then
  echo "Uncommitted Core changes detected. Sync stopped." >&2
  exit 1
fi

log() {
  printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

REQ_CHANGED=""
BACKEND_CHANGED=""
NGINX_CHANGED=""
TG_CHANGED=""
if [ "$APPLIED" != "$REMOTE" ]; then
  REQ_CHANGED=$(git diff --name-only "$APPLIED" "$REMOTE" -- backend/requirements.txt backend/Dockerfile)
  BACKEND_CHANGED=$(git diff --name-only "$APPLIED" "$REMOTE" -- backend/ docker-compose.yml)
  NGINX_CHANGED=$(git diff --name-only "$APPLIED" "$REMOTE" -- nginx/)
  TG_CHANGED=$(git diff --name-only "$APPLIED" "$REMOTE" -- backend/chat/telegram_mirror.py backend/chat/models.py backend/requirements.txt docker-compose.yml)
  log "Обновление $LOCAL -> $REMOTE"
  git merge --ff-only origin/main
elif [ "$FORCE" -eq 1 ]; then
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

# Probe each node directly. A load-balanced response can hide a stale worker.
probe() {
  local code
  code=$(curl --max-time 4 -sS -o /dev/null -w '%{http_code}' -H 'Host: hyax.ru' \
    "http://$1:8000/api/rooms/group/00000000-0000-4000-8000-000000000001/") || return 1
  [ "$code" = 401 ]
}
core_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}' sux_chat_api | head -1)
test -n "$core_ip"
for _ in $(seq 1 25); do
  if probe "$core_ip"; then break; fi
  sleep 1
done
probe "$core_ip" || { log "Core room API failed"; exit 1; }
echo "$REMOTE" > "$STATE.tmp"
mv "$STATE.tmp" "$STATE"

win() {
  ssh -i /home/diwatch-deploy/.ssh/wyx_api_win_ed25519 -o BatchMode=yes \
    -o ConnectTimeout=5 -o StrictHostKeyChecking=yes Administrator@10.10.0.2 "$@"
}
in_sync() {
  local rev
  rev=$(win 'type C:\wyx-api\applied.txt' | tr -d '\r') || return 1
  [ "$rev" = "$REMOTE" ] && probe 10.10.0.2
}
if ! in_sync; then
  log "Windows behind or unavailable, requesting sync to $REMOTE"
  win 'schtasks /Run /TN wyx-api-sync'
  for _ in $(seq 1 12); do
    sleep 3
    if in_sync; then log "Windows confirmed $REMOTE"; exit 0; fi
  done
  log "ERROR Windows did not confirm $REMOTE, retry on next run"
  exit 1
fi
if [ "$APPLIED" != "$REMOTE" ] || [ "$FORCE" -eq 1 ]; then
  log "Core and Windows confirmed $REMOTE"
fi
