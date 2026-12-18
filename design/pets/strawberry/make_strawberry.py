"""Пак питомца «Клубничная фея» — чиби-фейчик в клубничной шляпке (два пола: Страв и Берри).

Два полноценных образа в одном паке (формат 2, слои sex:m / sex:f):
- Мальчик (Страв / Straw / 스트로): короткие пушистые розовые волосы, белая
  рубашечка с пышными рукавами, зелёный воротник из листьев, красные штанишки-
  тыковки с жёлтыми семечками и крупные крылышки за спиной.
- Девочка (Берри / Berry / 베리): длинные пышные волнистые розовые кудри,
  клубничное платьице с белой кружевной оборкой, воротник из листьев с цветком
  и нежные крылышки, выглядывающие из-за кудрей.

Общая фирменная черта — большая пухлая шляпка-клубничка (acc:berry_hat, надета
по умолчанию, слот head — при надевании новогоднего колпака acc:santa_hat или
цветочного венка аккуратно заменяется без наложения).

    /opt/homebrew/bin/python3 design/pets/strawberry/make_strawberry.py
"""
import math
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))

from kit import EASE, LIN, doc, el, fill, gr, heart, kf, loop, poly, rgb, sh, smooth, st, stack, stroke, tr, write_pack, z_letter  # noqa: E402
from santa_hat import SANTA_META, santa_hat_group  # noqa: E402
from headwear import headwear_transform  # noqa: E402

OUT = os.path.join(ROOT, "sux-chat-app", "public", "pets", "strawberry")

# ---------- палитра (уникальные метки окраса) ----------
PALETTE = {
    "ink": "#3A1F23",       # тёплый тёмно-бордовый контур
    "berry": "#DF3E35",     # клубничный красный (шляпка, наряд, сапожки)
    "berry_hi": "#F36A55",  # светлый блик на клубнике
    "berry_dk": "#B82924",  # тень на клубнике
    "seed": "#FCE07B",      # жёлтые семечки
    "hair": "#FFB8C6",      # нежно-розовые волосы
    "hair_hi": "#FFD9E1",   # блик на волосах
    "hair_dk": "#EC92A6",   # тень / глубина кудрей
    "leaf": "#8BB954",      # зелёные листья (поля шляпки, воротник, манжеты)
    "leaf_hi": "#A4CF68",   # светлый лист сверху
    "leaf_dk": "#6A9638",   # тень листьев
    "wing": "#F2EEFF",      # полупрозрачные крылышки
    "wing_hi": "#D9D1FA",   # перелив крылышек
    "eye": "#421F26",       # тёмно-ягодные глаза
    "eye_hi": "#9C4650",    # тёплый нижний отблеск радужки
}
INK, BERRY, BERRY_HI, BERRY_DK, SEED = (rgb(PALETTE[k]) for k in ("ink", "berry", "berry_hi", "berry_dk", "seed"))
HAIR, HAIR_HI, HAIR_DK = (rgb(PALETTE[k]) for k in ("hair", "hair_hi", "hair_dk"))
LEAF, LEAF_HI, LEAF_DK = (rgb(PALETTE[k]) for k in ("leaf", "leaf_hi", "leaf_dk"))
WING, WING_HI, EYE, EYE_HI = (rgb(PALETTE[k]) for k in ("wing", "wing_hi", "eye", "eye_hi"))

# Не перекрашиваются окрасами (уникальные hex вне PALETTE)
SKIN = rgb("#FFE6DA")
EAR_IN = rgb("#F5A8AF")
BLUSH = rgb("#FA9EA6")
WHITE = rgb("#FFFFFF")
FLOWER_C = rgb("#F6C543")
MOUTH = rgb("#D85768")
TONGUE = rgb("#F899A5")
GOLD = rgb("#FFCA3A")
HEART = rgb("#FF5C8A")
TEAR = rgb("#74C6FA")
ZZZ = rgb("#6B9CE8")
ANGER = rgb("#EE3B3B")
SHADES = rgb("#251E24")
SHADES_HI = rgb("#6C6270")
BLANKET = rgb("#DCEEC8")
BLANKET_DK = rgb("#A8CB86")
PILLOW = rgb("#FFF4E8")
CAKE_B = rgb("#FFF3DF")
CAKE_TOP = rgb("#FFE4EC")

OUT_W = 3.5
OUT_W2 = 2.7


def r1(v):
    return round(v, 1)


def anim(vals, frames, ease, tol=0.0):
    flat = [v if isinstance(v, list) else [v] for v in vals]
    spread = max(max(c) - min(c) for c in zip(*flat))
    if spread <= tol:
        mid = [r1(sum(c) / len(c)) for c in zip(*flat)]
        return st(mid if isinstance(vals[0], list) else mid[0])
    return kf(list(zip(frames, vals)), ease)


def fill_o(c, o):
    f = fill(c)
    f["o"] = st(o)
    return f


def mx(pts):
    return [(-x, y) for x, y in pts]


def sparkle_path(cx, cy, s=1.0):
    pts = [
        (cx, cy - 7 * s), (cx + 1.9 * s, cy - 1.9 * s),
        (cx + 7 * s, cy), (cx + 1.9 * s, cy + 1.9 * s),
        (cx, cy + 7 * s), (cx - 1.9 * s, cy + 1.9 * s),
        (cx - 7 * s, cy), (cx - 1.9 * s, cy - 1.9 * s),
    ]
    return sh(poly([(r1(x), r1(y)) for x, y in pts], closed=True))


def blossom(cx, cy, r=10.5, sw=2.3, name="fl"):
    """Пухлый 5-лепестковый белый цветок земляники (5 вершин Безье — круглые лепестки, малый вес!)."""
    vs, ins, outs = [], [], []
    rin = r * 0.44
    hl = r * 1.18
    for k in range(5):
        ang = math.radians(-54 + k * 72)
        vs.append([r1(cx + math.cos(ang) * rin), r1(cy + math.sin(ang) * rin)])
        ao = ang - math.radians(7)
        ai = ang + math.radians(7)
        outs.append([r1(math.cos(ao) * hl), r1(math.sin(ao) * hl)])
        ins.append([r1(math.cos(ai) * hl), r1(math.sin(ai) * hl)])
    petal_path = {"i": ins, "o": outs, "v": vs, "c": True}
    return stack(name, [
        gr("pet", [sh(petal_path)], fl=WHITE, stc=INK, sw=sw),
        gr("cen", [el(r1(cx), r1(cy), r1(r * 0.68), r1(r * 0.68))], fl=FLOWER_C, stc=INK, sw=max(1.3, r1(sw * 0.68))),
    ])


def seeds_group(specs, w=3.2, h=5.2):
    return gr("seeds", [el(r1(x), r1(y), w, h) for x, y, _ in specs], fl=SEED)


# ---------- голова и лицо (центр 0,0) ----------
HEAD_F = [
    (0, -33), (23, -30), (36, -15), (39, 5), (35, 20), (20, 29), (0, 31),
    (-20, 29), (-35, 20), (-39, 5), (-36, -15), (-23, -30),
]
HEAD_S = [
    (-5, -33), (18, -29), (32, -15), (34, -1), (37, 6), (34, 16),
    (26, 26), (10, 31), (-14, 29), (-31, 18), (-36, -1), (-31, -21),
]


def elf_ears(view):
    if view == "side":
        ear = [(-5, 3), (-25, -4), (-30, 2), (-20, 14), (-6, 16)]
        inner = [(-9, 6), (-22, 3), (-16, 11)]
        return stack("ear_s", [
            gr("out", [sh(smooth(ear, closed=True, tension=0.25))], fl=SKIN, stc=INK, sw=OUT_W2),
            gr("in", [sh(smooth(inner, closed=False, tension=0.35))], stc=EAR_IN, sw=2.1),
        ])
    ear_r = [(33, 3), (48, -2), (56, 0), (49, 12), (34, 16)]
    in_r = [(37, 7), (48, 4), (43, 11)]
    parts = [
        gr("ears", [sh(smooth(mx(ear_r), closed=True, tension=0.25)), sh(smooth(ear_r, closed=True, tension=0.25))],
           fl=SKIN, stc=INK, sw=OUT_W2),
    ]
    if view != "back":
        parts.append(gr("in", [sh(smooth(mx(in_r), closed=False, tension=0.35)), sh(smooth(in_r, closed=False, tension=0.35))],
                        stc=EAR_IN, sw=2.0))
    return stack("ears", parts)


EYE_Y = 7.5


def eye_xs(view):
    return [21.5] if view == "side" else [-17.0, 17.0]


def blush(view):
    if view == "back":
        return None
    it = [el(16, 17.5, 11, 6.0)] if view == "side" else [el(-26, 17.5, 11.5, 6.0), el(26, 17.5, 11.5, 6.0)]
    return {"ty": "gr", "nm": "blush", "it": it + [fill_o(BLUSH, 68), tr()]}


