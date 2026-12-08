#!/usr/bin/env bash
# Полная сборка и выкладка десктопных версий WYX (macOS universal + Windows x64/arm64 + Linux x64)
# и сопутствующего prod OTA из чистого worktree /tmp/hyax-desktop-release.
#
# Использование:
#   ./scripts/desktop-release.sh <version> [--skip-bump] [--no-ota] [--no-deploy] [--no-notarize] [--only mac|win|linux|deploy]
#
# Примеры:
#   ./scripts/desktop-release.sh 1.1.46
#   ./scripts/desktop-release.sh 1.1.46 --skip-bump --only deploy
#   ./scripts/desktop-release.sh 1.1.46 --only mac --no-deploy
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

usage() {
  cat <<'EOF'
Использование:
  desktop-release.sh <version> [--skip-bump] [--no-ota] [--no-deploy] [--no-notarize] [--only mac|win|linux|deploy]

Параметры:
  <version>       Версия десктопа (например: 1.1.46). Обязательна.
  --skip-bump     Не менять package.json/appVersion.ts и не делать коммит/пуш.
  --no-ota        Пропустить публикацию prod OTA (scripts/ota-publish.py).
  --no-deploy     Только собрать артефакты в /tmp/hyax-dist, не заливать в S3.
  --no-notarize   Собрать macOS без нотаризации Apple (-c.mac.notarize=false).
  --only TARGET   Выполнить только одну цель: mac | win | linux | deploy.
EOF
}

if (( $# < 1 )); then
  usage
  exit 1
fi

VER=""
SKIP_BUMP=0
NO_OTA=0
NO_DEPLOY=0
NO_NOTARIZE=0
ONLY="all"

while (( $# )); do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --skip-bump) SKIP_BUMP=1 ;;
    --no-ota) NO_OTA=1 ;;
    --no-deploy) NO_DEPLOY=1 ;;
    --no-notarize) NO_NOTARIZE=1 ;;
    --only)
      shift
      (( $# )) || { echo "✗ После --only нужно указать mac|win|linux|deploy" >&2; exit 1; }
      ONLY="$1"
      case "$ONLY" in
        mac|win|linux|deploy) ;;
        *) echo "✗ Неизвестная цель --only: $ONLY (допустимо: mac|win|linux|deploy)" >&2; exit 1 ;;
      esac
      ;;
    -*)
      echo "✗ Неизвестный флаг: $1" >&2
      usage
      exit 1
      ;;
    *)
      if [ -n "$VER" ]; then
        echo "✗ Лишний аргумент: $1" >&2
        usage
        exit 1
      fi
      VER="$1"
      ;;
  esac
  shift
done

if [ -z "$VER" ]; then
  echo "✗ Не указана версия (например, 1.1.46)" >&2
  usage
  exit 1
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="/tmp/hyax-desktop-release"
APP_DIR="$WORK/sux-chat-app"
DIST_DIR="/tmp/hyax-dist"
PY_BIN="$HOME/.hyax-venv/bin/python"
DEPLOY_SH="$HOME/hyax-deploy-s3.sh"
KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-hyax}"

echo "==> Обновление origin/main в $REPO_DIR"
git -C "$REPO_DIR" fetch origin main

if [ ! -e "$WORK/.git" ]; then
  echo "==> Создаю чистый worktree $WORK на origin/main"
  rm -rf "$WORK"
  git -C "$REPO_DIR" worktree add --detach "$WORK" origin/main
elif [ "$ONLY" = "all" ] && [ "$SKIP_BUMP" -eq 0 ]; then
  echo "==> Сбрасываю $WORK на origin/main (сохраняя sux-chat-app/node_modules)"
  git -C "$WORK" reset --hard origin/main
  git -C "$WORK" clean -fdx -e sux-chat-app/node_modules -e sux-chat-app/release
else
  echo "==> Использую существующий worktree $WORK ($(git -C "$WORK" rev-parse --short HEAD))"
fi

if { [ ! -x "$APP_DIR/node_modules/.bin/tsc" ] || [ ! -x "$APP_DIR/node_modules/.bin/electron-builder" ]; } && [ "$ONLY" != "linux" ] && [ "$ONLY" != "deploy" ]; then
  echo "==> Установка зависимостей (npm ci) в $APP_DIR"
  (cd "$APP_DIR" && npm ci --no-audit --no-fund)
fi

if [ "$SKIP_BUMP" -eq 0 ] && [ "$ONLY" != "deploy" ]; then
  echo "==> Поднимаю версию до $VER (без изменения nginx/apk-page/version.json)"
  python3 - "$APP_DIR/package.json" "$APP_DIR/src/lib/appVersion.ts" "$VER" <<'PY'
