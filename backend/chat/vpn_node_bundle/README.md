# Docker-узел Бупеня («Сеть WYX»)

Готовый контейнер с Xray (VLESS + Reality) и встроенным HTTPS-агентом управления (`/info`, `/sync`, `/stats`).

## Быстрый старт на новом сервере

1. Скопируйте архив `bypen-node-bundle.tar.gz` на сервер:
   ```bash
   scp bypen-node-bundle.tar.gz root@<IP_СЕРВЕРА>:/root/
   ```
2. Распакуйте и запустите установку (Docker поставится автоматически, если его ещё нет):
   ```bash
   mkdir -p /opt/bypen-node && tar -xzf /root/bypen-node-bundle.tar.gz -C /opt/bypen-node
   cd /opt/bypen-node && ./deploy.sh
   ```
3. Откройте в WYX **Мониторинг → Бупень → + Добавить узел**, введите только IP сервера и название страны — ключи и список пользователей подтянутся автоматически.

## Порты
- `8444/tcp` (или `XRAY_PORT` из `.env`) — трафик VLESS + Reality.
- `8445/tcp` (или `AGENT_PORT` из `.env`) — HTTPS-агент управления (рекомендуется ограничить доступ в UFW только до IP `diwatch`, указав `DIWATCH_IP` при генерации бандла).