def eyes_open(view, n=None, starry=False, wink=False):
    xs = eye_xs(view)
    w, h = (11.2, 15.4) if view == "side" else (14.6, 16.2)
    blink_t = (
        tr(p=[0, EYE_Y], a=[0, EYE_Y],
           s=loop(n, (0, [100, 100]), (0.78, [100, 100]), (0.83, [100, 8]), (0.88, [100, 100]), (1, [100, 100]), ease=LIN))
        if n and not wink else tr()
    )
    irises, glows, stars, glints, dots, lashes_it, wink_it = [], [], [], [], [], [], []
    for idx, x in enumerate(xs):
        if wink and view != "side" and idx == 1:
            wink_it.append(sh(smooth([(x - 6, EYE_Y - 4), (x + 5, EYE_Y + 0.5), (x - 6, EYE_Y + 5)], closed=False, tension=0.25)))
            continue
        irises.append(el(x, EYE_Y, w, h))
        glows.append(el(x, EYE_Y + 4.3, r1(w * 0.68), r1(h * 0.36)))
        if starry:
            stars.append(sparkle_path(x, EYE_Y - 0.5, 0.94))
        else:
            sx = x - (1.8 if view != "side" else 1.2)
            glints.append(sparkle_path(sx, EYE_Y - 2.0, 0.7))
            dots.append(el(r1(x + 3.0), r1(EYE_Y + 4.4), 2.6, 2.6))
        if view != "back":
            sgn = 1 if (view == "side" or x > 0) else -1
            ox = r1(x + sgn * w * 0.52)
            lashes_it.append(sh(poly([(ox, EYE_Y - 4.0), (r1(ox + sgn * 3.8), EYE_Y - 6.6)])))
            lashes_it.append(sh(poly([(r1(ox + sgn * 0.5), EYE_Y - 1.0), (r1(ox + sgn * 3.5), EYE_Y - 2.0)])))
    items = []
    if irises:
        items.append(gr("ir", irises, fl=EYE, stc=INK, sw=1.8))
        items.append(gr("gl", glows, fl=EYE_HI))
    if stars:
        items.append(gr("st", stars, fl=GOLD, stc=INK, sw=1.0))
    if glints:
        items.append(gr("sp", glints + dots, fl=WHITE))
    if wink_it:
        items.append(gr("wk", wink_it, stc=INK, sw=3.0))
    if lashes_it:
        items.append(gr("sex:f", lashes_it, stc=INK, sw=2.0))
    return stack("eyes", items, t=blink_t)


def eyes_arcs(view, up=True):
    xs = eye_xs(view)
    d = -5.4 if up else 4.2
    hw = 6.4 if view == "side" else 7.6
    arcs = [sh(smooth([(x - hw, EYE_Y + 1 - d * 0.2), (x, EYE_Y + 1 + d), (x + hw, EYE_Y + 1 - d * 0.2)], closed=False, tension=0.55)) for x in xs]
    return gr("lids", arcs, stc=INK, sw=3.0)


def eyes_wince(view):
    xs = eye_xs(view)
    out = []
    for x in xs:
        sgn = -1 if x < 0 else 1
        if view == "side":
            out.append(sh(poly([(x - 4, EYE_Y - 4), (x + 5, EYE_Y), (x - 4, EYE_Y + 4)])))
        else:
            out.append(sh(poly([(x + sgn * 6, EYE_Y - 4.5), (x - sgn * 4, EYE_Y), (x + sgn * 6, EYE_Y + 4.5)])))
    return gr("wince", out, stc=INK, sw=3.0)


def brows(view, kind="angry"):
    xs = eye_xs(view)
    out = []
    for x in xs:
        sgn = 1 if (view == "side" or x > 0) else -1
        if kind == "angry":
            out.append(sh(poly([(x - sgn * 7, EYE_Y - 9), (x + sgn * 5, EYE_Y - 13)])))
        elif kind == "sad":
            out.append(sh(poly([(x - sgn * 6, EYE_Y - 13), (x + sgn * 6, EYE_Y - 9)])))
    return gr("brows", out, stc=INK, sw=2.6)


def mouth(view, kind="happy"):
    mx_, my = (30.0, 18.5) if view == "side" else (0.0, 19.0)
    if kind in ("happy", "wide"):
        hw = (4.8 if kind == "wide" else 4.2) if view == "side" else (7.2 if kind == "wide" else 6.0)
        hh = 6.8 if kind == "wide" else 5.8
        pts = [(mx_ - hw, my - 2.2), (mx_ + hw, my - 2.2), (mx_ + hw * 0.68, my + hh * 0.72), (mx_, my + hh), (mx_ - hw * 0.68, my + hh * 0.72)]
        return stack("mouth", [
            gr("open", [sh(smooth(pts, closed=True, tension=0.3))], fl=MOUTH, stc=INK, sw=2.2),
            gr("tongue", [el(mx_, r1(my + hh * 0.52), r1(hw * 1.15), r1(hh * 0.55))], fl=TONGUE),
        ])
    if kind == "pout":
        return gr("mouth", [sh(smooth([(mx_ - 5.2, my + 2.4), (mx_, my - 1.5), (mx_ + 5.2, my + 2.4)], closed=False, tension=0.55))], stc=INK, sw=2.4)
    if kind == "sad":
        pts = [(mx_ - 5.5, my + 3.4), (mx_ - 2.4, my - 1.0), (mx_ + 2.4, my - 1.0), (mx_ + 5.5, my + 3.4), (mx_, my + 5.2)]
        return gr("mouth", [sh(smooth(pts, closed=True, tension=0.35))], fl=MOUTH, stc=INK, sw=2.2)
    if kind == "sleep":
        return gr("mouth", [sh(smooth([(mx_ - 3.5, my), (mx_, my + 2.2), (mx_ + 3.5, my)], closed=False, tension=0.55))], stc=INK, sw=2.1)
    if kind == "wave":
        return gr("mouth", [sh(smooth([(mx_ - 6, my + 1), (mx_ - 3, my - 1.5), (mx_, my + 1.5), (mx_ + 3, my - 1.5), (mx_ + 6, my + 1)], closed=False, tension=0.5))], stc=INK, sw=2.2)
    return gr("mouth", [sh(smooth([(mx_ - 4.5, my - 0.5), (mx_, my + 2.2), (mx_ + 4.5, my - 0.5)], closed=False, tension=0.55))], stc=INK, sw=2.2)


def face(kind, view="front", n=None):
    if view == "back":
        return None
    parts = [blush(view)]
    if kind == "normal":
        parts += [eyes_open(view, n), mouth(view, "happy")]
    elif kind == "happy":
        parts += [eyes_arcs(view, up=True), mouth(view, "wide")]
    elif kind == "starry":
        parts += [eyes_open(view, n, starry=True), mouth(view, "wide")]
    elif kind == "wink":
        parts += [eyes_open(view, None, wink=True), mouth(view, "happy")]
    elif kind == "sleep":
        parts += [eyes_arcs(view, up=False), mouth(view, "sleep")]
    elif kind == "angry":
        parts += [eyes_open(view, n), brows(view, "angry"), mouth(view, "pout")]
    elif kind == "sad":
        xs = eye_xs(view)
        streams = []
        for x in xs:
            sgn = -1 if x < 0 else 1
            pts = [(x - 3, EYE_Y + 3), (x + 3, EYE_Y + 3), (x + sgn * 6 + 3.5, EYE_Y + 25), (x + sgn * 6 - 3.5, EYE_Y + 25)]
            streams.append(sh(smooth(pts, closed=True, tension=0.25)))
        parts += [
            gr("tears", streams, fl=TEAR, stc=INK, sw=1.6),
            eyes_arcs(view, up=False),
            brows(view, "sad"),
            mouth(view, "sad"),
        ]
    elif kind == "sick":
        parts += [eyes_wince(view), brows(view, "sad"), mouth(view, "wave")]
    return stack("face", [p for p in parts if p])


# ---------- волосы: супер-пышные облачные локоны по референсу (без шляпки и под шляпкой!) ----------
def ahoge(flip=1, y0=-42):
    """Задорный изогнутый хохолок на макушке (как на референсе!)."""
    pts = [
        (flip * -4, y0 + 2), (flip * -2, y0 - 10), (flip * 9, y0 - 15),
        (flip * 15, y0 - 10), (flip * 7, y0 - 10), (flip * 4, y0 + 1),
    ]
    return gr("ahoge", [sh(smooth(pts, closed=True, tension=0.35))], fl=HAIR, stc=INK, sw=OUT_W2)


def temple_blossom(cx, cy, r=8.2, flip=1):
    """Маленький земляничный цветочек с листиком в волосах Берри (виден без шляпки!)."""
    leaf = [(cx + flip * 2, cy - 2), (cx + flip * 13, cy + 1), (cx + flip * 10, cy + 9), (cx + flip * 1, cy + 5)]
    return stack("t_fl", [
        gr("tl", [sh(smooth(leaf, closed=True, tension=0.25))], fl=LEAF, stc=INK, sw=2.0),
        blossom(cx, cy, r=r, sw=2.1, name="tb"),
    ])


