#!/bin/sh
set -eu

RES_DIR="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}"
PLIST_PATH="${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"

mkdir -p "${RES_DIR}"
for f in "${SRCROOT}"/App/DarkGlass*.png "${SRCROOT}"/App/NewYear*.png; do
  if [ -f "$f" ]; then
    cp -f "$f" "${RES_DIR}/"
  fi
done

/usr/bin/python3 - "${PLIST_PATH}" <<'PY'
import sys, plistlib

path = sys.argv[1]
with open(path, "rb") as fp:
    raw = fp.read()
is_binary = raw.startswith(b"bplist")
data = plistlib.loads(raw)

for root_key, is_ipad in (("CFBundleIcons", False), ("CFBundleIcons~ipad", True)):
    icons = data.setdefault(root_key, {})
    alt = icons.setdefault("CFBundleAlternateIcons", {})
    for name in ("DarkGlass", "NewYear"):
        files = [f"{name}60x60", f"{name}76x76", f"{name}83.5x83.5"] if is_ipad else [f"{name}60x60"]
        entry = alt.get(name) if isinstance(alt.get(name), dict) else {}
        entry["CFBundleIconFiles"] = files
        entry["CFBundleIconName"] = name
        entry["UIPrerenderedIcon"] = False
        alt[name] = entry

fmt = plistlib.FMT_BINARY if is_binary else plistlib.FMT_XML
with open(path, "wb") as fp:
    plistlib.dump(data, fp, fmt=fmt)
PY
