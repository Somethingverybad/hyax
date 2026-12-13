#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

XRAY_PORT="${XRAY_PORT:-8444}"
AGENT_PORT="${AGENT_PORT:-8445}"
REALITY_SNI="${REALITY_SNI:-dl.google.com}"
NODE_AGENT_TOKEN="${NODE_AGENT_TOKEN:-}"
DIWATCH_IP="${DIWATCH_IP:-}"

if [ -z "$NODE_AGENT_TOKEN" ]; then
  echo "Ошибка: в .env не задан NODE_AGENT_TOKEN" >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Устанавливаю Docker..."
  curl -fsSL https://get.docker.com | sh
fi

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${XRAY_PORT}/tcp" comment "Bypen Xray Reality" >/dev/null || true
  if [ -n "$DIWATCH_IP" ]; then
    ufw allow from "$DIWATCH_IP" to any port "$AGENT_PORT" proto tcp comment "Bypen Node Agent (diwatch)" >/dev/null || true
  else
    ufw allow "${AGENT_PORT}/tcp" comment "Bypen Node Agent" >/dev/null || true
    echo "Внимание: DIWATCH_IP не задан, порт агента ${AGENT_PORT}/tcp открыт для всех (защищён Bearer-токеном)."
  fi
fi

mkdir -p data
docker compose up -d --build

echo "Жду запуска агента на порту ${AGENT_PORT}..."
INFO=""
for _ in $(seq 1 20); do
  if INFO=$(curl -skf --max-time 3 -H "Authorization: Bearer ${NODE_AGENT_TOKEN}" "https://127.0.0.1:${AGENT_PORT}/info" 2>/dev/null); then
    break
  fi
  sleep 1
done

if [ -z "$INFO" ]; then
  echo "Агент не ответил вовремя. Проверьте: docker compose logs -n 50" >&2
  exit 1
fi

PUB_IP=$(curl -s --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')
echo ""
echo "Узел Бупеня запущен!"
echo "  IP сервера:  ${PUB_IP}"
echo "  Порт Xray:   ${XRAY_PORT} (SNI ${REALITY_SNI})"
echo "  Порт агента: ${AGENT_PORT}"
echo "  /info:       ${INFO}"
echo ""
echo "Теперь в админке WYX (Мониторинг → Бупень → + Добавить узел) укажите IP ${PUB_IP} и название страны."