def hair_back_f(view, lying=False):
    """Длинные пышные волнистые кудри девочки (Берри) с завитыми прядями по краям."""
    if lying:
        pts = [
            (-48, -22), (-24, -44), (24, -44), (48, -22), (58, 6),
            (56, 30), (34, 38), (10, 34), (-14, 38), (-42, 34), (-58, 22), (-58, 0),
        ]
        return stack("sex:f", [
            gr("lay_f", [sh(smooth(pts, closed=True, tension=0.36))], fl=HAIR, stc=INK, sw=OUT_W),
            gr("lay_w", [sh(smooth([(-40, 18), (-12, 26), (24, 22)], closed=False, tension=0.5))], stc=HAIR_HI, sw=3.2),
        ])
    if view == "side":
        # Дальний пышный слой кудрей сзади при ходьбе боком
        pts = [
            (-18, -26), (-48, -14), (-68, 12), (-68, 38), (-54, 58),
            (-34, 62), (-16, 54), (-8, 36), (-8, 12),
        ]
        return stack("sex:f", [
            gr("cloud_sb", [sh(smooth(pts, closed=True, tension=0.36))], fl=HAIR_DK, stc=INK, sw=OUT_W),
        ])
    if view == "back":
        # Спина Берри: широкие пышные кудри с игриво закрученными кончиками и цветочком слева
        pts = [
            (0, -45), (28, -42), (48, -26), (55, -2), (66, 20), (68, 42),
            (54, 60), (36, 65), (22, 57), (10, 64), (0, 58), (-10, 64),
            (-22, 57), (-36, 65), (-54, 60), (-68, 42), (-66, 20), (-55, -2),
            (-48, -26), (-28, -42),
        ]
        curls = [
            sh(smooth([(-48, 28), (-34, 44), (-18, 36)], closed=False, tension=0.5)),
            sh(smooth([(48, 28), (34, 44), (18, 36)], closed=False, tension=0.5)),
            sh(smooth([(-24, 50), (0, 56), (24, 50)], closed=False, tension=0.5)),
        ]
        return stack("sex:f", [
            ahoge(-1, -43),
            gr("back_hair", [sh(smooth(pts, closed=True, tension=0.34))], fl=HAIR, stc=INK, sw=OUT_W),
            gr("curls", curls, stc=HAIR_DK, sw=2.6),
            gr("hi", [sh(smooth([(-32, -14), (0, -6), (32, -14)], closed=False, tension=0.5))], stc=HAIR_HI, sw=4.0),
            temple_blossom(-34, -22, r=8.5, flip=-1),
        ])
    # Анфас: пышное многоярусное облако волнистых локонов с завитыми кончиками по бокам!
    pts = [
        (0, -43), (38, -34), (56, -8), (64, 16), (70, 38), (58, 56), (42, 64),
        (26, 60), (14, 64), (0, 58), (-14, 64), (-26, 60), (-42, 64),
        (-58, 56), (-70, 38), (-64, 16), (-56, -8), (-38, -34),
    ]
    inner_sh = [
        (0, 12), (40, 18), (52, 38), (38, 56), (0, 50), (-38, 56), (-52, 38), (-40, 18),
    ]
    return stack("sex:f", [
        gr("back_cloud", [sh(smooth(pts, closed=True, tension=0.34))], fl=HAIR, stc=INK, sw=OUT_W),
        gr("inner_sh", [sh(smooth(inner_sh, closed=True, tension=0.38))], fl=HAIR_DK),
        gr("waves", [
            sh(smooth([(-58, 22), (-48, 38), (-58, 50)], closed=False, tension=0.5)),
            sh(smooth([(58, 22), (48, 38), (58, 50)], closed=False, tension=0.5)),
        ], stc=HAIR_HI, sw=3.2),
    ])


def hair_back_m(view):
    """Пышная взъерошенная причёска мальчика (Страв) — облако мягких пушистых вихров!"""
    if view == "side":
        pts = [(-10, -40), (-40, -28), (-52, -4), (-44, 22), (-18, 24), (-4, 8)]
        return stack("sex:m", [gr("nape_s", [sh(smooth(pts, closed=True, tension=0.32))], fl=HAIR_DK, stc=INK, sw=OUT_W)])
    if view == "back":
        # Спина Страва: мягкие пушистые облачные пряди вокруг головы + хохолок
        pts = [
            (0, -46), (22, -45), (38, -40), (46, -26), (55, -14), (49, -2),
            (54, 12), (41, 22), (27, 27), (15, 21), (6, 28), (0, 22),
            (-6, 28), (-15, 21), (-27, 27), (-41, 22), (-54, 12), (-49, -2),
            (-55, -14), (-46, -26), (-38, -40), (-22, -45),
        ]
        return stack("sex:m", [
            ahoge(-1, -43),
            gr("nape_b", [sh(smooth(pts, closed=True, tension=0.28))], fl=HAIR, stc=INK, sw=OUT_W),
            gr("tufts", [
                sh(smooth([(-26, 10), (-14, 18), (-3, 10)], closed=False, tension=0.5)),
                sh(smooth([(3, 10), (14, 18), (26, 10)], closed=False, tension=0.5)),
            ], stc=HAIR_DK, sw=2.6),
            gr("hi", [sh(smooth([(-26, -16), (0, -10), (26, -16)], closed=False, tension=0.5))], stc=HAIR_HI, sw=3.8),
        ])
    # Анфас задний объём вихров Страва (торчат пушистые пряди по бокам выше ушей)
    pts = [
        (0, -44), (36, -34), (54, -14), (52, 6), (42, 22), (22, 24),
        (0, 20), (-22, 24), (-42, 22), (-52, 6), (-54, -14), (-36, -34),
    ]
    return stack("sex:m", [gr("back_m", [sh(smooth(pts, closed=True, tension=0.3))], fl=HAIR, stc=INK, sw=OUT_W)])


def hair_front_f(view):
    """Пышная макушка, хохолок, кудрявые виски, мягкая чёлка и цветочек в волосах Берри!"""
    if view == "back":
        return None
    if view == "side":
        # Объёмная пышная грива в профиль с волнистыми завитками по заднему краю + хохолок + цветочек
        full_side = [
            (38, -6), (38, -20), (24, -39), (0, -45), (-26, -40), (-46, -22),
            (-56, 2), (-52, 16), (-64, 32), (-56, 48), (-44, 58), (-28, 52),
            (-16, 56), (-8, 42), (-6, 24), (-14, 18), (-10, 4), (-2, 17),
            (6, 8), (6, -9), (15, -3), (23, -13), (31, -7),
        ]
        return stack("sex:f", [
            ahoge(1, -43),
            gr("hair_sf", [sh(smooth(full_side, closed=True, tension=0.3))], fl=HAIR, stc=INK, sw=OUT_W),
            gr("curl_sf", [
                sh(smooth([(-36, 14), (-46, 30), (-34, 46)], closed=False, tension=0.5)),
                sh(smooth([(-24, 24), (-30, 38), (-20, 46)], closed=False, tension=0.5)),
            ], stc=HAIR_DK, sw=2.8),
            gr("hi_sf", [sh(smooth([(-26, -28), (-4, -36), (20, -28)], closed=False, tension=0.5))], stc=HAIR_HI, sw=3.8),
            temple_blossom(-22, -16, r=8.2, flip=-1),
        ])
    # Анфас Берри: пышная многослойная шапка волос с волнами на висках, хохолком и цветочком справа
    bangs = [
        (-52, 0), (-50, -18), (-38, -36), (-18, -44), (0, -46), (18, -44),
        (38, -36), (50, -18), (52, 0), (54, 18), (44, 35), (34, 24), (36, 4),
        (28, -11), (19, -5), (10, -14), (2, 0), (-6, -13), (-17, -5), (-28, -11),
        (-36, 4), (-34, 24), (-44, 35), (-54, 18),
    ]
    return stack("sex:f", [
        ahoge(1, -44),
        gr("bangs_f", [sh(smooth(bangs, closed=True, tension=0.3))], fl=HAIR, stc=INK, sw=OUT_W2),
        gr("b_hi", [
            sh(smooth([(-30, -26), (-10, -35), (12, -34), (30, -25)], closed=False, tension=0.5)),
        ], stc=HAIR_HI, sw=4.0),
        temple_blossom(35, -21, r=8.4, flip=1),
    ])


def hair_front_m(view):
    """Супер-пушистая взъерошенная шевелюра Страва (мягкие торчащие вихры + хохолок как на референсе!)."""
    if view == "back":
        return None
    if view == "side":
        full_side = [
            (40, -5), (39, -18), (28, -34), (16, -44), (0, -46), (-18, -46),
            (-36, -34), (-48, -24), (-45, -8), (-55, 6), (-44, 22), (-30, 27),
            (-18, 20), (-8, 26), (-2, 16), (-10, 8), (-4, -2), (4, 8),
            (8, -9), (16, -2), (23, -12), (31, -6),
        ]
        return stack("sex:m", [
            ahoge(1, -44),
            gr("hair_sm", [sh(smooth(full_side, closed=True, tension=0.28))], fl=HAIR, stc=INK, sw=OUT_W),
            gr("hi_sm", [sh(smooth([(-24, -29), (-2, -37), (20, -28)], closed=False, tension=0.5))], stc=HAIR_HI, sw=3.8),
        ])
    # Анфас Страва: объёмные взъерошенные облачные пряди вокруг головы + хохолок!
    bangs = [
        (-54, -4), (-48, -16), (-51, -28), (-34, -36), (-22, -46), (0, -45),
        (22, -46), (34, -36), (51, -28), (48, -16), (54, -4), (49, 10),
        (39, 17), (35, 3), (27, -10), (18, -3), (10, -13), (0, 0),
        (-9, -13), (-19, -3), (-27, -10), (-35, 3), (-39, 17), (-49, 10),
    ]
    return stack("sex:m", [
        ahoge(1, -43),
        gr("bangs_m", [sh(smooth(bangs, closed=True, tension=0.26))], fl=HAIR, stc=INK, sw=OUT_W2),
        gr("b_hi", [
            sh(smooth([(-28, -26), (-8, -34), (10, -33), (28, -26)], closed=False, tension=0.5)),
        ], stc=HAIR_HI, sw=3.8),
    ])


