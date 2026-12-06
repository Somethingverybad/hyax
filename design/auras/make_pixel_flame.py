"""Пиксельное пламя для премиум-ауры: аватар целиком в огне, как свеча.

Клеточный огонь (как в старых играх): жар идёт от края круга аватара,
поднимается вверх, остывает со случайным шагом и сносится на клетку
влево/вправо. Жар края зависит от высоты: внизу едва тлеет (тонкая
кайма), по бокам огонь небольшой и тянется вверх вдоль аватара, на
макушке — самые большие языки. Сам круг закрывает аватар (пламя лежит
под ним), видно только то, что снаружи.

Выход — три маски-раскадровки (кадры в ряд), по порогу жара:
  pixel-flame-outer.png — весь огонь (край, тёмный цвет ауры)
  pixel-flame-mid.png   — средний жар (цвет ауры)
  pixel-flame-core.png  — сердцевина (светлая)
и те же с -sm — крупные пиксели для аватаров меньше 45 px; с -soft и -sq —
под скруглённый квадрат (скругление 32 % и 18 % стороны): аватарки с картинкой
скруглены по теме, Aura.tsx замеряет радиус и берёт ближайший набор. Цвет задаёт
CSS: маска × фон цвета ауры, один набор кадров годится для любого цвета.
pixel-flame.css — те же маски data-URI.

Запуск: python3 design/auras/make_pixel_flame.py
"""
import base64
import os
import random
import struct
import zlib

# Сетка: аватар — 2R клеток, слева/справа SIDE клеток, сверху TOP, снизу BOTTOM.
# Кадр в долях аватара: ширина (2R+2·SIDE)/2R, высота (TOP+2R+BOTTOM)/2R,
# верх аватара на TOP/2R ниже верха кадра — эти числа повторяет CSS.
SETS = {
    "": dict(R=12, SIDE=4, TOP=8, BOTTOM=1, SCALE=4, cool=(1, 1, 2, 2, 3)),
    # мелкий: пиксели вдвое крупнее, иначе на 36 px огонь рассыпается в шум
    "-sm": dict(R=6, SIDE=2, TOP=4, BOTTOM=1, SCALE=8, cool=(2, 3, 3, 4, 5)),
}
MAXV = 15                 # максимальный жар
RIM_BOTTOM, RIM_TOP = 5, MAXV   # жар края внизу и на макушке
FRAMES = 16
WARMUP = 60
BANDS = {"outer": 1, "mid": 6, "core": 11}
OUT = os.path.dirname(os.path.abspath(__file__))


def png(path, rows):
    """rows — строки байтов альфы (0/255); пишем RGBA: белый + альфа."""
    h, w = len(rows), len(rows[0])
    raw = b"".join(b"\x00" + b"".join(b"\xff\xff\xff" + bytes((a,)) for a in r) for r in rows)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(data)
    return data


# Скругление угла в долях стороны аватара; None — круг.
SHAPES = {"": None, "-soft": .32, "-sq": .18}


def make(suffix, css, R, SIDE, TOP, BOTTOM, SCALE, cool, corner_ratio=None):
    W, H = 2 * R + 2 * SIDE, TOP + 2 * R + BOTTOM
    CX, CY = W / 2, TOP + R
    corner = (corner_ratio or 0) * 2 * R

    def inside(x, y):
        dx, dy = abs(x + .5 - CX), abs(y + .5 - CY)
        if corner_ratio is None:
            return dx * dx + dy * dy <= R * R
        # скруглённый квадрат: стороны 2R, радиус угла corner
        qx, qy = dx - (R - corner), dy - (R - corner)
        return (max(qx, 0) ** 2 + max(qy, 0) ** 2) ** .5 + min(max(qx, qy), 0) <= corner

    def rim_heat(y, rnd):
        # 0 внизу круга → 1 на макушке; степень 1.6 — бока заметно слабее макушки
        t = min(1.0, max(0.0, (CY + R - (y + .5)) / (2 * R)))
        return int(RIM_BOTTOM + (RIM_TOP - RIM_BOTTOM) * t ** 1.6 + rnd.random() * 1.5)

    def step(fire, rnd):
        new = [[0] * W for _ in range(H)]
        for y in range(H - 1, -1, -1):
            for x in range(W):
                if inside(x, y):
                    new[y][x] = rim_heat(y, rnd)   # источник — круг, жар по высоте
                    continue
                if y == 0:
                    continue                       # верхняя строка всегда пустая — нет среза
                below = new[y + 1][min(W - 1, max(0, x + rnd.choice((-1, 0, 0, 1))))] if y + 1 < H else 0
                # кайма: клетка у самого края берёт жар и сбоку (иначе низ круга не горит)
                side = 0
                for dx in (-1, 1):
                    if 0 <= x + dx < W and inside(x + dx, y):
                        side = max(side, rim_heat(y, rnd) - 1)
                # у квадрата низ плоский — кайма снизу берёт жар от края над ней
                if corner_ratio is not None and y > 0 and inside(x, y - 1):
                    side = max(side, rim_heat(y, rnd) - 1)
                new[y][x] = max(0, max(below, side) - rnd.choice(cool))
        return new

    rnd = random.Random(7)
    fire = [[0] * W for _ in range(H)]
    for _ in range(WARMUP):
        fire = step(fire, rnd)
    frames = []
    for _ in range(FRAMES):
        fire = step(fire, rnd)
        frames.append([row[:] for row in fire])
    for name, thr in BANDS.items():
        rows = []
        for y in range(H):
            line = []
            for f in frames:
                for x in range(W):
                    # клетки внутри круга не берём — их закрывает аватар, а у
                    # прозрачной аватарки они бы торчали
                    a = 255 if (f[y][x] >= thr and not inside(x, y)) else 0
                    line += [a] * SCALE
            rows += [line] * SCALE
        data = png(os.path.join(OUT, f"pixel-flame-{name}{suffix}.png"), rows)
        css.append(f'  --pf-{name}{suffix}: url("data:image/png;base64,{base64.b64encode(data).decode()}");')
        print(f"pixel-flame-{name}{suffix}.png: {W}×{H} клеток, {len(data)} байт")


def main():
    css = []
    for shape, ratio in SHAPES.items():
        for suffix, params in SETS.items():
            make(suffix + shape, css, corner_ratio=ratio, **params)
    with open(os.path.join(OUT, "pixel-flame.css"), "w") as f:
        f.write("/* Сгенерировано make_pixel_flame.py — не править руками. */\n:root {\n" + "\n".join(css) + "\n}\n")


if __name__ == "__main__":
    main()