import json, re, sys

pkg_path, app_ver_path, ver = sys.argv[1], sys.argv[2], sys.argv[3]

with open(pkg_path, encoding="utf-8") as f:
    pkg = json.load(f)
pkg["version"] = ver
with open(pkg_path, "w", encoding="utf-8") as f:
    json.dump(pkg, f, ensure_ascii=False, indent=2)
    f.write("\n")

with open(app_ver_path, encoding="utf-8") as f:
    ts = f.read()
ts_new, n = re.subn(
    r'^(export const APP_VERSION = )"[^"]+";',
    rf'\g<1>"{ver}";',
    ts,
    count=1,
    flags=re.MULTILINE,
)
if n != 1:
    raise SystemExit(f"Не удалось обновить APP_VERSION в {app_ver_path}")
with open(app_ver_path, "w", encoding="utf-8") as f:
    f.write(ts_new)
PY

  echo "==> Проверка типов (tsc) и сборка бандла (vite build)"
  (cd "$APP_DIR" && ./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && npm run build)

  git -C "$WORK" add sux-chat-app/package.json sux-chat-app/src/lib/appVersion.ts
  if ! git -C "$WORK" diff --cached --quiet; then
    NEXT_BUILD=$(( $(git -C "$WORK" rev-list --count HEAD) + 1 ))
    git -C "$WORK" commit -m "release $VER (компьютеры, сборка $NEXT_BUILD)"
    echo "==> Отправка коммита в origin/main"
    git -C "$WORK" push origin HEAD:main
  else
    echo "==> Версия $VER уже закоммичена"
  fi
fi

BUILD="$(git -C "$WORK" rev-list --count HEAD)"
COMMIT="$(git -C "$WORK" rev-parse --short HEAD)"
echo "==> Релиз: version=$VER, build=$BUILD, commit=$COMMIT"

if [ "$NO_OTA" -eq 0 ] && [ "$ONLY" = "all" ]; then
  echo "==> Публикация prod OTA ($VER-$BUILD)"
  "$PY_BIN" "$WORK/scripts/ota-publish.py"
fi

LINUX_PID=""
LINUX_LOG="/tmp/hyax-linux-build-$$.log"
cleanup_linux_remote() {
  ssh -o ConnectTimeout=15 diwatch 'docker run --rm -v /tmp:/hosttmp node:22 rm -rf /hosttmp/hyax-linux-build' >/dev/null 2>&1 || true
}

start_linux_remote() {
  echo "==> Запуск удалённой сборки Linux x64 (AppImage + deb + tar.gz) на diwatch (лог: $LINUX_LOG)"
  ssh -o ConnectTimeout=15 diwatch 'set -e
    cd /home/home-restored/home/hyax
    git fetch origin main
    rm -rf /tmp/hyax-linux-build 2>/dev/null || docker run --rm -v /tmp:/hosttmp node:22 rm -rf /hosttmp/hyax-linux-build
    mkdir -p /tmp/hyax-linux-build
    git archive origin/main | tar -x -C /tmp/hyax-linux-build
    docker run --rm -v /tmp/hyax-linux-build/sux-chat-app:/app -w /app node:22 bash -lc "
      apt-get update -qq && apt-get install -y -qq binutils >/dev/null
      npm ci --no-audit --no-fund
      npm run build
      npx electron-builder --linux --x64
    "
    ls -lh /tmp/hyax-linux-build/sux-chat-app/release/
  ' >"$LINUX_LOG" 2>&1
}

if [ "$ONLY" = "all" ]; then
  start_linux_remote &
  LINUX_PID=$!