# ---------- головные уборы и аксессуары ----------
def acc_berry_hat(view):
    """Пухлая клубничная шляпка-берет с волнистыми зелёными полями и крупным белым цветком."""
    if view == "side":
        dome = [
            (-47, -10), (-45, -35), (-27, -57), (0, -64), (25, -55),
            (42, -35), (44, -12), (20, -18), (-12, -18),
        ]
        brim = [
            (-50, -5), (-40, -20), (-18, -25), (6, -24), (28, -19), (47, -11),
            (49, -4), (36, -8), (22, -14), (6, -10), (-12, -14), (-29, -8), (-44, 0),
        ]
        seeds = [(-27, -30, -16), (-12, -45, -8), (8, -47, 8), (25, -36, 18), (16, -26, 12), (-8, -28, -6)]
        leaf1 = [(4, -60), (-5, -80), (10, -76), (16, -60)]
        leaf2 = [(14, -57), (29, -76), (35, -65), (22, -52)]
        return stack("acc:berry_hat", [
            gr("dome", [sh(smooth(dome, closed=True, tension=0.38))], fl=BERRY, stc=INK, sw=OUT_W),
            gr("hi", [sh(smooth([(-31, -36), (-14, -51), (8, -55)], closed=False, tension=0.5))], stc=BERRY_HI, sw=5.5),
            seeds_group(seeds),
            gr("brim", [sh(smooth(brim, closed=True, tension=0.32))], fl=LEAF, stc=INK, sw=OUT_W2),
            gr("l1", [sh(smooth(leaf1, closed=True, tension=0.22))], fl=LEAF_HI, stc=INK, sw=OUT_W2),
            gr("l2", [sh(smooth(leaf2, closed=True, tension=0.22))], fl=LEAF, stc=INK, sw=OUT_W2),
            blossom(17, -54, r=12.0, sw=2.3, name="hat_fl"),
        ], t=tr(r=-5))

    flip = -1 if view == "back" else 1
    dome = [
        (-54, -13), (-51, -38), (-31, -59), (0, -67), (31, -59),
        (51, -38), (54, -13), (27, -20), (0, -22), (-27, -20),
    ]
    brim = [
        (-59, -6), (-46, -22), (-20, -27), (0, -25), (20, -27), (46, -22), (59, -6),
        (52, 0), (24, -16), (0, -14), (-24, -16), (-52, 0),
    ]
    seeds = [
        (-36, -31, -18), (-19, -46, -10), (0, -50, 0), (-15, -28, -8),
        (5, -33, 4), (35, -32, 16), (28, -22, 12),
    ]
    if view == "back":
        seeds.append((19, -47, 10))
    leaf1 = [(flip * 7, -60), (flip * 2, -83), (flip * 17, -79), (flip * 20, -59)]
    leaf2 = [(flip * 17, -56), (flip * 35, -76), (flip * 40, -63), (flip * 25, -50)]
    leaf3 = [(flip * 12, -59), (flip * -7, -74), (flip * 2, -63)]
    return stack("acc:berry_hat", [
        gr("dome", [sh(smooth(dome, closed=True, tension=0.38))], fl=BERRY, stc=INK, sw=OUT_W),
        gr("hi", [sh(smooth([(-37, -36), (-21, -51), (-2, -57)], closed=False, tension=0.5))], stc=BERRY_HI, sw=5.8),
        gr("shd", [sh(smooth([(38, -23), (46, -36), (36, -50)], closed=False, tension=0.5))], stc=BERRY_DK, sw=4.2),
        seeds_group([(flip * x, y, flip * rot) for x, y, rot in seeds]),
        gr("brim", [sh(smooth(brim, closed=True, tension=0.3))], fl=LEAF, stc=INK, sw=OUT_W2),
        gr("brim_sh", [sh(smooth([(-46, -12), (-23, -18), (0, -16), (23, -18), (46, -12)], closed=False, tension=0.45))], stc=LEAF_DK, sw=2.0),
        gr("l3", [sh(smooth(leaf3, closed=True, tension=0.22))], fl=LEAF, stc=INK, sw=OUT_W2),
        gr("l1", [sh(smooth(leaf1, closed=True, tension=0.22))], fl=LEAF_HI, stc=INK, sw=OUT_W2),
        gr("l2", [sh(smooth(leaf2, closed=True, tension=0.22))], fl=LEAF, stc=INK, sw=OUT_W2),
        blossom(flip * 21, -53, r=12.8, sw=2.4, name="hat_fl"),
    ], t=tr(r=flip * 6))


def acc_santa(view):
    if view == "back":
        t = headwear_transform(-4, -35, sx=-100, r=6)
    elif view == "side":
        t = headwear_transform(-4, -37, r=-10)
    else:
        t = headwear_transform(3, -36, r=-6)
    return santa_hat_group(width=88.0, sw=3.2, transform=t)


def acc_flower_crown(view):
    if view == "side":
        vine = [(-40, -14), (-20, -30), (4, -35), (28, -28), (38, -16)]
        return stack("acc:flower_crown", [
            gr("vine", [sh(smooth(vine, closed=False, tension=0.45))], stc=LEAF, sw=5.5),
            blossom(-16, -30, r=9.2, sw=2.0, name="fc1"),
            blossom(12, -33, r=9.8, sw=2.0, name="fc2"),
            gr("mb", [el(28, -25, 7, 8)], fl=BERRY, stc=INK, sw=1.8),
        ])
    vine = [(-44, -16), (-24, -32), (0, -37), (24, -32), (44, -16)]
    return stack("acc:flower_crown", [
        gr("vine", [sh(smooth(vine, closed=False, tension=0.45))], stc=LEAF, sw=6.0),
        blossom(-26, -28, r=9.2, sw=2.0, name="fc1"),
        blossom(0, -36, r=10.4, sw=2.1, name="fc2"),
        blossom(26, -28, r=9.2, sw=2.0, name="fc3"),
        gr("mb", [el(-13, -34, 6.5, 7.5), el(13, -34, 6.5, 7.5)], fl=BERRY, stc=INK, sw=1.6),
    ])


def acc_shades(view):
    if view == "back":
        return stack("acc:shades", [
            gr("strap", [sh(smooth([(-39, 5), (0, 3), (39, 5)], closed=False, tension=0.4))], stc=SHADES, sw=3.2),
        ])
    if view == "side":
        lens = [(12, 0), (31, 0), (30, 11), (20, 15), (12, 11)]
        return stack("acc:shades", [
            gr("arm", [sh(poly([(-10, 3), (13, 2)]))], stc=SHADES, sw=3.4),
            gr("lens", [sh(smooth(lens, closed=True, tension=0.18))], fl=SHADES, stc=INK, sw=2.0),
            gr("glare", [sh(poly([(16, 3), (22, 11)]))], stc=SHADES_HI, sw=2.2),
        ])
    lens_l = [(-32, 0), (-6, 0), (-7, 11), (-17, 15), (-30, 12)]
    lens_r = mx(lens_l)
    return stack("acc:shades", [
        gr("bridge", [sh(poly([(-7, 3), (7, 3)])), sh(poly([(-38, 3), (-31, 2)])), sh(poly([(31, 2), (38, 3)]))], stc=SHADES, sw=3.2),
        gr("lenses", [sh(smooth(lens_l, closed=True, tension=0.18)), sh(smooth(lens_r, closed=True, tension=0.18))], fl=SHADES, stc=INK, sw=2.0),
        gr("glare", [sh(poly([(-26, 3), (-20, 11)])), sh(poly([(12, 3), (18, 11)]))], stc=SHADES_HI, sw=2.4),
    ])


def head_accessories(view):
    return [acc_shades(view), acc_flower_crown(view), acc_berry_hat(view), acc_santa(view)]


# ---------- крылышки феи (компактные плавные ключи порхания) ----------
def wings_group(view, n, flap=12, speed=2, pos=(100, 154)):
    def flap_r(sgn):
        if not flap or not n:
            return st(0)
        pts = []
        steps = 2 * speed
        for k in range(steps + 1):
            f = k / steps
            ang = sgn * flap * (1 if k % 2 == 0 else -1)
            pts.append((round(f * n), r1(ang)))
        return kf(pts, EASE)

    if view == "side":
        upper = [(0, -4), (-16, -24), (-46, -30), (-60, -17), (-46, -2), (-18, 4)]
        lower = [(0, 4), (-16, 8), (-38, 18), (-40, 29), (-23, 27), (-8, 12)]
        vein = [(-8, -7), (-34, -16), (-48, -17)]
        w_top = stack("w_top", [
            {"ty": "gr", "nm": "u", "it": [sh(smooth(upper, closed=True, tension=0.35)), stroke(INK, 2.4), fill_o(WING, 88), tr()]},
            gr("v", [sh(smooth(vein, closed=False, tension=0.45))], stc=WING_HI, sw=2.2),
        ], t=tr(r=flap_r(1)))
        w_bot = stack("w_bot", [
            {"ty": "gr", "nm": "l", "it": [sh(smooth(lower, closed=True, tension=0.35)), stroke(INK, 2.2), fill_o(WING, 84), tr()]},
        ], t=tr(r=flap_r(-0.7)))
        return stack("wings", [w_bot, w_top], t=tr(p=list(pos)))

    up_r = [(8, -10), (36, -34), (70, -34), (84, -18), (68, 2), (28, 6)]
    lo_r = [(6, 4), (28, 8), (54, 20), (52, 32), (30, 28), (10, 12)]
    vein_r = [(18, -12), (48, -21), (68, -20)]

    def side_wing(nm_, up, lo, vn, sgn):
        return stack(nm_, [
            {"ty": "gr", "nm": "lo", "it": [sh(smooth(lo, closed=True, tension=0.35)), stroke(INK, 2.3), fill_o(WING, 84), tr()]},
            {"ty": "gr", "nm": "up", "it": [sh(smooth(up, closed=True, tension=0.35)), stroke(INK, 2.5), fill_o(WING, 88), tr()]},
            gr("vn", [sh(smooth(vn, closed=False, tension=0.45))], stc=WING_HI, sw=2.2),
        ], t=tr(r=flap_r(sgn)))

    return stack("wings", [
        side_wing("wingL", mx(up_r), mx(lo_r), mx(vein_r), -1),
        side_wing("wingR", up_r, lo_r, vein_r, 1),
    ], t=tr(p=list(pos)))


