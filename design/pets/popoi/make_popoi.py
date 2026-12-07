"""Попои — лимитированный питомец WYX: пушистый белый комочек с секретной зубастой пастью.

    python3 design/pets/popoi/make_popoi.py [папка]  →  по умолчанию sux-chat-app/public/pets/popoi/

Тираж — 100 пронумерованных экземпляров, ручная выдача (chat/pet_editions.py).
Бесполый персонаж (sexes не задан). Холст 200×240, опора [100, 200].
Фирменная фишка (поза dizzy на встряску телефона) — огромная зубастая пасть.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F401,F403

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OUT = os.path.join(ROOT, "sux-chat-app/public/pets/popoi")
BASE = 200

# Слоты окраса — у каждой детали уникальная hex-метка (отличаются минимум на 1/255).
PALETTE = {
    "ink": "#262B3A",     # контур и штрихи меха
    "fur": "#FFFFFF",     # основная шерсть
    "fur_sh": "#D7E0F0",  # холодная нижняя тень шерсти
    "fur_hi": "#F4F7FF",  # мягкий верхний блик
    "eye": "#1D2333",     # глаза (основа)
    "eye_lo": "#6880A6",  # голубой рефлекс радужки снизу
    "glint": "#FFFFFE",   # блики в глазах
    "blush": "#FFB0BC",   # румянец
    "mouth": "#262B3B",   # линии рта, ресниц и бровей
    "tongue": "#F26E82",  # розовый язычок / открытый ротик
    "paw": "#FEFEFF",     # лапки (перекрашиваются вместе с шерстью)
}

INK, FUR, FUR_SH, FUR_HI, EYE, EYE_LO, GLINT, BLUSH, MOUTH, TONGUE, PAW = (
    rgb(PALETTE[k]) for k in (
        "ink", "fur", "fur_sh", "fur_hi", "eye", "eye_lo", "glint", "blush", "mouth", "tongue", "paw"
    )
)

# Цвета эффектов и пасти вне PALETTE — не меняются при смене окраса.
HEART = rgb("#E94E6B")
STAR = rgb("#FFD54A")
TEAR = rgb("#72BFFF")
EYE_RIM = rgb("#A9BDD8")
ANGER = rgb("#E53935")
COOKIE = rgb("#DDA15E")
COOKIE_DK = rgb("#9C6644")
ZZZ = rgb("#5B7CFA")
SWEAT = rgb("#7CC5FF")
MAW_BG = rgb("#3A101D")
MAW_TONGUE = rgb("#E8687E")
MAW_UVULA = rgb("#B83850")
FANG = rgb("#FFFFFD")

SW_BODY = 2.7
SW_FACE = 2.2

# ---------- Пушистый силуэт (144×138, опора y=200, центр x=100) ----------
def tufted_path(points, sharp=(), tension=0.36):
    """Гладкий замкнутый контур с острыми вершинами у пушинок (индексы в sharp)."""
    n = len(points)
    sharp_set = set(sharp)
    vi, vo = [], []
    for j, (x, y) in enumerate(points):
        if j in sharp_set:
            vi.append([0, 0])
            vo.append([0, 0])
            continue
        px, py = points[(j - 1) % n]
        nx, ny = points[(j + 1) % n]
        tx, ty = (nx - px) * tension / 2, (ny - py) * tension / 2
        vi.append([-tx, -ty])
        vo.append([tx, ty])
    return {"i": vi, "o": vo, "v": [list(p) for p in points], "c": True}


# Плавный круглый комочек с характерными пучками шерсти на макушке, щеках и снизу.
PUFF_BODY = [
    (88, 63), (97, 57), (100, 63), (107, 57), (114, 64),
    (134, 68), (152, 79), (166, 98), (173, 120),
    (182, 134), (172, 139), (171, 156), (164, 174),
    (166, 183), (154, 184), (136, 195), (100, 200),
    (64, 195), (45, 184), (34, 183), (36, 173),
    (29, 154), (27, 136), (18, 129), (28, 117),
    (34, 98), (48, 79), (66, 68),
]
PUFF_SHARP = {1, 2, 3, 9, 10, 13, 14, 18, 19, 22, 23}

PUFF_SHADOW = [
    (31, 146), (40, 171), (59, 188), (80, 196), (100, 198),
    (120, 196), (141, 188), (160, 171), (169, 146), (156, 164),
    (138, 175), (100, 180), (62, 175), (44, 164),
]

PUFF_HIGHLIGHT = [
    (68, 74), (86, 66), (100, 65), (114, 66),
    (130, 74), (115, 77), (98, 75), (80, 78),
]

# Сплющенный пушистый комочек (поза lie)
FLAT_BODY = [
    (100, 132), (122, 133), (144, 140), (162, 152), (175, 165),
    (183, 175), (175, 180), (172, 192), (156, 199), (100, 202),
    (44, 199), (28, 192), (25, 180), (17, 175), (25, 165),
    (38, 152), (56, 140), (78, 133),
]
FLAT_SHARP = {5, 6, 12, 13}
FLAT_SHADOW = [
    (25, 180), (38, 193), (65, 199), (100, 200),
    (135, 199), (162, 193), (175, 180), (152, 190),
    (100, 193), (48, 190),
]

# Выглядывает из-за края пузыря y=200 (поза bury)
PEEK_BODY = [
    (92, 121), (99, 115), (103, 121), (109, 116), (116, 122),
    (138, 129), (153, 143), (162, 163), (170, 176), (162, 182),
    (162, 200), (38, 200), (38, 182), (30, 176), (38, 163),
    (47, 143), (62, 129), (82, 122),
]
PEEK_SHARP = {1, 2, 3, 8, 9, 10, 11, 12, 13}
PEEK_SHADOW = [
    (40, 186), (60, 196), (100, 198), (140, 196),
    (160, 186), (140, 192), (100, 194), (60, 192),
]


def puff_wisps(mode="front"):
    """Живые штрихи мохнатой шерсти на лбу, щеках и затылке."""
    if mode == "back":
        return [
            gr("wisp-crown", [sh(smooth([(91, 74), (98, 66), (103, 73), (109, 67)], closed=False, tension=0.35))], stc=INK, sw=1.7),
            gr("wisp-l", [sh(smooth([(46, 152), (49, 159), (54, 154), (58, 162)], closed=False, tension=0.35))], stc=INK, sw=1.5),
            gr("wisp-r", [sh(smooth([(146, 128), (152, 134), (149, 140)], closed=False, tension=0.35))], stc=INK, sw=1.5),
            gr("wisp-b", [sh(smooth([(84, 183), (96, 186), (108, 184)], closed=False, tension=0.4))], stc=INK, sw=1.5),
        ]
    return [
        gr("wisp-forehead", [sh(smooth([(95, 76), (101, 82), (106, 76), (111, 81)], closed=False, tension=0.35))], stc=INK, sw=1.5),
        gr("wisp-belly-l", [sh(smooth([(45, 160), (48, 168), (54, 164), (56, 171)], closed=False, tension=0.35))], stc=INK, sw=1.5),
        gr("wisp-belly-r", [sh(smooth([(148, 154), (154, 161), (158, 156)], closed=False, tension=0.35))], stc=INK, sw=1.5),
    ]


def puff_shell(body_pts=PUFF_BODY, sh_pts=PUFF_SHADOW, hi_pts=PUFF_HIGHLIGHT, wisp_mode="front", sharp=PUFF_SHARP):
    parts = [
        gr("fur", [sh(tufted_path(body_pts, sharp=sharp, tension=0.36))], fl=FUR),
        gr("fur-sh", [sh(smooth(sh_pts, tension=0.28))], fl=FUR_SH),
    ]
    if hi_pts:
        parts.append(gr("fur-hi", [sh(smooth(hi_pts, tension=0.3))], fl=FUR_HI))
    parts.append(gr("fur-outline", [sh(tufted_path(body_pts, sharp=sharp, tension=0.36))], stc=INK, sw=SW_BODY))
    if wisp_mode:
        parts.extend(puff_wisps(wisp_mode))
    return parts


def glossy_eye(cx, cy, w=28, h=34, blink=None, brow="soft"):
    """Большой глянцевый глаз чиби из оригинала: толстая верхняя ресница,
    голубой нижний сектор, мягкий рефлекс, крупный овальный блик и точка."""
    items = [
        gr("iris", [el(cx, cy, w, h)], fl=EYE),
        gr("iris-lo", [el(cx, cy + h * 0.19, w * 0.72, h * 0.44)], fl=EYE_LO),
        gr("iris-rim", [el(cx, cy + h * 0.27, w * 0.44, h * 0.2)], fl=EYE_RIM),
        gr("glint-big", [el(cx - w * 0.18, cy - h * 0.18, w * 0.36, h * 0.36)], fl=GLINT),
        gr("glint-sm", [el(cx + w * 0.21, cy + h * 0.14, w * 0.14, h * 0.14)], fl=GLINT),
        gr("lash", [sh(smooth([(cx - w * 0.52, cy - h * 0.14), (cx, cy - h * 0.52), (cx + w * 0.52, cy - h * 0.14)],
                              closed=False, tension=0.45))], stc=MOUTH, sw=2.6),
    ]
    res = [stack("eye", items, t=pivot(cx, cy, s=blink))]
    side = -1 if cx < 100 else 1
    if brow == "soft":
        res.append(gr("brow", [sh(smooth([(cx - 8, cy - h * 0.62), (cx, cy - h * 0.67), (cx + 8, cy - h * 0.61)],
                                        closed=False, tension=0.45))], stc=MOUTH, sw=1.7))
    elif brow == "angry":
        res.append(gr("brow", [sh(poly([(cx - 12 * side, cy - 11), (cx + 12 * side, cy - 22)]))], stc=MOUTH, sw=2.8))
    elif brow == "sad":
        res.append(gr("brow", [sh(poly([(cx - 11 * side, cy - 21), (cx + 11 * side, cy - 13)]))], stc=MOUTH, sw=2.4))
    return res


def eyes(kind="open", ey=126, ex=(71, 129), blink=None, spin=None):
    out = []
    for i, cx in enumerate(ex):
        side = -1 if i == 0 else 1
        if kind in ("open", "sad", "angry"):
            brow = "soft" if kind == "open" else kind
            out.extend(glossy_eye(cx, ey, 28, 34, blink=blink, brow=brow))
        elif kind == "happy":
            out.append(gr("eye", [sh(smooth([(cx - 13, ey + 4), (cx, ey - 8), (cx + 13, ey + 4)], closed=False, tension=0.6))], stc=EYE, sw=3.6))
        elif kind == "closed":
            out.append(gr("eye", [sh(smooth([(cx - 13, ey + 2), (cx, ey + 7), (cx + 13, ey + 2)], closed=False, tension=0.6))], stc=EYE, sw=3.2))
        elif kind == "half":
            # Прищур из левого нижнего угла развёртки
            out.append(gr("eye", [
                sh(poly([(cx - 13, ey - 4), (cx + 12 * (-1 if side == 1 else 1), ey + 3)])),
                sh(poly([(cx - 13, ey + 6), (cx + 13, ey + 3)])),
            ], stc=EYE, sw=3.2))
        elif kind == "shock":
            # Широкие пустые белые глаза (4-я эмоция во 2-м ряду)
            out.append(gr("sclera", [el(cx, ey, 25, 25)], fl=GLINT, stc=INK, sw=2.6))
        elif kind == "intense":
            out.append(stack("eye", [
                gr("iris", [el(cx, ey, 16, 17)], fl=EYE),
                gr("glint", [el(cx - 3, ey - 3.5, 5, 5)], fl=GLINT),
                gr("brow", [sh(poly([(cx - 9 * side, ey - 8), (cx + 9 * side, ey - 14)]))], stc=MOUTH, sw=2.6),
            ]))
        elif kind == "spiral":
            pts = [(cx + math.cos(a) * r, ey + math.sin(a) * r) for a, r in ((k * 0.65, 1.2 + k * 0.85) for k in range(13))]
            out.append(gr("eye", [sh(smooth(pts, closed=False, tension=0.5))], stc=EYE, sw=2.6, t=pivot(cx, ey, r=spin)))
    return out


def mouth(kind="w_tongue", my=149, cx=100):
    if kind == "w_tongue":
        return stack("mouth", [
            gr("tongue", [sh(smooth([(cx + 3, my + 1), (cx + 15, my - 2), (cx + 19, my + 6), (cx + 10, my + 11), (cx + 2, my + 6)], tension=0.4))], fl=TONGUE, stc=MOUTH, sw=1.9),
            gr("tongue-line", [sh(smooth([(cx + 7, my + 2), (cx + 12, my + 6)], closed=False, tension=0.4))], stc=MOUTH, sw=1.4),
            gr("w", [sh(smooth([(cx - 15, my - 1), (cx - 7.5, my + 4.5), (cx, my - 0.5), (cx + 7.5, my + 4.5), (cx + 15, my - 1)], closed=False, tension=0.45))], stc=MOUTH, sw=2.2),
        ])
    if kind == "open":
        return gr("mouth", [sh(smooth([(cx - 11, my - 2), (cx + 11, my - 2), (cx, my + 11)], tension=0.35))], fl=TONGUE, stc=MOUTH, sw=2.2)
    if kind == "frown":
        return gr("mouth", [sh(smooth([(cx - 8, my + 4), (cx, my - 2), (cx + 8, my + 4)], closed=False, tension=0.55))], stc=MOUTH, sw=2.2)
    if kind == "tiny":
        return gr("mouth", [sh(smooth([(cx - 4.5, my), (cx, my + 3), (cx + 4.5, my)], closed=False, tension=0.5))], stc=MOUTH, sw=2.0)
    if kind == "wave":
        return gr("mouth", [sh(smooth([(cx - 10, my + 2), (cx - 5, my - 2), (cx, my + 2.5), (cx + 5, my - 2), (cx + 10, my + 2)], closed=False, tension=0.5))], stc=MOUTH, sw=2.2)
    if kind == "chew":
        k = loop(30, (0, [100, 100]), (0.25, [100, 35]), (0.5, [100, 100]), (0.75, [100, 35]), (1, [100, 100]))
        return gr("mouth", [el(cx, my + 1, 13, 10)], fl=TONGUE, stc=MOUTH, sw=2.2, t=pivot(cx, my + 1, s=k))
    return gr("mouth", [sh(poly([(cx - 6, my), (cx + 6, my)]))], stc=MOUTH, sw=2.2)


def face(eye_kind="open", mouth_kind="w_tongue", ey=126, my=149, cx=100, ex=(71, 129), blink=None, spin=None, blush=1.0):
    dx_b = 43
    return [
        gr("blush", [el(cx - dx_b, ey + 20, 19 * blush, 9 * blush), el(cx + dx_b, ey + 20, 19 * blush, 9 * blush)], fl=BLUSH),
        *eyes(eye_kind, ey=ey, ex=ex, blink=blink, spin=spin),
        mouth(mouth_kind, my=my, cx=cx),
    ]


def paw(x, y, w=20, h=13):
    return stack("paw", [
        gr("paw-base", [el(x, y, w, h)], fl=PAW, stc=INK, sw=2.4),
        gr("paw-toes", [
            sh(poly([(x - w * 0.16, y + h * 0.1), (x - w * 0.16, y + h * 0.45)])),
            sh(poly([(x + w * 0.16, y + h * 0.1), (x + w * 0.16, y + h * 0.45)])),
        ], stc=INK, sw=1.5),
    ])


def popoi_front(n, eye_kind="open", mouth_kind="w_tongue", blink=None, spin=None, blush=1.0,
                scale_t=None, pos_t=None, rot_t=None, extra_face=(), extra_top=()):
    body = puff_shell()
    f = face(eye_kind, mouth_kind, blink=blink, spin=spin, blush=blush) + list(extra_face)
    all_parts = body + [stack("face", f)] + list(extra_top)
    return stack("popoi", all_parts, t=pivot(100, BASE, r=rot_t, s=scale_t, p=pos_t))


# ---------- Позы ----------
def pose_sit():
    n = 90
    return doc("popoi-sit", n, [
        popoi_front(n, "open", "w_tongue", blink=blink_keys(n), scale_t=breathe(n, 2.0)),
    ])


def pose_purr():
    n = 60
    shiver = loop(n, (0, [100, BASE]), (0.25, [101.2, BASE - 1.5]), (0.5, [100, BASE]), (0.75, [98.8, BASE - 1.5]), (1, [100, BASE]))
    fig = popoi_front(n, "happy", "open", blush=1.2, scale_t=breathe(n, 2.8), pos_t=shiver)
    h1 = rising("heart1", lambda: heart(0, 0, 1.15), 146, 68, n, 4, dx=10, dy=-32, fl=HEART, stc=INK, sw=1.7)
    h2 = rising("heart2", lambda: heart(0, 0, 0.9), 128, 60, n, 24, dx=6, dy=-28, fl=HEART, stc=INK, sw=1.7)
    return doc("popoi-purr", n, [fig, h1, h2])


def pose_walk():
    """Ходьба в 3/4 вправо (2-я поза верхнего ряда развёртки)."""
    n = 36
    hop = loop(n, (0, [100, BASE]), (0.25, [100, BASE - 13]), (0.5, [100, BASE]),
               (0.75, [100, BASE - 13]), (1, [100, BASE]))
    sq = loop(n, (0, [104, 96]), (0.25, [96, 104]), (0.5, [104, 96]),
              (0.75, [96, 104]), (1, [104, 96]))
    tilt = loop(n, (0, -2.5), (0.25, 4.5), (0.5, -2.5), (0.75, 4.5), (1, -2.5))

    body = puff_shell(wisp_mode=False)
    tuft = gr("tuft-34", [sh(smooth([(88, 68), (96, 63), (105, 67)], closed=False, tension=0.35))], stc=INK, sw=1.8)
    wisp_l = gr("wisp-34", [sh(smooth([(38, 124), (33, 131), (39, 137)], closed=False, tension=0.35))], stc=INK, sw=1.7)
    f = stack("face", [
        gr("blush-r", [el(148, 146, 16, 8)], fl=BLUSH),
        *glossy_eye(104, 125, 25, 32, brow="soft"),
        *glossy_eye(144, 125, 19, 30, brow="soft"),
        mouth("w_tongue", my=148, cx=128),
    ])
    fig = stack("popoi", [*body, tuft, wisp_l, f], t=pivot(100, BASE, r=tilt, s=sq, p=hop))
    return doc("popoi-walk", n, [fig])


def pose_lie():
    """Сплющенный на краю пузыря с лапками (левый нижний угол развёртки)."""
    n = 90
    body = puff_shell(FLAT_BODY, FLAT_SHADOW, hi_pts=None, wisp_mode=False, sharp=FLAT_SHARP)
    tuft = gr("tuft-lie", [sh(smooth([(92, 137), (100, 133), (108, 137)], closed=False, tension=0.35))], stc=INK, sw=1.7)
    paws = [paw(66, 200, 22, 12), paw(134, 200, 22, 12)]
    f = stack("face", [
        gr("blush", [el(54, 180, 17, 8), el(146, 180, 17, 8)], fl=BLUSH),
        gr("eye-l", [sh(poly([(63, 165), (84, 173)])), sh(poly([(63, 178), (84, 173)]))], stc=EYE, sw=3.2),
        gr("eye-r", [sh(poly([(137, 165), (116, 173)])), sh(poly([(137, 178), (116, 173)]))], stc=EYE, sw=3.2),
        mouth("tiny", my=184, cx=100),
    ])
    fig = stack("popoi", [*body, tuft, f, *paws], t=pivot(100, BASE, s=breathe(n, 2.0)))
    return doc("popoi-lie", n, [fig])


def pose_belly():
    """Подпрыгивает от радости с полосками движения и искрами."""
    n = 40
    hop = loop(n, (0, [100, BASE]), (0.5, [100, BASE - 22]), (1, [100, BASE]))
    sq = loop(n, (0, [105, 95]), (0.5, [95, 105]), (1, [105, 95]))
    motion = gr("motion", [
        sh(smooth([(22, 114), (17, 132), (22, 150)], closed=False, tension=0.4)),
        sh(smooth([(178, 114), (183, 132), (178, 150)], closed=False, tension=0.4)),
    ], stc=INK, sw=2.0, t=tr(o=loop(n, (0, 25), (0.5, 95), (1, 25))))
    fig = popoi_front(n, "happy", "open", blush=1.2, scale_t=sq, pos_t=hop)

    def spark(s):
        return sh(poly([(0, -8 * s), (2.2 * s, -2.2 * s), (8 * s, 0), (2.2 * s, 2.2 * s),
                        (0, 8 * s), (-2.2 * s, 2.2 * s), (-8 * s, 0), (-2.2 * s, -2.2 * s)], closed=True))

    s1 = rising("sp1", lambda: spark(1.0), 30, 82, n, 2, dx=-8, dy=-26, fl=STAR, stc=INK, sw=1.4)
    s2 = rising("sp2", lambda: spark(0.85), 170, 80, n, 18, dx=8, dy=-26, fl=STAR, stc=INK, sw=1.4)
    return doc("popoi-belly", n, [fig, motion, s1, s2])


def pose_sleep():
    n = 90
    fig = popoi_front(n, "closed", "tiny", blush=0.9, scale_t=breathe(n, 2.2))
    z1 = rising("z1", lambda: z_letter(1.1), 152, 76, n, 0, dx=14, dy=-38, stc=ZZZ, sw=2.6)
    z2 = rising("z2", lambda: z_letter(0.85), 160, 66, n, 40, dx=12, dy=-34, stc=ZZZ, sw=2.4)
    return doc("popoi-sleep", n, [fig, z1, z2])


def pose_scratch():
    """Злится: сдвинутые брови, красный значок злости пульсирует."""
    n = 48
    shake = loop(n, (0, [100, BASE]), (0.25, [102, BASE]), (0.5, [100, BASE]), (0.75, [98, BASE]), (1, [100, BASE]))
    vein = stack("anger", [
        gr("v1", [sh(smooth([(152, 62), (157, 67), (152, 72)], closed=False, tension=0.4))], stc=ANGER, sw=2.8),
        gr("v2", [sh(smooth([(164, 62), (159, 67), (164, 72)], closed=False, tension=0.4))], stc=ANGER, sw=2.8),
        gr("v3", [sh(smooth([(153, 57), (158, 63), (163, 57)], closed=False, tension=0.4))], stc=ANGER, sw=2.8),
        gr("v4", [sh(smooth([(153, 77), (158, 71), (163, 77)], closed=False, tension=0.4))], stc=ANGER, sw=2.8),
    ], t=pivot(158, 67, s=loop(n, (0, [92, 92]), (0.5, [118, 118]), (1, [92, 92]))))
    fig = popoi_front(n, "angry", "frown", blush=0.85, pos_t=shake, extra_top=[vein])
    return doc("popoi-scratch", n, [fig])


def pose_bury():
    """Выглядывает из-за верхнего края пузыря с двумя лапками (нижний ряд, 2-й слева)."""
    n = 90
    bob = loop(n, (0, [100, BASE]), (0.5, [100, BASE - 4]), (1, [100, BASE]))
    body = puff_shell(PEEK_BODY, PEEK_SHADOW, hi_pts=None, wisp_mode=False, sharp=PEEK_SHARP)
    tuft = gr("tuft-peek", [sh(smooth([(92, 125), (100, 120), (108, 124)], closed=False, tension=0.35))], stc=INK, sw=1.7)
    f = stack("face", face("open", "tiny", ey=168, my=191, ex=(74, 126), blink=blink_keys(n), blush=0.9))
    paws = [paw(54, 198, 22, 13), paw(146, 198, 22, 13)]
    fig = stack("popoi", [*body, tuft, f, *paws], t=pivot(100, BASE, p=bob))
    return doc("popoi-bury", n, [fig])


def pose_eat():
    """Жуёт печеньку."""
    n = 60
    treat = stack("cookie", [
        gr("ck", [el(100, 168, 24, 16)], fl=COOKIE, stc=INK, sw=2.2),
        gr("dots", [el(95, 166, 3.8, 3.8), el(105, 170, 3.2, 3.2), el(104, 164, 2.8, 2.8)], fl=COOKIE_DK),
    ], t=pivot(100, 168, p=loop(n, (0, [100, 168]), (0.5, [100, 164]), (1, [100, 168]))))
    fig = popoi_front(n, "open", "chew", blink=blink_keys(n), scale_t=breathe(n, 2.0), extra_top=[treat])
    c1 = rising("crumb1", lambda: el(0, 0, 4.5, 4.5), 86, 158, n, 6, dx=-12, dy=-16, fl=COOKIE)
    c2 = rising("crumb2", lambda: el(0, 0, 4, 4), 114, 158, n, 30, dx=12, dy=-16, fl=COOKIE)
    return doc("popoi-eat", n, [fig, c1, c2])


def pose_sad():
    """Плачет со струями слёз (5-я эмоция во 2-м ряду)."""
    n = 60
    tear_l = gr("tear-l", [sh(smooth([(62, 138), (52, 158), (58, 176), (68, 165), (71, 140)], tension=0.4))], fl=TEAR)
    tear_r = gr("tear-r", [sh(smooth([(138, 138), (148, 158), (142, 176), (132, 165), (129, 140)], tension=0.4))], fl=TEAR)
    fig = popoi_front(n, "sad", "frown", blush=0.8, scale_t=breathe(n, 1.5),
                      rot_t=loop(n, (0, -2), (0.5, 2), (1, -2)), extra_face=[tear_l, tear_r])
    return doc("popoi-sad", n, [fig])


def pose_sick():
    """Шок / недомогание: пустые глаза O O и красные !! (4-я эмоция во 2-м ряду)."""
    n = 48
    shiver = loop(n, (0, [100, BASE]), (0.25, [98, BASE]), (0.5, [100, BASE]), (0.75, [102, BASE]), (1, [100, BASE]))
    bangs = stack("bangs", [
        gr("b1", [sh(poly([(155, 62), (159, 44), (165, 46), (159, 63)], closed=True)), el(155, 70, 5, 5)], fl=ANGER),
        gr("b2", [sh(poly([(168, 66), (174, 49), (180, 51), (172, 67)], closed=True)), el(168, 74, 5, 5)], fl=ANGER),
    ], t=pivot(166, 62, s=loop(n, (0, [95, 95]), (0.5, [112, 112]), (1, [95, 95]))))
    fig = popoi_front(n, "shock", "frown", blush=0.75, pos_t=shiver, extra_top=[bangs])
    return doc("popoi-sick", n, [fig])


def pose_sulk():
    """Сидит спиной, обижен (пушистый шарик сзади, без лица, как 4-й и 5-й на верхнем ряду)."""
    n = 72
    wiggle = loop(n, (0, -3), (0.5, 3), (1, -3))
    fig = stack("popoi", puff_shell(wisp_mode="back"), t=pivot(100, BASE, r=wiggle, s=breathe(n, 1.6)))
    return doc("popoi-sulk", n, [fig])


def pose_dizzy():
    """Фирменный прикол на встряску телефона: активно кусается огромной зубастой пастью."""
    n = 30
    shake_p = loop(n, (0, [100, BASE]), (0.125, [96.5, BASE - 2.5]), (0.25, [103.5, BASE]),
                   (0.375, [97, BASE - 1.5]), (0.5, [103, BASE - 2.5]),
                   (0.625, [97.5, BASE]), (0.75, [102.5, BASE - 1.5]), (1, [100, BASE]))
    shake_r = loop(n, (0, -2.5), (0.25, 2.5), (0.5, -2.5), (0.75, 2.5), (1, -2.5))
    body_s = loop(n, (0, [98, 103]), (0.25, [103, 97]), (0.5, [98, 103]), (0.75, [103, 97]), (1, [98, 103]))

    # 7 верхних и 7 нижних острых клыков по дуге пасти
    upper_fangs = [
        (56, 118, 63, 138, 69, 113),
        (69, 113, 75, 137, 81, 108),
        (81, 108, 88, 134, 94, 105),
        (94, 105, 100, 131, 106, 105),
        (106, 105, 112, 134, 119, 108),
        (119, 108, 125, 137, 131, 113),
        (131, 113, 137, 138, 144, 118),
    ]
    lower_fangs = [
        (56, 174, 63, 154, 69, 179),
        (69, 179, 75, 155, 81, 184),
        (81, 184, 88, 158, 94, 187),
        (94, 187, 100, 161, 106, 187),
        (106, 187, 112, 158, 119, 184),
        (119, 184, 125, 155, 131, 179),
        (131, 179, 137, 154, 144, 174),
    ]
    upper_shapes = [sh(poly([(x1, y1), (x2, y2), (x3, y3)], closed=True)) for (x1, y1, x2, y2, x3, y3) in upper_fangs]
    lower_shapes = [sh(poly([(x1, y1), (x2, y2), (x3, y3)], closed=True)) for (x1, y1, x2, y2, x3, y3) in lower_fangs]

    chomp_s = loop(n, (0, [104, 106]), (0.25, [108, 24]), (0.5, [104, 106]), (0.75, [108, 24]), (1, [104, 106]))
    up_p = loop(n, (0, [0, 0]), (0.25, [0, 5]), (0.5, [0, 0]), (0.75, [0, 5]), (1, [0, 0]))
    lo_p = loop(n, (0, [0, 0]), (0.25, [0, -5]), (0.5, [0, 0]), (0.75, [0, -5]), (1, [0, 0]))

    maw = stack("maw", [
        gr("maw-bg", [el(100, 146, 100, 96)], fl=MAW_BG),
        gr("uvula", [el(100, 132, 13, 18)], fl=MAW_UVULA),
        gr("maw-tongue", [el(100, 170, 52, 34)], fl=MAW_TONGUE),
        gr("fangs-up", upper_shapes, fl=FANG, stc=INK, sw=1.7, t=tr(p=up_p)),
        gr("fangs-lo", lower_shapes, fl=FANG, stc=INK, sw=1.7, t=tr(p=lo_p)),
        gr("maw-rim", [el(100, 146, 100, 96)], stc=INK, sw=3.2),
    ], t=pivot(100, 146, s=chomp_s))

    top_eyes = stack("eyes", eyes("intense", ey=84, ex=(72, 128)))
    speed_lines = gr("speed", [
        sh(poly([(24, 98), (8, 86)])),
        sh(poly([(20, 134), (4, 134)])),
        sh(poly([(24, 170), (10, 180)])),
        sh(poly([(176, 98), (192, 86)])),
        sh(poly([(180, 134), (196, 134)])),
        sh(poly([(176, 170), (190, 180)])),
        sh(poly([(56, 58), (44, 44)])),
        sh(poly([(144, 58), (156, 44)])),
    ], stc=INK, sw=2.2, t=tr(o=loop(n, (0, 40), (0.25, 100), (0.5, 40), (0.75, 100), (1, 40))))

    fig = stack("popoi", [*puff_shell(wisp_mode=False), top_eyes, maw], t=pivot(100, BASE, r=shake_r, s=body_s, p=shake_p))
    return doc("popoi-dizzy", n, [fig, speed_lines])


POSES = {
    "sit": (pose_sit, {"loop": True}),
    "purr": (pose_purr, {"loop": True, "sound": "purr"}),
    "walk": (pose_walk, {"loop": True, "speed": 34, "facing": "right"}),
    "lie": (pose_lie, {"loop": True}),
    "belly": (pose_belly, {"loop": True}),
    "sleep": (pose_sleep, {"loop": True}),
    "scratch": (pose_scratch, {"loop": True}),
    "bury": (pose_bury, {"loop": True}),
    "eat": (pose_eat, {"loop": True}),
    "sad": (pose_sad, {"loop": True}),
    "sick": (pose_sick, {"loop": True}),
    "sulk": (pose_sulk, {"loop": True}),
    "dizzy": (pose_dizzy, {"loop": True}),
}

MANIFEST = {
    "format": 2,
    "species": "popoi",
    "rev": 2,
    "limited": {"edition": 100},
    "name": {"ru": "Попои", "en": "Popoi", "ko": "포포이"},
    "defaultName": {"ru": "Попои", "en": "Popoi", "ko": "포포이"},
    "texts": {
        "tap": {
            "ru": "{name} мурлычет — +1 к вайбу",
            "en": "{name} purrs — +1 vibe",
            "ko": "{name}이(가) 기분 좋아해요 — 바이브 +1",
        }
    },
    "canvas": [W, H],
    "anchor": [100, BASE],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"purr": "synth:purr", "tap": "synth:purr"},
    "extras": {
        "happy": [{"pose": "dizzy", "min": 2, "max": 4, "target": "any", "w": 1}],
        "bored": [{"pose": "bury", "min": 2, "max": 4, "target": "any", "w": 1}],
    },
    "palette": PALETTE,
    "defaultCoat": "white",
    "coats": {
        "white": {"name": {"ru": "Белый", "en": "White", "ko": "화이트"}, "colors": {}},
        "peach": {
            "name": {"ru": "Персиковый", "en": "Peach", "ko": "피치"},
            "colors": {"fur": "#FFE6D5", "fur_sh": "#F2C6AC", "fur_hi": "#FFF5EE", "paw": "#FFE6D5", "blush": "#FF8FA0"},
        },
        "mint": {
            "name": {"ru": "Мятный", "en": "Mint", "ko": "민트"},
            "colors": {"fur": "#D6F5E8", "fur_sh": "#A9DFC8", "fur_hi": "#EEFCF6", "paw": "#D6F5E8", "blush": "#FF9EB0"},
        },
        "lavender": {
            "name": {"ru": "Лавандовый", "en": "Lavender", "ko": "라벤더"},
            "colors": {"fur": "#EAE0FF", "fur_sh": "#C9B6F2", "fur_hi": "#F7F3FF", "paw": "#EAE0FF", "blush": "#FF9EC4"},
        },
        "charcoal": {
            "name": {"ru": "Угольный · золото", "en": "Charcoal · gold", "ko": "차콜 · 골드"},
            "colors": {
                "ink": "#14161F",
                "fur": "#333746",
                "fur_sh": "#222531",
                "fur_hi": "#4A4F63",
                "paw": "#333746",
                "eye": "#F4C244",
                "eye_lo": "#FFE28A",
                "mouth": "#F4C245",
                "blush": "#D96B84",
            },
        },
        "charcoal_ice": {
            "name": {"ru": "Угольный · лёд", "en": "Charcoal · ice", "ko": "차콜 · 아이스"},
            "colors": {
                "ink": "#14161F",
                "fur": "#333746",
                "fur_sh": "#222531",
                "fur_hi": "#4A4F63",
                "paw": "#333746",
                "eye": "#60A5FA",
                "eye_lo": "#BFDBFE",
                "mouth": "#93C5FD",
                "blush": "#D96B84",
            },
        },
        "charcoal_ruby": {
            "name": {"ru": "Угольный · рубин", "en": "Charcoal · ruby", "ko": "차콜 · 루비"},
            "colors": {
                "ink": "#14161F",
                "fur": "#333746",
                "fur_sh": "#222531",
                "fur_hi": "#4A4F63",
                "paw": "#333746",
                "eye": "#F43F5E",
                "eye_lo": "#FDA4AF",
                "mouth": "#FB7185",
                "blush": "#D96B84",
            },
        },
    },
}


def _round(v):
    if isinstance(v, float):
        return round(v, 1) if abs(v) > 1.5 else round(v, 4)
    if isinstance(v, list):
        return [_round(x) for x in v]
    if isinstance(v, dict):
        return {k: _round(x) for k, x in v.items()}
    return v


def main():
    poses = {k: ((lambda fn=fn: _round(fn())), meta) for k, (fn, meta) in POSES.items()}
    write_pack(sys.argv[1] if len(sys.argv) > 1 else OUT, poses, MANIFEST)


if __name__ == "__main__":
    main()
