#!/bin/zsh
# Секреты ретранслятора перевода (запускать с мака, один раз или при смене ключа).
# Использование:
#   RELAY_HOST=1.2.3.4 ./scripts/relay-secrets.sh
# или:
#   ./scripts/relay-secrets.sh 1.2.3.4
# (либо задайте полный OPENROUTER_RELAY_URL=https://1.2.3.4:8743/api/v1)
set -e

RELAY_HOST="${1:-${RELAY_HOST:-}}"
RELAY_URL="${OPENROUTER_RELAY_URL:-}"
if [ -z "$RELAY_URL" ]; then
  if [ -z "$RELAY_HOST" ]; then
    echo "Укажите IP/домен ретранслятора: RELAY_HOST=<ip> $0 (или OPENROUTER_RELAY_URL=...)" >&2
    exit 1
  fi
  RELAY_URL="https://${RELAY_HOST}:8743/api/v1"
fi

TOKEN=$(openssl rand -hex 32)
ENV=/home/home-restored/home/hyax/.env

ssh diwatch "grep '^OPEN_ROUTER_API_KEY=' $ENV | head -1 | cut -d= -f2- | tr -d '\r\n'" \
  | ssh -i ~/.ssh/id_ed25519 root@crystal "umask 077; k=\$(cat); test -n \"\$k\" || { echo 'ключ OpenRouter не найден в .env WYX'; exit 1; }; printf 'RELAY_TOKEN=%s\nOPENROUTER_KEY=%s\n' $TOKEN \"\$k\" > /opt/wyx-relay/.env; /opt/wyx-relay/run.sh"

ssh diwatch "cp $ENV $ENV.bak-relay && chmod 600 $ENV.bak-relay && sed -i '/^OPEN_ROUTER_API_KEY=/d;/^OPENROUTER_BASE_URL=/d;/^OPENROUTER_RELAY_/d' $ENV && printf 'OPENROUTER_BASE_URL=%s\nOPENROUTER_RELAY_TOKEN=%s\nOPENROUTER_RELAY_CA=/app/certs/wyx-relay.pem\n' '$RELAY_URL' $TOKEN >> $ENV && chmod 600 $ENV && echo 'WYX: настройки ретранслятора записаны'"