# ---------- торс и наряды (общий воротник без дублирования!) ----------
def leaf_collar(view):
    if view == "side":
        leaves = [
            sh(smooth([(-10, -18), (-14, -4), (-2, -7), (6, -18)], closed=True, tension=0.22)),
            sh(smooth([(0, -18), (6, -2), (16, -6), (14, -18)], closed=True, tension=0.22)),
        ]
        return stack("collar", [gr("col_s", leaves, fl=LEAF, stc=INK, sw=2.4), blossom(11, -13, r=6.2, sw=1.7, name="nfl")])
    if view == "back":
        leaves = [
            sh(smooth([(-16, -18), (-22, -4), (-8, -8), (-2, -18)], closed=True, tension=0.22)),
            sh(smooth([(16, -18), (22, -4), (8, -8), (2, -18)], closed=True, tension=0.22)),
            sh(smooth([(-8, -18), (0, -1), (8, -18)], closed=True, tension=0.22)),
        ]
        return stack("collar", [gr("col_b", leaves, fl=LEAF, stc=INK, sw=2.4)])
    leaves = [
        sh(smooth([(-15, -18), (-22, -5), (-10, -7), (-3, -18)], closed=True, tension=0.22)),
        sh(smooth([(15, -18), (22, -5), (10, -7), (3, -18)], closed=True, tension=0.22)),
        sh(smooth([(-9, -18), (-11, 1), (0, -6), (-1, -18)], closed=True, tension=0.22)),
        sh(smooth([(9, -18), (11, 1), (0, -6), (1, -18)], closed=True, tension=0.22)),
    ]
    return stack("collar", [gr("col_f", leaves, fl=LEAF, stc=INK, sw=2.4), blossom(0, -13, r=7.2, sw=1.8, name="nfl")])


def outfit_f(view):
    if view == "side":
        lace = [(-18, 14), (-14, 23), (-6, 20), (2, 24), (10, 20), (17, 22), (20, 14)]
        dress = [(-10, -16), (10, -16), (19, 14), (8, 19), (-8, 19), (-19, 14)]
        seeds = [(-8, 4, -10), (4, 8, 8), (10, -2, 12)]
        return stack("sex:f", [
            gr("lace", [sh(smooth(lace, closed=True, tension=0.35))], fl=WHITE, stc=INK, sw=OUT_W2),
            gr("dress", [sh(smooth(dress, closed=True, tension=0.3))], fl=BERRY, stc=INK, sw=OUT_W),
            seeds_group(seeds, 2.7, 4.3),
        ])
    lace = [
        (-25, 13), (-23, 22), (-15, 23), (-9, 19), (-4, 24), (4, 24),
        (9, 19), (15, 23), (23, 22), (25, 13),
    ]
    dress = [
        (-13, -16), (13, -16), (22, 2), (26, 15), (14, 19), (0, 20), (-14, 19), (-26, 15), (-22, 2),
    ]
    seeds = [(-14, 9, -12), (-4, 12, -4), (6, 11, 6), (15, 7, 14), (0, 2, 0)]
    return stack("sex:f", [
        gr("lace", [sh(smooth(lace, closed=True, tension=0.34))], fl=WHITE, stc=INK, sw=OUT_W2),
        gr("dress", [sh(smooth(dress, closed=True, tension=0.3))], fl=BERRY, stc=INK, sw=OUT_W),
        seeds_group(seeds, 2.7, 4.3),
    ])


def outfit_m(view):
    if view == "side":
        tail_leaf = [(-12, 4), (-26, 14), (-22, 23), (-10, 14)]
        shirt = [(-12, -16), (11, -16), (14, 2), (-14, 2)]
        shorts = [(-15, -2), (14, -2), (18, 12), (12, 21), (-2, 21), (-15, 18), (-18, 8)]
        seeds = [(-6, 9, -8), (6, 11, 10), (10, 4, 8)]
        return stack("sex:m", [
            gr("tleaf", [sh(smooth(tail_leaf, closed=True, tension=0.28))], fl=LEAF, stc=INK, sw=2.4),
            gr("shirt", [sh(smooth(shirt, closed=True, tension=0.25))], fl=WHITE, stc=INK, sw=OUT_W2),
            gr("shorts", [sh(smooth(shorts, closed=True, tension=0.32))], fl=BERRY, stc=INK, sw=OUT_W),
            seeds_group(seeds, 2.7, 4.3),
        ])
    tail_l = [(-15, 6), (-29, 17), (-23, 25), (-13, 15)]
    shirt = [(-15, -16), (15, -16), (17, 2), (-17, 2)]
    shorts = [
        (-16, -2), (16, -2), (22, 9), (19, 19), (10, 22), (2, 19),
        (0, 14), (-2, 19), (-10, 22), (-19, 19), (-22, 9),
    ]
    seeds = [(-12, 9, -10), (-4, 12, -4), (5, 12, 5), (13, 8, 12)]
    return stack("sex:m", [
        gr("tails", [sh(smooth(tail_l, closed=True, tension=0.26)), sh(smooth(mx(tail_l), closed=True, tension=0.26))],
           fl=LEAF, stc=INK, sw=2.4),
        gr("shirt", [sh(smooth(shirt, closed=True, tension=0.25))], fl=WHITE, stc=INK, sw=OUT_W2),
        gr("shorts", [sh(smooth(shorts, closed=True, tension=0.3))], fl=BERRY, stc=INK, sw=OUT_W),
        seeds_group(seeds, 2.7, 4.3),
    ])


# ---------- руки и сапожки ----------
def arm_group(name, p, r):
    arm_pts = [(0, -6), (4.8, -2), (5.5, 11), (4.5, 20), (-4.5, 20), (-5.5, 11), (-4.8, -2)]
    return stack(name, [
        gr("arm", [sh(smooth(arm_pts, closed=True, tension=0.35))], fl=SKIN, stc=INK, sw=OUT_W2),
        gr("hand", [el(0, 20, 9.5, 8.5)], fl=SKIN, stc=INK, sw=OUT_W2),
        gr("sex:m", [el(0, 2, 14.5, 14)], fl=WHITE, stc=INK, sw=OUT_W2),
    ], t=tr(p=p, r=r))


def leg_group(name, p, r, view="front"):
    calf = [(-5.5, -8), (5.5, -8), (5.5, 2), (-5.5, 2)]
    if view == "side":
        boot = [(-6, 0), (6, 0), (11, 7), (10, 14), (-6, 14), (-7, 7)]
        cuff = [(-7, -2), (7, -2), (8, 4), (0, 6), (-8, 4)]
        fx = 5
    else:
        boot = [(-6.5, 0), (6.5, 0), (8, 8), (7, 14), (-7, 14), (-8, 8)]
        cuff = [(-7.5, -2), (7.5, -2), (8.5, 4), (0, 6), (-8.5, 4)]
        fx = 0
    parts = [
        gr("calf", [sh(smooth(calf, closed=True, tension=0.2))], fl=SKIN, stc=INK, sw=OUT_W2),
        gr("boot", [sh(smooth(boot, closed=True, tension=0.3))], fl=BERRY, stc=INK, sw=OUT_W2),
        gr("cuff", [sh(smooth(cuff, closed=True, tension=0.25))], fl=LEAF, stc=INK, sw=2.2),
    ]
    if view != "back":
        parts.append(gr("bfl", [el(fx, 8.5, 4.4, 4.4)], fl=WHITE, stc=INK, sw=1.2))
        parts.append(gr("bfc", [el(fx, 8.5, 1.8, 1.8)], fl=FLOWER_C))
    return stack(name, parts, t=tr(p=p, r=r))


def acc_wand(n):
    dy = loop(n, (0, [164, 134]), (0.5, [164, 126]), (1, [164, 134]))
    rot = loop(n, (0, 10), (0.5, 16), (1, 10))
    berry = [(0, -24), (8, -20), (7, -10), (0, -4), (-7, -10), (-8, -20)]
    calyx = [(-8, -22), (-3, -27), (0, -24), (3, -27), (8, -22), (0, -20)]
    return stack("acc:wand", [
        {"ty": "gr", "nm": "st", "it": [sh(poly([(0, -6), (0, 22)])), stroke(GOLD, 4.2), stroke(INK, 7.2), tr()]},
        gr("top", [sh(smooth(berry, closed=True, tension=0.35))], fl=BERRY, stc=INK, sw=2.4),
        gr("sd", [el(-2.5, -14, 2.2, 3.2), el(2.8, -12, 2.2, 3.2)], fl=SEED),
        gr("cal", [sh(smooth(calyx, closed=True, tension=0.2))], fl=LEAF, stc=INK, sw=2.0),
        gr("sp", [sparkle_path(0, -30, 0.75)], fl=GOLD, stc=INK, sw=1.2),
    ], t=tr(p=dy, r=rot))


