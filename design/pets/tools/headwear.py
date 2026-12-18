"""Шаблон и движок крепления головных уборов (headwear) ко всем питомцам WYX.

Единая система координат шаблона («точка короны»):
  - Начало координат (0, 0) — центр макушки (нижняя кромка головного убора).
  - Ось -Y — вверх от макушки, +Y — чуть ниже на лоб/волосы (нахлёст отворота).
  - Номинальная ширина шаблона HEADWEAR_REF_WIDTH = 84.0 (единиц Lottie),
    стандартная толщина контура HEADWEAR_REF_SW = 3.2.

Для добавления нового головного убора достаточно описать функцию сборки
в координатах шаблона around (0, 0) и вызвать:
    attach_headwear("my_hat", META, build_my_hat)

Скрипт сам для каждой позы каждого вида:
  1. Найдёт анимированную группу головы / тела (игнорируя частицы).
  2. Вычислит точную локальную точку (px, py), масштаб (sx, sy) и наклон (r)
     либо по эталонному якорю рига (acc:crown), либо по контуру черепа/головы.
  3. Вложит группу `acc:<id>` внутрь этой анимированной группы поверх головы,
     чтобы шапка всегда двигалась, наклонялась и дышала вместе с головой.
"""
import copy
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import st, tr  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
PETS_DIR = os.path.join(ROOT, "sux-chat-app/public/pets")

HEADWEAR_REF_WIDTH = 84.0
HEADWEAR_REF_SW = 3.2

# Группы частиц / эффектов, внутрь которых не нужно заглядывать при поиске головы
_PARTICLE_PREFIXES = (
    "note", "star", "crumb", "dust", "puff", "tear", "spark", "heart",
    "thump", "sweat", "thermo", "z", "speed", "sp",
)

# Настройки посадки головного убора под пропорции каждого вида:
#   width — целевая ширина убора в локальных координатах якоря;
#   dy    — смещение (0, 0) чуть вниз, чтобы отворот обнимал макушку без зазора;
#   tilt  — базовый наклон (для поз без acc:crown; на sulk инвертируется);
#   sw    — толщина контура в локальных координатах (у frog родитель сжат до 0.34).
SPECIES_ANCHOR_TUNING = {
    "cat":    {"width": 54.0, "dy": 7.0,  "tilt": -3.0, "sw": 3.2},
    "kitty":  {"width": 54.0, "dy": 3.0,  "tilt": -3.0, "sw": 3.2},
    "dog":    {"width": 56.0, "dy": 3.0,  "tilt": -3.0, "sw": 3.2},
    "frog":   {"width": 156.0, "dy": 8.0, "tilt": -4.0, "sw": 8.8},
    "rabbit": {"width": 50.0, "dy": 7.0,  "tilt": -4.0, "sw": 3.2},
    "bunny":  {"width": 52.0, "dy": 3.0,  "tilt": -3.0, "sw": 3.2},
    "misa":   {"width": 58.0, "dy": 10.0, "tilt": 3.0,  "sw": 3.2},
    "popoi":  {"width": 56.0, "dy": 7.0,  "tilt": -3.0, "sw": 3.2},
    "tree":   {"width": 52.0, "dy": 8.0,  "tilt": -3.0, "sw": 3.2},
    "bloodsucker": {"width": 80.0, "dy": 9.0, "tilt": -7.0, "sw": 3.2},
    "strawberry":  {"width": 88.0, "dy": 6.0, "tilt": -6.0, "sw": 3.2},
}


def scale_pts(pts, width=56.0, cx=0.0, cy=0.0):
    """Масштабирует нормализованные точки шаблона (ширина 84) к target width."""
    k = width / HEADWEAR_REF_WIDTH
    return [(round(cx + x * k, 1), round(cy + y * k, 1)) for x, y in pts]


def headwear_transform(px, py, sx=100.0, sy=100.0, r=0.0):
    """Трансформ группы `acc:<id>` с пивотом на макушке (0, 0) -> (px, py)."""
    return tr(
        p=[round(px, 1), round(py, 1)],
        a=[0, 0],
        s=[round(sx, 1), round(sy, 1)],
        r=round(r, 1),
    )


def strip_accessory(items, acc_name):
    """Рекурсивно удаляет все группы с именем acc_name из дерева шейпов."""
    kept = []
    for item in items:
        if isinstance(item, dict) and item.get("ty") == "gr":
            if item.get("nm") == acc_name:
                continue
            if "it" in item:
                item["it"] = strip_accessory(item["it"], acc_name)
        kept.append(item)
    return kept


def _bbox_of(node, exclude_prefixes=("acc:",), exclude_names=()):
    xs, ys = [], []

    def walk(it):
        nm = it.get("nm", "") if isinstance(it, dict) else ""
        if nm in exclude_names or any(nm.startswith(p) for p in exclude_prefixes):
            return
        ty = it.get("ty") if isinstance(it, dict) else None
        if ty == "sh":
            v = it["ks"]["k"]
            pts = v["v"] if isinstance(v, dict) else v[0]["s"][0]["v"]
            for x, y in pts:
                xs.append(x)
                ys.append(y)
        elif ty == "el":
            p = it["p"]["k"]
            s = it["s"]["k"]
            xs.extend([p[0] - s[0] / 2, p[0] + s[0] / 2])
            ys.extend([p[1] - s[1] / 2, p[1] + s[1] / 2])
        elif ty == "gr":
            for child in it.get("it", []):
                walk(child)

    walk(node)
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def _find_crown_anchor(items):
    """Ищет пару (parent_group, crown_group) для ригов с acc:crown."""
    for item in items:
        if not isinstance(item, dict) or item.get("ty") != "gr":
            continue
        for child in item.get("it", []):
            if isinstance(child, dict) and child.get("ty") == "gr" and child.get("nm") == "acc:crown":
                return item, child
        found = _find_crown_anchor(item.get("it", []))
        if found:
            return found
    return None


