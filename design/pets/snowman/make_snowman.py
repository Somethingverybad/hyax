"""Снеговик («Снежок») — ивентовый питомец WYX, перерисованный 1-в-1 по вектору из Figma.

    python3 design/pets/snowman/make_snowman.py [папка]  →  по умолчанию sux-chat-app/public/pets/snowman/

Холст 200×240, опора [100, 200] — нижний ком стоит на верхнем крае пузыря.
Позы зациклены (первый кадр = последнему), 30 к/с. Формат — design/pets/README.md.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F401,F403
from tools.santa_hat import santa_hat_group  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OUT = os.path.join(ROOT, "sux-chat-app/public/pets/snowman")
BASE = 200

# Слоты окраса — у каждой детали своя уникальная метка (recolor в src/lib/pets.ts).
PALETTE = {
    "ink": "#1A1A1A",      # контур
    "snow": "#FFFFFF",     # снег (тело и голова)
    "snow_dk": "#E8F0F4",  # снежинки/снежки
    "scarf": "#2F5B53",    # шарф (точный цвет из Figma)
    "hat": "#FFFFFE",      # шляпа
    "eye": "#1A1A1B",      # глаза
    "nose": "#1A1B1A",     # нос
    "mouth": "#1B1A1A",    # рот и брови
    "button": "#1A1A1C",   # пуговицы
    "blush": "#F7A8B1",    # румянец
}
INK, SNOW, SNOW_DK, SCARF, HAT, EYE, NOSE, MOUTH, BUTTON, BLUSH = (
    rgb(PALETTE[k]) for k in ("ink", "snow", "snow_dk", "scarf", "hat", "eye", "nose", "mouth", "button", "blush")
)
HEART = rgb("#FF5A6E")
STAR = rgb("#FFD54A")
THERM = rgb("#E53E3E")

# Масштаб и перенос из Figma viewBox="0 0 327 356" в холст 200×240 с опорой [100, 200]
S = 0.50
SW_MAIN = round(11.547 * S, 1)  # 5.8
SW_ARM = round(9.0 * S, 1)      # 4.5
SW_THIN = 2.8


def tx(x):
    return round(100 + (x - 163.5) * S, 1)


def ty(y):
    return round(BASE + (y - 338.5) * S, 1)


def pt(x, y):
    return [tx(x), ty(y)]


def svg_to_lottie(d):
    """Конвертирует SVG path (M, C, Z) в список Lottie-путей {v, i, o, c}."""
    tokens = re.findall(r"[MCZ]|-?\d*\.?\d+(?:e[+-]?\d+)?", d, re.I)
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
        if cmd == "M":
            flush()
            x0, y0 = tx(float(tokens[idx + 1])), ty(float(tokens[idx + 2]))
            v.append([x0, y0])
            i_pts.append([0.0, 0.0])
            o_pts.append([0.0, 0.0])
            idx += 3
        elif cmd == "C":
            while idx + 6 <= len(tokens) and tokens[idx + 1] not in ("M", "C", "Z"):
                c1x, c1y = tx(float(tokens[idx + 1])), ty(float(tokens[idx + 2]))
                c2x, c2y = tx(float(tokens[idx + 3])), ty(float(tokens[idx + 4]))
                x, y = tx(float(tokens[idx + 5])), ty(float(tokens[idx + 6]))
                px, py = v[-1]
                o_pts[-1] = [c1x - px, c1y - py]
                v.append([x, y])
                i_pts.append([c2x - x, c2y - y])
                o_pts.append([0.0, 0.0])
                idx += 6
            idx += 1
        elif cmd == "Z":
            closed = True
            flush()
            idx += 1
        else:
            idx += 1
    flush()
    return paths


def svg_shapes(d):
    return [sh(p) for p in svg_to_lottie(d)]


# ---------- точные SVG-пути из Figma (node 845:111) ----------
BODY_D = "M94.0019 171.373C25.0021 93.3729 121.501 35.8727 167.002 37.8733C228.074 40.5585 296.002 99.8736 241.001 171.373C302.501 213.873 295.002 282.872 264.502 309.372C229.002 336.872 187.432 333.754 173.502 333.372C148.869 332.698 93.7154 324.139 74.0014 309.373C39.5014 283.533 49.8319 196.367 94.0019 171.373Z"
HAT_CROWN_D = "M140.61 37.8819C136.557 28.6328 135.517 17.0816 145.135 17.0376C161.767 16.9615 182.043 18.4541 194.125 18.4356C198.522 20.6538 195.633 28.5216 194.186 37.6327"
HAT_BRIM_D = "M110.574 37.8728C167.129 38.1395 191.722 36.8405 223.184 38.3812"

SCARF_FILL_D = "M85.9831 161.789C99.4831 175.289 221.983 168.789 249.483 144.789C259.168 136.336 270.548 170.082 265.484 177.789C262.106 182.928 240.836 191.317 217.574 196.37C221.074 204.37 226.484 262.789 217.984 269.289C208.511 276.533 194.263 274.335 183.984 268.289C175.484 263.289 188.074 221.811 166.074 200.811C130.701 199.872 89.5591 192.56 81.9838 177.789C78.2616 170.531 85.9831 161.789 85.9831 161.789Z"
SCARF_STROKE_D = "M166.074 200.811C177.399 201.112 188.133 200.759 196.984 199.789C203.751 199.047 210.748 197.852 217.574 196.37C240.836 191.317 262.106 182.928 265.484 177.789C270.548 170.082 259.168 136.336 249.483 144.789C221.983 168.789 99.4831 175.289 85.9831 161.789C85.9831 161.789 78.2616 170.531 81.9838 177.789C89.5591 192.56 130.701 199.872 166.074 200.811ZM217.574 196.37C221.074 204.37 226.484 262.789 217.984 269.289C208.511 276.533 194.263 274.335 183.984 268.289C175.484 263.289 188.074 221.811 166.074 200.811"

ARM_L_D = "M34.0012 166.487C34.2359 155.895 33.863 158.277 35.5012 150.383M34.0012 166.487C47.677 179.374 62.6186 191.384 69.5012 195.873M34.0012 166.487C28.6149 161.411 23.425 156.2 19.0012 151.258M19.0012 151.258C15.8894 147.782 13.1566 144.44 11.0012 141.373M19.0012 151.258C19.0012 151.258 14.0012 154.872 4.50119 151.258"
ARM_R_D = "M255.574 211.196C267.074 204.696 303.074 180.696 317.073 169.196M302.074 181.196C312.074 184.696 315.074 184.196 322.074 188.196"

NOSE_D = "M168.501 89.6222C168.501 92.7978 167.539 95.8722 164.501 95.8722C161.464 95.8722 141.001 90.8724 141.001 85.3722C141.001 80.8721 160.964 83.3722 164.001 83.3722C167.039 83.3722 168.501 86.4465 168.501 89.6222Z"
SMILE_D = "M139.701 122.927C141.35 141.069 157.844 146.003 164.442 146.003C169.416 146.003 187.501 141.126 187.501 122.927"

EYE_L_XY = pt(161.001, 70.3721)
EYE_R_XY = pt(177.001, 72.3721)
EYE_D = round(6.0 * S, 1)  # 3.0 -> чуть крупнее для читаемости на 70px: 3.4
EYE_SIZE = 3.4

BUTTONS_XY = [pt(145.85, 217.472), pt(135.85, 256.472), pt(139.85, 297.472)]
BUTTON_SIZE = round(15.964 * S, 1)  # 8.0


def hat(tilt=None, dy=0):
    px, py = pt(167, 38)
    return stack("acc:top_hat", [
        gr("crown", svg_shapes(HAT_CROWN_D), fl=HAT, stc=INK, sw=SW_MAIN),
        gr("brim", svg_shapes(HAT_BRIM_D), stc=INK, sw=SW_MAIN),
    ], t=pivot(px, py, r=tilt, p=[px, py + dy]))


def twig_arm(side=-1, r=None):
    if side == -1:
        px, py = pt(69.5, 195.9)
        return gr("arm-l", svg_shapes(ARM_L_D), stc=INK, sw=SW_ARM, t=pivot(px, py, r=r))
    px, py = pt(255.6, 211.2)
    return gr("arm-r", svg_shapes(ARM_R_D), stc=INK, sw=SW_ARM, t=pivot(px, py, r=r))


def face(eye_kind="open", mouth_kind="smile", blink=None, blush=False, dx=0, dy=0):
    ex_l, ey_l = EYE_L_XY[0] + dx, EYE_L_XY[1] + dy
    ex_r, ey_r = EYE_R_XY[0] + dx, EYE_R_XY[1] + dy
    out = []

    if blush:
        out.append(gr("blush", [el(ex_l - 12, ey_l + 15, 10, 6), el(ex_r + 12, ey_r + 14, 10, 6)], fl=BLUSH))

    for idx, (cx, cy) in enumerate(((ex_l, ey_l), (ex_r, ey_r))):
        s = -1 if idx == 0 else 1
        if eye_kind == "open":
            out.append(gr("eye", [el(cx, cy, EYE_SIZE, EYE_SIZE)], fl=EYE, t=pivot(cx, cy, s=blink)))
        elif eye_kind == "happy":
            out.append(gr("eye", [sh(smooth([(cx - 4, cy + 2), (cx, cy - 2.5), (cx + 4, cy + 2)], closed=False, tension=0.6))], stc=EYE, sw=SW_THIN))
        elif eye_kind == "closed":
            out.append(gr("eye", [sh(smooth([(cx - 4, cy), (cx, cy + 2.5), (cx + 4, cy)], closed=False, tension=0.6))], stc=EYE, sw=SW_THIN))
        elif eye_kind == "half":
            out.append(gr("eye", [sh(poly([(cx - 4, cy), (cx + 4, cy)]))], stc=EYE, sw=SW_THIN))
        elif eye_kind == "sad":
            out.append(gr("eye", [el(cx, cy + 1, EYE_SIZE, EYE_SIZE)], fl=EYE))
            out.append(gr("brow", [sh(poly([(cx - 4 * s, cy - 6), (cx + 3 * s, cy - 3)]))], stc=MOUTH, sw=2.4))
        elif eye_kind == "grumpy":
            out.append(gr("eye", [el(cx, cy + 1, EYE_SIZE, EYE_SIZE)], fl=EYE))
            out.append(gr("brow", [sh(poly([(cx - 4 * s, cy - 3), (cx + 3 * s, cy - 7)]))], stc=MOUTH, sw=2.6))
        elif eye_kind == "wince":
            cx_w = cx + 2.0 * s
            out.append(gr("eye", [sh(poly([(cx_w + 2.2 * s, cy - 2.2), (cx_w - 1.8 * s, cy), (cx_w + 2.2 * s, cy + 2.2)]))], stc=EYE, sw=2.2))

    if eye_kind in ("open", "sad", "grumpy"):
        out.append(gr("sex:f", [
            sh(poly([(ex_l - 2, ey_l - 1.5), (ex_l - 5, ey_l - 4)])),
            sh(poly([(ex_r + 2, ey_r - 1.5), (ex_r + 5, ey_r - 4)])),
        ], stc=EYE, sw=2.0))

    # Нос (точный путь из Figma)
    out.append(gr("nose", svg_shapes(NOSE_D), fl=NOSE, t=tr(p=[dx, dy])))

    # Рот
    mx, my = tx(164) + dx, ty(134) + dy
    if mouth_kind == "smile":
        out.append(gr("mouth", svg_shapes(SMILE_D), stc=MOUTH, sw=SW_MAIN, t=tr(p=[dx, dy])))
    elif mouth_kind == "open":
        out.append(gr("mouth", [el(mx, my, 9, 8)], fl=MOUTH))
    elif mouth_kind == "sad":
        out.append(gr("mouth", [sh(smooth([(mx - 9, my + 4), (mx, my - 3), (mx + 9, my + 4)], closed=False, tension=0.5))], stc=MOUTH, sw=SW_MAIN - 0.8))
    elif mouth_kind == "wave":
        out.append(gr("mouth", [sh(smooth([(mx - 8, my), (mx - 3, my - 2.5), (mx + 3, my + 2.5), (mx + 8, my)], closed=False, tension=0.45))], stc=MOUTH, sw=SW_THIN))
    elif mouth_kind == "o":
        out.append(gr("mouth", [el(mx, my, 6.5, 6.5)], stc=MOUTH, sw=SW_THIN))

    return stack("face", out)


def body_group(buttons=True, scale=None):
    items = [gr("snow-body", svg_shapes(BODY_D), fl=SNOW, stc=INK, sw=SW_MAIN)]
    if buttons:
        items.append(gr("buttons", [el(bx, by, BUTTON_SIZE, BUTTON_SIZE) for bx, by in BUTTONS_XY], fl=BUTTON))
    return stack("body", items, t=pivot(100, BASE, s=scale))


def scarf_group():
    return stack("scarf", [
        gr("scarf-fill", svg_shapes(SCARF_FILL_D), fl=SCARF),
        gr("scarf-stroke", svg_shapes(SCARF_STROKE_D), stc=INK, sw=SW_ARM),
    ])


def snowman(n, *, eye="open", mouth="smile", blink=None, blush=False,
            body_s=None, arm_l_r=None, arm_r_r=None,
            hat_tilt=None, hat_dy=0, pos=None, dx=0, extras=None, show_face=True):
    layers = [
        twig_arm(-1, r=arm_l_r),
        twig_arm(1, r=arm_r_r),
        body_group(buttons=show_face, scale=body_s),
        hat(tilt=hat_tilt, dy=hat_dy),
        santa_hat_group(tx(167), ty(42) + hat_dy, width=62, tilt=hat_tilt, sw=3.5),
    ]
    if show_face:
        layers.append(face(eye_kind=eye, mouth_kind=mouth, blink=blink, blush=blush, dx=dx))
    layers.append(scarf_group())
    if extras:
        layers.extend(extras)
    return doc("snowman", n, [stack("root", layers, t=tr(p=pos) if pos else None)])


# ---------- позы ----------
def pose_sit():
    n = 60
    return snowman(
        n,
        blink=blink_keys(n),
        body_s=breathe(n, 1.8),
        arm_l_r=loop(n, (0, 0), (0.5, -5), (1, 0)),
        arm_r_r=loop(n, (0, 0), (0.5, 5), (1, 0)),
        hat_tilt=loop(n, (0, 0), (0.5, 2), (1, 0)),
    )


def pose_purr():
    n = 48
    hearts = [
        rising("heart-1", lambda: heart(0, 0, 0.9), 46, 75, n, 0, dx=-8, dy=-32, fl=HEART),
        rising("heart-2", lambda: heart(0, 0, 0.75), 154, 72, n, 18, dx=8, dy=-30, fl=HEART),
    ]
    return snowman(
        n,
        eye="happy", mouth="smile", blush=True,
        pos=loop(n, (0, [0, 0]), (0.25, [0, -4]), (0.5, [0, 0]), (0.75, [0, -4]), (1, [0, 0])),
        arm_l_r=loop(n, (0, 12), (0.5, -10), (1, 12)),
        arm_r_r=loop(n, (0, -12), (0.5, 10), (1, -12)),
        extras=hearts,
    )


def pose_walk():
    """Ходьба боком (вправо, 3/4): подпрыгивает и переваливается."""
    n = 24
    hop = loop(n, (0, [100, BASE]), (0.25, [100, BASE - 8]), (0.5, [100, BASE]), (0.75, [100, BASE - 8]), (1, [100, BASE]))
    tilt = loop(n, (0, -4), (0.5, 4), (1, -4))
    layers = [
        twig_arm(-1, r=loop(n, (0, -25), (0.5, -45), (1, -25))),
        body_group(),
        hat(tilt=tilt),
        santa_hat_group(tx(167), ty(42), width=62, tilt=tilt, sw=3.5),
        face(eye_kind="open", mouth_kind="smile", dx=7),
        scarf_group(),
        twig_arm(1, r=loop(n, (0, 25), (0.5, 45), (1, 25))),
    ]
    return doc("snowman", n, [stack("root", layers, t=pivot(100, BASE, r=tilt, p=hop))])


def pose_lie():
    n = 60
    return snowman(
        n,
        eye="half", mouth="wave",
        body_s=st([104, 94]),
        arm_l_r=loop(n, (0, -28), (0.5, -20), (1, -28)),
        arm_r_r=loop(n, (0, 28), (0.5, 20), (1, 28)),
    )


def pose_sleep():
    n = 60
    zs = [
        rising("z-1", lambda: z_letter(1.0), 138, 56, n, 0, dx=10, dy=-26, stc=INK, sw=2.6),
        rising("z-2", lambda: z_letter(0.75), 146, 46, n, 24, dx=8, dy=-24, stc=INK, sw=2.2),
    ]
    return snowman(
        n,
        eye="closed", mouth="o",
        body_s=breathe(n, 2.2),
        arm_l_r=st(-30),
        arm_r_r=st(30),
        hat_tilt=-8,
        extras=zs,
    )


def pose_belly():
    n = 36
    stars = [
        rising("star-1", lambda: el(0, 0, 8, 8), 44, 85, n, 0, dx=-6, dy=-28, fl=STAR),
        rising("star-2", lambda: el(0, 0, 7, 7), 156, 85, n, 14, dx=6, dy=-28, fl=STAR),
    ]
    return snowman(
        n,
        eye="happy", mouth="open", blush=True,
        pos=loop(n, (0, [0, 0]), (0.25, [0, -7]), (0.5, [0, 0]), (0.75, [0, -7]), (1, [0, 0])),
        arm_l_r=loop(n, (0, 14), (0.5, -14), (1, 14)),
        arm_r_r=loop(n, (0, -14), (0.5, 14), (1, -14)),
        extras=stars,
    )


def pose_scratch():
    n = 24
    return snowman(
        n,
        eye="sad", mouth="open",
        arm_l_r=loop(n, (0, -25), (0.5, -45), (1, -25)),
        arm_r_r=loop(n, (0, 45), (0.5, 25), (1, 45)),
        pos=loop(n, (0, [0, 0]), (0.5, [0, 2]), (1, [0, 0])),
    )


def pose_bury():
    n = 36
    snowballs = [
        rising("sb-1", lambda: el(0, 0, 9, 9), 26, 110, n, 0, dx=-12, dy=-22, fl=SNOW_DK, stc=INK, sw=2.2),
        rising("sb-2", lambda: el(0, 0, 9, 9), 174, 110, n, 16, dx=12, dy=-22, fl=SNOW_DK, stc=INK, sw=2.2),
    ]
    return snowman(
        n,
        eye="grumpy", mouth="sad",
        arm_l_r=loop(n, (0, -10), (0.5, 18), (1, -10)),
        arm_r_r=loop(n, (0, 10), (0.5, -18), (1, 10)),
        extras=snowballs,
    )


def pose_eat():
    n = 36
    treat = gr("treat", [el(78, 102, 11, 11)], fl=SNOW_DK, stc=INK, sw=2.5,
               t=tr(p=loop(n, (0, [0, 0]), (0.5, [4, -4]), (1, [0, 0]))))
    return snowman(
        n,
        eye="happy", mouth="open", blush=True,
        arm_l_r=loop(n, (0, 15), (0.5, 28), (1, 15)),
        arm_r_r=loop(n, (0, 0), (0.5, -6), (1, 0)),
        extras=[treat],
    )


def pose_sad():
    n = 60
    return snowman(
        n,
        eye="sad", mouth="sad",
        hat_tilt=-10, hat_dy=2,
        body_s=breathe(n, 1.2),
        arm_l_r=loop(n, (0, -28), (0.5, -34), (1, -28)),
        arm_r_r=loop(n, (0, 28), (0.5, 34), (1, 28)),
    )


def pose_sick():
    n = 24
    therm = gr("thermometer", [
        sh(poly([(106, 98), (124, 89)])),
        el(125, 88.5, 5, 5),
    ], fl=THERM, stc=INK, sw=2.2)
    return snowman(
        n,
        eye="wince", mouth="wave",
        arm_l_r=st(-30),
        arm_r_r=st(30),
        pos=loop(n, (0, [-1.5, 0]), (0.25, [1.5, 0]), (0.5, [-1.5, 0]), (0.75, [1.5, 0]), (1, [-1.5, 0])),
        hat_tilt=6,
        extras=[therm],
    )


def pose_sulk():
    n = 60
    return snowman(
        n,
        show_face=False,
        body_s=breathe(n, 1.4),
        arm_l_r=loop(n, (0, -25), (0.5, -30), (1, -25)),
        arm_r_r=loop(n, (0, 25), (0.5, 30), (1, 25)),
        hat_tilt=-4,
    )


MANIFEST = {
    "format": 2,
    "species": "snowman",
    "rev": 2,
    "name": {"ru": "Снеговик", "en": "Snowman", "ko": "눈사람"},
    "defaultName": {"ru": "Снежок", "en": "Snowy", "ko": "눈송이"},
    "defaultNameBySex": {"f": {"ru": "Снежинка", "en": "Snowflake", "ko": "눈꽃"}},
    "sexes": ["m", "f"],
    "accessories": {
        "top_hat": {
            "name": {"ru": "Шляпа", "en": "Top hat", "ko": "모자"},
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
    },
    "canvas": [W, H],
    "anchor": [100, BASE],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"purr": "synth:purr", "tap": "synth:purr"},
    "texts": {
        "tap": {
            "ru": "{name} радостно машет веточками — +1 к вайбу",
            "en": "{name} happily waves twig arms — +1 vibe",
        }
    },
    "palette": PALETTE,
    "swatch": ["scarf", "snow"],
    "defaultCoat": "classic",
    "coats": {
        "classic": {"name": {"ru": "Классический", "en": "Classic"}, "colors": {}},
        "newyear": {
            "name": {"ru": "Новогодний", "en": "New Year"},
            "colors": {"scarf": "#C83232", "nose": "#F27D24", "hat": "#2C2C32"},
        },
        "icy": {
            "name": {"ru": "Ледяной", "en": "Icy"},
            "colors": {
                "snow": "#DFF2FF", "snow_dk": "#B8DDF5", "scarf": "#2B6CB0",
                "hat": "#EBF7FF", "ink": "#1B2E45", "eye": "#1B2E46",
                "mouth": "#1C2E45", "button": "#1B2E47", "nose": "#38A1D6",
            },
        },
        "ginger": {
            "name": {"ru": "Пряничный", "en": "Gingerbread"},
            "colors": {
                "snow": "#FFF4E0", "snow_dk": "#EBD5B3", "scarf": "#C9822B",
                "hat": "#F5DEB3", "nose": "#D96B27", "button": "#4A2E1B",
            },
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