# ---------- риг (опора [100, 200] — подошвы стоят ровно на y=200) ----------
DEF = {
    "body": (100, 164), "br": 0, "bs": [100, 100],
    "head": (100, 114), "hr": 0,
    "aL": (86, 151, 22), "aR": (114, 151, -22),
    "lL": (91, 186, 0), "lR": (109, 186, 0),
    "wPos": (100, 154),
}


def S(**kw):
    s = dict(DEF)
    s.update(kw)
    return s


def build(n, keys, view="front", face_group=None, head_extra=(), body_extra=(), ease=EASE,
          flap=12, fspeed=2, t=None, name="fairy", show_wand=True, lying=False, arms_on_top=False, hide_arms=False):
    frames = [round(f * n) for f, _ in keys]
    sts = [s for _, s in keys]

    def P(k):
        return anim([[r1(s[k][0]), r1(s[k][1])] for s in sts], frames, ease, 0.4)

    def R(k, idx=None):
        return anim([r1(s[k][idx] if idx is not None else s[k]) for s in sts], frames, ease, 0.8)

    wings = wings_group(view, n, flap=flap, speed=fspeed, pos=sts[0]["wPos"])
    if len({sts[i]["wPos"] for i in range(len(sts))}) > 1:
        wings["it"][-1]["p"] = P("wPos")

    hair_bg = stack("hair_bg", [hair_back_f(view, lying=lying), hair_back_m(view)], t=tr(p=P("head"), r=R("hr")))

    torso = stack("torso", [outfit_f(view), outfit_m(view), leaf_collar(view)] + list(body_extra),
                  t=tr(p=P("body"), a=[0, 0], r=R("br"), s=P("bs")))
    legs = [leg_group("legL", P("lL"), R("lL", 2), view), leg_group("legR", P("lR"), R("lR", 2), view)]
    arms = [] if hide_arms else [arm_group("armL", P("aL"), R("aL", 2)), arm_group("armR", P("aR"), R("aR", 2))]

    head_items = []
    if view == "back":
        head_items += [elf_ears(view), hair_back_m(view), hair_back_f(view)]
    elif view == "side":
        head_items += [
            gr("head", [sh(smooth(HEAD_S, closed=True, tension=0.4))], fl=SKIN, stc=INK, sw=OUT_W),
        ]
        if face_group:
            head_items.append(face_group)
        head_items += [hair_front_f(view), hair_front_m(view), elf_ears(view)]
    else:
        head_items += [
            elf_ears(view),
            gr("head", [sh(smooth(HEAD_F, closed=True, tension=0.4))], fl=SKIN, stc=INK, sw=OUT_W),
        ]
        if face_group:
            head_items.append(face_group)
        head_items += [hair_front_f(view), hair_front_m(view)]
    head_items += list(head_extra) + head_accessories(view)
    head = stack("head", [x for x in head_items if x], t=tr(p=P("head"), r=R("hr")))

    if view == "back":
        order = arms + legs + [torso, wings, head]
    elif view == "side":
        order = [wings, hair_bg, legs[0]] + ([arms[0]] if arms else []) + [legs[1], torso] + ([arms[1]] if arms else []) + [head]
    elif lying:
        order = [wings, legs[0], legs[1], torso, hair_bg] + arms + [head]
    elif arms_on_top:
        order = [wings, hair_bg] + legs + [torso, head] + arms
    else:
        order = [wings, hair_bg] + legs + arms + [torso, head]
    if show_wand:
        order.append(acc_wand(n))
    return stack(name, order, t=t)


# ---------- эффекты ----------
def rise(name, items, x, y, n, start, dx=6, dy=-38, fl_=None, stc=None, sw=2.0, s0=60):
    f0, f1 = start, min(n, start + n // 2)
    o = kf([(0, 0), (f0, 0), (f0 + 3, 100), (f1 - 4, 100), (f1, 0), (n, 0)], LIN)
    p = kf([(0, [x, y]), (f0, [x, y]), (f1, [x + dx, y + dy]), (n, [x + dx, y + dy])], LIN)
    s = kf([(0, [s0, s0]), (f0, [s0, s0]), (f0 + 6, [100, 100]), (n, [100, 100])], LIN)
    return gr(name, items, fl=fl_, stc=stc, sw=sw, t=tr(p=p, s=s, o=o))


def pop(name, items, x, y, n, a, b, fl_=None, stc=None, sw=2.0):
    s = kf([(0, [0, 0]), (a, [0, 0]), (a + 4, [120, 120]), (a + 7, [100, 100]), (b - 4, [100, 100]), (b, [0, 0]), (n, [0, 0])], EASE)
    return gr(name, items, fl=fl_, stc=stc, sw=sw, t=tr(p=[x, y], s=s))


def anger_mark():
    return [sh(smooth([(2.5 * sx, 8 * sy), (2.5 * sx, 2.5 * sy), (8 * sx, 2.5 * sy)], closed=False, tension=0.5))
            for sx, sy in [(1, 1), (-1, 1), (1, -1), (-1, -1)]]


def drop(s=1.0):
    return sh(smooth([(0, -5 * s), (3.2 * s, 1 * s), (0, 4.2 * s), (-3.2 * s, 1 * s)], closed=True, tension=0.35))


# ---------- 12 поз ----------
def pose_sit():
    n = 72
    a = S()
    b = S(head=(100, 116), hr=-3, bs=[102, 98], aL=(86, 152, 28), aR=(114, 152, -28), wPos=(100, 155))
    c = S(head=(100, 113), hr=3, bs=[101, 99], aL=(86, 151, 20), aR=(114, 151, -36), wPos=(100, 153))
    w = build(n, [(0, a), (0.32, b), (0.66, c), (1, a)], face_group=face("normal", n=n), flap=11, fspeed=2)
    return doc("sit", n, [w])


def pose_purr():
    n = 48
    L = S(head=(95, 110), hr=-8, body=(98, 160), br=-5, aL=(83, 148, 56), aR=(111, 147, -18),
          lL=(89, 183, 8), lR=(110, 185, -4), wPos=(98, 150))
    R = S(head=(105, 110), hr=8, body=(102, 160), br=5, aL=(89, 147, 18), aR=(117, 148, -56),
          lL=(90, 185, 4), lR=(111, 183, -8), wPos=(102, 150))
    w = build(n, [(0, L), (0.5, R), (1, L)], face_group=face("happy"), flap=20, fspeed=2)
    fx = [
        rise("heart1", [heart(0, 0, 1.0)], 34, 92, n, 2, -8, -36, fl_=HEART, stc=INK, sw=1.8),
        rise("heart2", [heart(0, 0, 0.85)], 166, 84, n, 24, 8, -34, fl_=HEART, stc=INK, sw=1.8),
        pop("sp1", [sparkle_path(0, 0, 1.15)], 26, 128, n, 6, 22, fl_=GOLD, stc=INK, sw=1.4),
        pop("sp2", [sparkle_path(0, 0, 0.95)], 174, 122, n, 26, 42, fl_=GOLD, stc=INK, sw=1.4),
    ]
    return doc("purr", n, [w] + fx)


def pose_walk():
    n = 30
    keys = []
    for k in range(5):
        f = k / 4
        ph = 2 * math.pi * f
        bob = abs(math.sin(ph)) * 5.0
        lx = 100 + 8 * math.sin(ph)
        rx = 100 - 8 * math.sin(ph)
        llift = max(0, math.cos(ph)) * 5.5
        rlift = max(0, -math.cos(ph)) * 5.5
        keys.append((f, S(
            body=(100, 163 - bob), head=(102, 113 - bob), hr=3,
            lL=(lx, 186 - llift, -18 * math.sin(ph)),
            lR=(rx, 186 - rlift, 18 * math.sin(ph)),
            aL=(98, 151 - bob, -28 * math.sin(ph)),
            aR=(102, 151 - bob, 28 * math.sin(ph)),
            wPos=(94, 150 - bob),
        )))
    w = build(n, keys, view="side", face_group=face("normal", "side", n), flap=18, fspeed=2, show_wand=False)
    return doc("walk", n, [w])


# Лёжа на животе: ручки аккуратно под подбородком (лицо полностью открыто!), ножки весело болтаются!
LIE_BASE = dict(
    body=(132, 182), br=-80, bs=[86, 94],
    aL=(65, 185, -62), aR=(99, 185, 62),
    wPos=(126, 162),
)


def pose_lie():
    n = 72
    a = S(**LIE_BASE, head=(80, 150), hr=-4, lL=(156, 174, -126), lR=(164, 184, -92))
    b = S(**LIE_BASE, head=(80, 152), hr=-1, lL=(156, 174, -144), lR=(164, 184, -76))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("normal", n=n), flap=7, fspeed=1, show_wand=False, lying=True)
    return doc("lie", n, [w])


