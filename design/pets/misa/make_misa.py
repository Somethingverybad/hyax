"""Миса-Миса — лимитированный премиум-питомец WYX: чиби-девочка с кошачьими ушами.

    python design/pets/misa/make_misa.py [папка]  →  по умолчанию sux-chat-app/public/pets/misa/

Тираж — 100 пронумерованных экземпляров, остаются у владельца навсегда; выдачу
ведёт сервер (chat/pet_editions.py), пак только рисует.

Стиль — по референсу пользователя (чиби-«неко» из гифки: толстый тёмный
контур одной толщины, плоская заливка в 2–3 тона, румянец, точки-глаза,
огромная голова, почти вся игра — сменой лица и «вторичным» движением ушей,
хвоста и волос). Сам персонаж свой: мятные волосы каре с чёлкой, кремовое
худи с мятными шнурками, мятные кеды, хвост с мятным кончиком.

Холст 200×240, опора [100, 200] — подошвы стоят на верхнем крае пузыря.
Позы зациклены (первый кадр = последнему), 30 к/с. Формат — design/pets/README.md.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F401,F403

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OUT = os.path.join(ROOT, "sux-chat-app/public/pets/misa")
BASE = 200

# Слоты окраса — у каждой детали своя метка (lib/pets.ts recolor меняет их по coats).
PALETTE = {
    "ink": "#2A2230",       # контур
    "hair": "#86D9BE",      # волосы, уши снаружи, хвост
    "hair_hi": "#B4ECD9",   # блик на волосах
    "hair_dk": "#5DB79B",   # волосы сзади, тень
    "skin": "#FCE3D3",
    "blush": "#F7A8B1",
    "ear": "#F8BCC4",       # внутри ушей
    "hoodie": "#FFF5E8",
    "hoodie_dk": "#EBDAC6", # складки худи
    "accent": "#2F7A63",    # шнурки, кеды, кончик хвоста
    "eye": "#2A2231",
    "glint": "#FFFFFE",
    "mouth": "#2A2330",
}
INK, HAIR, HAIR_HI, HAIR_DK, SKIN, BLUSH, EAR, HOOD, HOOD_DK, ACC, EYE, GLINT, MOUTH = (
    rgb(PALETTE[k]) for k in ("ink", "hair", "hair_hi", "hair_dk", "skin", "blush", "ear", "hoodie", "hoodie_dk", "accent", "eye", "glint", "mouth"))
STAR = rgb("#FFD54A")
HEART = rgb("#FF5A6E")
SW3 = 2.6  # тонкие линии: лицо, шнурки, складки

# ---------- голова ----------
HEAD = [(48, 96), (54, 68), (74, 52), (100, 47), (126, 52), (146, 68), (152, 96), (146, 120), (128, 136), (100, 141), (72, 136), (54, 120)]
HAIR_BACK = [(44, 96), (50, 62), (74, 40), (100, 35), (126, 40), (150, 62), (156, 96), (156, 122), (148, 134), (52, 134), (44, 122)]
# Причёска — не одним контуром («каска»), а шапочка по макушке, отдельные
# пряди чёлки разной длины и несимметричные боковые пряди с загнутыми кончиками.
CAP = [(44, 100), (47, 72), (62, 52), (82, 42), (100, 39), (118, 42), (138, 52), (153, 72), (156, 100), (147, 86), (128, 78), (100, 75), (72, 78), (53, 86)]
LOCKS = [  # корень слева, корень справа, кончик (x, y), изгиб кончика
    ((60, 82), (80, 76), (64, 95), -4),
    ((76, 76), (98, 74), (88, 91), -2),
    ((94, 74), (114, 75), (104, 94), 3),
    ((110, 75), (130, 78), (124, 89), 4),
    ((126, 78), (144, 86), (140, 96), 6),
]
SIDE_L = [(45, 84), (42, 106), (45, 124), (52, 138), (55, 124), (59, 104), (59, 88)]
SIDE_R = [(155, 84), (158, 104), (155, 122), (148, 135), (146, 120), (141, 102), (141, 88)]
HAIR_SHINE = [(66, 61), (82, 50), (99, 46), (99, 49.5), (84, 54), (70, 64)]
EAR_L = [(56, 72), (61, 21), (92, 47)]
EAR_L_IN = [(64, 59), (66, 33), (83, 48)]
EYE_X = (80, 120)
EYE_Y = 110


def ear(points, inner, piv, r=None, name="ear"):
    return stack(name, [
        gr("ear-out", [sh(smooth(points, tension=0.16))], fl=HAIR, stc=INK),
        gr("ear-in", [sh(smooth(inner, tension=0.16))], fl=EAR),
    ], t=pivot(*piv, r=r))


def ears(r_l=None, r_r=None):
    return [ear(EAR_L, EAR_L_IN, (72, 60), r_l, "ear-l"), ear(mirror(EAR_L), mirror(EAR_L_IN), (128, 60), r_r, "ear-r")]


def eyes(kind="open", blink=None, spin=None):
    """open — овалы с бликом; closed — дужки сна; happy — ^ ^; half — сонные;
    sad — с бровками; wince — > <; spiral — спирали (головокружение)."""
    out = []
    for i, cx in enumerate(EYE_X):
        y = EYE_Y
        side = -1 if i == 0 else 1
        if kind in ("open", "sad"):
            out.append(stack("eye", [
                gr("iris", [el(cx, y, 11, 14)], fl=EYE),
                gr("glint", [el(cx - 2, y - 3, 4, 4), el(cx + 2.2, y + 3, 2, 2)], fl=GLINT),
            ], t=pivot(cx, y, s=blink)))
            if kind == "sad":
                out.append(gr("brow", [sh(poly([(cx - 7 * side, y - 14), (cx + 5 * side, y - 11)]))], stc=MOUTH, sw=SW3))
        elif kind == "closed":
            out.append(gr("eye", [sh(smooth([(cx - 7, y), (cx, y + 4), (cx + 7, y)], closed=False, tension=0.6))], stc=EYE, sw=SW3 + 0.4))
        elif kind == "happy":
            out.append(gr("eye", [sh(smooth([(cx - 7, y + 3), (cx, y - 4), (cx + 7, y + 3)], closed=False, tension=0.6))], stc=EYE, sw=SW3 + 0.4))
        elif kind == "half":
            out.append(gr("eye", [sh(smooth([(cx - 7, y + 1), (cx, y + 5), (cx + 7, y + 1)], closed=False, tension=0.5)), sh(poly([(cx - 7, y + 1), (cx + 7, y + 1)]))], stc=EYE, sw=SW3))
        elif kind == "wince":
            out.append(gr("eye", [sh(poly([(cx - 6 * side, y - 5), (cx + 5 * side, y), (cx - 6 * side, y + 5)]))], stc=EYE, sw=SW3 + 0.4))
        elif kind == "tease":  # левый подмигивает, правый открыт, веко оттянуто
            if i == 0:
                out.append(gr("eye", [sh(poly([(cx - 6, y - 5), (cx + 5, y), (cx - 6, y + 5)]))], stc=EYE, sw=SW3 + 0.4))
            else:
                out.append(stack("eye", [gr("iris", [el(cx, y - 1, 11, 12)], fl=EYE), gr("glint", [el(cx - 2, y - 4, 4, 4)], fl=GLINT)]))
                out.append(gr("lid", [sh(smooth([(cx - 7, y + 6), (cx, y + 13), (cx + 7, y + 6), (cx, y + 8)], tension=0.4))], fl=rgb("#E7697A"), stc=INK, sw=1.8, t=pivot(cx, y + 8, s=st([150, 150]))))
        elif kind == "spiral":
            pts = [(cx + math.cos(a) * r, y + math.sin(a) * r) for a, r in ((k * 0.62, 0.8 + k * 0.5) for k in range(14))]
            out.append(gr("eye", [sh(smooth(pts, closed=False, tension=0.5))], stc=EYE, sw=2.8, t=pivot(cx, y, r=spin)))
    return out


def mouth(kind="w"):
    y = 123
    if kind == "w":       # кошачий ротик ω
        return gr("mouth", [sh(smooth([(94, y - 1), (97, y + 2), (100, y - 0.5), (103, y + 2), (106, y - 1)], closed=False, tension=0.5))], stc=MOUTH, sw=2.2)
    if kind == "open":    # радость: открытый ротик
        return gr("mouth", [sh(smooth([(94, y - 2), (106, y - 2), (100, y + 6)], tension=0.35))], fl=rgb("#E7697A"), stc=MOUTH, sw=2.2)
    if kind == "sad":
        return gr("mouth", [sh(smooth([(95, y + 2), (100, y - 1.5), (105, y + 2)], closed=False, tension=0.6))], stc=MOUTH, sw=2.2)
    if kind == "wave":    # головокружение
        return gr("mouth", [sh(smooth([(92, y), (95, y - 2), (98, y + 1.5), (101, y - 2), (104, y + 1.5), (107, y - 1)], closed=False, tension=0.5))], stc=MOUTH, sw=2.0)
    if kind == "tongue":  # показывает язык
        return stack("mouth", [
            gr("tongue", [sh(smooth([(95, y), (109, y), (108, y + 10), (102, y + 13), (96, y + 9)], tension=0.4))], fl=rgb("#F07C8E"), stc=MOUTH, sw=2.0),
            gr("lip", [sh(smooth([(93, y - 1), (100, y + 1), (109, y - 1)], closed=False, tension=0.5))], stc=MOUTH, sw=2.2),
        ])
    if kind == "wail":    # ревёт: большой открытый рот
        return gr("mouth", [sh(smooth([(91, y - 4), (109, y - 4), (106, y + 7), (94, y + 7)], tension=0.4))], fl=rgb("#E7697A"), stc=MOUTH, sw=2.2)
    if kind == "none":
        return gr("mouth", [], t=tr(o=st(0)))
    if kind == "sleep":
        return gr("mouth", [sh(smooth([(97, y), (100, y + 2), (103, y)], closed=False, tension=0.6))], stc=MOUTH, sw=2.0)
    return gr("mouth", [sh(poly([(96, y), (104, y)]))], stc=MOUTH, sw=2.2)


def face(eye_kind="open", mouth_kind="w", blink=None, spin=None, blush=1.0):
    parts = [gr("blush", [el(68, 122, 15 * blush, 8 * blush), el(132, 122, 15 * blush, 8 * blush)], fl=BLUSH)]
    parts += eyes(eye_kind, blink, spin)
    parts.append(mouth(mouth_kind))
    return parts


def head_front(eye_kind="open", mouth_kind="w", blink=None, spin=None, ears_r=(None, None), blush=1.0, t=None, turn=0, face_extra=()):
    """turn — поворот головы вправо (0…1): лицо и чёлка уезжают по ходу, уши — назад,
    дальняя боковая прядь прячется (вид в три четверти — для ходьбы боком)."""
    dx = 16 * turn
    parts = [stack("ears", ears(*ears_r), t=tr(p=[-dx * 0.45, 0]))]
    parts.append(gr("head", [sh(smooth(HEAD, tension=0.36))], fl=SKIN, stc=INK))
    fparts = face(eye_kind, mouth_kind, blink, spin, blush) + list(face_extra)
    parts.append(stack("face", fparts, t=tr(p=[100 + dx, 115], a=[100, 115], s=[100 - 10 * turn, 100])) if turn else stack("face", fparts))
    parts.append(stack("side-l", [gr("side-l", [sh(smooth(SIDE_L, tension=0.3))], fl=HAIR, stc=INK)], t=tr(p=[-3 * turn, 0])))
    if turn < 0.6:
        parts.append(gr("side-r", [sh(smooth(SIDE_R, tension=0.3))], fl=HAIR, stc=INK))
    # Шапочка — заливка без обводки по нижнему краю: линия по лбу делала «каску».
    # Обводка только снаружи, по макушке.
    parts.append(gr("cap", [sh(smooth(CAP, tension=0.26))], fl=HAIR))
    for i, (a, b, tip, bend) in enumerate(LOCKS):
        mid_l = ((a[0] + tip[0]) / 2 - 2 + bend * 0.4, (a[1] + tip[1]) / 2)
        mid_r = ((b[0] + tip[0]) / 2 + 2 + bend * 0.4, (b[1] + tip[1]) / 2)
        pts = shift([(a[0], a[1] - 8), mid_l, tip, mid_r, (b[0], b[1] - 8)], dx=dx * 0.5)
        parts.append(gr(f"lock{i}", [sh(smooth(pts, tension=0.22))], fl=HAIR, stc=INK))
    # Поверх верхушек прядей — та же шапочка без обводки, её низ идёт по корням
    # прядей: пряди выходят прямо из волос, поперечной линии нет.
    parts.append(gr("cap-cover", [sh(smooth([(46, 98), (49, 72), (63, 53), (82, 43), (100, 40), (118, 43), (137, 53), (151, 72), (154, 98),
                                             (146, 86), (131, 79), (114, 76), (98, 75), (78, 77), (61, 82), (52, 90)], tension=0.24))], fl=HAIR))
    parts.append(gr("cap-line", [sh(smooth(CAP[:9], closed=False, tension=0.26))], stc=INK))
    parts.append(gr("shine", [sh(smooth(HAIR_SHINE, tension=0.3))], fl=HAIR_HI))
    return stack("head", parts, t=t)


def hair_back(t=None):
    return stack("hair-back", [gr("hair-back", [sh(smooth(HAIR_BACK, tension=0.3))], fl=HAIR_DK, stc=INK)], t=t)


# ---------- тело ----------
HOODIE = [(84, 135), (116, 135), (128, 150), (134, 176), (126, 183), (100, 185), (74, 183), (66, 176), (72, 150)]


def body(t=None):
    return stack("body", [
        gr("hoodie", [sh(smooth(HOODIE, tension=0.22))], fl=HOOD, stc=INK),
        gr("fold", [sh(smooth([(120, 151), (129, 176), (119, 181), (116, 160)], tension=0.3))], fl=HOOD_DK),
        gr("hood", [sh(smooth([(78, 137), (100, 148), (122, 137), (117, 133), (100, 141), (83, 133)], tension=0.3))], fl=HOOD_DK, stc=INK, sw=SW3),
        gr("pocket", [sh(smooth([(85, 172), (89, 163), (111, 163), (115, 172)], closed=False, tension=0.3))], stc=INK, sw=SW3),
        gr("strings", [sh(poly([(95, 143), (93.5, 156)])), sh(poly([(105, 143), (106.5, 156)]))], stc=ACC, sw=SW3),
        gr("tips", [el(93.5, 158, 5, 5), el(106.5, 158, 5, 5)], fl=ACC),
    ], t=t)


def arm(side, rot=None, raise_to=None, dark=False):
    """Рукав-трубка от плеча, ладошка на конце. side −1 — левая (на холсте), 1 — правая.
    Рукав толстый и отстоит от худи — рука читается отдельно от тела."""
    sx = 100 + 22 * side
    pts = [(sx, 144), (100 + 33 * side, 158), (100 + 35 * side, 171)] if raise_to is None else raise_to
    (ax, ay), (bx, by) = pts[-2], pts[-1]
    d = math.hypot(bx - ax, by - ay) or 1
    hx, hy = bx + (bx - ax) / d * 7, by + (by - ay) / d * 7
    return stack("arm", [
        gr("sleeve-out", [sh(smooth(pts, closed=False, tension=0.5))], stc=INK, sw=17),
        gr("sleeve", [sh(smooth(pts, closed=False, tension=0.5))], stc=HOOD_DK if dark else HOOD, sw=17 - 2 * SW + 1.4),
        gr("hand", [el(hx, hy, 14, 14)], fl=SKIN, stc=INK, sw=SW3),
    ], t=pivot(sx, 144, r=rot))


def leg(x, lift=None, rot=None):
    """Ножка и кед (ножки видны между подолом и пузырём); lift — сдвиг ступни при ходьбе."""
    return stack("leg", [
        gr("leg-out", [sh(poly([(x, 178), (x, 194)]))], stc=INK, sw=12),
        gr("leg", [sh(poly([(x, 178), (x, 194)]))], stc=SKIN, sw=12 - 2 * SW + 1.4),
        gr("sock", [sh(poly([(x, 189), (x, 194)]))], stc=GLINT, sw=12 - 2 * SW + 1.4),
        gr("shoe", [sh(smooth([(x - 10, 201), (x - 9, 194), (x + 1, 192.5), (x + 11, 196), (x + 11, 202), (x - 5, 203.5)], tension=0.3))], fl=ACC, stc=INK, sw=SW3 + 0.6),
        gr("sole", [sh(poly([(x - 9, 200.5), (x + 10, 200.5)]))], stc=GLINT, sw=1.8),
    ], t=pivot(x, 196, r=rot) if rot is not None else None) if lift is None else stack("leg-step", [leg(x, None, rot)], t=tr(p=lift))


def tail(points, rot=None, piv=None, w=15):
    n = len(points)
    tip = points[max(1, int(round((n - 1) * 0.68))):]
    return stack("tail", [
        gr("tail-out", [sh(smooth(points, closed=False, tension=0.55))], stc=INK, sw=w),
        gr("tail-fur", [sh(smooth(points, closed=False, tension=0.55))], stc=HAIR, sw=w - 2 * SW + 1.4),
        gr("tail-tip", [sh(smooth(tip, closed=False, tension=0.55))], stc=ACC, sw=w - 2 * SW + 1.4),
    ], t=pivot(*(piv or points[0]), r=rot))


# Хвост растёт из-под подола на пояснице и поднимается справа.
TAIL_UP = [(110, 176), (136, 184), (160, 178), (172, 160), (170, 142)]


def figure(n, eye_kind="open", mouth_kind="w", head_r=None, head_p=None, body_t=None, tail_rot=None, ears_r=(None, None),
           arms=None, legs=None, blush=1.0, spin=None, tail_pts=None, arms_top=None, face_extra=()):
    """Стоящая фигурка целиком (снизу вверх): хвост, волосы сзади, ножки, худи, ручки, голова;
    arms_top — ручки поверх головы (ладошки у щёк)."""
    blink = blink_keys(n) if eye_kind in ("open", "sad") else None
    ht = lambda: pivot(100, 138, r=head_r, p=head_p if head_p is not None else [100, 138])
    return [
        tail(tail_pts or TAIL_UP, rot=tail_rot, piv=(112, 178)),
        hair_back(t=ht()),
        # legs=[] — без стоячих ног (сидит на краю — свои, свешенные); `or` подставлял бы стоячие.
        *(legs if legs is not None else [leg(89), leg(111)]),
        body(t=body_t or pivot(100, BASE, s=breathe(n, 1.6))),
        *(arms if arms is not None else [arm(-1), arm(1)]),
        head_front(eye_kind, mouth_kind, blink, spin, ears_r, blush, t=ht(), face_extra=face_extra),
        *(arms_top or []),
    ]


# ---------- позы ----------
def pose_sit():
    """Стоит: дышит, покачивает головой, хвост ходит, ухо дёргается, моргает."""
    n = 90
    tilt = loop(n, (0, 0), (0.35, 5), (0.7, -4), (1, 0))
    bob = loop(n, (0, [100, 138]), (0.5, [100, 140]), (1, [100, 138]))
    tw = kf([(0, 0), (52, 0), (55, 14), (59, 0), (n, 0)], LIN)
    return doc("misa-sit", n, figure(n, head_r=tilt, head_p=bob, tail_rot=loop(n, (0, 0), (0.4, 12), (0.75, -8), (1, 0)),
                                     ears_r=(None, tw), arms=[arm(-1, loop(n, (0, 0), (0.5, 4), (1, 0))), arm(1, loop(n, (0, 0), (0.5, -4), (1, 0)))]))


def pose_purr():
    """Радуется: глаза ^ ^, ротик открыт, подпрыгивает, ладошки у щёк (поверх прядей), сердечки."""
    n = 60
    hop = loop(n, (0, [0, 0]), (0.25, [0, -6]), (0.5, [0, 0]), (0.75, [0, -6]), (1, [0, 0]))
    cheeks = [arm(-1, raise_to=[(78, 144), (62, 142), (64, 126)]), arm(1, raise_to=[(122, 144), (138, 142), (136, 126)])]
    fig = stack("misa", figure(n, eye_kind="happy", mouth_kind="open", blush=1.3, arms=[], arms_top=cheeks,
                               head_r=loop(n, (0, -4), (0.5, 4), (1, -4)),
                               tail_rot=loop(n, (0, -8), (0.5, 14), (1, -8))), t=tr(p=hop))
    hearts = [
        rising("heart1", lambda: heart(0, 0, 1.6), 168, 70, n, 2, dx=6, dy=-44, fl=HEART, stc=INK, sw=1.8),
        rising("heart2", lambda: heart(0, 0, 1.3), 32, 64, n, 28, dx=-6, dy=-40, fl=HEART, stc=INK, sw=1.8),
    ]
    return doc("misa-purr", n, [fig, *hearts])


# ---------- вид сбоку (ходьба) ----------
HOODIE_SIDE = [(90, 135), (112, 135), (121, 148), (127, 168), (124, 182), (100, 185), (82, 182), (78, 168), (82, 148)]


def side_leg(x, ph, n, amp=30, dark=False):
    """Ножка в профиль: шаг — поворот в бедре, а кед поворачивается обратно у щиколотки,
    так что подошва всё время параллельна пузырю и носок смотрит вперёд (вправо)."""
    rot = loop(n, (0, amp * ph), (0.5, -amp * ph), (1, amp * ph))
    back = loop(n, (0, -amp * ph), (0.5, amp * ph), (1, -amp * ph))
    shoe = gr("shoe", [sh(smooth([(x - 7, 201), (x - 7, 194), (x + 3, 192.5), (x + 13, 196), (x + 14, 201.5), (x - 3, 203.5)], tension=0.3))],
              fl=HAIR_DK if dark else ACC, stc=INK, sw=SW3 + 0.6, t=pivot(x, 196, r=back))
    return stack("leg", [
        gr("leg-out", [sh(poly([(x, 176), (x, 195)]))], stc=INK, sw=12),
        gr("leg", [sh(poly([(x, 176), (x, 195)]))], stc=SKIN, sw=12 - 2 * SW + 1.4),
        gr("sock", [sh(poly([(x, 189), (x, 195)]))], stc=GLINT, sw=12 - 2 * SW + 1.4),
        shoe,
    ], t=pivot(x, 176, r=rot))


def pose_walk():
    """Идёт боком (вправо; влево приложение отражает): голова в три четверти по ходу и
    чуть вперёд, худи в профиль (капюшон сзади, карман спереди), ноги шагают в бедре,
    ближняя рука впереди, дальняя за телом — в противофазе с ногами, хвост сзади."""
    n = 24
    swing = lambda a, ph: loop(n, (0, a * ph), (0.5, -a * ph), (1, a * ph))
    bob = loop(n, (0, [0, 2]), (0.25, [0, -2.5]), (0.5, [0, 2]), (0.75, [0, -2.5]), (1, [0, 2]))
    blink = blink_keys(n, 0.5)
    ht = lambda: pivot(100, 138, p=[104, 138], r=loop(n, (0, 3), (0.25, 6), (0.5, 3), (0.75, 6), (1, 3)))
    back_arm = arm(-1, rot=swing(36, -1), raise_to=[(96, 145), (95, 158), (95, 169)], dark=True)
    front_arm = arm(1, rot=swing(36, 1), raise_to=[(106, 145), (107, 158), (107, 169)])
    parts = [
        tail([(84, 172), (68, 174), (58, 162), (58, 148)], rot=swing(8, 1), piv=(86, 172)),
        hair_back(t=ht()),
        back_arm,
        side_leg(94, -1, n, dark=True),
        stack("body", [
            gr("hood", [sh(smooth([(92, 136), (80, 140), (77, 152), (86, 155), (96, 144)], tension=0.3))], fl=HOOD_DK, stc=INK, sw=SW3 + 0.6),
            gr("hoodie", [sh(smooth(HOODIE_SIDE, tension=0.22))], fl=HOOD, stc=INK),
            gr("fold", [sh(smooth([(84, 150), (80, 170), (90, 180), (88, 158)], tension=0.3))], fl=HOOD_DK),
            gr("pocket", [sh(smooth([(108, 172), (112, 162), (124, 164)], closed=False, tension=0.4))], stc=INK, sw=SW3),
            gr("string", [sh(poly([(113, 140), (115, 154)]))], stc=ACC, sw=SW3),
            gr("tip", [el(115, 156, 5, 5)], fl=ACC),
        ]),
        side_leg(108, 1, n),
        front_arm,
        head_front("open", "w", blink, turn=1, t=ht()),
    ]
    return doc("misa-walk", n, [stack("misa", parts, t=tr(p=bob))])


# ---------- лёжа на животе (общая основа сна и капризов) ----------
LIE_BODY = [(98, 170), (122, 158), (148, 160), (164, 174), (162, 197), (130, 201), (98, 199)]


def lie_leg(n, y, x1, amp, ph, fast=False):
    """Ножка вдоль пузыря, кед носком вверх; amp — размах (у капризов — болтает ногами)."""
    if fast:
        sw_ = kf([(0, 0), (4 + ph, -amp), (8 + ph, 0), (12 + ph, -amp), (16 + ph, 0), (n, 0)], EASE)
    else:
        sw_ = loop(n, (0, amp * ph), (0.5, -amp * ph), (1, amp * ph))
    return stack("leg", [
        gr("leg-out", [sh(poly([(148, y), (x1, y)]))], stc=INK, sw=12),
        gr("leg", [sh(poly([(148, y), (x1, y)]))], stc=SKIN, sw=12 - 2 * SW + 1.4),
        gr("sock", [sh(poly([(x1 - 6, y), (x1, y)]))], stc=GLINT, sw=12 - 2 * SW + 1.4),
        gr("shoe", [sh(smooth([(x1, y + 6), (x1 - 1, y - 6), (x1 + 4, y - 14), (x1 + 11, y - 12), (x1 + 13, y - 3), (x1 + 11, y + 6)], tension=0.3))], fl=ACC, stc=INK, sw=SW3 + 0.6),
    ], t=pivot(148, y, r=sw_))


def lie_body(n, k=2.0):
    return stack("body", [
        gr("hoodie", [sh(smooth(LIE_BODY, tension=0.25))], fl=HOOD, stc=INK),
        gr("fold", [sh(smooth([(124, 186), (158, 184), (160, 194), (130, 197)], tension=0.3))], fl=HOOD_DK),
    ], t=pivot(130, BASE, s=breathe(n, k)))


def pose_scratch():
    """Капризы (настроение «голодна»): лежит на животе, колотит ручками по пузырю,
    болтает ногами, зажмурилась и ревёт, слёзки брызгают, от ударов — облачка."""
    n = 24
    def fist(elbow, hand, up, ph):
        pts = [elbow, hand]
        r = kf([(0, 0), (3 + ph, up), (6 + ph, 0), (12, 0), (15 + ph, up), (18 + ph, 0), (n, 0)], EASE)
        hx, hy = hand
        return stack("forearm", [
            gr("sleeve-out", [sh(poly(pts))], stc=INK, sw=17),
            gr("sleeve", [sh(poly(pts))], stc=HOOD, sw=17 - 2 * SW + 1.4),
            gr("hand", [el(hx, hy, 14, 14)], fl=SKIN, stc=INK, sw=SW3),
        ], t=pivot(*elbow, r=r))
    shake = kf([(f, 6 if (f // 3) % 2 else -6) for f in range(0, n, 3)] + [(n, -6)], EASE)
    ht = lambda: tr(p=[86, 186], a=[100, 138], s=[90, 90], r=shake)
    tears = []
    for i, (x0, dx) in enumerate(((57, -18), (115, 18))):
        for j, f0 in enumerate((0, 12)):
            tears.append(rising(f"tear{i}{j}", lambda: el(0, 0, 9, 12), x0, 172, n, f0, dx=dx * 1.4, dy=-18, fl=rgb("#7CC8EE"), stc=INK, sw=1.8))
    puffs = []
    for i, (x0, f0) in enumerate(((40, 6), (146, 9), (40, 18), (146, 21))):
        puffs.append(rising(f"puff{i}", lambda: sh(smooth([(-9, 2), (-7, -5), (-1, -8), (5, -6), (9, 0), (5, 5), (-4, 5)], tension=0.4)), x0, 196, n, min(f0, n - 6), dx=-10 if x0 < 100 else 10, dy=-10, fl=rgb("#FFFFFF"), stc=INK, sw=1.8))
    parts = [
        lie_leg(n, 182, 160, 34, 0, fast=True), lie_leg(n, 198, 166, 30, 4, fast=True),
        lie_body(n, 1.0),
        hair_back(t=ht()),
        head_front("wince", "wail", blush=1.3, ears_r=(st(-20), st(20)), t=ht()),
        fist((70, 196), (42, 194), 58, 0), fist((126, 196), (154, 194), -58, 6),
        *tears, *puffs,
    ]
    return doc("misa-scratch", n, parts)


def pose_sick():
    """Болеет: грустные полузакрытые глазки, уши прижаты, у носа надувается и сдувается
    сопливый пузырь, мелко дрожит, хвост повис."""
    n = 60
    shiver = kf([(f, [3 if f % 4 == 0 else -3, 0]) for f in range(0, n, 2)] + [(n, [0, 0])], LIN)
    nose = gr("nose", [el(100, 117, 9, 6.5)], fl=rgb("#E5484D"))
    bubble = stack("snot", [
        gr("drop", [el(104, 121, 10, 10)], fl=rgb("#BFE6F7"), stc=INK, sw=1.6),
        gr("glint", [el(102, 119, 3, 3)], fl=GLINT),
    ], t=pivot(101, 118, s=loop(n, (0, [30, 30]), (0.5, [140, 140]), (1, [30, 30]))))
    fig = figure(n, eye_kind="sad", mouth_kind="sad", ears_r=(st(-50), st(50)), blush=0.8,
                 head_p=loop(n, (0, [100, 140]), (0.5, [100, 142]), (1, [100, 140])), head_r=st(-3),
                 tail_pts=[(110, 178), (130, 186), (140, 196), (142, 208)],
                 arms=[arm(-1, st(-8)), arm(1, st(8))], face_extra=[nose, bubble])
    return doc("misa-sick", n, [stack("misa", fig, t=tr(p=shiver))])


def cookie(cx, cy):
    return stack("cookie", [
        gr("cookie", [sh(smooth([(cx - 11, cy), (cx - 7, cy - 9), (cx + 3, cy - 11), (cx + 11, cy - 4), (cx + 8, cy + 8), (cx - 4, cy + 10)], tension=0.35))],
           fl=rgb("#D9A066"), stc=INK, sw=2.4),
        gr("chips", [el(cx - 4, cy - 3, 3.5, 3.5), el(cx + 4, cy + 2, 3.5, 3.5), el(cx - 1, cy + 5, 3, 3)], fl=rgb("#6B4026")),
    ])


def pose_eat():
    """Ест: печенька у рта в обеих ладошках, жуёт (голова кивает), глаза счастливые, крошки летят."""
    n = 30
    chew = loop(n, (0, [100, 137]), (0.25, [100, 142]), (0.5, [100, 137]), (0.75, [100, 142]), (1, [100, 137]))
    hands = [gr("hands", [el(86, 134, 10, 10), el(114, 134, 10, 10)], fl=SKIN, stc=INK, sw=SW3)]
    food = [stack("cookie-big", [cookie(100, 127)], t=pivot(100, 127, s=st([135, 135])))] + hands
    arms_top = [
        stack("arm", [gr("sleeve-out", [sh(smooth([(78, 145), (76, 140), (86, 134)], closed=False, tension=0.5))], stc=INK, sw=14),
                      gr("sleeve", [sh(smooth([(78, 145), (76, 140), (86, 134)], closed=False, tension=0.5))], stc=HOOD, sw=14 - 2 * SW + 1.4)]),
        stack("arm", [gr("sleeve-out", [sh(smooth([(122, 145), (124, 140), (114, 134)], closed=False, tension=0.5))], stc=INK, sw=14),
                      gr("sleeve", [sh(smooth([(122, 145), (124, 140), (114, 134)], closed=False, tension=0.5))], stc=HOOD, sw=14 - 2 * SW + 1.4)]),
    ]
    fig = figure(n, eye_kind="happy", mouth_kind="none", blush=1.25, head_p=chew, arms=[], arms_top=arms_top, face_extra=food,
                 tail_rot=loop(n, (0, -8), (0.5, 10), (1, -8)))
    crumbs = []
    for i, (x0, dx, dy, f0) in enumerate(((88, -34, -6, 2), (112, 36, -4, 8), (90, -40, 10, 15), (110, 38, 12, 20), (100, -26, -14, 24))):
        crumbs.append(rising(f"crumb{i}", lambda: el(0, 0, 6.5, 6.5), x0, 130, n, min(f0, n - 8), dx=dx, dy=dy, fl=rgb("#D9A066"), stc=INK, sw=1.6))
    return doc("misa-eat", n, fig + crumbs)


def pose_bury():
    """Дразнится (настроение «обижена», вместо закапывания): подмигивает, пальцем
    оттягивает веко и показывает язык, головой туда-сюда, хвост виляет."""
    n = 40
    wob = loop(n, (0, -10), (0.25, 10), (0.5, -10), (0.75, 10), (1, -10))
    finger_arm = arm(1, raise_to=[(122, 144), (140, 142), (130, 134)])
    fig = figure(n, eye_kind="tease", mouth_kind="tongue", blush=1.2, head_r=wob, arms_top=[finger_arm],
                 arms=[arm(-1, loop(n, (0, 0), (0.5, 8), (1, 0)))],
                 tail_rot=loop(n, (0, -14), (0.25, 14), (0.5, -14), (0.75, 14), (1, -14)))
    hop = loop(n, (0, [0, 0]), (0.25, [0, -3]), (0.5, [0, 0]), (0.75, [0, -3]), (1, [0, 0]))
    return doc("misa-bury", n, [stack("misa", fig, t=tr(p=hop))])


def pose_sad():
    n = 120
    sigh = loop(n, (0, [100, 140]), (0.5, [100, 144]), (1, [100, 140]))
    # Хвост повис через край пузыря (ниже опоры можно — он свешивается на сам пузырь).
    tail_down = [(110, 178), (130, 186), (140, 196), (142, 208)]
    return doc("misa-sad", n, figure(n, eye_kind="sad", mouth_kind="sad", head_p=sigh, head_r=st(-4), ears_r=(st(-26), st(26)),
                                     tail_pts=tail_down, tail_rot=loop(n, (0, 0), (0.5, 4), (1, 0)),
                                     arms=[arm(-1, st(-4)), arm(1, st(4))]))


def pose_sleep():
    """Спит на животе: голова на скрещённых руках, ножки вытянуты вдоль пузыря
    (кеды носками вверх), хвост свешивается через край, «Z». Всё в пределах холста."""
    n = 120

    # Хвост свешивается через край пузыря — отдельно от ножек и прядей.
    tail_g = tail([(128, 196), (140, 204), (146, 218), (142, 230)], rot=loop(n, (0, -4), (0.5, 8), (1, -4)), piv=(128, 196), w=14)
    body_g = lie_body(n)
    arms_g = stack("arms", [
        gr("sleeve-out", [sh(smooth([(52, 194), (90, 199), (128, 194)], closed=False, tension=0.5))], stc=INK, sw=17),
        gr("sleeve", [sh(smooth([(52, 194), (90, 199), (128, 194)], closed=False, tension=0.5))], stc=HOOD, sw=17 - 2 * SW + 1.4),
        gr("hands", [el(47, 194, 14, 14), el(133, 194, 14, 14)], fl=SKIN, stc=INK, sw=SW3),
    ])
    ht = lambda: tr(p=[86, 192], a=[100, 138], s=[90, 90], r=st(-7))
    head_g = [hair_back(t=ht()), head_front("closed", "sleep", ears_r=(st(-6), st(16)), blush=1.1, t=ht())]
    zs = [rising(f"z{i}", lambda i=i: z_letter(1.5 - i * 0.2), 132 + i * 6, 104, n, 4 + i * 36, dx=14, dy=-44, stc=INK, sw=3.0) for i in range(3)]
    legs = [lie_leg(n, 182, 160, 3, 1), lie_leg(n, 198, 166, 3, -1)]
    return doc("misa-sleep", n, [tail_g, *legs, body_g, arms_g, *head_g, *zs])


def pose_dizzy():
    """Голова кругом: глаза-спирали крутятся, ротик волной, шатается, звёзды по орбите над ушами."""
    n = 60
    sway = loop(n, (0, -9), (0.25, 0), (0.5, 9), (0.75, 0), (1, -9))
    spin = kf([(0, 0), (n, 720)], LIN)
    fig = stack("misa", figure(n, eye_kind="spiral", mouth_kind="wave", spin=spin, head_r=loop(n, (0, 7), (0.5, -7), (1, 7)),
                               ears_r=(loop(n, (0, -30), (0.5, -20), (1, -30)), loop(n, (0, 20), (0.5, 30), (1, 20))),
                               tail_rot=loop(n, (0, 10), (0.5, -10), (1, 10))), t=pivot(100, BASE, r=sway))

    def star_shape(s):
        pts = []
        for k in range(10):
            a = -math.pi / 2 + k * math.pi / 5
            r = 8.5 * s if k % 2 == 0 else 3.8 * s
            pts.append((math.cos(a) * r, math.sin(a) * r))
        return sh(poly(pts, closed=True))

    stars = []
    cx, cy, rx, ry = 100, 16, 66, 10
    for i in range(5):
        ph = i / 5
        keys_p, keys_s = [], []
        for f in range(0, n + 1, 5):
            a = 2 * math.pi * (f / n + ph)
            depth = (math.sin(a) + 1) / 2  # 1 — спереди
            keys_p.append((f, [cx + math.cos(a) * rx, cy + math.sin(a) * ry]))
            keys_s.append((f, [65 + 45 * depth] * 2))
        stars.append(gr(f"star{i}", [star_shape(1.0)], fl=STAR, stc=INK, sw=1.8, t=tr(p=kf(keys_p, LIN), s=kf(keys_s, LIN))))
    return doc("misa-dizzy", n, [fig, *stars])


def pose_lie():
    """Сидит на краю сообщения (настроение «скучает»): подол лёг на край пузыря,
    из-под него коленки, голени свешены перед краем и болтаются по очереди,
    ладошки упираются в пузырь по бокам, хвост висит, смотрит по сторонам."""
    n = 90
    def dangle(x, ph):
        sw_ = loop(n, (0, 13 * ph), (0.5, -13 * ph), (1, 13 * ph))  # больше — ножки заходят одна за другую
        return stack("leg", [
            gr("leg-out", [sh(poly([(x, 204), (x, 226)]))], stc=INK, sw=12),
            gr("leg", [sh(poly([(x, 204), (x, 226)]))], stc=SKIN, sw=12 - 2 * SW + 1.4),
            gr("sock", [sh(poly([(x, 219), (x, 226)]))], stc=GLINT, sw=12 - 2 * SW + 1.4),
            gr("shoe", [sh(smooth([(x - 9, 230), (x - 7, 223), (x, 221.5), (x + 7, 223), (x + 9, 230), (x, 236)], tension=0.35))], fl=ACC, stc=INK, sw=SW3 + 0.6),
            gr("sole", [sh(smooth([(x - 8, 231.5), (x, 235.5), (x + 8, 231.5)], closed=False, tension=0.5))], stc=GLINT, sw=2.4),
        ], t=pivot(x, 204, r=sw_))
    knees = gr("knees", [el(88, 204, 17, 12), el(112, 204, 17, 12)], fl=SKIN, stc=INK, sw=SW3 + 0.4)
    look = loop(n, (0, 0), (0.3, 9), (0.55, 9), (0.8, -8), (1, 0))
    hands = [arm(-1, raise_to=[(78, 145), (66, 165), (62, 178)]), arm(1, raise_to=[(122, 145), (134, 165), (138, 178)])]
    torso = stack("seated", figure(n, head_r=look, legs=[], arms=hands, ears_r=(None, kf([(0, 0), (40, 0), (43, 14), (47, 0), (n, 0)], LIN)),
                                   tail_pts=[(112, 178), (132, 182), (142, 194), (144, 210)],
                                   tail_rot=loop(n, (0, -6), (0.5, 8), (1, -6))), t=tr(p=[0, 18]))
    return doc("misa-lie", n, [dangle(88, 1), dangle(112, -1), torso, knees])


def note_shape(s=1.0):
    return sh(smooth([(-4 * s, 2 * s), (0, -1 * s), (4 * s, 2 * s), (0, 5 * s)], tension=0.5))


def pose_belly():
    """Танцует (вместо «объелась»): подскакивает (кеды отрываются от пузыря), качает
    бёдрами, руки по очереди выбрасывает в стороны поверх волос, головой в такт,
    глаза ^ ^, хвост виляет, от головы всплывают ноты."""
    n = 40
    sway = loop(n, (0, -8), (0.25, 0), (0.5, 8), (0.75, 0), (1, -8))
    hop = loop(n, (0, [0, -8]), (0.125, [0, 0]), (0.25, [0, -8]), (0.375, [0, 0]), (0.5, [0, -8]),
               (0.625, [0, 0]), (0.75, [0, -8]), (0.875, [0, 0]), (1, [0, -8]))
    arm_l = arm(-1, rot=loop(n, (0, 105), (0.5, 15), (1, 105)))
    arm_r = arm(1, rot=loop(n, (0, -15), (0.5, -105), (1, -15)))
    fig = stack("misa", figure(n, eye_kind="happy", mouth_kind="open", blush=1.2, head_r=loop(n, (0, 8), (0.5, -8), (1, 8)),
                               arms=[], arms_top=[arm_l, arm_r],
                               tail_rot=loop(n, (0, -10), (0.25, 10), (0.5, -10), (0.75, 10), (1, -10))),
                t=tr(p=hop))
    dancer = stack("dancer", [fig], t=pivot(100, BASE, r=sway))
    notes = []
    for i, (x0, dx, f0) in enumerate(((158, 12, 0), (40, -12, 13), (166, 8, 26))):
        notes.append(stack(f"note{i}", [
            gr("stem", [sh(poly([(5, 2), (5, -19), (12, -15)]))], stc=INK, sw=2.6),
            gr("head", [note_shape(1.4)], fl=INK),
        ], t=tr(p=kf([(0, [x0, 96]), (f0, [x0, 96]), (min(n, f0 + 18), [x0 + dx, 56]), (n, [x0 + dx, 56])], LIN),
                o=kf([(0, 0), (f0, 0), (f0 + 1, 100), (min(n, f0 + 15), 100), (min(n, f0 + 18), 0), (n, 0)], LIN))))
    return doc("misa-belly", n, [dancer, *notes])


POSES = {
    "sit": (pose_sit, {"loop": True}),
    "purr": (pose_purr, {"loop": True, "sound": "purr"}),
    "walk": (pose_walk, {"loop": True, "speed": 30, "facing": "right"}),
    "scratch": (pose_scratch, {"loop": True}),
    "eat": (pose_eat, {"loop": True}),
    "sick": (pose_sick, {"loop": True}),
    "bury": (pose_bury, {"loop": True}),
    "lie": (pose_lie, {"loop": True}),
    "belly": (pose_belly, {"loop": True}),
    "sleep": (pose_sleep, {"loop": True}),
    "sad": (pose_sad, {"loop": True}),
    "dizzy": (pose_dizzy, {"loop": True}),
}

MANIFEST = {
    "format": 2,
    "species": "misa",
    "rev": 2,
    # Лимитка: тираж и выдача — на сервере (chat/pet_editions.py); здесь — для витрины.
    "limited": {"edition": 100, "premium": True},
    "name": {"ru": "Миса-Миса", "en": "Misa-Misa", "ko": "미사미사"},
    "defaultName": {"ru": "Миса-Миса", "en": "Misa-Misa", "ko": "미사미사"},
    "texts": {"tap": {"ru": "{name} довольна — +1 к вайбу", "en": "{name} is happy — +1 vibe", "ko": "{name}이(가) 기뻐해요 — 바이브 +1"}},
    "canvas": [W, H],
    "anchor": [100, BASE],
    "scale": 0.3,
    "author": "WYX",
    "sounds": {"purr": "synth:purr", "tap": "synth:purr"},
    # Головокружение — «прикол» вида: изредка, когда весела или скучает.
    "extras": {
        "happy": [{"pose": "dizzy", "min": 3, "max": 5, "target": "any", "w": 1}],
        "bored": [{"pose": "dizzy", "min": 3, "max": 5, "target": "any", "w": 1},
                  {"pose": "bury", "min": 2, "max": 4, "target": "any", "w": 1}],
    },
    "palette": PALETTE,
    "defaultCoat": "mint",
    "coats": {
        "mint": {"name": {"ru": "Мята", "en": "Mint", "ko": "민트"}, "colors": {}},
        "cocoa": {"name": {"ru": "Какао", "en": "Cocoa", "ko": "코코아"},
                  "colors": {"hair": "#A9765A", "hair_hi": "#C99A7E", "hair_dk": "#7E5541", "accent": "#C0392B", "ear": "#F2B3A8"}},
        "sakura": {"name": {"ru": "Сакура", "en": "Sakura", "ko": "벚꽃"},
                   "colors": {"hair": "#F6B3C8", "hair_hi": "#FBD3DF", "hair_dk": "#DD8CA6", "accent": "#B3476A", "hoodie": "#FFFFFF", "hoodie_dk": "#EADDE3"}},
        "night": {"name": {"ru": "Ночь", "en": "Night", "ko": "밤"},
                  "colors": {"hair": "#3E3F5C", "hair_hi": "#5B5D82", "hair_dk": "#2A2B40", "hoodie": "#2F3045", "hoodie_dk": "#24253A",
                             "accent": "#F5C842", "ink": "#121218", "ear": "#C98A9A"}},
        "lemon": {"name": {"ru": "Лимон", "en": "Lemon", "ko": "레몬"},
                  "colors": {"hair": "#F7DC6F", "hair_hi": "#FBEBA8", "hair_dk": "#D9B941", "accent": "#3D6FB6"}},
    },
}


def _round(v):
    """Короче файл: координаты — до десятых. Цвета (0…1) — до 4 знаков: метки
    палитры отличаются на 1/255, грубее округлять нельзя."""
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
