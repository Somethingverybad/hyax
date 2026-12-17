"""Пак питомца «Кровосос» — чиби-мутант из Зоны (по мотивам S.T.A.L.K.E.R.).

Стиль — как у остальных паков WYX: контур, плоская заливка в 2 тона, блик.
Большая лысая голова с тёмными глазницами, щупальца у рта, пухлое тельце,
короткие лапки с коготками. Позы собираются из рига: торс, голова, две руки,
две ноги — у каждой части свои ключи положения и поворота.

Костюмы группировок Зоны (слот body) и головные уборы рисуются прямо в риге
(слои acc:<id>), поэтому двигаются вместе с телом и головой.

    /opt/homebrew/bin/python3 design/pets/bloodsucker/make_bloodsucker.py
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))

from kit import EASE, LIN, el, fill, gr, heart, kf, loop, poly, rgb, sh, smooth, st, stack, stroke, tr, write_pack, z_letter  # noqa: E402
from santa_hat import SANTA_META, santa_hat_group  # noqa: E402
from headwear import headwear_transform  # noqa: E402

OUT = os.path.join(ROOT, "sux-chat-app", "public", "pets", "bloodsucker")

# ---------- палитра: метки окраса ----------
PALETTE = {
    "ink": "#2E2024",
    "skin": "#E6D3D2",
    "shade": "#C4A6A8",
    "spot": "#D6B5B9",
    "glint": "#FAF2F1",
    "socket": "#9A7179",
    "eye": "#24130F",
    "tent": "#DDB5B9",
    "mouth": "#5C2A33",
}
INK, SKIN, SHADE, SPOT, GLINT = (rgb(PALETTE[k]) for k in ("ink", "skin", "shade", "spot", "glint"))
SOCKET, EYE, TENT, MOUTH = (rgb(PALETTE[k]) for k in ("socket", "eye", "tent", "mouth"))

# Не перекрашиваются
WHITE = rgb("#FFFFFF")
GOLD = rgb("#E3B04B")
GOLD_D = rgb("#A87A2A")
COLLAR = rgb("#8A5A34")
COLLAR_DARK = rgb("#5E3B20")
RED_GLOW = rgb("#FF3B3B")
TEAR = rgb("#7CC4F8")
HEART = rgb("#FF6B8A")
ACCENT = rgb("#E04545")
ZZZ = rgb("#6B9BD2")
BUBBLE = rgb("#BFE3FF")
BLANKET = rgb("#A8C5E2")
BLANKET_DARK = rgb("#7FA3C9")
JUICE = rgb("#D9403A")
JUICE_LIGHT = rgb("#F7F1E8")
LEAF = rgb("#5EB85E")
SHIMMER = rgb("#B9E6FF")
# костюмы
OLIVE, OLIVE_D = rgb("#727C4C"), rgb("#515836")
RAD_Y = rgb("#F2C230")
DUTY, DUTY_RED = rgb("#3A3A40"), rgb("#B8322E")
FREE, FREE_L, FREE_D = rgb("#5E8E3E"), rgb("#8DB357"), rgb("#3E6328")
SEVA, SEVA_GRAY = rgb("#E39E36"), rgb("#6B6E74")
TRACK, TRACK_W = rgb("#2F4FA8"), rgb("#F4F6FA")
FUR, FUR_L = rgb("#7A5A3E"), rgb("#CDBB9F")
STAR = rgb("#D23A30")
RUBBER, RUBBER_D = rgb("#596057"), rgb("#3C423B")
GLASS = rgb("#A6CFC9")
METAL = rgb("#8D938A")

OUT_W = 4.0
HEAD_K = 88  # голова рисуется крупно и ужимается трансформом
TORSO_KX, TORSO_KY = 88, 84
GROUND = 200.0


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


def taper(pts, w0, w1):
    """Центральная линия → замкнутая сужающаяся фигура (щупальце, коготь)."""
    n = len(pts)
    left, right = [], []
    for i, (x, y) in enumerate(pts):
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / ln, dx / ln
        w = (w0 + (w1 - w0) * i / (n - 1)) / 2
        left.append((r1(x + nx * w), r1(y + ny * w)))
        right.append((r1(x - nx * w), r1(y - ny * w)))
    tip = pts[-1]
    a = pts[-2]
    dx, dy = tip[0] - a[0], tip[1] - a[1]
    ln = math.hypot(dx, dy) or 1.0
    cap = (r1(tip[0] + dx / ln * w1 * 0.6), r1(tip[1] + dy / ln * w1 * 0.6))
    return smooth(left + [cap] + right[::-1], closed=True, tension=0.35)


# ---------- голова (центр 0,0; 108×94): большой купол черепа, узкая челюсть ----------
HEAD = [(0, -48), (30, -45), (49, -29), (54, -7), (49, 13), (38, 28), (22, 40), (0, 46), (-22, 40), (-38, 28), (-49, 13), (-54, -7), (-49, -29), (-30, -45)]
HEAD_SIDE = [(-8, -54), (22, -49), (40, -33), (45, -16), (44, -6), (49, 4), (48, 15), (44, 28), (32, 40), (10, 45), (-18, 42), (-42, 28), (-55, 2), (-52, -26), (-34, -47)]


def head_shape(view):
    return sh(smooth(HEAD_SIDE if view == "side" else HEAD, closed=True, tension=0.42))


def head_marks(view):
    """Морщины лба, носовая перегородка, пятна на коже."""
    if view == "back":
        return stack("marks", [gr("spots", [el(-26, -24, 9, 7), el(30, -8, 7, 5), el(-36, 10, 6, 5), el(14, -36, 6, 5)], fl=SPOT)])
    if view == "side":
        return stack("marks", [
            gr("spots", [el(-24, -26, 9, 7), el(-38, 6, 7, 5), el(-8, -40, 6, 5), el(6, 26, 5, 4)], fl=SPOT),
            gr("wr", [sh(smooth([(14, -32), (26, -34), (36, -30)], closed=False, tension=0.5)),
                      sh(smooth([(18, -24), (28, -26), (38, -22)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
            gr("cheek", [sh(smooth([(14, 14), (20, 24), (30, 30)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
            gr("nostril", [sh(poly([(46, 13), (43, 16)]))], stc=INK, sw=2.0),
        ])
    return stack("marks", [
        gr("spots", [el(32, -30, 9, 7), el(-40, -14, 7, 5), el(42, 8, 5, 4)], fl=SPOT),
        gr("wr", [sh(smooth([(-16, -33), (0, -36), (16, -33)], closed=False, tension=0.5)),
                  sh(smooth([(-11, -27), (0, -29), (11, -27)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
        gr("nose", [sh(smooth([(-3, -6), (-2, 3), (-5, 10)], closed=False, tension=0.5)), sh(smooth([(3, -6), (2, 3), (5, 10)], closed=False, tension=0.5))], stc=SHADE, sw=2.0),
        gr("nostrils", [el(-3.5, 13, 3, 2.2), el(3.5, 13, 3, 2.2)], fl=INK),
    ])


def head_glint(view):
    if view == "back":
        return gr("glint", [sh(smooth([(-34, -18), (-30, -32), (-18, -42)], closed=False, tension=0.5))], stc=GLINT, sw=5)
    if view == "side":
        return stack("glint", [gr("streak", [sh(smooth([(-40, -16), (-34, -34), (-18, -46)], closed=False, tension=0.5))], stc=GLINT, sw=5),
                               gr("dot", [el(-44, -4, 5, 5)], fl=GLINT)])
    return stack("glint", [gr("streak", [sh(smooth([(-44, -14), (-40, -28), (-28, -40)], closed=False, tension=0.5))], stc=GLINT, sw=4.6),
                           gr("dot", [el(-47, -2, 4.5, 4.5)], fl=GLINT)])


def eye_xs(view):
    return [30] if view == "side" else [-21, 21]


EYE_Y = 2


def sockets(view, closed=False):
    """Запавшие глазницы: тёмное кольцо и мешок под глазом."""
    if view == "side":
        ring = [el(29, EYE_Y, 22, 28)]
        bags = [sh(smooth([(20, 17), (29, 21), (38, 16)], closed=False, tension=0.5))]
    else:
        ring = [el(x, EYE_Y, 33, 30) for x in (-21, 21)]
        bags = [sh(smooth([(x - 12, 18), (x, 22), (x + 12, 18)], closed=False, tension=0.5)) for x in (-21, 21)]
    return stack("sockets", [gr("ring", ring, fl=SHADE if closed else SOCKET), gr("bags", bags, stc=SHADE, sw=2.2)])


def brows(view, kind="worry"):
    """worry — внутренние концы приподняты (жалобно-хмуро); angry — опущены."""
    out = []
    for x in eye_xs(view):
        s = 1 if (view == "side" or x > 0) else -1
        if kind == "angry":
            pts = [(x - s * 13, -11), (x, -15), (x + s * 15, -18)]
        elif kind == "sad":
            pts = [(x - s * 13, -20), (x, -18), (x + s * 15, -11)]
        else:
            pts = [(x - s * 13, -16), (x, -18.5), (x + s * 16, -14)]
        out.append(sh(smooth(pts, closed=False, tension=0.5)))
    parts = [gr("brows", out, stc=INK, sw=2.8)]
    if view != "side" and kind != "sad":
        parts.append(gr("furrow", [sh(poly([(-4, -17), (-3, -9)])), sh(poly([(4, -17), (3, -9)]))], stc=SHADE, sw=2.2))
    return stack("brow", parts)


def eyes_open(view, n=None, big=False):
    w, h = (19, 24) if view == "side" else (25, 25)
    if big:
        w, h = w + 2, h + 2
    xs = eye_xs(view)
    t = tr(p=[0, EYE_Y], a=[0, EYE_Y], s=loop(n, (0, [100, 100]), (0.8, [100, 100]), (0.84, [100, 6]), (0.88, [100, 100]), (1, [100, 100]), ease=LIN)) if n else tr()
    gl = []
    for x in xs:
        gl += [el(x - 5, EYE_Y - 5, 8.5 if big else 7.5, 8.5 if big else 7.5), el(x + 5, EYE_Y + 6, 3.4, 3.4)]
    return stack("eyes", [gr("ball", [el(x, EYE_Y, w, h) for x in xs], fl=EYE, stc=INK, sw=2.0), gr("eye_glint", gl, fl=WHITE)], t=t)


def lids(view, up=True):
    xs = eye_xs(view)
    d = -5 if up else 4
    arcs = [sh(smooth([(x - 9, 4 - d * 0.2), (x, 4 + d), (x + 9, 4 - d * 0.2)], closed=False, tension=0.5)) for x in xs]
    return gr("eyes", arcs, stc=INK, sw=3.0)


def x_eyes(view):
    out = []
    for x in eye_xs(view):
        out += [sh(poly([(x - 6, -4), (x + 6, 8)])), sh(poly([(x + 6, -4), (x - 6, 8)]))]
    return gr("x", out, stc=EYE, sw=3.4)


def lashes(view):
    out = []
    for x in eye_xs(view):
        sgn = 1 if (view == "side" or x > 0) else -1
        ox = x + sgn * (13 if view != "side" else 9)
        out += [sh(poly([(ox, -6), (ox + sgn * 4, -10)])), sh(poly([(ox + sgn * 1.5, -2), (ox + sgn * 6, -3.5)]))]
    return gr("sex:f", out, stc=INK, sw=2.2)


def mouth_pos(view):
    return (44, 24) if view == "side" else (0, 24)


# Щупальца: (корень, центральная линия от корня, ширина у корня, ширина у кончика)
TENT_FRONT = [
    ((12, 25), [(0, 0), (6, 9), (9, 18), (14, 25), (21, 27), (24, 22)], 9.0, 3.2),
    ((7, 31), [(0, 0), (2, 9), (3, 17), (6, 24), (10, 25)], 8.4, 3.0),
    ((2.5, 33), [(0, 0), (0, 8), (-1, 15), (1, 21)], 8.0, 2.8),
]
TENT_SIDE = [
    ((36, 30), [(0, 0), (-1, 9), (-4, 17), (-2, 23), (3, 24)], 8.4, 3.0),
    ((42, 31), [(0, 0), (2, 9), (2, 17), (6, 22)], 8.0, 2.8),
    ((44, 26), [(0, 0), (6, 8), (10, 17), (15, 23), (21, 22)], 8.8, 3.1),
]


def tentacles(view, n, amp=8, speed=1, spread=0):
    if view == "back":
        # из-за черепа торчат только кончики крайних щупалец
        tips = []
        for s in (-1, 1):
            pts = [(s * 36, 28), (s * 44, 36), (s * 52, 42), (s * 58, 40)]
            tips.append(sh(taper(pts, 7, 2.6)))
        return gr("tent_back", tips, fl=TENT, stc=INK, sw=2.4)
    if view == "side":
        spec = [(root, pts, w0, w1, 1) for root, pts, w0, w1 in TENT_SIDE]
    else:
        spec = []
        for root, pts, w0, w1 in TENT_FRONT:
            spec.append(((-root[0], root[1]), mx(pts), w0, w1, -1))
            spec.append((root, pts, w0, w1, 1))
    out = []
    for i, (root, pts, w0, w1, side) in enumerate(spec):
        path = sh(taper(pts, w0, w1))
        ph = (i * 0.23) % 1
        base = side * spread
        if amp and n:
            keys = [(0, r1(base + amp * math.sin(2 * math.pi * ph)))]
            for k in range(1, 3):
                f = k / 2
                keys.append((round(f * n), r1(base + amp * math.sin(2 * math.pi * (ph + f * speed)))))
            r = kf(keys, EASE)
        else:
            r = st(base)
        out.append({"ty": "gr", "nm": f"t{i}", "it": [path, stroke(INK, 2.4), fill(TENT), tr(p=list(root), r=r)]})
    return stack("tentacles", out)


def mouth(view, kind="o"):
    mx_, my = mouth_pos(view)
    if kind == "wide":
        return gr("mouth", [el(mx_, my + 1, 15, 14)], fl=MOUTH, stc=INK, sw=2.4)
    if kind == "smile":
        return gr("mouth", [sh(smooth([(mx_ - 7, my - 2), (mx_ - 4, my + 4), (mx_ + 4, my + 4), (mx_ + 7, my - 2)], closed=True, tension=0.4))], fl=MOUTH, stc=INK, sw=2.4)
    if kind == "sad":
        return gr("mouth", [sh(smooth([(mx_ - 6, my + 4), (mx_, my - 1), (mx_ + 6, my + 4), (mx_, my + 2)], closed=True, tension=0.4))], fl=MOUTH, stc=INK, sw=2.4)
    if view == "side":
        return gr("mouth", [el(mx_, my, 7, 10)], fl=MOUTH, stc=INK, sw=2.2)
    return gr("mouth", [el(mx_, my, 11, 11)], fl=MOUTH, stc=INK, sw=2.4)


def face(kind, view="front", n=None):
    if view == "back":
        return None
    parts = []
    if kind == "normal":
        parts += [sockets(view), eyes_open(view, n), brows(view), mouth(view)]
    elif kind == "happy":
        parts += [sockets(view, True), lids(view, True), brows(view), mouth(view, "smile")]
    elif kind == "sleep":
        parts += [sockets(view, True), lids(view, False), brows(view), mouth(view)]
    elif kind == "sad":
        xs = eye_xs(view)
        parts += [sockets(view), eyes_open(view, None, big=True), brows(view, "sad"), mouth(view, "sad"),
                  gr("streams", [sh(poly([(x, 16), (x + (-1 if x < 0 else 1), 34)])) for x in xs], stc=TEAR, sw=3.4)]
    elif kind == "sick":
        parts += [sockets(view), x_eyes(view), brows(view, "sad"), mouth(view, "sad")]
    elif kind == "hungry":
        parts += [sockets(view), eyes_open(view, n, big=True), brows(view), mouth(view, "wide")]
    elif kind == "angry":
        parts += [sockets(view), eyes_open(view, n), brows(view, "angry"), mouth(view, "wide")]
    parts.append(lashes(view))
    return stack("face", parts)


# ---------- головные уборы и маска (координаты головы) ----------
def acc_santa(view):
    if view == "back":
        t = headwear_transform(-4, -39, sx=-100, r=6)
    elif view == "side":
        t = headwear_transform(-8, -44, r=-12)
    else:
        t = headwear_transform(4, -39, r=-7)
    return santa_hat_group(width=80.0, sw=3.2, transform=t)


def acc_ushanka(view):
    dx = -6 if view == "side" else 0
    dome = [(-46 + dx, -32), (-40 + dx, -52), (-18 + dx, -64), (dx, -66), (18 + dx, -64), (40 + dx, -52), (46 + dx, -32), (dx, -36)]
    band = [(-52, -42), (-28, -50), (0, -52), (28, -50), (52, -42), (54, -27), (28, -33), (0, -34), (-28, -33), (-54, -27)]
    band = [(x + dx, y) for x, y in band]
    parts = [gr("dome", [sh(smooth(dome, closed=True, tension=0.38))], fl=FUR, stc=INK, sw=3.4)]
    if view == "side":
        parts.insert(0, gr("flap", [el(-30, -6, 20, 40)], fl=FUR_L, stc=INK, sw=3.2))
    else:
        parts.insert(0, gr("flaps", [el(-51, -8, 19, 40), el(51, -8, 19, 40)], fl=FUR_L, stc=INK, sw=3.2))
    parts.append(gr("band", [sh(smooth(band, closed=True, tension=0.3))], fl=FUR_L, stc=INK, sw=3.4))
    if view != "back":
        sx = 10 if view == "side" else 0
        star = [(sx + 8 * math.cos(math.radians(-90 + 36 * k)) * (1 if k % 2 == 0 else 0.45),
                 -42 + 8 * math.sin(math.radians(-90 + 36 * k)) * (1 if k % 2 == 0 else 0.45)) for k in range(10)]
        parts.append(gr("star", [sh(poly([(r1(x), r1(y)) for x, y in star], closed=True))], fl=STAR, stc=INK, sw=1.6))
    return stack("acc:ushanka", parts)


def acc_gasmask(view):
    if view == "back":
        strap = smooth([(-52, 0), (0, -8), (52, 0)], closed=False, tension=0.5)
        return stack("acc:gasmask", [{"ty": "gr", "nm": "strap", "it": [sh(strap), stroke(RUBBER, 3.6), stroke(INK, 7), tr()]}])
    if view == "side":
        mask = [(14, -16), (38, -18), (50, -2), (54, 18), (48, 36), (26, 42), (12, 30), (8, 8)]
        return stack("acc:gasmask", [
            {"ty": "gr", "nm": "strap", "it": [sh(poly([(12, -4), (-52, -2)])), stroke(RUBBER_D, 3), stroke(INK, 6), tr()]},
            gr("mask", [sh(smooth(mask, closed=True, tension=0.36))], fl=RUBBER, stc=INK, sw=3.2),
            gr("ring", [el(31, 3, 26, 30)], fl=METAL, stc=INK, sw=3.0),
            gr("glass", [el(31, 3, 18, 22)], fl=GLASS),
            gr("shine", [el(27, -2, 5, 5)], fl=WHITE),
            gr("filter", [sh(smooth([(44, 30), (56, 28), (62, 40), (54, 50), (42, 46)], closed=True, tension=0.3))], fl=RUBBER_D, stc=INK, sw=3.0),
            gr("ribs", [sh(poly([(48, 34), (56, 32)])), sh(poly([(49, 40), (58, 38)]))], stc=METAL, sw=2.0),
        ])
    mask = [(-46, -14), (-24, -21), (0, -19), (24, -21), (46, -14), (50, 8), (40, 28), (18, 40), (0, 42), (-18, 40), (-40, 28), (-50, 8)]
    return stack("acc:gasmask", [
        gr("mask", [sh(smooth(mask, closed=True, tension=0.38))], fl=RUBBER, stc=INK, sw=3.2),
        gr("ring", [el(-21, 3, 34, 32), el(21, 3, 34, 32)], fl=METAL, stc=INK, sw=3.0),
        gr("glass", [el(-21, 3, 24, 23), el(21, 3, 24, 23)], fl=GLASS),
        gr("shine", [el(-27, -3, 6, 6), el(15, -3, 6, 6)], fl=WHITE),
        gr("filter", [sh(smooth([(-13, 32), (13, 32), (15, 46), (0, 52), (-15, 46)], closed=True, tension=0.3))], fl=RUBBER_D, stc=INK, sw=3.0),
        gr("ribs", [sh(poly([(-10, 39), (10, 39)])), sh(poly([(-10, 45), (10, 45)]))], stc=METAL, sw=2.0),
    ])


def head_accessories(view):
    return [acc_gasmask(view), acc_ushanka(view), acc_santa(view)]


# ---------- торс (центр 0,0): пухлое младенческое тело с пузиком ----------
TORSO = [(0, -27), (16, -26), (30, -20), (36, -6), (39, 10), (32, 24), (14, 30), (0, 31), (-14, 30), (-32, 24), (-39, 10), (-36, -6), (-30, -20), (-16, -26)]
TORSO_SIDE = [(-8, -27), (10, -27), (18, -18), (26, -2), (31, 13), (25, 26), (8, 31), (-10, 30), (-20, 22), (-22, 6), (-20, -12)]
JACKET = [(0, -29), (17, -28), (32, -22), (38, -7), (41, 9), (37, 20), (18, 24), (0, 25), (-18, 24), (-37, 20), (-41, 9), (-38, -7), (-32, -22), (-17, -28)]
JACKET_SIDE = [(-9, -29), (11, -29), (20, -19), (28, -3), (33, 12), (28, 22), (8, 25), (-12, 25), (-22, 18), (-24, 4), (-22, -13)]
NECK = [(-14, -36), (14, -36), (15, -22), (-15, -22)]


def torso_shape(view):
    return sh(smooth(TORSO_SIDE if view == "side" else TORSO, closed=True, tension=0.4))


def torso_details(view):
    if view == "back":
        return stack("back", [gr("spots", [el(20, -4, 7, 5), el(-24, 10, 6, 4)], fl=SPOT),
                              gr("blades", [sh(smooth([(-24, -16), (-14, -8), (-12, 2)], closed=False, tension=0.5)),
                                            sh(smooth([(24, -16), (14, -8), (12, 2)], closed=False, tension=0.5)),
                                            sh(smooth([(-2, 16), (-14, 26), (-26, 22)], closed=False, tension=0.5)),
                                            sh(smooth([(2, 16), (14, 26), (26, 22)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
                              gr("spine", [el(0, y, 6 - k * 0.6, 8 - k * 0.6) for k, y in enumerate([-18, -9, 0, 9])], fl=SHADE)])
    if view == "side":
        return stack("belly", [gr("spots", [el(-6, -10, 6, 5), el(-12, 14, 5, 4)], fl=SPOT),
                               gr("line", [sh(smooth([(14, 0), (22, 12), (20, 24)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
                               gr("ridge", [el(-21, y, 5, 6) for y in (-14, -4, 6, 16)], fl=SHADE, stc=INK, sw=1.6)])
    return stack("belly", [gr("spots", [el(22, -8, 7, 5), el(-26, 6, 6, 4)], fl=SPOT),
                           gr("folds", [sh(smooth([(-22, -12), (-14, -6), (-6, -9)], closed=False, tension=0.5)),
                                        sh(smooth([(22, -12), (14, -6), (6, -9)], closed=False, tension=0.5)),
                                        sh(smooth([(-20, 21), (0, 27), (20, 21)], closed=False, tension=0.5))], stc=SHADE, sw=2.2),
                           gr("navel", [sh(smooth([(-3, 11), (0, 14), (3, 11)], closed=False, tension=0.5))], stc=SHADE, sw=2.2)])


COSTUMES = ("stalker", "duty", "freedom", "seva", "bandit")
COSTUME_BASE = {"stalker": OLIVE, "duty": DUTY, "freedom": FREE, "seva": SEVA, "bandit": TRACK}


def costume(cid, view):
    jk = sh(smooth(JACKET_SIDE if view == "side" else JACKET, closed=True, tension=0.38))
    parts = [gr("jacket", [jk], fl=COSTUME_BASE[cid], stc=INK, sw=3.4)]
    front = view == "front"
    if cid == "stalker":
        parts.append(gr("hood", [sh(smooth([(-26, -28), (0, -34), (26, -28), (22, -21), (0, -25), (-22, -21)], closed=True, tension=0.35))], fl=OLIVE_D, stc=INK, sw=2.6))
        if front:
            parts += [gr("zip", [sh(poly([(0, -22), (0, 23)]))], stc=OLIVE_D, sw=2.6),
                      gr("patch", [el(-19, -11, 12, 12)], fl=RAD_Y, stc=INK, sw=1.6),
                      gr("rad", [el(-19, -13.5, 3.2, 3.2), el(-21.5, -9.3, 3.2, 3.2), el(-16.5, -9.3, 3.2, 3.2)], fl=INK)]
    elif cid == "duty":
        if front:
            parts += [gr("plates", [sh(poly([(-32, -15), (-6, -19), (-6, 17), (-32, 19)], closed=True)), sh(poly([(6, -19), (32, -15), (32, 19), (6, 17)], closed=True))], fl=DUTY_RED, stc=INK, sw=2.4),
                      gr("shield", [sh(smooth([(-4, -11), (4, -11), (4, -3), (0, 2), (-4, -3)], closed=True, tension=0.2))], fl=WHITE, stc=INK, sw=1.4)]
        elif view == "back":
            parts.append(gr("plates", [sh(poly([(-28, -17), (28, -17), (28, 15), (-28, 15)], closed=True))], fl=DUTY_RED, stc=INK, sw=2.4))
        else:
            parts.append(gr("plates", [sh(poly([(4, -20), (24, -14), (26, 16), (6, 18)], closed=True))], fl=DUTY_RED, stc=INK, sw=2.4))
    elif cid == "freedom":
        parts += [gr("camo_l", [el(-20, -8, 14, 9), el(16, 10, 16, 8)], fl=FREE_L),
                  gr("camo_d", [el(-8, 12, 12, 8), el(20, -14, 10, 7)], fl=FREE_D)]
        if front:
            parts.append(gr("zip", [sh(poly([(0, -22), (0, 23)]))], stc=FREE_D, sw=2.6))
    elif cid == "seva":
        parts += [gr("band", [sh(poly([(-40, -2), (40, -2), (41, 6), (-41, 6)], closed=True))], fl=SEVA_GRAY, stc=INK, sw=2.2),
                  gr("collar", [sh(smooth([(-28, -27), (0, -34), (28, -27), (25, -19), (0, -23), (-25, -19)], closed=True, tension=0.35))], fl=SEVA_GRAY, stc=INK, sw=2.6)]
    elif cid == "bandit":
        parts.append(gr("collar", [sh(smooth([(-20, -29), (0, -23), (20, -29), (16, -21), (0, -17), (-16, -21)], closed=True, tension=0.3))], fl=TRACK, stc=INK, sw=2.4))
        if front:
            parts.append(gr("zip", [sh(poly([(0, -20), (0, 24)]))], stc=TRACK_W, sw=2.4))
    return stack(f"acc:{cid}", parts)


def sleeve(cid):
    s = sh(smooth([(-9.5, -5), (9.5, -5), (10.5, 10), (9, 22), (-7.5, 22), (-9.5, 10)], closed=True, tension=0.3))
    if cid == "bandit":
        return stack(f"acc:{cid}", [gr("sleeve", [s], fl=COSTUME_BASE[cid], stc=INK, sw=3.0),
                                    gr("stripes", [sh(poly([(-3, -3), (-2, 21)])), sh(poly([(1, -3), (2, 21)])), sh(poly([(5, -3), (5.5, 21)]))], stc=TRACK_W, sw=1.6)])
    return gr(f"acc:{cid}", [s], fl=COSTUME_BASE[cid], stc=INK, sw=3.0)


def collar(view):
    if view == "side":
        band = smooth([(-14, -28), (0, -25), (15, -24)], closed=False, tension=0.5)
        tag = (14, -17)
    elif view == "back":
        band = smooth([(-17, -26), (0, -27), (17, -26)], closed=False, tension=0.5)
        tag = None
    else:
        band = smooth([(-17, -27), (0, -22), (17, -27)], closed=False, tension=0.5)
        tag = (0, -15)
    parts = [{"ty": "gr", "nm": "band", "it": [sh(band), stroke(COLLAR, 6), stroke(INK, 9.6), tr()]}]
    if view == "front":
        parts.append(gr("studs", [el(-11, -25, 2.4, 2.4), el(11, -25, 2.4, 2.4)], fl=COLLAR_DARK))
    if tag:
        parts += [gr("ring", [el(tag[0], tag[1] - 4.5, 4, 4)], stc=GOLD_D, sw=1.6),
                  gr("tag", [el(tag[0], tag[1], 9, 9)], fl=GOLD, stc=INK, sw=2.0)]
    return stack("acc:collar", parts)


# ---------- руки и ноги ----------
ARM = [(-8, -1), (0, -8), (8, -1), (9, 10), (7.5, 22), (6, 30), (-4, 30), (-6.5, 22), (-8, 10)]
CLAWS = [[(-4, 35), (-7, 44)], [(1, 36), (1, 46)], [(6, 35), (9, 43)]]


def arm_group(name, p, r):
    claws = gr("claws", [sh(poly(c)) for c in CLAWS], stc=INK, sw=2.6)
    items = [claws,
             gr("hand", [el(1, 32, 15, 10)], fl=SKIN, stc=INK, sw=3.0),
             gr("arm", [sh(smooth(ARM, closed=True, tension=0.3))], fl=SKIN, stc=INK, sw=3.0)]
    items += [sleeve(c) for c in COSTUMES]
    return stack(name, items, t=tr(p=p, r=r))


LEG = [(-12, -8), (12, -8), (14, 6), (12, 14), (16, 18), (16, 22), (-16, 22), (-16, 18), (-12, 14), (-14, 6)]
TOES = [[(-9, 21), (-11, 25)], [(0, 22), (0, 26)], [(9, 21), (11, 25)]]


def leg_group(name, p, r):
    toes = gr("toes", [sh(poly(c)) for c in TOES], stc=INK, sw=2.6)
    return stack(name, [toes, gr("leg", [sh(smooth(LEG, closed=True, tension=0.3))], fl=SKIN, stc=INK, sw=3.2)], t=tr(p=p, r=r))


# ---------- риг ----------
DEF = {"body": (100, 152), "br": 0, "bs": [100, 100], "head": (100, 88), "hr": 0,
       "aL": (70, 136, 12), "aR": (130, 136, -12), "lL": (84, 178, 0), "lR": (116, 178, 0)}


def S(**kw):
    s = dict(DEF)
    s.update(kw)
    return s


def build(n, keys, view="front", face_group=None, head_extra=(), body_extra=(), ease=EASE, amp=8, speed=1,
          spread=0, t=None, name="sucker"):
    frames = [round(f * n) for f, _ in keys]
    sts = [s for _, s in keys]

    def P(k):
        return anim([[r1(s[k][0]), r1(s[k][1])] for s in sts], frames, ease, 0.4)

    def R(k, idx=None):
        return anim([r1(s[k][idx] if idx is not None else s[k]) for s in sts], frames, ease, 0.8)

    torso_items = [gr("neck", [sh(smooth(NECK, closed=True, tension=0.2))], fl=SKIN, stc=INK, sw=3.2),
                   gr("torso", [torso_shape(view)], fl=SKIN, stc=INK, sw=OUT_W),
                   torso_details(view)]
    torso_items += [costume(c, view) for c in COSTUMES]
    torso_items += [collar(view)] + list(body_extra)
    torso_in = stack("torso_in", torso_items, t=tr(s=[TORSO_KX, TORSO_KY]))
    torso = stack("torso", [torso_in], t=tr(p=P("body"), a=[0, 0], r=R("br"), s=P("bs")))

    legs = [leg_group("legL", P("lL"), R("lL", 2)), leg_group("legR", P("lR"), R("lR", 2))]
    arms = [arm_group("armL", P("aL"), R("aL", 2)), arm_group("armR", P("aR"), R("aR", 2))]

    tn = tentacles(view, n, amp, speed, spread=spread)
    head_items = []
    if view == "back":
        head_items.append(tn)
    head_items += [gr("head", [head_shape(view)], fl=SKIN, stc=INK, sw=OUT_W), head_marks(view), head_glint(view)]
    if view != "back":
        head_items.append(tn)
    if face_group:
        head_items.append(face_group)
    head_items += list(head_extra) + head_accessories(view)
    head = stack("head", head_items, t=tr(p=P("head"), r=R("hr"), s=[HEAD_K, HEAD_K]))

    if view == "back":
        order = arms + legs + [torso, head]
    elif view == "side":
        order = [legs[0], arms[0], legs[1], torso, arms[1], head]
    else:
        order = legs + [torso] + arms + [head]
    return stack(name, order, t=t)


# ---------- эффекты ----------
def rise(name, items, x, y, n, start, dx=6, dy=-40, fl_=None, stc=None, sw=2.0, s0=60):
    f0, f1 = start, min(n, start + n // 2)
    o = kf([(0, 0), (f0, 0), (f0 + 3, 100), (f1 - 4, 100), (f1, 0), (n, 0)], LIN)
    p = kf([(0, [x, y]), (f0, [x, y]), (f1, [x + dx, y + dy]), (n, [x + dx, y + dy])], LIN)
    s = kf([(0, [s0, s0]), (f0, [s0, s0]), (f0 + 6, [100, 100]), (n, [100, 100])], LIN)
    return gr(name, items, fl=fl_, stc=stc, sw=sw, t=tr(p=p, s=s, o=o))


def pop(name, items, x, y, n, a, b, fl_=None, stc=None, sw=2.0):
    s = kf([(0, [0, 0]), (a, [0, 0]), (a + 4, [120, 120]), (a + 7, [100, 100]), (b - 4, [100, 100]), (b, [0, 0]), (n, [0, 0])], EASE)
    return gr(name, items, fl=fl_, stc=stc, sw=sw, t=tr(p=[x, y], s=s))


def sparkle(s=1.0):
    return sh(poly([(0, -7 * s), (1.7 * s, -1.7 * s), (7 * s, 0), (1.7 * s, 1.7 * s), (0, 7 * s), (-1.7 * s, 1.7 * s), (-7 * s, 0), (-1.7 * s, -1.7 * s)], closed=True))


def anger():
    out = []
    for sx, sy in [(1, 1), (-1, 1), (1, -1), (-1, -1)]:
        out.append(sh(smooth([(2.5 * sx, 8 * sy), (2.5 * sx, 2.5 * sy), (8 * sx, 2.5 * sy)], closed=False, tension=0.5)))
    return out


def drop(s=1.0):
    return sh(smooth([(0, -5 * s), (3.2 * s, 1 * s), (0, 4.2 * s), (-3.2 * s, 1 * s)], closed=True, tension=0.35))


def doc_(n, groups):
    from kit import doc
    return doc("pose", n, groups)


# ---------- позы ----------
def pose_sit():
    n = 72
    a = S()
    b = S(head=(100, 90), hr=-4, bs=[101, 98], aL=(70, 137, 16), aR=(130, 137, -16))
    c = S(head=(100, 87), hr=4, bs=[101, 98], aL=(70, 137, 14), aR=(130, 137, -18))
    w = build(n, [(0, a), (0.3, b), (0.65, c), (1, a)], face_group=face("normal", n=n), amp=7)
    return doc_(n, [w])


def pose_purr():
    n = 48
    L = S(head=(93, 87), hr=-10, body=(98, 152), br=-4, aL=(68, 134, 34), aR=(128, 136, -6))
    R = S(head=(107, 87), hr=10, body=(102, 152), br=4, aL=(72, 136, 6), aR=(132, 134, -34))
    w = build(n, [(0, L), (0.5, R), (1, L)], face_group=face("happy"), amp=14, speed=2)
    fx = [rise("heart1", [heart(0, 0, 1.0)], 34, 72, n, 2, -8, -34, fl_=HEART, stc=INK, sw=2.0),
          rise("heart2", [heart(0, 0, 0.8)], 166, 64, n, 24, 8, -34, fl_=HEART, stc=INK, sw=2.0),
          pop("spark1", [sparkle(1.0)], 26, 120, n, 8, 24, fl_=GOLD, stc=INK, sw=1.6)]
    return doc_(n, [w] + fx)


def pose_walk():
    n = 30
    keys = []
    for k in range(5):
        f = k / 4
        ph = 2 * math.pi * f
        bob = abs(math.sin(ph)) * 3
        lx = 100 + 10 * math.sin(ph)
        rx = 100 - 10 * math.sin(ph)
        llift = max(0, math.cos(ph)) * 5
        rlift = max(0, -math.cos(ph)) * 5
        keys.append((f, S(body=(100, 152 - bob), head=(100, 88 - bob), hr=2,
                          lL=(lx, 178 - llift, -14 * math.sin(ph)), lR=(rx, 178 - rlift, 14 * math.sin(ph)),
                          aL=(98, 136 - bob, -26 * math.sin(ph)), aR=(104, 136 - bob, 26 * math.sin(ph)))))
    w = build(n, keys, view="side", face_group=face("normal", "side", n), amp=12, speed=2)
    return doc_(n, [w])


LYING = dict(body=(130, 178), br=-90, bs=[62, 100], aL=(62, 176, -90), aR=(80, 178, -90))


def pose_lie():
    n = 72
    a = S(**LYING, head=(68, 157), hr=-6, lL=(154, 172, -100), lR=(158, 190, -80))
    b = S(**LYING, head=(68, 158), hr=-3, lL=(154, 172, -112), lR=(158, 190, -70))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("normal", n=n), amp=6)
    return doc_(n, [w])


def pose_sleep():
    n = 90
    s = S(**LYING, head=(70, 159), hr=-12, lL=(154, 176, -100), lR=(160, 192, -84))
    bub = kf([(0, [30, 30]), (45, [100, 100]), (90, [30, 30])], EASE)
    bubble = gr("snot", [el(0, 0, 12, 12)], stc=BUBBLE, sw=1.8, t=tr(p=[-10, 16], s=bub))
    bubble["it"].insert(-1, fill_o(WHITE, 45))
    breath = kf([(0, [100, 100]), (45, [101.5, 97.5]), (90, [100, 100])], EASE)
    w = build(n, [(0, s), (1, s)], face_group=face("sleep"), head_extra=[bubble], amp=3,
              t=tr(p=[100, 200], a=[100, 200], s=breath))
    z1 = rise("z1", [z_letter(1.1)], 108, 104, n, 4, 10, -38, stc=ZZZ, sw=3.0)
    z2 = rise("z2", [z_letter(0.8)], 122, 112, n, 48, 12, -32, stc=ZZZ, sw=2.4)
    return doc_(n, [w, z1, z2])


def pose_belly():
    n = 72
    a = S(body=(100, 155), bs=[118, 108], head=(100, 90), lL=(80, 180, 22), lR=(120, 180, -22),
          aL=(68, 139, -34), aR=(132, 139, 34))
    b = S(body=(100, 155), bs=[121, 106], head=(100, 91), hr=-4, lL=(80, 180, 22), lR=(120, 180, -22),
          aL=(68, 141, -24), aR=(132, 139, 42))
    breath = kf([(0, [100, 100]), (36, [101.5, 98.5]), (72, [100, 100])], EASE)
    w = build(n, [(0, a), (0.25, b), (0.5, a), (0.75, b), (1, a)], face_group=face("happy"), amp=7, t=tr(p=[100, 200], a=[100, 200], s=breath))
    return doc_(n, [w, rise("heart", [heart(0, 0, 0.9)], 160, 80, n, 20, 6, -30, fl_=HEART, stc=INK, sw=2.0)])


def pose_scratch():
    n = 32
    up = S(body=(96, 155), br=10, head=(110, 100), hr=14, aL=(94, 140, -30), aR=(124, 142, -44), lL=(82, 178, 0), lR=(114, 178, 0))
    dn = S(body=(98, 156), br=14, head=(114, 104), hr=18, aL=(98, 144, -14), aR=(128, 146, -30), lL=(82, 178, 0), lR=(114, 178, 0))
    w = build(n, [(0, up), (0.25, dn), (0.5, up), (0.75, dn), (1, up)], face_group=face("hungry", n=n), amp=14, speed=2)
    marks_o = kf([(0, 20), (8, 100), (16, 30), (24, 100), (32, 20)], EASE)
    marks = gr("marks", [sh(poly([(150, 203), (155, 216)])), sh(poly([(160, 204), (165, 218)])), sh(poly([(170, 203), (174, 214)]))], stc=INK, sw=2.8, t=tr(o=marks_o))
    return doc_(n, [w, marks])


def pose_bury():
    """Стелс: кровосос уходит в невидимость — остаются только красные глаза."""
    n = 90
    a = S()
    b = S(head=(100, 90), hr=-4, aL=(70, 136, 26), aR=(130, 136, -26))
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("angry", n=n), amp=10)
    w["it"][-1]["o"] = kf([(0, 100), (16, 100), (26, 8), (64, 8), (76, 100), (90, 100)], EASE)
    eo = kf([(0, 0), (20, 0), (28, 100), (62, 100), (70, 0), (90, 0)], LIN)
    eyes = gr("ghost_eyes", [el(81.5, 90, 10, 8), el(118.5, 90, 10, 8)], fl=RED_GLOW, t=tr(o=eo))
    glow = gr("ghost_glow", [el(81.5, 90, 24, 18), el(118.5, 90, 24, 18)], t=tr(o=eo))
    glow["it"].insert(-1, fill_o(RED_GLOW, 30))
    so = kf([(0, 0), (20, 0), (28, 80), (40, 30), (52, 80), (62, 30), (70, 0), (90, 0)], LIN)
    waves = []
    for y in (66, 122, 168):
        pts = [(62 + i * 11, y + (3 if i % 2 else -3)) for i in range(8)]
        waves.append(sh(smooth(pts, closed=False, tension=0.5)))
    shimmer = gr("shimmer", waves, stc=SHIMMER, sw=2.4, t=tr(o=so))
    return doc_(n, [w, shimmer, glow, eyes])


def pose_eat():
    """Тянет томатный сок из пакетика через трубочку."""
    n = 40
    a = S(aL=(70, 136, -26), aR=(130, 136, 26), head=(100, 87))
    b = S(aL=(70, 137, -29), aR=(130, 137, 29), head=(100, 87), bs=[101, 99])
    box = stack("juice", [gr("box", [sh(poly([(-17, -2), (17, -2), (17, 28), (-17, 28)], closed=True))], fl=JUICE, stc=INK, sw=3.2),
                          gr("label", [sh(poly([(-17, 7), (17, 7), (17, 18), (-17, 18)], closed=True))], fl=JUICE_LIGHT),
                          gr("tomato", [el(0, 12.5, 8, 7)], fl=JUICE, stc=INK, sw=1.4),
                          gr("leaf", [sh(poly([(-2, 8.5), (0, 6.5), (2, 8.5)]))], stc=LEAF, sw=1.6),
                          gr("top", [sh(poly([(-17, -2), (-11, -8), (11, -8), (17, -2)], closed=True))], fl=JUICE_LIGHT, stc=INK, sw=2.6)])
    straw = {"ty": "gr", "nm": "straw", "it": [sh(poly([(4, 27), (10, 36), (10, 74)])), stroke(WHITE, 3.0), stroke(INK, 6), tr()]}
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("happy"), head_extra=[straw], body_extra=[box], amp=5, speed=2)
    sip = [rise("drop1", [drop(0.8)], 128, 114, n, 10, 8, -14, fl_=JUICE, stc=INK, sw=1.2)]
    return doc_(n, [w] + sip)


def pose_sad():
    n = 72
    a = S(head=(100, 91), hr=8, aL=(72, 137, 4), aR=(128, 137, -4), bs=[100, 98])
    b = S(head=(100, 94), hr=10, aL=(72, 138, 2), aR=(128, 138, -2), bs=[100, 97])
    w = build(n, [(0, a), (0.5, b), (1, a)], face_group=face("sad"), amp=3)
    fx = [rise("tear1", [drop(1.1)], 80, 118, n, 6, -4, 40, fl_=TEAR, stc=INK, sw=1.4, s0=100),
          rise("tear2", [drop(1.1)], 120, 116, n, 40, 4, 40, fl_=TEAR, stc=INK, sw=1.4, s0=100)]
    return doc_(n, [w] + fx)


def pose_sick():
    n = 72
    s = S(**LYING, head=(68, 160), hr=-14, lL=(158, 184, -90), lR=(164, 194, -80))
    s2 = dict(s, head=(68, 161), hr=-11)
    therm = stack("therm", [{"ty": "gr", "nm": "tube", "it": [sh(poly([(6, 28), (26, 42)])), stroke(WHITE, 3.6), stroke(INK, 7), tr()]},
                            gr("bulb", [el(27, 43, 8, 8)], fl=ACCENT, stc=INK, sw=1.8)])
    w = build(n, [(0, s), (0.5, s2), (1, s)], face_group=face("sick"), head_extra=[therm], amp=3)
    blanket = gr("blanket", [sh(smooth([(104, 166), (126, 156), (150, 160), (174, 156), (194, 168), (196, 192), (192, 207), (100, 207), (96, 188)], closed=True, tension=0.3))], fl=BLANKET, stc=INK, sw=4)
    stripes = gr("stripes", [sh(poly([(104, 184), (192, 184)])), sh(poly([(104, 195), (192, 195)]))], stc=BLANKET_DARK, sw=3)
    pts = [(r1(math.cos(a) * (2 + a * 1.6)), r1(math.sin(a) * (2 + a * 1.6))) for a in [i * 0.7 for i in range(14)]]
    spin = {"ty": "gr", "nm": "spin", "it": [sh(smooth(pts, closed=False, tension=0.45)), stroke(INK, 2.4), tr(r=kf([(0, 0), (n, 360)], LIN))]}
    dizzy = {"ty": "gr", "nm": "dizzy", "it": [spin, tr(p=[144, 134], s=[100, 55])]}
    return doc_(n, [w, blanket, stripes, dizzy])


def pose_sulk():
    n = 72
    a = S(hr=-4, aL=(72, 137, 30), aR=(128, 137, -30))
    b = S(head=(101, 90), hr=4, aL=(72, 138, 34), aR=(128, 138, -34), bs=[101, 98])
    w = build(n, [(0, a), (0.5, b), (1, a)], view="back")
    fx = [pop("anger", anger(), 156, 50, n, 8, 60, stc=ACCENT, sw=3.0),
          rise("puff1", [el(0, 0, 7, 7)], 46, 90, n, 14, -8, -20, stc=INK, sw=2.0),
          rise("puff2", [el(0, 0, 5, 5)], 40, 96, n, 40, -10, -18, stc=INK, sw=2.0)]
    return doc_(n, [w] + fx)


def nm(ru, en, ko):
    return {"ru": ru, "en": en, "ko": ko}


MANIFEST = {
    "format": 2,
    "species": "bloodsucker",
    "rev": 2,
    "name": nm("Кровосос", "Bloodsucker", "블러드서커"),
    "defaultName": nm("Сосик", "Suckie", "쪽쪽이"),
    "sexes": ["m", "f"],
    "defaultNameBySex": {"f": nm("Сосечка", "Suckie", "쪽쪽이")},
    "accessories": {
        "collar": {"name": nm("Ошейник", "Collar", "목줄"), "slot": "neck", "default": True},
        "santa_hat": SANTA_META,
        "ushanka": {"name": nm("Ушанка", "Ushanka", "우샨카"), "slot": "head"},
        "gasmask": {"name": nm("Противогаз", "Gas mask", "방독면"), "slot": "face"},
        "stalker": {"name": nm("Куртка сталкера", "Stalker jacket", "스토커 재킷"), "slot": "body"},
        "duty": {"name": nm("Броня «Долга»", "Duty armor", "의무단 갑옷"), "slot": "body"},
        "freedom": {"name": nm("Комбез «Свободы»", "Freedom suit", "자유단 슈트"), "slot": "body"},
        "seva": {"name": nm("Костюм «СЕВА»", "SEVA suit", "SEVA 슈트"), "slot": "body"},
        "bandit": {"name": nm("Спортивка бандита", "Bandit tracksuit", "산적 트레이닝복"), "slot": "body"},
    },
    "texts": {"tap": nm("{name} шевелит щупальцами — +1 к вайбу", "{name} wiggles its tentacles — +1 vibe",
                        "{name}이(가) 촉수를 꿈틀거려요 — 바이브 +1")},
    "canvas": [200, 240],
    "anchor": [100, 200],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"tap": "tap.mp3"},
    "palette": PALETTE,
    "swatch": ["skin", "socket"],
    "defaultCoat": "pale",
    "coats": {
        "pale": {"name": nm("Бледный", "Pale", "창백한"), "colors": {}},
        "zone": {"name": nm("Зонный", "Zone", "구역"),
                 "colors": {"skin": "#BDB09F", "shade": "#94877A", "spot": "#A89A88", "glint": "#DED5CA", "socket": "#6E5A4E", "tent": "#B28A82"}},
        "swamp": {"name": nm("Болотный", "Swamp", "늪"),
                  "colors": {"skin": "#BCCBA6", "shade": "#8EA27A", "spot": "#A3B78D", "glint": "#E4EED7", "socket": "#5E7052", "tent": "#C99EA0"}},
        "crimson": {"name": nm("Кровавый", "Crimson", "진홍"),
                    "colors": {"skin": "#E9B0AD", "shade": "#C27470", "spot": "#D48F8C", "glint": "#F8DCDA", "socket": "#8A3A40", "tent": "#C8606A"}},
        "ghost": {"name": nm("Призрак", "Ghost", "유령"),
                  "colors": {"skin": "#D9E7F2", "shade": "#A6BCD0", "spot": "#BCD0E2", "glint": "#F4FAFF", "socket": "#6F82A0", "tent": "#AFC2E6"}},
        "albino": {"name": nm("Альбинос", "Albino", "알비노"),
                   "colors": {"skin": "#FFFFFF", "shade": "#D9CED2", "spot": "#EEE4E7", "glint": "#F3EEF0", "socket": "#D88C96", "eye": "#8A1222", "tent": "#F4C2CA"}},
        "night": {"name": nm("Ночной", "Night", "밤"),
                  "colors": {"skin": "#4A4752", "shade": "#6B6776", "spot": "#5A5664", "glint": "#7A7686", "socket": "#24202A", "eye": "#E8403A",
                             "tent": "#6E5A66", "ink": "#121015", "mouth": "#2A0D14"}},
    },
}

POSES = {
    "sit": (pose_sit, {"loop": True}),
    "purr": (pose_purr, {"loop": True}),
    "walk": (pose_walk, {"loop": True, "speed": 22, "facing": "right"}),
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
        o = dict(o, i=[[round(a) for a in t] for t in o["i"]], o=[[round(a) for a in t] for t in o["o"]],
                 v=[[round(a * 2) / 2 for a in t] for t in o["v"]])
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
    import shutil
    os.makedirs(OUT, exist_ok=True)
    shutil.copy(os.path.join(HERE, "tap.mp3"), os.path.join(OUT, "tap.mp3"))
    write_pack(OUT, {k: ((lambda f: lambda: minify(f()))(fn), meta) for k, (fn, meta) in POSES.items()}, MANIFEST)