def pose_sleep():
    n = 90
    s = S(body=(132, 184), br=-82, bs=[86, 94], head=(82, 156), hr=-10,
          aL=(64, 188, -72), aR=(100, 188, 72),
          lL=(156, 180, -102), lR=(164, 188, -90), wPos=(126, 166))
    breath = kf([(0, [100, 100]), (45, [101.5, 97.5]), (90, [100, 100])], EASE)
    w = build(n, [(0, s), (1, s)], face_group=face("sleep"), flap=4, fspeed=1,
              t=tr(p=[100, 200], a=[100, 200], s=breath), show_wand=False, lying=True)
    z1 = rise("z1", [z_letter(1.15)], 118, 108, n, 4, 10, -38, stc=ZZZ, sw=3.0)
    z2 = rise("z2", [z_letter(0.85)], 132, 116, n, 48, 12, -32, stc=ZZZ, sw=2.4)
    return doc("sleep", n, [w, z1, z2])


def pose_belly():
    n = 72
    a = S(body=(100, 166), bs=[116, 106], head=(100, 115), hr=-4,
          lL=(85, 188, 22), lR=(115, 188, -22), aL=(84, 153, -18), aR=(116, 153, 18), wPos=(100, 156))
    b = S(body=(100, 166), bs=[120, 104], head=(100, 116), hr=3,
          lL=(85, 188, 26), lR=(115, 188, -26), aL=(84, 154, -10), aR=(116, 154, 26), wPos=(100, 157))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("wink"), flap=9, fspeed=1)
    fx = [
        rise("h1", [heart(0, 0, 0.95)], 156, 90, n, 14, 8, -32, fl_=HEART, stc=INK, sw=1.8),
        pop("sp", [sparkle_path(0, 0, 0.95)], 40, 104, n, 26, 48, fl_=GOLD, stc=INK, sw=1.4),
    ]
    return doc("belly", n, [w] + fx)


def pose_scratch():
    n = 32
    up = S(body=(95, 166), br=12, head=(104, 118), hr=10, aL=(85, 152, -26), aR=(110, 156, -46),
           lL=(86, 186, 0), lR=(106, 186, 0), wPos=(92, 156))
    dn = S(body=(97, 167), br=16, head=(108, 121), hr=14, aL=(88, 154, -6), aR=(112, 158, -22),
           lL=(86, 186, 0), lR=(106, 186, 0), wPos=(94, 158))
    w = build(n, [(0, up), (0.25, dn), (0.5, up), (0.75, dn), (1, up)], face_group=face("angry", n=n),
              flap=22, fspeed=2, show_wand=False)
    marks_o = kf([(0, 20), (8, 100), (16, 30), (24, 100), (32, 20)], EASE)
    marks = gr("marks", [
        sh(poly([(130, 203), (136, 217)])),
        sh(poly([(140, 204), (146, 219)])),
        sh(poly([(150, 203), (155, 216)])),
    ], stc=INK, sw=3.0, t=tr(o=marks_o))
    ang = pop("anger", anger_mark(), 166, 78, n, 4, 28, stc=ANGER, sw=2.8)
    return doc("scratch", n, [w, marks, ang])


def pose_bury():
    n = 48
    a = S(body=(100, 165), br=-6, head=(98, 116), hr=-8, aL=(85, 153, 40), aR=(113, 150, -36),
          lL=(89, 186, -12), lR=(111, 184, 16), wPos=(100, 155))
    b = S(body=(100, 165), br=6, head=(102, 116), hr=8, aL=(87, 150, 18), aR=(115, 153, -16),
          lL=(89, 184, 16), lR=(111, 186, -12), wPos=(100, 155))
    w = build(n, [(0, a), (0.25, b), (0.5, a), (0.75, b), (1, a)], face_group=face("angry", n=n), flap=20, fspeed=2, show_wand=False)
    fx = [
        rise("dust1", [el(0, 0, 10, 10)], 64, 196, n, 2, -22, -26, fl_=HAIR_HI, stc=INK, sw=1.8),
        rise("dust2", [el(0, 0, 8, 8)], 136, 196, n, 14, 22, -28, fl_=SEED, stc=INK, sw=1.8),
        rise("dust3", [sparkle_path(0, 0, 0.85)], 54, 186, n, 24, -18, -32, fl_=GOLD, stc=INK, sw=1.2),
        rise("dust4", [el(0, 0, 9, 9)], 142, 192, n, 32, 18, -24, fl_=HAIR_HI, stc=INK, sw=1.8),
    ]
    return doc("bury", n, [w] + fx)


def pose_eat():
    n = 42
    a = S(aL=(86, 151, -36), aR=(114, 151, 36), head=(100, 112), hr=-3)
    b = S(aL=(86, 152, -46), aR=(114, 152, 46), head=(100, 115), hr=3, bs=[102, 98])
    cake = stack("cake", [
        gr("plate", [el(0, 12, 34, 9)], fl=WHITE, stc=INK, sw=2.2),
        gr("sponge", [sh(poly([(-13, -4), (13, -4), (12, 12), (-12, 12)], closed=True))], fl=CAKE_B, stc=INK, sw=2.4),
        gr("jam", [sh(poly([(-12, 4), (12, 4), (12, 7), (-12, 7)], closed=True))], fl=BERRY),
        gr("cream", [sh(smooth([(-14, -4), (-7, -9), (0, -7), (7, -9), (14, -4), (11, 0), (0, -1), (-11, 0)], closed=True, tension=0.35))],
           fl=CAKE_TOP, stc=INK, sw=2.2),
        gr("top_b", [sh(smooth([(0, -18), (6, -13), (4, -6), (0, -5), (-4, -6), (-6, -13)], closed=True, tension=0.35))],
           fl=BERRY, stc=INK, sw=2.0),
        gr("top_l", [sh(poly([(-3, -17), (0, -20), (3, -17)]))], stc=LEAF, sw=2.2),
    ], t=tr(p=[0, -1]))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("starry", n=n), body_extra=[cake], flap=16, fspeed=2, show_wand=False)
    fx = [
        pop("sp1", [sparkle_path(0, 0, 1.05)], 36, 98, n, 4, 20, fl_=GOLD, stc=INK, sw=1.3),
        pop("sp2", [sparkle_path(0, 0, 0.95)], 164, 92, n, 22, 38, fl_=GOLD, stc=INK, sw=1.3),
    ]
    return doc("eat", n, [w] + fx)


def pose_sad():
    n = 72
    a = S(head=(100, 117), hr=5, aL=(86, 152, 10), aR=(114, 152, -10), bs=[100, 98], wPos=(100, 158))
    b = S(head=(100, 120), hr=7, aL=(86, 154, 6), aR=(114, 154, -6), bs=[100, 97], wPos=(100, 160))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("sad"), flap=3, fspeed=1, show_wand=False)
    fx = [
        rise("tear1", [drop(1.1)], 78, 148, n, 6, -5, 34, fl_=TEAR, stc=INK, sw=1.4, s0=100),
        rise("tear2", [drop(1.1)], 122, 146, n, 40, 5, 34, fl_=TEAR, stc=INK, sw=1.4, s0=100),
    ]
    return doc("sad", n, [w] + fx)


def pose_sick():
    """Уютный лиственный пледик (ручки спрятаны под одеялом), мягкая подушечка, градусник и спиралька."""
    n = 72
    s = S(body=(134, 184), br=-82, bs=[84, 92], head=(74, 156), hr=-10,
          lL=(156, 182, -98), lR=(162, 190, -88), wPos=(126, 166))
    s2 = dict(s, head=(74, 158), hr=-7)
    pillow = gr("pillow", [sh(smooth([(26, 184), (48, 172), (88, 172), (104, 186), (98, 200), (30, 200)], closed=True, tension=0.35))],
                fl=PILLOW, stc=INK, sw=OUT_W2)
    therm = stack("therm", [
        {"ty": "gr", "nm": "tube", "it": [sh(poly([(6, 21), (25, 34)])), stroke(WHITE, 3.4), stroke(INK, 6.4), tr()]},
        gr("bulb", [el(26, 35, 7.5, 7.5)], fl=ANGER, stc=INK, sw=1.6),
    ])
    w = build(n, [(0, s), (0.5, s2), (1, s)], face_group=face("sick"), head_extra=[therm],
              flap=2, fspeed=1, show_wand=False, lying=True, hide_arms=True)
    blanket = gr("blanket", [sh(smooth([(92, 174), (118, 162), (146, 164), (170, 168), (186, 180), (186, 196), (178, 201), (92, 201), (86, 188)], closed=True, tension=0.35))],
                 fl=BLANKET, stc=INK, sw=OUT_W)
    stripes = gr("stripes", [sh(poly([(94, 184), (182, 184)])), sh(poly([(94, 194), (182, 194)]))], stc=BLANKET_DK, sw=2.6)
    pts = [(r1(math.cos(a) * (2 + a * 1.4)), r1(math.sin(a) * (2 + a * 1.4))) for a in [i * 0.7 for i in range(13)]]
    spin = {"ty": "gr", "nm": "spin", "it": [sh(smooth(pts, closed=False, tension=0.45)), stroke(INK, 2.3), tr(r=kf([(0, 0), (n, 360)], LIN))]}
    dizzy = {"ty": "gr", "nm": "dizzy", "it": [spin, tr(p=[136, 122], s=[100, 56])]}
    return doc("sick", n, [pillow, w, blanket, stripes, dizzy])


