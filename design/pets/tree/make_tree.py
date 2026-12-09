"""Ёлка («Ёлочка») — ивентовый питомец WYX, перерисованный 1-в-1 по вектору из Figma.

    python3 design/pets/tree/make_tree.py [папка]  →  по умолчанию sux-chat-app/public/pets/tree/

Холст 200×240, опора [100, 200] — ствол стоит на верхнем крае пузыря.
Позы зациклены (первый кадр = последнему), 30 к/с. Формат — design/pets/README.md.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F401,F403
from tools.santa_hat import santa_hat_group  # noqa: E402
from tree.svg_data import (  # noqa: E402
    FACE_LINES_D, GARLAND_BULBS, GARLAND_WIRE_D, PINE_D, STAR_D, TRUNK_D,
)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OUT = os.path.join(ROOT, "sux-chat-app/public/pets/tree")
BASE = 200

# Слоты окраса — у каждой детали своя уникальная метка (recolor в src/lib/pets.ts).
PALETTE = {
    "ink": "#1A1A1A",      # контур
    "pine": "#2F5B53",     # хвоя (точный цвет из Figma)
    "trunk": "#9D5E3C",    # ствол (точный цвет из Figma)
    "eye_bg": "#FFFFFF",   # белок глаз
    "eye": "#1A1A1B",      # зрачки и закрытые глаза
    "mouth": "#1B1A1A",    # рот и брови
    "blush": "#F7A8B1",    # румянец
}
INK, PINE, TRUNK, EYE_BG, EYE, MOUTH, BLUSH = (
    rgb(PALETTE[k]) for k in ("ink", "pine", "trunk", "eye_bg", "eye", "mouth", "blush")
)
STAR_FILL = rgb("#F5E942")
HEART = rgb("#FF5A6E")
SPARK = rgb("#FFD54A")
SNOW_C = rgb("#E8F4FC")
THERM = rgb("#E53E3E")

# Масштаб и перенос из Figma 835:2 (346×441) в холст 200×240 с опорой [100, 200]
S = 0.36
SW_MAIN = round(11.547 * S, 1)  # 4.2
SW_THIN = 2.8


def tx(x, ox=0.0):
    return round(100 + (x + ox - 173.0) * S, 1)


def ty(y, oy=0.0):
    return round(BASE + (y + oy - 432.0) * S, 1)


def pt(x, y, ox=0.0, oy=0.0):
    return [tx(x, ox), ty(y, oy)]


def svg_to_lottie(d, ox=0.0, oy=0.0):
    """Конвертирует SVG path (M, L, C, Z) в список Lottie-путей {v, i, o, c}."""
    tokens = re.findall(r"[MLCZ]|-?\d*\.?\d+(?:e[+-]?\d+)?", d, re.I)
    paths = []
    idx = 0
    v, i_pts, o_pts = [], [], []
    closed = False

    def flush():
        nonlocal v, i_pts, o_pts, closed
        if not v:
            return
        if closed and len(v) > 1 and abs(v[-1][0] - v[0][0]) < 0.15 and abs(v[-1][1] - v[0][1]) < 0.15:
            i_pts[0] = i_pts[-1]
            v.pop()
            i_pts.pop()
            o_pts.pop()
        paths.append({
            "v": [[round(x, 1), round(y, 1)] for x, y in v],
            "i": [[round(x, 1), round(y, 1)] for x, y in i_pts],
            "o": [[round(x, 1), round(y, 1)] for x, y in o_pts],
            "c": closed,
        })
        v, i_pts, o_pts = [], [], []
        closed = False

    while idx < len(tokens):
        cmd = tokens[idx]
        idx += 1
        if cmd == "M":
            flush()
            x0, y0 = tx(float(tokens[idx]), ox), ty(float(tokens[idx + 1]), oy)
            v.append([x0, y0])
            i_pts.append([0.0, 0.0])
            o_pts.append([0.0, 0.0])
            idx += 2
        elif cmd == "L":
            while idx + 2 <= len(tokens) and all(t not in ("M", "L", "C", "Z") for t in tokens[idx:idx + 2]):
                x, y = tx(float(tokens[idx]), ox), ty(float(tokens[idx + 1]), oy)
                v.append([x, y])
                i_pts.append([0.0, 0.0])
                o_pts.append([0.0, 0.0])
                idx += 2
        elif cmd == "C":
            while idx + 6 <= len(tokens) and all(t not in ("M", "L", "C", "Z") for t in tokens[idx:idx + 6]):
                c1x, c1y = tx(float(tokens[idx]), ox), ty(float(tokens[idx + 1]), oy)
                c2x, c2y = tx(float(tokens[idx + 2]), ox), ty(float(tokens[idx + 3]), oy)
                x, y = tx(float(tokens[idx + 4]), ox), ty(float(tokens[idx + 5]), oy)
                px, py = v[-1]
                o_pts[-1] = [c1x - px, c1y - py]
                v.append([x, y])
                i_pts.append([c2x - x, c2y - y])
                o_pts.append([0.0, 0.0])
                idx += 6
        elif cmd == "Z":
            closed = True
            flush()
    flush()
    return paths


def svg_shapes(d, ox=0.0, oy=0.0):
    return [sh(p) for p in svg_to_lottie(d, ox=ox, oy=oy)]


# Офсеты гирлянды (836:118) и звезды (836:130) относительно базовой ёлки (835:2)
GARLAND_OX, GARLAND_OY = 18.4, 55.0
STAR_OX, STAR_OY = 93.0, -69.0

EYE_L_XY = pt(99, 209)
EYE_R_XY = pt(241, 200)
PUPIL_L_XY = pt(93, 222)
PUPIL_R_XY = pt(249, 187)
EYE_D = round(71.0 * S, 1)    # 25.6
PUPIL_D = round(26.0 * S, 1)  # 9.4


def star_group(tilt=None):
    px, py = pt(145, -18)
    return gr("acc:star", svg_shapes(STAR_D, ox=STAR_OX, oy=STAR_OY),
              fl=STAR_FILL, stc=INK, sw=SW_MAIN, t=pivot(px, py, r=tilt))


def garland_group():
    items = [gr("wire", svg_shapes(GARLAND_WIRE_D, ox=GARLAND_OX, oy=GARLAND_OY), fl=rgb("#489D8E"))]
    for i, (bd, col) in enumerate(GARLAND_BULBS):
        items.append(gr(f"b{i}", svg_shapes(bd, ox=GARLAND_OX, oy=GARLAND_OY), fl=rgb(col)))
    return stack("acc:garland", items)


def _pupil_tr(n, s, amp):
    if not amp:
        return None
    if s < 0:
        return tr(p=loop(n, (0, [0, 0]), (0.25, [-amp, round(amp * 0.7, 1)]), (0.5, [round(amp * 0.8, 1), round(-amp * 0.9, 1)]), (0.75, [round(-amp * 0.5, 1), round(-amp * 0.6, 1)]), (1, [0, 0])))
    return tr(p=loop(n, (0, [0, 0]), (0.25, [round(amp * 0.9, 1), round(-amp * 0.8, 1)]), (0.5, [round(-amp * 0.7, 1), round(amp * 0.9, 1)]), (0.75, [round(amp * 0.6, 1), round(amp * 0.5, 1)]), (1, [0, 0])))


def face(n, eye_kind="open", mouth_kind="smile", blink=None, blush=False, dx=0, dy=0, jiggle=0.0):
    out = []
    if blush:
        out.append(gr("blush", [
            el(EYE_L_XY[0] - 4 + dx, EYE_L_XY[1] + 16 + dy, 10, 6),
            el(EYE_R_XY[0] + 4 + dx, EYE_R_XY[1] + 16 + dy, 10, 6),
        ], fl=BLUSH))

    # Рот (или стандартные линии из Figma)
    if mouth_kind == "smile":
        out.append(gr("face-lines", svg_shapes(FACE_LINES_D), stc=MOUTH, sw=SW_MAIN, t=tr(p=[dx, dy])))
    else:
        mx, my = tx(167) + dx, ty(244) + dy
        if mouth_kind == "open":
            out.append(gr("mouth", [el(mx, my, 10, 9)], fl=MOUTH))
        elif mouth_kind == "sad":
            out.append(gr("mouth", [sh(smooth([(mx - 9, my + 4), (mx, my - 3), (mx + 9, my + 4)], closed=False, tension=0.5))], stc=MOUTH, sw=SW_MAIN))
        elif mouth_kind == "wave":
            out.append(gr("mouth", [sh(smooth([(mx - 9, my), (mx - 3, my - 2.5), (mx + 3, my + 2.5), (mx + 9, my)], closed=False, tension=0.45))], stc=MOUTH, sw=SW_THIN))
        elif mouth_kind == "o":
            out.append(gr("mouth", [el(mx, my, 7, 7)], stc=MOUTH, sw=SW_THIN))

    # Глаза
    eyes_data = [
        (EYE_L_XY[0] + dx, EYE_L_XY[1] + dy, PUPIL_L_XY[0] + dx, PUPIL_L_XY[1] + dy, -1),
        (EYE_R_XY[0] + dx, EYE_R_XY[1] + dy, PUPIL_R_XY[0] + dx, PUPIL_R_XY[1] + dy, 1),
    ]
    for cx, cy, px, py, s in eyes_data:
        if eye_kind == "open":
            out.append(stack("eye", [
                gr("sclera", [el(cx, cy, EYE_D, EYE_D)], fl=EYE_BG, stc=INK, sw=SW_MAIN),
                gr("pupil", [el(px, py, PUPIL_D, PUPIL_D)], fl=EYE, t=_pupil_tr(n, s, jiggle)),
            ], t=pivot(cx, cy, s=blink)))
        elif eye_kind == "happy":
            out.append(gr("eye", [sh(smooth([(cx - 8, cy + 3), (cx, cy - 5), (cx + 8, cy + 3)], closed=False, tension=0.6))], stc=EYE, sw=SW_MAIN))
        elif eye_kind == "closed":
            out.append(gr("eye", [sh(smooth([(cx - 8, cy), (cx, cy + 4), (cx + 8, cy)], closed=False, tension=0.6))], stc=EYE, sw=SW_MAIN))
        elif eye_kind == "half":
            out.append(gr("eye", [sh(poly([(cx - 8, cy), (cx + 8, cy)]))], stc=EYE, sw=SW_MAIN))
        elif eye_kind == "sad":
            out.append(stack("eye", [
                gr("sclera", [el(cx, cy, EYE_D, EYE_D)], fl=EYE_BG, stc=INK, sw=SW_MAIN),
                gr("pupil", [el(px, py + 2, PUPIL_D, PUPIL_D)], fl=EYE, t=_pupil_tr(n, s, jiggle)),
            ]))
            out.append(gr("brow", [sh(poly([(cx - 8 * s, cy - 16), (cx + 6 * s, cy - 12)]))], stc=MOUTH, sw=SW_THIN))
        elif eye_kind == "grumpy":
            out.append(stack("eye", [
                gr("sclera", [el(cx, cy, EYE_D, EYE_D)], fl=EYE_BG, stc=INK, sw=SW_MAIN),
                gr("pupil", [el(px, py, PUPIL_D, PUPIL_D)], fl=EYE, t=_pupil_tr(n, s, jiggle)),
            ]))
            out.append(gr("brow", [sh(poly([(cx - 8 * s, cy - 12), (cx + 6 * s, cy - 17)]))], stc=MOUTH, sw=SW_THIN))
        elif eye_kind == "wince":
            out.append(gr("eye", [sh(poly([(cx + 5 * s, cy - 5), (cx - 4 * s, cy), (cx + 5 * s, cy + 5)]))], stc=EYE, sw=SW_MAIN - 0.6))

    if eye_kind in ("open", "sad", "grumpy"):
        out.append(gr("sex:f", [
            sh(poly([(EYE_L_XY[0] - 10 + dx, EYE_L_XY[1] - 8 + dy), (EYE_L_XY[0] - 15 + dx, EYE_L_XY[1] - 13 + dy)])),
            sh(poly([(EYE_R_XY[0] + 10 + dx, EYE_R_XY[1] - 8 + dy), (EYE_R_XY[0] + 15 + dx, EYE_R_XY[1] - 13 + dy)])),
        ], stc=EYE, sw=2.4))

    return stack("face", out)


def tree_doc(n, *, eye="open", mouth="smile", blink=None, blush=False,
             scale=None, rot=None, pos=None, dx=0, jiggle=0.0, extras=None, show_face=True):
    layers = [
        gr("trunk", svg_shapes(TRUNK_D), fl=TRUNK, stc=INK, sw=SW_MAIN),
        gr("pine", svg_shapes(PINE_D), fl=PINE, stc=INK, sw=SW_MAIN),
        garland_group(),
    ]
    if show_face:
        layers.append(face(n, eye_kind=eye, mouth_kind=mouth, blink=blink, blush=blush, dx=dx, jiggle=jiggle))
    layers.append(star_group())
    layers.append(santa_hat_group(tx(148), ty(22), 56))
    if extras:
        layers.extend(extras)
    return doc("tree", n, [stack("root", layers, t=pivot(100, BASE, r=rot, s=scale, p=pos))])


# ---------- позы ----------
def pose_sit():
    n = 60
    return tree_doc(
        n,
        blink=blink_keys(n),
        scale=breathe(n, 2.0),
        rot=loop(n, (0, 0), (0.5, 1.5), (1, 0)),
        jiggle=1.8,
    )


def pose_purr():
    n = 48
    hearts = [
        rising("heart-1", lambda: heart(0, 0, 0.9), 44, 95, n, 0, dx=-8, dy=-32, fl=HEART),
        rising("heart-2", lambda: heart(0, 0, 0.75), 156, 92, n, 18, dx=8, dy=-30, fl=HEART),
    ]
    return tree_doc(
        n,
        eye="happy", mouth="smile", blush=True,
        pos=loop(n, (0, [100, BASE]), (0.25, [100, BASE - 5]), (0.5, [100, BASE]), (0.75, [100, BASE - 5]), (1, [100, BASE])),
        rot=loop(n, (0, -3), (0.5, 3), (1, -3)),
        extras=hearts,
    )


def pose_walk():
    n = 24
    hop = loop(n, (0, [100, BASE]), (0.25, [100, BASE - 8]), (0.5, [100, BASE]), (0.75, [100, BASE - 8]), (1, [100, BASE]))
    tilt = loop(n, (0, -5), (0.5, 5), (1, -5))
    return tree_doc(n, eye="open", mouth="smile", dx=5, jiggle=4.2, pos=hop, rot=tilt)


def pose_lie():
    n = 60
    return tree_doc(n, eye="half", mouth="wave", scale=st([105, 93]), rot=loop(n, (0, -1), (0.5, 1), (1, -1)))


def pose_sleep():
    n = 60
    zs = [
        rising("z-1", lambda: z_letter(1.0), 136, 72, n, 0, dx=10, dy=-26, stc=INK, sw=2.6),
        rising("z-2", lambda: z_letter(0.75), 144, 62, n, 24, dx=8, dy=-24, stc=INK, sw=2.2),
    ]
    return tree_doc(n, eye="closed", mouth="o", scale=breathe(n, 2.2), rot=st(-4), extras=zs)


def pose_belly():
    n = 36
    sparks = [
        rising("sp-1", lambda: el(0, 0, 8, 8), 42, 100, n, 0, dx=-6, dy=-28, fl=SPARK),
        rising("sp-2", lambda: el(0, 0, 7, 7), 158, 100, n, 14, dx=6, dy=-28, fl=SPARK),
    ]
    return tree_doc(
        n,
        eye="happy", mouth="open", blush=True,
        pos=loop(n, (0, [100, BASE]), (0.25, [100, BASE - 7]), (0.5, [100, BASE]), (0.75, [100, BASE - 7]), (1, [100, BASE])),
        rot=loop(n, (0, -4), (0.5, 4), (1, -4)),
        extras=sparks,
    )


def pose_scratch():
    n = 24
    return tree_doc(
        n,
        eye="sad", mouth="open", jiggle=4.0,
        rot=loop(n, (0, -3), (0.5, 3), (1, -3)),
        pos=loop(n, (0, [100, BASE]), (0.5, [100, BASE + 2]), (1, [100, BASE])),
    )


def pose_bury():
    n = 36
    snowballs = [
        rising("sb-1", lambda: el(0, 0, 9, 9), 34, 150, n, 0, dx=-12, dy=-22, fl=SNOW_C, stc=INK, sw=2.2),
        rising("sb-2", lambda: el(0, 0, 9, 9), 166, 150, n, 16, dx=12, dy=-22, fl=SNOW_C, stc=INK, sw=2.2),
    ]
    return tree_doc(
        n,
        eye="grumpy", mouth="sad", jiggle=3.5,
        rot=loop(n, (0, -3), (0.5, 3), (1, -3)),
        extras=snowballs,
    )


def pose_eat():
    n = 36
    treat = gr("treat", [el(78, 134, 11, 11)], fl=SNOW_C, stc=INK, sw=2.5,
               t=tr(p=loop(n, (0, [0, 0]), (0.5, [4, -4]), (1, [0, 0]))))
    return tree_doc(n, eye="happy", mouth="open", blush=True, scale=breathe(n, 2.2), extras=[treat])


def pose_sad():
    n = 60
    return tree_doc(n, eye="sad", mouth="sad", jiggle=1.2, scale=breathe(n, 1.2), rot=st(-5))


def pose_sick():
    n = 24
    therm = gr("thermometer", [
        sh(poly([(106, 134), (124, 125)])),
        el(125, 124.5, 5, 5),
    ], fl=THERM, stc=INK, sw=2.2)
    return tree_doc(
        n,
        eye="wince", mouth="wave",
        pos=loop(n, (0, [98.5, BASE]), (0.25, [101.5, BASE]), (0.5, [98.5, BASE]), (0.75, [101.5, BASE]), (1, [98.5, BASE])),
        rot=st(4),
        extras=[therm],
    )


def pose_sulk():
    n = 60
    return tree_doc(n, show_face=False, scale=breathe(n, 1.4), rot=st(-3))


MANIFEST = {
    "format": 2,
    "species": "tree",
    "rev": 1,
    "name": {"ru": "Ёлка", "en": "Christmas Tree", "ko": "크리스마스 트리"},
    "defaultName": {"ru": "Ёлочка", "en": "Piney", "ko": "소나무"},
    "defaultNameBySex": {"f": {"ru": "Ёлочка", "en": "Piney", "ko": "소나무"}},
    "sexes": ["m", "f"],
    "accessories": {
        "star": {
            "name": {"ru": "Звезда", "en": "Star", "ko": "별"},
            "slot": "head",
            "sex": ["m", "f"],
            "default": True,
        },
        "santa_hat": {
            "name": {"ru": "Новогодний колпак", "en": "Santa hat", "ko": "산타 모자"},
            "slot": "head",
            "sex": ["m", "f"],
            "default": False,
        },
        "garland": {
            "name": {"ru": "Гирлянда", "en": "Garland", "ko": "가랜드"},
            "slot": "body",
            "sex": ["m", "f"],
            "default": False,
        },
    },
    "canvas": [W, H],
    "anchor": [100, BASE],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"purr": "synth:purr", "tap": "synth:purr"},
    "texts": {
        "tap": {
            "ru": "{name} радостно шелестит иголками — +1 к вайбу",
            "en": "{name} happily rustles needles — +1 vibe",
        }
    },
    "palette": PALETTE,
    "swatch": ["pine", "trunk"],
    "defaultCoat": "classic",
    "coats": {
        "classic": {"name": {"ru": "Классическая", "en": "Classic"}, "colors": {}},
        "snowy": {
            "name": {"ru": "Заснеженная", "en": "Snowy"},
            "colors": {"pine": "#4A7C73", "ink": "#1C2E36", "eye": "#1C2E37", "mouth": "#1D2E36"},
        },
        "blue": {
            "name": {"ru": "Голубая ель", "en": "Blue Spruce"},
            "colors": {"pine": "#3B7A9E", "trunk": "#7A4B33"},
        },
        "gold": {
            "name": {"ru": "Золотая", "en": "Golden"},
            "colors": {"pine": "#C99A2E", "trunk": "#854D27"},
        },
    },
}

POSES = {
    "sit":     (pose_sit,     {"loop": True}),
    "purr":    (pose_purr,    {"loop": True, "sound": "synth:purr"}),
    "walk":    (pose_walk,    {"loop": True, "speed": 32, "facing": "right"}),
    "lie":     (pose_lie,     {"loop": True}),
    "sleep":   (pose_sleep,   {"loop": True}),
    "belly":   (pose_belly,   {"loop": True}),
    "scratch": (pose_scratch, {"loop": True}),
    "bury":    (pose_bury,    {"loop": True}),
    "eat":     (pose_eat,     {"loop": True}),
    "sad":     (pose_sad,     {"loop": True}),
    "sick":    (pose_sick,    {"loop": True}),
    "sulk":    (pose_sulk,    {"loop": True}),
}


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else OUT
    write_pack(out, POSES, MANIFEST)
