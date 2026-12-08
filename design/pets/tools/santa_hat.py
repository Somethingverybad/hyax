"""Новогодний колпак (event headwear, Figma 835:58) для всех питомцев WYX.

    python3 design/pets/tools/santa_hat.py          # добавить acc:santa_hat во все паки
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F401,F403

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
PETS_DIR = os.path.join(ROOT, "sux-chat-app/public/pets")

# Цвета вне палитры питомцев, чтобы окрасы (recolor) не перекрашивали колпак
CAP_RED = rgb("#D63333")
FUR_WHITE = rgb("#FDFDFD")
HAT_INK = rgb("#1A1A1A")

# Координаты в нормализованной системе (ширина поля ~100, низ поля y=0, центр x=0)
CAP_PTS = [
    (-36, -12), (-28, -32), (-12, -46), (10, -49), (26, -40),
    (38, -22), (44, -12), (28, -14), (22, -24), (18, -12),
    (0, -10), (-20, -10),
]
FOLD_1 = [(4, -30), (14, -24), (21, -14)]
FOLD_2 = [(18, -30), (21, -22), (22, -14)]
BRIM_PTS = [
    (-40, -10), (-32, -14), (-22, -11), (-12, -14), (-2, -11),
    (8, -14), (18, -11), (28, -13), (38, -9), (41, -3),
    (36, 2), (26, 0), (16, 3), (6, 0), (-4, 3),
    (-14, 0), (-24, 3), (-34, 0), (-42, -3),
]
POM_PTS = [
    (38, -14), (44, -19), (51, -17), (54, -10), (52, -3),
    (45, 0), (38, -3), (36, -9),
]


def _scale(pts, cx, cy, k):
    return [(round(cx + x * k, 1), round(cy + y * k, 1)) for x, y in pts]


def santa_hat_group(cx, cy, width=56, tilt=None, sw=3.2):
    """Возвращает группу Lottie с именем `acc:santa_hat`, сидящую на (cx, cy)."""
    k = width / 84.0
    return stack("acc:santa_hat", [
        gr("cap", [sh(smooth(_scale(CAP_PTS, cx, cy, k), tension=0.35))], fl=CAP_RED, stc=HAT_INK, sw=sw),
        gr("fold1", [sh(smooth(_scale(FOLD_1, cx, cy, k), closed=False, tension=0.4))], stc=HAT_INK, sw=round(sw * 0.85, 1)),
        gr("fold2", [sh(smooth(_scale(FOLD_2, cx, cy, k), closed=False, tension=0.4))], stc=HAT_INK, sw=round(sw * 0.85, 1)),
        gr("pom", [sh(smooth(_scale(POM_PTS, cx, cy, k), tension=0.45))], fl=FUR_WHITE, stc=HAT_INK, sw=sw),
        gr("brim", [sh(smooth(_scale(BRIM_PTS, cx, cy, k), tension=0.42))], fl=FUR_WHITE, stc=HAT_INK, sw=sw),
    ], t=pivot(round(cx, 1), round(cy, 1), r=tilt))


SANTA_META = {
    "name": {"ru": "Новогодний колпак", "en": "Santa hat", "ko": "산타 모자"},
    "slot": "head",
    "sex": ["m", "f"],
    "default": False,
}

# Позиция колпака (cx, cy, width) на голове каждого питомца
PET_HEAD_POS = {
    "cat":    (100, 62, 56),
    "kitty":  (100, 62, 56),
    "dog":    (100, 62, 56),
    "frog":   (100, 64, 54),
    "rabbit": (100, 64, 52),
    "bunny":  (100, 64, 52),
    "misa":   (100, 42, 62),
    "popoi":  (100, 50, 58),
}


def _strip_santa(shapes):
    return [s for s in shapes if s.get("nm") != "acc:santa_hat"]


def _inject_into_pose(data, cx, cy, width):
    shapes = data["layers"][0]["shapes"]
    shapes[:] = _strip_santa(shapes)
    hat = santa_hat_group(cx, cy, width=width)
    for item in shapes:
        if item.get("nm") == "head" and "it" in item:
            item["it"] = _strip_santa(item["it"])
            item["it"].insert(0, hat)
            return
    shapes.insert(0, hat)


def apply_all():
    for species, (cx, cy, width) in PET_HEAD_POS.items():
        pdir = os.path.join(PETS_DIR, species)
        mpath = os.path.join(pdir, "manifest.json")
        if not os.path.exists(mpath):
            continue
        with open(mpath, "r", encoding="utf-8") as f:
            man = json.load(f)
        man.setdefault("accessories", {})["santa_hat"] = SANTA_META
        man["rev"] = int(man.get("rev", 1)) + 1
        with open(mpath, "w", encoding="utf-8") as f:
            json.dump(man, f, ensure_ascii=False, indent=2)

        seen = set()
        for p in man.get("poses", {}).values():
            files = [p["file"]] + list((p.get("files") or {}).values())
            for fn in files:
                if fn in seen:
                    continue
                seen.add(fn)
                fpath = os.path.join(pdir, fn)
                with open(fpath, "r", encoding="utf-8") as f:
                    pdata = json.load(f)
                _inject_into_pose(pdata, cx, cy, width)
                with open(fpath, "w", encoding="utf-8") as f:
                    json.dump(pdata, f, ensure_ascii=False, separators=(",", ":"))
        print(f"✓ {species}: {len(seen)} poses updated (rev={man['rev']})")


if __name__ == "__main__":
    apply_all()
