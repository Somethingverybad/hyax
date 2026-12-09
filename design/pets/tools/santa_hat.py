"""Новогодний колпак (event headwear, Figma 835:58) для всех питомцев WYX.

    python3 design/pets/tools/santa_hat.py          # обновить acc:santa_hat во всех паках
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import gr, rgb, sh, smooth, stack  # noqa: E402
from headwear import attach_headwear, headwear_transform, scale_pts  # noqa: E402

# Цвета вне палитры питомцев, чтобы окрасы (recolor) не перекрашивали колпак
CAP_RED = rgb("#D63333")
FUR_WHITE = rgb("#FDFDFD")
HAT_INK = rgb("#1A1A1A")

# Координаты в нормализованном шаблоне (ширина 84, (0, 0) — центр макушки)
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

SANTA_META = {
    "name": {"ru": "Новогодний колпак", "en": "Santa hat", "ko": "산타 모자"},
    "slot": "head",
    "sex": ["m", "f"],
    "default": False,
}


def santa_hat_group(width=56.0, sw=3.2, transform=None):
    """Возвращает группу Lottie `acc:santa_hat`, отцентрованную в точке (0, 0)."""
    return stack("acc:santa_hat", [
        gr("cap", [sh(smooth(scale_pts(CAP_PTS, width), tension=0.35))], fl=CAP_RED, stc=HAT_INK, sw=sw),
        gr("fold1", [sh(smooth(scale_pts(FOLD_1, width), closed=False, tension=0.4))], stc=HAT_INK, sw=round(sw * 0.85, 1)),
        gr("fold2", [sh(smooth(scale_pts(FOLD_2, width), closed=False, tension=0.4))], stc=HAT_INK, sw=round(sw * 0.85, 1)),
        gr("pom", [sh(smooth(scale_pts(POM_PTS, width), tension=0.45))], fl=FUR_WHITE, stc=HAT_INK, sw=sw),
        gr("brim", [sh(smooth(scale_pts(BRIM_PTS, width), tension=0.42))], fl=FUR_WHITE, stc=HAT_INK, sw=sw),
    ], t=transform or headwear_transform(0, 0))


if __name__ == "__main__":
    attach_headwear("santa_hat", SANTA_META, santa_hat_group)
