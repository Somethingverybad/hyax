#!/usr/bin/env bash
# Помощник пере-нотаризации и переупаковки macOS-сборки, когда Apple
# держит notarytool "In Progress" дольше 30 минут или --prepackaged кладёт
# папку mac-universal/ внутрь hyax-mac.zip.
#
# Использование:
#   ./scripts/mac-renotarize.sh [путь_к_sux-chat-app]
#   ./scripts/mac-renotarize.sh --repack-only [путь_к_sux-chat-app]
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

REPACK_ONLY=0
APP_DIR=""
while (( $# )); do
  case "$1" in
    --repack-only) REPACK_ONLY=1 ;;
    -h|--help)
      echo "Использование: $0 [--repack-only] [путь_к_sux-chat-app]"
      echo "  По умолчанию суффикс пути: /tmp/hyax-desktop-release/sux-chat-app"
      exit 0
      ;;
    *) APP_DIR="$1" ;;
  esac
  shift
done

APP_DIR="${APP_DIR:-/tmp/hyax-desktop-release/sux-chat-app}"
cd "$APP_DIR"

WYX_APP="$APP_DIR/release/mac-universal/WYX.app"
if [ ! -d "$WYX_APP" ]; then
  echo "✗ Не найден подписанный $WYX_APP" >&2
  exit 1
fi

KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-hyax}"

repack_mac_zip() {
  echo "==> Перепаковка hyax-mac.zip (WYX.app/ в корень) и пересчёт blockmap/sha512"
  rm -f "$APP_DIR/release/hyax-mac.zip" "$APP_DIR/release/hyax-mac.zip.blockmap"
  ditto -c -k --keepParent "$WYX_APP" "$APP_DIR/release/hyax-mac.zip"

  local first_entry
  first_entry="$(unzip -Z1 "$APP_DIR/release/hyax-mac.zip" | head -n1 || true)"
  if [[ "$first_entry" != WYX.app/* && "$first_entry" != "WYX.app/" ]]; then
    echo "✗ Неожиданный корень hyax-mac.zip: $first_entry" >&2
    exit 1
  fi

  local app_builder=""
  if [ -x "$APP_DIR/node_modules/app-builder-bin/mac/app-builder_arm64" ]; then
    app_builder="$APP_DIR/node_modules/app-builder-bin/mac/app-builder_arm64"
  elif [ -x "$APP_DIR/node_modules/app-builder-bin/mac/app-builder_amd64" ]; then
    app_builder="$APP_DIR/node_modules/app-builder-bin/mac/app-builder_amd64"
  else
    echo "✗ Не найден app-builder для расчёта blockmap" >&2
    exit 1
  fi

  "$app_builder" blockmap -i "$APP_DIR/release/hyax-mac.zip" -o "$APP_DIR/release/hyax-mac.zip.blockmap"

  python3 - "$APP_DIR/release/hyax-mac.zip" "$APP_DIR/release/latest-mac.yml" <<'PY'
import base64, hashlib, os, re, sys

zip_path, yml_path = sys.argv[1], sys.argv[2]
size = os.path.getsize(zip_path)
h = hashlib.sha512()
with open(zip_path, "rb") as f:
    for chunk in iter(lambda: f.read(1 << 20), b""):
        h.update(chunk)
sha512 = base64.b64encode(h.digest()).decode()

txt = open(yml_path, encoding="utf-8").read()
txt = re.sub(
    r'(- url: hyax-mac\.zip\n\s+sha512: )\S+(\n\s+size: )\d+',
    rf'\g<1>{sha512}\g<2>{size}',
    txt,
)
txt = re.sub(r'(\nsha512: )\S+', rf'\g<1>{sha512}', txt)
open(yml_path, "w", encoding="utf-8").write(txt)
print(txt.strip())
PY
}

if [ "$REPACK_ONLY" -eq 1 ]; then
  repack_mac_zip
  exit 0
fi

TMP_ZIP="/tmp/wyx-notarize-$$.zip"
trap 'rm -f "$TMP_ZIP"' EXIT

echo "==> Упаковка $WYX_APP в $TMP_ZIP для Apple notarytool"
rm -f "$TMP_ZIP"
ditto -c -k --keepParent "$WYX_APP" "$TMP_ZIP"

echo "==> Отправка в Apple notarytool (профиль: $KEYCHAIN_PROFILE)"
xcrun notarytool submit "$TMP_ZIP" --keychain-profile "$KEYCHAIN_PROFILE" --wait

echo "==> Пришивание тикета (stapler)"
xcrun stapler staple "$WYX_APP"

echo "==> Сборка .dmg и latest-mac.yml через --prepackaged"
npx electron-builder --mac --universal --prepackaged release/mac-universal -c.mac.notarize=false

repack_mac_zip
echo "✓ macOS сборка готова в $APP_DIR/release/"