elif [ "$ONLY" = "linux" ]; then
  start_linux_remote
  cat "$LINUX_LOG"
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "mac" ]; then
  echo "==> Сборка macOS (universal)"
  rm -rf "$APP_DIR/release/hyax-mac"* "$APP_DIR/release/latest-mac.yml" "$APP_DIR/release/mac-universal"*
  if [ "$ONLY" = "mac" ] && [ ! -d "$APP_DIR/dist" ]; then
    (cd "$APP_DIR" && npm run build)
  fi
  MAC_ARGS=(--mac --universal)
  if [ "$NO_NOTARIZE" -eq 1 ]; then
    MAC_ARGS+=(-c.mac.notarize=false)
  fi
  (cd "$APP_DIR" && APPLE_KEYCHAIN_PROFILE="$KEYCHAIN_PROFILE" npx electron-builder "${MAC_ARGS[@]}")

  FIRST_ZIP_ENTRY="$(unzip -Z1 "$APP_DIR/release/hyax-mac.zip" | head -n1 || true)"
  if [[ "$FIRST_ZIP_ENTRY" != WYX.app/* && "$FIRST_ZIP_ENTRY" != "WYX.app/" ]]; then
    "$WORK/scripts/mac-renotarize.sh" --repack-only "$APP_DIR"
  fi
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "win" ]; then
  echo "==> Сборка Windows (x64 + arm64)"
  rm -rf "$APP_DIR/release/hyax-windows"* "$APP_DIR/release/latest.yml" "$APP_DIR/release/win-"* "$APP_DIR/release/__uninstaller"* "$APP_DIR/release/"*.nsis.7z
  if [ "$ONLY" = "win" ] && [ ! -d "$APP_DIR/dist" ]; then
    (cd "$APP_DIR" && npm run build)
  fi
  (cd "$APP_DIR" && npx electron-builder --win --x64 --arm64)
fi

if [ -n "$LINUX_PID" ]; then
  echo "==> Ожидание завершения сборки Linux на diwatch (PID $LINUX_PID)..."
  if ! wait "$LINUX_PID"; then
    echo "✗ Удалённая сборка Linux завершилась с ошибкой. Хвост лога ($LINUX_LOG):" >&2
    tail -n 60 "$LINUX_LOG" >&2 || true
    exit 1
  fi
  echo "✓ Удалённая сборка Linux завершена (лог: $LINUX_LOG)"
fi

echo "==> Подготовка артефактов в $DIST_DIR"
if [ "$ONLY" != "deploy" ]; then
  rm -rf "$DIST_DIR"
  mkdir -p "$DIST_DIR"
fi

STAGE_FILES=()
if [ "$ONLY" = "all" ] || [ "$ONLY" = "mac" ]; then
  cp "$APP_DIR/release/hyax-mac.dmg" \
     "$APP_DIR/release/hyax-mac.dmg.blockmap" \
     "$APP_DIR/release/hyax-mac.zip" \
     "$APP_DIR/release/hyax-mac.zip.blockmap" \
     "$APP_DIR/release/latest-mac.yml" \
     "$DIST_DIR/"
  STAGE_FILES+=(hyax-mac.dmg hyax-mac.dmg.blockmap hyax-mac.zip hyax-mac.zip.blockmap latest-mac.yml)
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "win" ]; then
  cp "$APP_DIR/release/hyax-windows.exe" \
     "$APP_DIR/release/hyax-windows.exe.blockmap" \
     "$APP_DIR/release/latest.yml" \
     "$DIST_DIR/"
  STAGE_FILES+=(hyax-windows.exe hyax-windows.exe.blockmap latest.yml)
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "linux" ]; then
  scp -q \
    diwatch:/tmp/hyax-linux-build/sux-chat-app/release/hyax-linux.AppImage \
    diwatch:/tmp/hyax-linux-build/sux-chat-app/release/hyax-linux.deb \
    diwatch:/tmp/hyax-linux-build/sux-chat-app/release/hyax-linux.tar.gz \
    diwatch:/tmp/hyax-linux-build/sux-chat-app/release/latest-linux.yml \
    "$DIST_DIR/"
  cleanup_linux_remote
  STAGE_FILES+=(hyax-linux.AppImage hyax-linux.deb hyax-linux.tar.gz latest-linux.yml)
fi

if [ "$ONLY" = "deploy" ]; then
  STAGE_FILES=(hyax-mac.dmg hyax-mac.dmg.blockmap hyax-mac.zip hyax-mac.zip.blockmap latest-mac.yml hyax-windows.exe hyax-windows.exe.blockmap latest.yml hyax-linux.AppImage hyax-linux.deb hyax-linux.tar.gz latest-linux.yml)
fi

ls -lh "$DIST_DIR"

if [ "$NO_DEPLOY" -eq 1 ]; then
  echo "✓ Сборка завершена (--no-deploy), файлы в $DIST_DIR"
  exit 0
fi

echo "==> Загрузка в S3 через $DEPLOY_SH (HYAX_TAG=${VER}-${BUILD})"
HYAX_TAG="${VER}-${BUILD}" "$DEPLOY_SH" "${STAGE_FILES[@]}"

echo "==> Проверка живых фидов в S3"
for feed in installers/latest-mac.yml installers/latest.yml installers/latest-linux.yml ota/manifest.json; do
  echo "--- $feed ---"
  curl -fsS "https://storage.yandexcloud.net/hyax-public/$feed"
  echo
done

echo "✓ Десктоп-релиз $VER (сборка $BUILD, коммит $COMMIT) полностью выложен!"