def pose_sulk():
    n = 72
    a = S(hr=-3, aL=(86, 151, 22), aR=(114, 151, -22))
    b = S(head=(101, 116), hr=3, aL=(86, 152, 26), aR=(114, 152, -26), bs=[101, 98])
    w = build(n, [(0, a), (0.5, b), (1, a)], view="back", flap=6, fspeed=1, show_wand=False)
    fx = [
        pop("anger", anger_mark(), 160, 62, n, 10, 58, stc=ANGER, sw=2.8),
        rise("puff1", [el(0, 0, 7, 7)], 44, 106, n, 14, -8, -18, stc=INK, sw=1.8),
        rise("puff2", [el(0, 0, 5, 5)], 38, 112, n, 40, -10, -16, stc=INK, sw=1.8),
    ]
    return doc("sulk", n, [w] + fx)


def nm(ru, en, ko):
    return {"ru": ru, "en": en, "ko": ko}


MANIFEST = {
    "format": 2,
    "species": "strawberry",
    "rev": 1,
    "name": nm("Клубничная фея", "Strawberry Fairy", "딸기 요정"),
    "defaultName": nm("Страв", "Straw", "스트로"),
    "sexes": ["m", "f"],
    "defaultNameBySex": {
        "f": nm("Берри", "Berry", "베리"),
    },
    "accessories": {
        "berry_hat": {"name": nm("Клубничная шляпка", "Strawberry hat", "딸기 모자"), "slot": "head", "default": True},
        "santa_hat": SANTA_META,
        "flower_crown": {"name": nm("Цветочный венок", "Blossom crown", "꽃 화관"), "slot": "head"},
        "shades": {"name": nm("Тёмные очки", "Shades", "선글라스"), "slot": "face"},
        "wand": {"name": nm("Ягодная палочка", "Berry wand", "딸기 요술봉"), "slot": "extra"},
    },
    "texts": {
        "tap": {
            "ru": {
                "m": "{name} рассыпал клубничные искорки — +1 к вайбу",
                "f": "{name} рассыпала клубничные искорки — +1 к вайбу",
            },
            "en": "{name} sprinkles strawberry sparkles — +1 vibe",
            "ko": "{name}이(가) 딸기 반짝이를 뿌렸어요 — 바이브 +1",
        },
    },
    "canvas": [200, 240],
    "anchor": [100, 200],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"tap": "tap.mp3"},
    "palette": PALETTE,
    "swatch": ["berry", "hair"],
    "defaultCoat": "strawberry",
    "coats": {
        "strawberry": {"name": nm("Клубника", "Strawberry", "딸기"), "colors": {}},
        "pineberry": {
            "name": nm("Белая клубника", "Pineberry", "만년설 딸기"),
            "colors": {
                "berry": "#FFF2EC", "berry_hi": "#FFFFFF", "berry_dk": "#E8CEC6",
                "seed": "#E4545A", "hair": "#FFE3EC", "hair_hi": "#FFF5F8", "hair_dk": "#EFAEC2",
                "leaf": "#7FC282", "leaf_hi": "#9ED89E", "leaf_dk": "#59985E",
            },
        },
        "blueberry": {
            "name": nm("Черника", "Blueberry", "블루베리"),
            "colors": {
                "berry": "#4E67CB", "berry_hi": "#728BE6", "berry_dk": "#364AA0",
                "seed": "#DCE8FF", "hair": "#B4D4FF", "hair_hi": "#D9EAFF", "hair_dk": "#87B0EE",
                "leaf": "#5BA98B", "leaf_hi": "#7DC6A9", "leaf_dk": "#3F8269",
                "eye": "#272C54", "eye_hi": "#5C68B2",
            },
        },
        "matcha": {
            "name": nm("Матча", "Matcha", "말차"),
            "colors": {
                "berry": "#78AE56", "berry_hi": "#99CA76", "berry_dk": "#56853A",
                "seed": "#FFF2A6", "hair": "#D5F0BE", "hair_hi": "#EBFAD9", "hair_dk": "#A5CE88",
                "leaf": "#4E8342", "leaf_hi": "#6BA15B", "leaf_dk": "#365F2D",
                "eye": "#2D3D24", "eye_hi": "#6A8C4E",
            },
        },
        "golden": {
            "name": nm("Золотая ягода", "Golden Berry", "황금 딸기"),
            "colors": {
                "berry": "#E8A22C", "berry_hi": "#F9C259", "berry_dk": "#BD7918",
                "seed": "#FFF4BF", "hair": "#FFE0A3", "hair_hi": "#FFF1CE", "hair_dk": "#E8B96B",
                "leaf": "#8FB545", "leaf_hi": "#AED160", "leaf_dk": "#68882C",
                "eye": "#4A2E1A", "eye_hi": "#A86D38",
            },
        },
        "blackberry": {
            "name": nm("Ежевика", "Blackberry", "블랙베리"),
            "colors": {
                "berry": "#62387A", "berry_hi": "#8454A0", "berry_dk": "#422156",
                "seed": "#E4C7FF", "hair": "#D5B5F5", "hair_hi": "#EAD9FF", "hair_dk": "#AE85DB",
                "leaf": "#5F9C6C", "leaf_hi": "#7FB98B", "leaf_dk": "#42734E",
                "eye": "#2E1C42", "eye_hi": "#7C4DA8",
            },
        },
        "choco": {
            "name": nm("В шоколаде", "Choco-Berry", "초코 딸기"),
            "colors": {
                "berry": "#7D483A", "berry_hi": "#A16655", "berry_dk": "#572E24",
                "seed": "#FFD4DC", "hair": "#F2B8B0", "hair_hi": "#FAD8D2", "hair_dk": "#D28E86",
                "leaf": "#7EB052", "leaf_hi": "#9BC96B", "leaf_dk": "#5B8738",
                "eye": "#38201A", "eye_hi": "#8C5242",
            },
        },
    },
}

POSES = {
    "sit": (pose_sit, {"loop": True}),
    "purr": (pose_purr, {"loop": True}),
    "walk": (pose_walk, {"loop": True, "speed": 26, "facing": "right"}),
    "lie": (pose_lie, {"loop": True}),
    "sleep": (pose_sleep, {"loop": True}),
    "belly": (pose_belly, {"loop": True}),
    "scratch": (pose_scratch, {"loop": True}),
    "bury": (pose_bury, {"loop": True}),
    "eat": (pose_eat, {"loop": True}),
    "sad": (pose_sad, {"loop": True}),
    "sick": (pose_sick, {"loop": True}),
    "sulk": (pose_sulk, {"loop": True}),
}

TR_DEFAULTS = {"p": [0, 0], "a": [0, 0], "s": [100, 100], "r": 0}


def _identity_tr(t):
    return isinstance(t, dict) and t.get("ty") == "tr" and set(t) <= {"ty", "o"} and t.get("o", {}).get("k", 100) == 100 and t.get("o", {}).get("a", 0) == 0


def minify(o):
    if isinstance(o, list):
        return [minify(v) for v in o]
    if isinstance(o, float):
        v = round(o, 1)
        return int(v) if v == int(v) else v
    if not isinstance(o, dict):
        return o
    out = {}
    if "v" in o and "i" in o and "o" in o and isinstance(o.get("i"), list):
        npts = len(o["v"])
        vr = (lambda a: round(a)) if npts >= 7 else (lambda a: round(a * 2) / 2)
        o = dict(
            o,
            i=[[round(a) for a in t] for t in o["i"]],
            o=[[round(a) for a in t] for t in o["o"]],
            v=[[vr(a) for a in t] for t in o["v"]],
        )
    for k, v in o.items():
        if k == "c" and isinstance(v, dict) and v.get("a") == 0:
            out[k] = {"a": 0, "k": [round(x, 3) for x in v["k"]]}
        else:
            out[k] = minify(v)
    if out.get("ty") == "gr" and not str(out.get("nm", "")).startswith(("acc:", "sex:")):
        out.pop("nm", None)
    if out.get("ty") == "tr":
        for k, d in TR_DEFAULTS.items():
            if k in out and out[k].get("a") == 0 and out[k].get("k") == d:
                del out[k]
        if out.get("sk", {}).get("k") == 0 and out.get("sk", {}).get("a") == 0:
            out.pop("sk")
            out.pop("sa", None)
    if out.get("ty") == "gr" and isinstance(out.get("it"), list):
        flat = []
        for c in out["it"]:
            if (isinstance(c, dict) and c.get("ty") == "gr" and "nm" not in c and c.get("it")
                    and all(x.get("ty") == "gr" for x in c["it"][:-1]) and _identity_tr(c["it"][-1])):
                flat.extend(c["it"][:-1])
            else:
                flat.append(c)
        out["it"] = flat
    if out.get("ty") == "fl":
        out.pop("r", None)
        out.pop("bm", None)
    if out.get("ty") == "st":
        out.pop("bm", None)
    return out


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    tap_src = os.path.join(HERE, "tap.mp3")
    if os.path.isfile(tap_src):
        shutil.copy(tap_src, os.path.join(OUT, "tap.mp3"))
    write_pack(OUT, {k: ((lambda f: lambda: minify(f()))(fn), meta) for k, (fn, meta) in POSES.items()}, MANIFEST)
    sizes = sorted((os.path.getsize(os.path.join(OUT, f)), f) for f in os.listdir(OUT) if f.endswith(".json"))
    for sz, f in sizes:
        flag = "  <-- OVER 40KB!" if sz > 40960 else ""
        print(f"  {f:16s} {sz:6d} B{flag}")
