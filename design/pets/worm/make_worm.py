"""Пак питомца «Червяк» — хип-хоп маньяк йоо.

Референс — лист эмоций червяка (пухлый L-образный, круглая голова, глазки-точки,
румянец, кольца). Стиль — как у остальных паков WYX: общий жирный контур
отдельным слоем, плоская заливка, глянцевый блик, внутренние линии цветом
темнее кожи.

Тело — цепочка колец вдоль «позвоночника». Поза задаёт позвоночник
контрольными точками (голова первой), кольца раскладываются по нему с
фиксированным шагом и поворачиваются по касательной. Анимация — ключи
позвоночника; кольца и голова получают ключи положения и поворота.

    /opt/homebrew/bin/python3 design/pets/worm/make_worm.py
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(HERE, ".."))

from kit import EASE, LIN, el, fill, gr, heart, kf, loop, poly, rgb, sh, smooth, st, stack, stroke, tr, write_pack, z_letter  # noqa: E402

OUT = os.path.join(ROOT, "sux-chat-app", "public", "pets", "worm")

# ---------- палитра: метки окраса (разные хотя бы на 1/255) ----------
PALETTE = {
    "ink": "#2A1A20",
    "skin": "#F7A1B5",
    "seg": "#D9708A",
    "glint": "#FFE3EA",
    "cheek": "#F2708F",
    "eye": "#2A1A21",
    "mouth": "#2A1B20",
    "cap": "#E5484D",
}
INK, SKIN, SEG, GLINT = (rgb(PALETTE[k]) for k in ("ink", "skin", "seg", "glint"))
CHEEK, EYE, MOUTH, CAP = (rgb(PALETTE[k]) for k in ("cheek", "eye", "mouth", "cap"))

# Не перекрашиваются (не совпадают с метками палитры)
WHITE = rgb("#FFFFFF")
GOLD = rgb("#F5C842")
GOLD_DARK = rgb("#B8860B")
BANDANA = rgb("#D63B3B")
GLASS = rgb("#15151C")
HP_BAND = rgb("#3B3B47")
HP_CUP = rgb("#DDE1E8")
ACCENT = rgb("#E04545")
TEAR = rgb("#7CC4F8")
NOTE_RED = rgb("#E2564B")
HEART = rgb("#FF6B8A")
DIRT = rgb("#9C6B43")
DIRT_DARK = rgb("#6B4426")
APPLE = rgb("#E0534A")
LEAF = rgb("#5EB85E")
CRUMB = rgb("#F3D9A4")
BLANKET = rgb("#A8C5E2")
BLANKET_DARK = rgb("#7FA3C9")
ZZZ = rgb("#6B9BD2")
BUBBLE = rgb("#BFE3FF")

# ---------- тело ----------
GROUND = 200.0
OUT_W = 9.0     # общий контур: 4,5 наружу
SEG_W = 2.8     # линии колец
HEAD_W, HEAD_H = 78, 72
BEAD_T = [60, 59, 56, 51, 44, 36, 28]   # толщина кольца поперёк
BEAD_L = [40, 39, 37, 35, 32, 29, 25]   # длина кольца вдоль
GAPS = [33, 20, 20, 19.5, 19, 18, 16]   # шаг от предыдущего (первый — от головы)


def r1(v):
    return round(v, 1)


def catmull(pts, samples=20):
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for s in range(samples):
            t = s / samples
            t2, t3 = t * t, t * t * t
            out.append(tuple(
                0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
                       + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3) for k in (0, 1)))
    out.append(tuple(pts[-1]))
    return out


def place(ctrl, gaps):
    """Точки на кривой через ctrl на расстояниях 0, g1, g1+g2, … (за концом — продолжение)."""
    pl = catmull(ctrl)
    cum = [0.0]
    for a, b in zip(pl, pl[1:]):
        cum.append(cum[-1] + math.dist(a, b))
    targets = [0.0]
    for g in gaps:
        targets.append(targets[-1] + g)
    out, j = [], 0
    for d in targets:
        if d >= cum[-1]:
            a, b = pl[-2], pl[-1]
            ln = math.dist(a, b) or 1.0
            ex = d - cum[-1]
            out.append((b[0] + (b[0] - a[0]) / ln * ex, b[1] + (b[1] - a[1]) / ln * ex))
            continue
        while cum[j + 1] < d:
            j += 1
        t = (d - cum[j]) / ((cum[j + 1] - cum[j]) or 1.0)
        a, b = pl[j], pl[j + 1]
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def tangents(pos):
    """Угол кольца: локальная ось y (вдоль тела) — к хвосту."""
    out = []
    for i in range(1, len(pos)):
        a = pos[i - 1]
        b = pos[i + 1] if i + 1 < len(pos) else pos[i]
        tx, ty = b[0] - a[0], b[1] - a[1]
        out.append(math.degrees(math.atan2(-tx, ty)))
    return out


def ext_y(T, L, ang):
    a = math.radians(ang)
    return math.sqrt((T / 2 * math.sin(a)) ** 2 + (L / 2 * math.cos(a)) ** 2)


def compute(state, T, L):
    sq = state.get("squeeze", 1.0)
    nb = state.get("nvis", len(T))
    pos = place(state["ctrl"], [g * sq for g in GAPS[:nb]])
    ang = tangents(pos)
    if state.get("ground", True):
        snap = state.get("snap", 7)
        for i in range(1, len(pos)):
            e = ext_y(T[i - 1], L[i - 1], ang[i - 1])
            if pos[i][1] + e > GROUND - snap:
                pos[i] = (pos[i][0], GROUND + 0.5 - e)
        ang = tangents(pos)
    return {"pos": pos, "ang": ang, "head_rot": state.get("head_rot", 0.0), "tip_rot": state.get("tip_rot", -12.0)}


def anim(vals, frames, ease, tol=0.0):
    """Ключи; почти неподвижное (разброс ≤ tol) — одним значением."""
    flat = [v if isinstance(v, list) else [v] for v in vals]
    spread = max(max(c) - min(c) for c in zip(*flat))
    if spread <= tol:
        mid = [r1(sum(c) / len(c)) for c in zip(*flat)]
        return st(mid if isinstance(vals[0], list) else mid[0])
    return kf(list(zip(frames, vals)), ease)


def arc_path(a, b, n=5, lo=22, hi=158):
    """Нижняя (к хвосту) дуга эллипса — линия кольца."""
    pts = []
    for k in range(n):
        th = math.radians(lo + (hi - lo) * k / (n - 1))
        pts.append((r1(-a * math.cos(th)), r1(b * math.sin(th))))
    return smooth(pts, closed=False, tension=0.42)


def sub(name, items, t=None):
    return {"ty": "gr", "nm": name, "it": list(items) + [t or tr()]}


def fill_o(c, o):
    f = fill(c)
    f["o"] = st(o)
    return f


# ---------- лицо (координаты головы, центр 0,0; голова 78×72) ----------
def lashes(view):
    if view == "side":
        return gr("sex:f", [sh(poly([(20, -7), (24, -11)])), sh(poly([(21.5, -4.5), (26, -6.5)]))], stc=INK, sw=2.4)
    return gr("sex:f", [sh(poly([(-17, -7), (-21, -10.5)])), sh(poly([(-18.5, -4.5), (-23, -6)])),
                        sh(poly([(17, -7), (21, -10.5)])), sh(poly([(18.5, -4.5), (23, -6)]))], stc=INK, sw=2.4)


def cheeks(view, w=12, h=7):
    if view == "side":
        return gr("cheeks", [el(11, 9, w - 1, h - 0.5)], fl=CHEEK)
    return gr("cheeks", [el(-23, 9, w, h), el(23, 9, w, h)], fl=CHEEK)


def dot_eyes(view, n=None, w=8.5, h=11, y=-2):
    xs = [17] if view == "side" else [-13, 13]
    t = tr(p=[0, y], a=[0, y], s=loop(n, (0, [100, 100]), (0.8, [100, 100]), (0.84, [100, 8]), (0.88, [100, 100]), (1, [100, 100]), ease=LIN)) if n else tr()
    return gr("eyes", [el(x, y, w, h) for x in xs], fl=EYE, t=t)


def smile(view, w=5, y=6.5, d=4):
    cx = 26 if view == "side" else 0
    return gr("mouth", [sh(smooth([(cx - w, y), (cx, y + d), (cx + w, y)], closed=False, tension=0.5))], stc=MOUTH, sw=2.8)


def open_mouth(y=6, w=6.5, d=8):
    m = sh(smooth([(-w, y), (w, y), (w * 0.7, y + d * 0.7), (0, y + d), (-w * 0.7, y + d * 0.7)], closed=True, tension=0.3))
    return stack("mouth", [gr("m", [m], fl=MOUTH, stc=MOUTH, sw=1.6), gr("tongue", [el(0, y + d - 2.6, 6, 3.4)], fl=CHEEK)])


def arc_eyes(up=True, sw=3.4, y=-2):
    d = -5.5 if up else 4
    return gr("eyes", [sh(smooth([(-18, y + 1), (-13, y + d), (-8, y + 1)], closed=False, tension=0.5)),
                       sh(smooth([(8, y + 1), (13, y + d), (18, y + 1)], closed=False, tension=0.5))], stc=EYE, sw=sw)


def lid_eyes(y=-2.5):
    def half(cx):
        return sh({"i": [[0, 0], [0, 0], [2.6, 0]], "o": [[0, 0], [0, 3.4], [-2.6, 0]],
                   "v": [[cx - 4.6, y], [cx + 4.6, y], [cx, y + 6]], "c": True})
    return stack("eyes", [gr("ball", [half(-13), half(13)], fl=EYE),
                          gr("lid", [sh(poly([(-19, y), (-7, y)])), sh(poly([(7, y), (19, y)]))], stc=EYE, sw=2.6)])


def face(kind, view="front", n=None, bites=()):
    if view == "back":
        return None
    parts = []
    if kind == "normal":
        parts = [cheeks(view), smile(view), dot_eyes(view, n)]
    elif kind == "happy":
        parts = [cheeks(view, 13, 7.5), open_mouth(), arc_eyes(True)]
    elif kind == "sleep":
        parts = [cheeks(view, 12, 6), gr("mouth", [el(0, 9, 4.5, 4)], fl=MOUTH), arc_eyes(False, 3.0)]
    elif kind == "chill":
        parts = [cheeks(view), gr("mouth", [sh(smooth([(-5, 8.5), (1, 10.5), (6, 6.5)], closed=False, tension=0.5))], stc=MOUTH, sw=2.8), lid_eyes()]
    elif kind == "annoyed":
        parts = [cheeks(view, 11, 6), gr("mouth", [sh(poly([(-4, 9), (4, 8)]))], stc=MOUTH, sw=2.8), lid_eyes(-1),
                 gr("brows", [sh(poly([(-19, -10), (-8, -7)])), sh(poly([(8, -7), (19, -10)]))], stc=EYE, sw=2.8)]
    elif kind == "sad":
        parts = [gr("mouth", [sh(smooth([(-5.5, 11.5), (0, 8), (5.5, 11.5)], closed=False, tension=0.5))], stc=MOUTH, sw=2.8),
                 dot_eyes(view, None, 9, 11.5),
                 gr("eye_glint", [el(-11.5, -4.5, 3.4, 3.4), el(14.5, -4.5, 3.4, 3.4)], fl=WHITE),
                 gr("brows", [sh(poly([(-19, -9), (-9, -12.5)])), sh(poly([(9, -12.5), (19, -9)]))], stc=EYE, sw=2.6),
                 gr("streams", [sh(poly([(-13, 5), (-14, 20)])), sh(poly([(13, 5), (14, 20)]))], stc=TEAR, sw=3.6)]
    elif kind == "sick":
        x = lambda cx: [sh(poly([(cx - 4, -6), (cx + 4, 2)])), sh(poly([(cx + 4, -6), (cx - 4, 2)]))]
        parts = [cheeks(view, 11, 6), gr("mouth", [sh(smooth([(-6, 10), (-3, 8), (0, 10), (3, 8), (6, 10)], closed=False, tension=0.4))], stc=MOUTH, sw=2.6),
                 gr("eyes", x(-13) + x(13), stc=EYE, sw=3.0)]
    elif kind == "hungry":
        parts = [cheeks(view), gr("mouth", [el(0, 10, 8, 9)], fl=MOUTH), dot_eyes(view, n, 9, 12),
                 gr("eye_glint", [el(-11.5, -4.5, 3, 3), el(14.5, -4.5, 3, 3)], fl=WHITE),
                 gr("drool", [sh(smooth([(4, 13), (6.5, 19), (4, 22), (2, 19)], closed=True, tension=0.35))], fl=TEAR, stc=INK, sw=1.4)]
    elif kind == "munch":
        on = [(0, 0)]
        for a, b in bites:
            on += [(a, 0), (a + 1, 100), (b, 100), (b + 1, 0)]
        on.append((n, 0))
        off = [(t, 100 - v) for t, v in on]
        parts = [cheeks(view, 13, 7.5),
                 gr("mouth_closed", [sh(smooth([(-6, 7), (0, 11), (6, 7)], closed=False, tension=0.5))], stc=MOUTH, sw=2.8, t=tr(o=kf(off, LIN))),
                 gr("mouth_open", [el(0, 10, 9, 8)], fl=MOUTH, t=tr(o=kf(on, LIN))),
                 arc_eyes(True)]
    parts.append(lashes(view))
    return stack("face", parts)


def head_glint():
    return stack("glint", [gr("streak", [sh(smooth([(-32, 11), (-33, 1), (-30, -9)], closed=False, tension=0.5))], stc=GLINT, sw=4.6),
                           gr("dot", [el(-27, 17, 4, 4)], fl=GLINT)])


# ---------- украшения (координаты головы) ----------
def mx(pts):
    return [(-x, y) for x, y in pts]


def acc_cap(view):
    dome = [(-38, -9), (-35, -28), (-18, -42), (6, -45), (27, -38), (38, -20), (38, -8), (0, -15)]
    brim = [(-30, -15), (-48, -17), (-62, -12), (-60, -5), (-36, -6)]
    seam = [(6, -45), (2, -30), (-2, -15)]
    bx, sx = 6, 18
    if view == "back":
        dome, brim, seam, bx, sx = mx(dome), mx(brim), mx(seam), -6, -18
    parts = [gr("brim", [sh(smooth(brim, closed=True, tension=0.3))], fl=CAP, stc=INK, sw=3.6),
             gr("dome", [sh(smooth(dome, closed=True, tension=0.36))], fl=CAP, stc=INK, sw=3.6),
             gr("seam", [sh(smooth(seam, closed=False, tension=0.4))], stc=INK, sw=2.2),
             gr("button", [el(bx, -45.5, 8, 5)], fl=CAP, stc=INK, sw=2.4)]
    if view != "back":
        parts.append(gr("logo", [el(sx, -28, 10, 8)], fl=WHITE, stc=INK, sw=2.0))
    return stack("acc:cap", parts, t=tr(p=[0, -21], a=[0, -20], s=[90, 90], r=-5 if view != "back" else 5))


def acc_headphones(view):
    if view == "side":
        band = smooth([(-8, -12), (-14, -30), (-4, -43), (12, -42), (25, -33)], closed=False, tension=0.4)
        cups = [el(-6, 2, 24, 30)]
        acc = [el(-6, 2, 9, 12)]
    else:
        band = smooth([(-41, 4), (-39, -24), (-22, -44), (0, -50), (22, -44), (39, -24), (41, 4)], closed=False, tension=0.4)
        cups = [el(-41, 8, 16, 26), el(41, 8, 16, 26)]
        acc = [el(-42, 8, 6, 10), el(42, 8, 6, 10)]
    return stack("acc:headphones", [gr("band_o", [sh(band)], stc=INK, sw=10), gr("band", [sh(band)], stc=HP_BAND, sw=5),
                                    gr("cups", cups, fl=HP_CUP, stc=INK, sw=3.4), gr("accent", acc, fl=ACCENT)])


def acc_bandana(view):
    band = [(-39, -12), (-20, -23), (0, -26), (20, -23), (39, -12), (39, -1), (20, -11), (0, -14), (-20, -11), (-39, -1)]
    t1 = [(-42, -6), (-56, -2), (-59, 7), (-46, 2)]
    t2 = [(-42, -4), (-55, -13), (-61, -7), (-47, -1)]
    knot, dots = (-40, -6), [(-22, -16), (-6, -20), (10, -19.5), (26, -15)]
    if view == "back":
        band, t1, t2, knot, dots = mx(band), mx(t1), mx(t2), (40, -6), mx(dots)
    return stack("acc:bandana", [gr("tails", [sh(smooth(t1, closed=True, tension=0.3)), sh(smooth(t2, closed=True, tension=0.3))], fl=BANDANA, stc=INK, sw=3.0),
                                 gr("band", [sh(smooth(band, closed=True, tension=0.25))], fl=BANDANA, stc=INK, sw=3.2),
                                 gr("dots", [el(x, y, 3.4, 3.4) for x, y in dots], fl=WHITE),
                                 gr("knot", [el(knot[0], knot[1], 10, 10)], fl=BANDANA, stc=INK, sw=2.8)])


def acc_crown(view):
    c = sh(poly([(-16, 0), (-19, -18), (-8, -9), (0, -22), (8, -9), (19, -18), (16, 0)], closed=True))
    return stack("acc:crown", [gr("crown", [c], fl=GOLD, stc=INK, sw=3.2), gr("gem", [el(0, -5, 5.5, 5.5)], fl=ACCENT, stc=INK, sw=1.6)],
                 t=tr(p=[8, -36], r=14))


def _lens(dx=0):
    return [(x + dx, y) for x, y in [(-26, -6), (-3, -6), (-3, 0), (-6, 0), (-6, 3), (-9, 3), (-9, 5), (-20, 5), (-20, 3), (-23, 3), (-23, 0), (-26, 0)]]


def _rect(x0, y0, x1, y1):
    return sh(poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], closed=True))


def acc_shades(view):
    if view == "back":
        return None
    if view == "side":
        far_lens = [(33, -6), (42, -6), (42, 0), (40, 0), (40, 3), (38, 3), (38, 5), (34, 5), (34, 3), (33, 3)]
        frame = [
            sh(poly(_lens(32), closed=True)),
            sh(poly(far_lens, closed=True)),
            _rect(-30, -9, 42, -5),
            _rect(-34, -7, -30, -3),
        ]
        hi = [_rect(12, -4, 15, -1), _rect(16, -1, 19, 2), _rect(36, -4, 39, -1)]
    else:
        frame = [sh(poly(_lens(), closed=True)), sh(poly(mx(_lens()), closed=True)), _rect(-28, -9, 28, -5)]
        hi = [_rect(-20, -4, -17, -1), _rect(-16, -1, -13, 2), _rect(9, -4, 12, -1), _rect(13, -1, 16, 2)]
    return stack("acc:shades", [gr("frame", frame, fl=GLASS), gr("hi", hi, fl=WHITE)])


def _qpts(p0, c, p2, k):
    out = []
    for i in range(k):
        t = i / (k - 1)
        out.append(tuple(r1((1 - t) ** 2 * p0[j] + 2 * (1 - t) * t * c[j] + t * t * p2[j]) for j in (0, 1)))
    return out


def acc_chain(view, medal=False):
    if view == "side":
        p0, c, p2 = (-10, 37), (5, 61), (20, 33)
    elif view == "back":
        p0, c, p2 = (-22, 32), (0, 47), (22, 32)
    else:
        p0, c, p2 = (-21, 33), (0, 61), (21, 33)
    rope = sh(smooth(_qpts(p0, c, p2, 7), closed=False, tension=0.4))
    links = [el(x, y, 3.2, 3.2) for x, y in _qpts(p0, c, p2, 9)[1:-1]]
    parts = [gr("rope_o", [rope], stc=INK, sw=7.6), gr("rope", [rope], stc=GOLD, sw=3.8), gr("links", links, fl=GOLD_DARK)]
    if medal and view != "back":
        bx, by = _qpts(p0, c, p2, 3)[1]
        my = by + 9
        s_curve = smooth([(bx + 3, my - 4), (bx - 2.6, my - 4), (bx - 2.6, my - 0.4), (bx + 2.6, my + 0.4), (bx + 2.6, my + 4), (bx - 3, my + 4)], closed=False, tension=0.35)
        parts += [gr("medal", [el(bx, my, 18, 18)], fl=GOLD, stc=INK, sw=3.0),
                  gr("dollar", [sh(s_curve), sh(poly([(bx, my - 6.5), (bx, my + 6.5)]))], stc=GOLD_DARK, sw=2.2)]
    return stack("acc:bling" if medal else "acc:chain", parts)


def head_accessories(view):
    out = [acc_chain(view), acc_chain(view, medal=True), acc_shades(view),
           acc_headphones(view), acc_bandana(view), acc_cap(view), acc_crown(view)]
    return [a for a in out if a]


# ---------- сборка червяка ----------
def build_worm(n, keys, view="front", face_group=None, head_extra=(), ease=EASE, T=None, L=None, t=None):
    T, L = T or BEAD_T, L or BEAD_L
    frames = [round(f * n) for f, _ in keys]
    states = [compute(s, T, L) for _, s in keys]
    nb = len(states[0]["pos"]) - 1
    for i in range(nb):  # без скачков угла через ±180
        prev = None
        for s in states:
            a = s["ang"][i]
            if prev is not None:
                while a - prev > 180:
                    a -= 360
                while a - prev < -180:
                    a += 360
            s["ang"][i], prev = a, a

    def P(i):
        return anim([[r1(s["pos"][i][0]), r1(s["pos"][i][1])] for s in states], frames, ease, 0.6)

    def R(i):
        return anim([r1(s["ang"][i - 1]) for s in states], frames, ease, 1.5)

    hp = P(0)
    hr = anim([r1(s["head_rot"]) for s in states], frames, ease)
    outline, body = [], []
    for i in range(nb, 0, -1):
        p, r = P(i), R(i)
        e = el(0, 0, T[i - 1], L[i - 1])
        outline.append(sub(f"o{i}", [e, stroke(INK, OUT_W), fill(INK)], tr(p=p, r=r)))
        body.append(sub(f"seg{i}", [gr("line", [sh(arc_path(T[i - 1] / 2, L[i - 1] / 2))], stc=SEG, sw=SEG_W),
                                    gr("fill", [e], fl=SKIN)], tr(p=p, r=r)))
    outline.append(sub("oh", [el(0, 0, HEAD_W, HEAD_H), stroke(INK, OUT_W), fill(INK)], tr(p=hp, r=hr)))

    head_parts = [gr("head", [el(0, 0, HEAD_W, HEAD_H)], fl=SKIN),
                  gr("chin", [sh(arc_path(HEAD_W / 2, HEAD_H / 2, 5, 40, 140))], stc=SEG, sw=SEG_W),
                  head_glint()]
    if face_group:
        head_parts.append(face_group)
    head_parts += list(head_extra) + head_accessories(view)
    head = stack("head", head_parts, t=tr(p=hp, r=hr))

    worm = [{"ty": "gr", "nm": "outline", "it": outline[::-1] + [tr()]}] + body + [head]
    return stack("worm", worm, t=t)


# ---------- эффекты ----------
def rise(name, items, x, y, n, start, dx=6, dy=-40, fl_=None, stc=None, sw=2.0, s0=60):
    f0, f1 = start, min(n, start + n // 2)
    o = kf([(0, 0), (f0, 0), (f0 + 3, 100), (f1 - 4, 100), (f1, 0), (n, 0)], LIN)
    p = kf([(0, [x, y]), (f0, [x, y]), (f1, [x + dx, y + dy]), (n, [x + dx, y + dy])], LIN)
    s = kf([(0, [s0, s0]), (f0, [s0, s0]), (f0 + 6, [100, 100]), (n, [100, 100])], LIN)
    return gr(name, items, fl=fl_, stc=stc, sw=sw, t=tr(p=p, s=s, o=o))


def note(name, x, y, n, start, c=GOLD, dx=8, dy=-36):
    return rise(name, [el(0, 0, 8, 6.4), sh(poly([(3.4, 0), (3.4, -13), (9.5, -10.5)]))], x, y, n, start, dx, dy, fl_=c, stc=INK, sw=2.2)


def pop(name, items, x, y, n, a, b, fl_=None, stc=None, sw=2.0):
    """Появляется (a), держится, исчезает к b."""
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


# ---------- позы ----------
SIT = [(74, 106), (76, 148), (84, 176), (110, 188), (148, 188), (166, 174)]


def with_head(ctrl, hx, hy):
    return [(hx, hy)] + list(ctrl[1:])


def with_tip(ctrl, x, y):
    return list(ctrl[:-1]) + [(x, y)]


def pose_sit():
    n = 60
    k0 = {"ctrl": SIT}
    nod = {"ctrl": with_tip(with_head(SIT, 76, 111), 166, 184), "head_rot": 7, "tip_rot": -4}
    up = {"ctrl": with_tip(SIT, 166, 166), "tip_rot": -18}
    nod2 = {"ctrl": with_tip(with_head(SIT, 73, 111), 166, 184), "head_rot": -4, "tip_rot": -4}
    w = build_worm(n, [(0, k0), (0.25, nod), (0.5, up), (0.75, nod2), (1, k0)], face_group=face("normal", n=n))
    return doc_(n, [w])


def pose_purr():
    n = 48
    L_ = {"ctrl": [(64, 104), (72, 146), (84, 176), (110, 188), (148, 188), (164, 168)], "head_rot": -10, "tip_rot": -24}
    M = {"ctrl": [(76, 97), (78, 144), (84, 176), (110, 188), (148, 188), (164, 178)], "head_rot": 0, "tip_rot": -10}
    R = {"ctrl": [(88, 104), (82, 146), (84, 176), (110, 188), (148, 188), (164, 168)], "head_rot": 10, "tip_rot": 4}
    w = build_worm(n, [(0, L_), (0.25, M), (0.5, R), (0.75, M), (1, L_)], face_group=face("happy"))
    fx = [note("note1", 40, 74, n, 2, GOLD, -8, -34), note("note2", 120, 66, n, 22, NOTE_RED, 10, -34),
          rise("heart", [heart(0, 0, 1.0)], 128, 96, n, 12, 8, -34, fl_=HEART, stc=INK, sw=2.0),
          pop("spark1", [sparkle(1.0)], 30, 112, n, 6, 22, fl_=GOLD, stc=INK, sw=1.6),
          pop("spark2", [sparkle(0.8)], 124, 120, n, 28, 44, fl_=GOLD, stc=INK, sw=1.6)]
    return doc_(n, [w] + fx)


def pose_walk():
    n = 36
    keys = []
    for k in range(7):
        t = k / 6
        c = 26 + 96 * t
        A = 24 * math.sin(math.pi * t)
        ctrl = [(148 + 2 * math.sin(2 * math.pi * t), 150 - 3 * math.sin(math.pi * t))]
        ctrl += [(x, 186 - A * math.exp(-((x - c) / 22) ** 2)) for x in range(124, -8, -12)]
        keys.append((t, {"ctrl": ctrl, "squeeze": 0.86, "head_rot": -4 + 3 * math.sin(math.pi * t), "tip_rot": -20}))
    w = build_worm(n, keys, view="side", face_group=face("normal", "side", n), ease=LIN)
    return doc_(n, [w])


def pose_lie():
    n = 72
    a = {"ctrl": [(52, 150), (70, 182), (100, 188), (140, 188), (172, 186)], "squeeze": 0.8, "head_rot": -6, "tip_rot": -8}
    b = {"ctrl": [(52, 152), (70, 182), (100, 188), (140, 188), (170, 160)], "squeeze": 0.8, "head_rot": -3, "tip_rot": -30}
    w = build_worm(n, [(0, a), (0.5, b), (1, a)], face_group=face("chill"))
    return doc_(n, [w, note("note", 92, 128, n, 20, GOLD, 8, -30)])


def pose_sleep():
    n = 90
    s = {"ctrl": [(54, 166), (84, 188), (120, 188), (156, 188), (172, 172)], "squeeze": 0.8, "head_rot": -10, "tip_rot": -30}
    bub = kf([(0, [30, 30]), (45, [100, 100]), (90, [30, 30])], EASE)
    bubble = gr("snot", [el(0, 0, 12, 12)], stc=BUBBLE, sw=1.8, t=tr(p=[14, 12], s=bub))
    bubble["it"].insert(-1, fill_o(WHITE, 45))
    breath = kf([(0, [100, 100]), (45, [101.5, 97.5]), (90, [100, 100])], EASE)
    w = build_worm(n, [(0, s), (1, s)], face_group=face("sleep"), head_extra=[bubble], t=tr(p=[100, 200], a=[100, 200], s=breath))
    z1 = rise("z1", [z_letter(1.1)], 88, 118, n, 4, 10, -38, stc=ZZZ, sw=3.0)
    z2 = rise("z2", [z_letter(0.8)], 102, 124, n, 48, 12, -32, stc=ZZZ, sw=2.4)
    return doc_(n, [w, z1, z2])


def pose_belly():
    n = 72
    T = [62, 72, 82, 76, 56, 40, 28]
    L = [40, 46, 50, 46, 36, 30, 25]
    a = {"ctrl": [(72, 98), (78, 146), (88, 176), (118, 188), (152, 188), (164, 160)], "tip_rot": -10}
    b = {"ctrl": [(72, 101), (78, 146), (88, 176), (118, 188), (152, 188), (150, 158)], "head_rot": -4, "tip_rot": -40}
    breath = kf([(0, [100, 100]), (36, [102, 98]), (72, [100, 100])], EASE)
    w = build_worm(n, [(0, a), (0.5, b), (1, a)], face_group=face("happy"), T=T, L=L, t=tr(p=[100, 200], a=[100, 200], s=breath))
    return doc_(n, [w, rise("heart", [heart(0, 0, 0.9)], 120, 92, n, 20, 6, -30, fl_=HEART, stc=INK, sw=2.0)])


def pose_scratch():
    n = 36
    up = {"ctrl": [(126, 112), (122, 150), (108, 178), (76, 188), (36, 188)], "head_rot": 8, "tip_rot": -30}
    dn = {"ctrl": [(144, 162), (128, 136), (102, 146), (76, 180), (40, 188)], "head_rot": 32, "tip_rot": -10}
    w = build_worm(n, [(0, up), (0.25, dn), (0.5, up), (0.75, dn), (1, up)], face_group=face("hungry", n=n))
    marks_o = kf([(0, 20), (9, 100), (18, 30), (27, 100), (36, 20)], EASE)
    marks = gr("marks", [sh(poly([(150, 203), (155, 216)])), sh(poly([(160, 204), (165, 218)])), sh(poly([(170, 203), (174, 214)]))], stc=INK, sw=2.8, t=tr(o=marks_o))
    crumbs = [rise("dirt1", [el(0, 0, 6, 6)], 150, 194, n, 8, 16, -26, fl_=DIRT, stc=INK, sw=1.4),
              rise("dirt2", [el(0, 0, 5, 5)], 156, 196, n, 26, 22, -18, fl_=DIRT, stc=INK, sw=1.4)]
    return doc_(n, [w, marks] + crumbs)


def pose_bury():
    n = 54
    up = {"ctrl": [(100, 108), (100, 150), (100, 200)], "nvis": 3, "ground": False, "head_rot": -4}
    up2 = {"ctrl": [(100, 108), (100, 150), (100, 200)], "nvis": 3, "ground": False, "head_rot": 6}
    dn = {"ctrl": [(100, 162), (100, 172), (100, 184)], "nvis": 3, "ground": False, "squeeze": 0.3}
    w = build_worm(n, [(0, up), (0.25, up2), (0.42, up), (0.52, dn), (0.78, dn), (0.9, up), (1, up)],
                   face_group=face("annoyed"))
    hole = gr("hole", [el(100, 197, 90, 20)], fl=DIRT_DARK, stc=INK, sw=3.2)
    mound = gr("mound", [sh(smooth([(50, 200), (60, 187), (80, 192), (100, 189), (120, 192), (140, 187), (150, 200), (140, 211), (60, 211)], closed=True, tension=0.3))], fl=DIRT, stc=INK, sw=3.6)
    pebbles = gr("pebbles", [el(74, 198, 5, 4), el(118, 200, 6, 4.5), el(132, 196, 4, 3.5)], fl=DIRT_DARK)
    fx = [rise("d1", [el(0, 0, 7, 7)], 82, 188, n, 26, -20, -26, fl_=DIRT, stc=INK, sw=1.4),
          rise("d2", [el(0, 0, 6, 6)], 118, 188, n, 27, 22, -24, fl_=DIRT, stc=INK, sw=1.4),
          rise("d3", [el(0, 0, 5, 5)], 100, 186, n, 46, 4, -30, fl_=DIRT, stc=INK, sw=1.4)]
    return doc_(n, [hole, w, mound, pebbles] + fx)


def pose_eat():
    n = 30
    base = [(122, 108), (120, 150), (112, 178), (86, 188), (48, 188), (32, 172)]
    up = {"ctrl": base, "tip_rot": -30}
    bite = {"ctrl": with_head(base, 138, 132), "head_rot": 22, "tip_rot": -36}
    w = build_worm(n, [(0, up), (0.3, bite), (0.6, up), (1, up)],
                   face_group=face("munch", n=n, bites=[(7, 16)]))
    apple = [(168, 172), (175, 168), (183, 173), (186, 184), (182, 195), (173, 200), (168, 198), (163, 200), (156, 197), (152, 190),
             (151, 186), (157, 183), (155, 178), (160, 171)]
    fx = [gr("apple", [sh(smooth(apple, closed=True, tension=0.3))], fl=APPLE, stc=INK, sw=3.2),
          gr("flesh", [sh(smooth([(151.5, 186), (157, 183), (155, 178), (160, 172)], closed=False, tension=0.3))], stc=CRUMB, sw=2.4),
          gr("stem", [sh(poly([(168, 172), (170, 164)]))], stc=INK, sw=3.0),
          gr("leaf", [sh(smooth([(170, 167), (177, 160), (182, 165), (174, 169)], closed=True, tension=0.3))], fl=LEAF, stc=INK, sw=2.2),
          rise("c1", [el(0, 0, 4.5, 4.5)], 150, 172, n, 9, -10, -20, fl_=CRUMB, stc=INK, sw=1.2),
          rise("c2", [el(0, 0, 4, 4)], 152, 176, n, 11, 8, -22, fl_=CRUMB, stc=INK, sw=1.2)]
    return doc_(n, [w] + fx)


def pose_sad():
    n = 72
    a = {"ctrl": [(80, 116), (80, 154), (86, 178), (112, 188), (148, 188), (166, 190)], "head_rot": 10, "tip_rot": 10}
    b = {"ctrl": [(81, 121), (80, 156), (86, 178), (112, 188), (148, 188), (166, 190)], "head_rot": 13, "tip_rot": 10}
    w = build_worm(n, [(0, a), (0.5, b), (1, a)], face_group=face("sad"))
    fx = [rise("tear1", [drop(1.1)], 64, 140, n, 6, -2, 34, fl_=TEAR, stc=INK, sw=1.4, s0=100),
          rise("tear2", [drop(1.1)], 94, 142, n, 40, 2, 32, fl_=TEAR, stc=INK, sw=1.4, s0=100)]
    return doc_(n, [w] + fx)


def pose_sick():
    n = 72
    s = {"ctrl": [(54, 164), (84, 188), (120, 188), (156, 188), (180, 188)], "squeeze": 0.8, "head_rot": -8}
    s2 = dict(s, head_rot=-5, ctrl=[(54, 165)] + s["ctrl"][1:])
    therm = stack("therm", [gr("tube_o", [sh(poly([(4, 10), (24, 20)]))], stc=INK, sw=7), gr("tube", [sh(poly([(4, 10), (24, 20)]))], stc=WHITE, sw=3.6),
                            gr("bulb", [el(25, 20.5, 8, 8)], fl=ACCENT, stc=INK, sw=1.8)])
    w = build_worm(n, [(0, s), (0.5, s2), (1, s)], face_group=face("sick"), head_extra=[therm])
    blanket = gr("blanket", [sh(smooth([(78, 172), (102, 164), (132, 168), (160, 165), (186, 176), (190, 192), (186, 207), (74, 207), (70, 190)], closed=True, tension=0.3))], fl=BLANKET, stc=INK, sw=4)
    stripes = gr("stripes", [sh(poly([(80, 188), (184, 188)])), sh(poly([(80, 197), (184, 197)]))], stc=BLANKET_DARK, sw=3)
    pts = [(r1(math.cos(a) * (2 + a * 1.6)), r1(math.sin(a) * (2 + a * 1.6))) for a in [i * 0.7 for i in range(14)]]
    spin = {"ty": "gr", "nm": "spin", "it": [sh(smooth(pts, closed=False, tension=0.45)), stroke(INK, 2.4), tr(r=kf([(0, 0), (n, 360)], LIN))]}
    dizzy = {"ty": "gr", "nm": "dizzy", "it": [spin, tr(p=[50, 112], s=[100, 55])]}
    return doc_(n, [w, blanket, stripes, dizzy])


def pose_sulk():
    n = 72
    base = [(112, 104), (110, 148), (102, 176), (76, 188), (40, 188), (26, 176)]
    a = {"ctrl": base, "head_rot": -3, "tip_rot": 12}
    b = {"ctrl": with_tip(with_head(base, 114, 106), 22, 166), "head_rot": 4, "tip_rot": 24}
    w = build_worm(n, [(0, a), (0.5, b), (1, a)], view="back")
    fx = [pop("anger", anger(), 150, 76, n, 8, 60, stc=ACCENT, sw=3.0),
          rise("puff1", [el(0, 0, 7, 7)], 76, 92, n, 14, -8, -20, stc=INK, sw=2.0),
          rise("puff2", [el(0, 0, 5, 5)], 70, 98, n, 40, -10, -18, stc=INK, sw=2.0)]
    return doc_(n, [w] + fx)


def doc_(n, groups):
    from kit import doc
    return doc("pose", n, groups)


MANIFEST = {
    "format": 2,
    "species": "worm",
    "rev": 5,
    "name": {"ru": "Червяк", "en": "Worm", "ko": "지렁이"},
    "defaultName": {"ru": "МС Червь", "en": "MC Worm", "ko": "MC 지렁이"},
    "sexes": ["m", "f"],
    "defaultNameBySex": {"f": {"ru": "Лил Червячка", "en": "Lil Wormie", "ko": "릴 지렁이"}},
    "accessories": {
        "cap": {"name": {"ru": "Кепка", "en": "Snapback", "ko": "스냅백"}, "slot": "head", "default": True},
        "headphones": {"name": {"ru": "Наушники", "en": "Headphones", "ko": "헤드폰"}, "slot": "head"},
        "bandana": {"name": {"ru": "Бандана", "en": "Bandana", "ko": "반다나"}, "slot": "head"},
        "crown": {"name": {"ru": "Корона", "en": "Crown", "ko": "왕관"}, "slot": "head"},
        "chain": {"name": {"ru": "Цепь", "en": "Gold chain", "ko": "금목걸이"}, "slot": "neck", "default": True},
        "bling": {"name": {"ru": "Цепь с $", "en": "Dollar chain", "ko": "달러 체인"}, "slot": "neck"},
        "shades": {"name": {"ru": "Очки", "en": "Shades", "ko": "선글라스"}, "slot": "face"},
    },
    "texts": {"tap": {"ru": "{name} качает в бит — +1 к вайбу", "en": "{name} nods to the beat — +1 vibe",
                      "ko": "{name}이(가) 비트에 맞춰 흔들어요 — 바이브 +1"}},
    "canvas": [200, 240],
    "anchor": [100, 200],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"tap": "tap.mp3"},
    "palette": PALETTE,
    "swatch": ["skin", "cap"],
    "defaultCoat": "pink",
    "coats": {
        "pink": {"name": {"ru": "Розовый", "en": "Pink", "ko": "분홍"}, "colors": {}},
        "earth": {"name": {"ru": "Дождевой", "en": "Earthworm", "ko": "지렁이색"},
                  "colors": {"skin": "#E8A08E", "seg": "#C2705E", "glint": "#F8D8CE", "cheek": "#E06F62", "cap": "#2B2B33"}},
        "white": {"name": {"ru": "Белый", "en": "White", "ko": "흰색"},
                  "colors": {"skin": "#FFFFFF", "seg": "#CFC6CC", "glint": "#F1ECEF", "cheek": "#F7A1B5"}},
        "gold": {"name": {"ru": "Золотой", "en": "Golden", "ko": "황금"},
                 "colors": {"skin": "#F8D66A", "seg": "#D0A23A", "glint": "#FFF4C4", "cheek": "#F29B5B", "cap": "#2B2B33"}},
        "neon": {"name": {"ru": "Неон", "en": "Neon", "ko": "네온"},
                 "colors": {"skin": "#A6F07A", "seg": "#6CC24A", "glint": "#E4FFD2", "cheek": "#F28FB0", "cap": "#7B4DFF"}},
        "violet": {"name": {"ru": "Фиолетовый", "en": "Violet", "ko": "보라"},
                   "colors": {"skin": "#C6B0F5", "seg": "#9478D9", "glint": "#EEE6FF", "cheek": "#E58CC8", "cap": "#F5C842"}},
        "mint": {"name": {"ru": "Мятный", "en": "Mint", "ko": "민트"},
                 "colors": {"skin": "#A8EBD3", "seg": "#6CC2A4", "glint": "#E6FFF6", "cheek": "#F29BB0", "cap": "#2B2B33"}},
        "black": {"name": {"ru": "Чёрный", "en": "Black", "ko": "검은색"},
                  "colors": {"skin": "#3C3B46", "seg": "#5E5D6C", "glint": "#6A6978", "cheek": "#8A4E66", "eye": "#F5C842", "mouth": "#E8E6EE", "ink": "#141318"}},
    },
}

POSES = {
    "sit": (pose_sit, {"loop": True}),
    "purr": (pose_purr, {"loop": True}),
    "walk": (pose_walk, {"loop": True, "speed": 24, "facing": "right"}),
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


def minify(o):
    """Меньше файл: числа — до сотых (цвета — до 4 знаков), трансформы без значений по умолчанию
    (lottie-web подставляет p/a/s/r сам; o нужен — без него группа не рисуется), у заливок без r/bm."""
    if isinstance(o, list):
        return [minify(v) for v in o]
    if isinstance(o, float):
        v = round(o, 1)
        return int(v) if v == int(v) else v
    if not isinstance(o, dict):
        return o
    out = {}
    for k, v in o.items():
        if k == "c" and isinstance(v, dict) and v.get("a") == 0:
            out[k] = {"a": 0, "k": [round(x, 4) for x in v["k"]]}
        else:
            out[k] = minify(v)
    if out.get("ty") == "tr":
        for k, d in TR_DEFAULTS.items():
            if k in out and out[k].get("a") == 0 and out[k].get("k") == d:
                del out[k]
        if out.get("sk", {}).get("k") == 0 and out.get("sk", {}).get("a") == 0:
            out.pop("sk")
            out.pop("sa", None)
    if out.get("ty") == "fl":
        out.pop("r", None)
        out.pop("bm", None)
    if out.get("ty") == "st":
        out.pop("bm", None)
    return out


if __name__ == "__main__":
    import shutil
    os.makedirs(OUT, exist_ok=True)
    shutil.copy(os.path.join(HERE, "tap.mp3"), os.path.join(OUT, "tap.mp3"))  # звук тапа — файлом из пака
    write_pack(OUT, {k: ((lambda f: lambda: minify(f()))(fn), meta) for k, (fn, meta) in POSES.items()}, MANIFEST)