def _is_particle(name):
    if not name:
        return False
    return any(name.startswith(p) and (len(name) == len(p) or name[len(p):].isdigit() or name[len(p):].startswith("-"))
               for p in _PARTICLE_PREFIXES)


def _find_character_group(items, target_name):
    """Рекурсивно ищет группу target_name вне групп частиц (например, note2/head)."""
    for item in items:
        if not isinstance(item, dict) or item.get("ty") != "gr":
            continue
        nm = item.get("nm", "")
        if _is_particle(nm):
            continue
        if nm == target_name:
            return item
        found = _find_character_group(item.get("it", []), target_name)
        if found:
            return found
    return None


def _static_prop(prop, default):
    if not isinstance(prop, dict):
        return default
    if prop.get("a") == 0:
        return prop.get("k", default)
    keys = prop.get("k") or []
    if keys and isinstance(keys[0], dict):
        return keys[0].get("s", default)
    return default


def resolve_head_anchor(shapes, species, pose_name):
    """Возвращает (target_group, px, py, sx, sy, r, width, sw) для данной позы."""
    tune = SPECIES_ANCHOR_TUNING[species]
    width = tune["width"]
    sw = tune["sw"]
    dy = tune["dy"]

    # 1. Риги с эталонным acc:crown (kitty, dog, bunny, frog):
    #    берём точного родителя, координаты, масштаб и угол прямо из acc:crown.
    crown_match = _find_crown_anchor(shapes)
    if crown_match:
        parent_group, crown = crown_match
        tr_node = next((c for c in reversed(crown.get("it", [])) if c.get("ty") == "tr"), {})
        p = _static_prop(tr_node.get("p"), [100.0, 62.0])
        s = _static_prop(tr_node.get("s"), [100.0, 100.0])
        r = _static_prop(tr_node.get("r"), tune["tilt"])
        if isinstance(r, list):
            r = r[0]
        sx, sy = float(s[0]), float(s[1])
        px = float(p[0])
        py = float(p[1]) + dy * (sy / 100.0)
        return parent_group, px, py, sx, sy, float(r), width, sw

    # 2. Персонажи с анимированной группой "head" (cat, rabbit, misa):
    head = _find_character_group(shapes, "head")
    if head is not None:
        if species == "misa":
            crown_box = None
            for child in head.get("it", []):
                if isinstance(child, dict) and child.get("nm") in ("cap-cover", "head"):
                    crown_box = _bbox_of(child)
                    if crown_box and child.get("nm") == "cap-cover":
                        break
        else:
            skull = next((c for c in head.get("it", []) if isinstance(c, dict) and c.get("nm") == "head"), None)
            crown_box = _bbox_of(skull or head, exclude_names=("ear-l", "ear-r", "ears", "face"))
        cx = (crown_box[0] + crown_box[2]) / 2.0 if crown_box else 100.0
        y_top = crown_box[1] if crown_box else 54.0
        tilt = tune["tilt"]
        if "sulk" in pose_name:
            tilt = -tilt
        return head, cx, y_top + dy, 100.0, 100.0, tilt, width, sw

    # 3. Цельнотельные риги без отдельной головы (popoi):
    body = _find_character_group(shapes, species) or _find_character_group(shapes, "pet")
    if body is not None:
        fur_nodes = [c for c in body.get("it", [])
                     if isinstance(c, dict) and c.get("ty") == "gr" and c.get("nm") in ("fur", "fur-outline")]
        boxes = [b for b in (_bbox_of(n) for n in fur_nodes) if b]
        if boxes:
            x0 = min(b[0] for b in boxes)
            y0 = min(b[1] for b in boxes)
            x1 = max(b[2] for b in boxes)
            cx = (x0 + x1) / 2.0
            y_top = y0
        else:
            cx, y_top = 100.0, 57.0
        return body, cx, y_top + dy, 100.0, 100.0, tune["tilt"], width, sw

    return None


def inject_into_pose(data, species, pose_name, acc_id, builder_fn):
    """Удаляет старый acc:<id>, вычисляет якорь и крепит новую шапку внутрь головы."""
    acc_name = f"acc:{acc_id}"
    shapes = data["layers"][0]["shapes"]
    shapes[:] = strip_accessory(shapes, acc_name)

    resolved = resolve_head_anchor(shapes, species, pose_name)
    if resolved is None:
        raise RuntimeError(f"Head anchor not found for {species}/{pose_name}")

    parent_group, px, py, sx, sy, tilt, width, sw = resolved
    hat = builder_fn(width=width, sw=sw, transform=headwear_transform(px, py, sx=sx, sy=sy, r=tilt))
    parent_group["it"].insert(0, copy.deepcopy(hat))


def attach_headwear(acc_id, meta, builder_fn, species_list=None):
    """Применяет головной убор ко всем указанным питомцам и обновляет manifest.json."""
    targets = species_list or list(SPECIES_ANCHOR_TUNING.keys())
    for species in targets:
        pdir = os.path.join(PETS_DIR, species)
        mpath = os.path.join(pdir, "manifest.json")
        if not os.path.exists(mpath):
            continue
        with open(mpath, "r", encoding="utf-8") as f:
            man = json.load(f)
        man.setdefault("accessories", {})[acc_id] = meta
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
                inject_into_pose(pdata, species, os.path.splitext(fn)[0], acc_id, builder_fn)
                with open(fpath, "w", encoding="utf-8") as f:
                    json.dump(pdata, f, ensure_ascii=False, separators=(",", ":"))
        print(f"✓ {species}: {len(seen)} poses updated (rev={man['rev']})")
