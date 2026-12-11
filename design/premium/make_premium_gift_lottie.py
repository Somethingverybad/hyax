#!/usr/bin/env python3
"""Generate a custom 60fps Lottie animation for WYX Premium gift reveal."""
import json
import math
import os


def hex_rgb(h: str):
    h = h.lstrip("#")
    return [int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)] + [1.0]


def kf(t, s, e=None, o=None, i=None):
    d = {"t": t, "s": s if isinstance(s, list) else [s]}
    if e is not None:
        d["e"] = e if isinstance(e, list) else [e]
    if o is not None and i is not None:
        d["o"] = o
        d["i"] = i
    return d


EASE_OUT = ({"x": [0.16], "y": [1]}, {"x": [0.3], "y": [1]})
EASE_IO = ({"x": [0.42], "y": [0]}, {"x": [0.58], "y": [1]})
LINEAR = ({"x": [0.5], "y": [0.5]}, {"x": [0.5], "y": [0.5]})


def star4_path(r_outer: float, r_inner: float):
    pts = []
    for k in range(8):
        ang = k * math.pi / 4.0 - math.pi / 2.0
        r = r_outer if k % 2 == 0 else r_inner
        pts.append([round(math.cos(ang) * r, 2), round(math.sin(ang) * r, 2)])
    return {"i": [[0, 0]] * 8, "o": [[0, 0]] * 8, "v": pts, "c": True}


def diamond_path(w: float, h: float):
    return {
        "i": [[0, 0]] * 4,
        "o": [[0, 0]] * 4,
        "v": [[0, -h], [w, 0], [0, h], [-w, 0]],
        "c": True,
    }


def crown_path():
    # Crisp 3-point royal crown centered at (0, 0)
    pts = [
        [-44, 24],
        [-52, -16],
        [-22, 4],
        [0, -32],
        [22, 4],
        [52, -16],
        [44, 24],
    ]
    return {"i": [[0, 0]] * len(pts), "o": [[0, 0]] * len(pts), "v": pts, "c": True}


def crown_base_path():
    pts = [[-44, 28], [44, 28], [42, 38], [-42, 38]]
    return {"i": [[0, 0]] * 4, "o": [[0, 0]] * 4, "v": pts, "c": True}


def ray_path(length: float, half_w: float):
    pts = [[0, 0], [-half_w, -length], [half_w, -length]]
    return {"i": [[0, 0]] * 3, "o": [[0, 0]] * 3, "v": pts, "c": True}


def build_lottie():
    W, H, FPS, FRAMES = 400, 400, 60, 180
    CX, CY = W / 2, H / 2
    layers = []
    ind = 1

    # 1. Hero Crown + Diamond Badge (spring scale-in + gentle levitation)
    crown_layer = {
        "ddd": 0,
        "ind": ind,
        "ty": 4,
        "nm": "HeroCrown",
        "sr": 1,
        "ks": {
            "o": {"a": 1, "k": [kf(0, 0, 100, *EASE_OUT), kf(14, 100)]},
            "r": {"a": 0, "k": 0},
            "p": {
                "a": 1,
                "k": [
                    kf(0, [CX, CY + 24, 0], [CX, CY - 4, 0], *EASE_OUT),
                    kf(24, [CX, CY - 4, 0], [CX, CY + 4, 0], *EASE_IO),
                    kf(90, [CX, CY + 4, 0], [CX, CY - 4, 0], *EASE_IO),
                    kf(150, [CX, CY - 4, 0], [CX, CY + 4, 0], *EASE_IO),
                    kf(180, [CX, CY + 4, 0]),
                ],
            },
            "a": {"a": 0, "k": [0, 0, 0]},
            "s": {
                "a": 1,
                "k": [
                    kf(0, [18, 18, 100], [114, 114, 100], *EASE_OUT),
                    kf(18, [114, 114, 100], [96, 96, 100], *EASE_IO),
                    kf(28, [96, 96, 100], [102, 102, 100], *EASE_IO),
                    kf(38, [102, 102, 100], [100, 100, 100], *EASE_IO),
                    kf(180, [100, 100, 100]),
                ],
            },
        },
        "ao": 0,
        "shapes": [
            {
                "ty": "gr",
                "nm": "Badge",
                "it": [
                    {"ty": "sh", "ks": {"a": 0, "k": diamond_path(96, 96)}},
                    {"ty": "fl", "c": {"a": 0, "k": hex_rgb("#2e1065")}, "o": {"a": 0, "k": 92}},
                    {"ty": "st", "c": {"a": 0, "k": hex_rgb("#fbbf24")}, "o": {"a": 0, "k": 100}, "w": {"a": 0, "k": 5}, "lc": 2, "lj": 2},
                    {"ty": "tr", "p": {"a": 0, "k": [0, 0]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
                ],
            },
            {
                "ty": "gr",
                "nm": "CrownBody",
                "it": [
                    {"ty": "sh", "ks": {"a": 0, "k": crown_path()}},
                    {"ty": "fl", "c": {"a": 0, "k": hex_rgb("#fbbf24")}, "o": {"a": 0, "k": 100}},
                    {"ty": "st", "c": {"a": 0, "k": hex_rgb("#fef08a")}, "o": {"a": 0, "k": 90}, "w": {"a": 0, "k": 2.5}, "lc": 2, "lj": 2},
                    {"ty": "tr", "p": {"a": 0, "k": [0, -4]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
                ],
            },
            {
                "ty": "gr",
                "nm": "CrownBase",
                "it": [
                    {"ty": "sh", "ks": {"a": 0, "k": crown_base_path()}},
                    {"ty": "fl", "c": {"a": 0, "k": hex_rgb("#f59e0b")}, "o": {"a": 0, "k": 100}},
                    {"ty": "tr", "p": {"a": 0, "k": [0, -4]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
                ],
            },
        ],
        "ip": 0,
        "op": FRAMES,
        "st": 0,
        "bm": 0,
    }
    layers.append(crown_layer)
    ind += 1

    # 2. Orbiting 4-point star glints
    glint_spots = [
        (-105, -75, 18, 0),
        (110, -68, 22, 18),
        (-118, 52, 15, 34),
        (108, 62, 19, 10),
        (0, -126, 20, 26),
        (0, 122, 16, 42),
    ]
    for gx, gy, size, phase in glint_spots:
        p0 = phase
        p1 = phase + 25
        p2 = phase + 50
        layers.append({
            "ddd": 0,
            "ind": ind,
            "ty": 4,
            "nm": f"Glint_{ind}",
            "sr": 1,
            "ks": {
                "o": {
                    "a": 1,
                    "k": [
                        kf(0, 15, 100, *EASE_IO),
                        kf(p0 + 10, 100, 20, *EASE_IO),
                        kf(p1 + 20, 20, 100, *EASE_IO),
                        kf(p2 + 30, 100, 25, *EASE_IO),
                        kf(180, 15),
                    ],
                },
                "r": {"a": 1, "k": [kf(0, 0, 90, *LINEAR), kf(180, 90)]},
                "p": {"a": 0, "k": [CX + gx, CY + gy, 0]},
                "a": {"a": 0, "k": [0, 0, 0]},
                "s": {
                    "a": 1,
                    "k": [
                        kf(0, [55, 55, 100], [115, 115, 100], *EASE_IO),
                        kf(p0 + 20, [115, 115, 100], [50, 50, 100], *EASE_IO),
                        kf(p1 + 40, [50, 50, 100], [110, 110, 100], *EASE_IO),
                        kf(180, [55, 55, 100]),
                    ],
                },
            },
            "ao": 0,
            "shapes": [{
                "ty": "gr",
                "nm": "Star4",
                "it": [
                    {"ty": "sh", "ks": {"a": 0, "k": star4_path(size, size * 0.28)}},
                    {"ty": "fl", "c": {"a": 0, "k": hex_rgb("#fef08a")}, "o": {"a": 0, "k": 100}},
                    {"ty": "tr", "p": {"a": 0, "k": [0, 0]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
                ],
            }],
            "ip": 0,
            "op": FRAMES,
            "st": 0,
            "bm": 0,
        })
        ind += 1

    # 3. Bursting confetti & sparkles
    palette = ["#fbbf24", "#a855f7", "#ec4899", "#38bdf8", "#fde047"]
    for k in range(18):
        ang = (k / 18.0) * math.pi * 2.0 + (k % 3) * 0.12
        dist = 135 + (k % 4) * 24
        tx = CX + math.cos(ang) * dist
        ty = CY + math.sin(ang) * dist
        col = hex_rgb(palette[k % len(palette)])
        delay = (k % 5) * 2
        layers.append({
            "ddd": 0,
            "ind": ind,
            "ty": 4,
            "nm": f"Burst_{k}",
            "sr": 1,
            "ks": {
                "o": {
                    "a": 1,
                    "k": [
                        kf(delay, 0, 100, *EASE_OUT),
                        kf(delay + 10, 100, 90, *EASE_OUT),
                        kf(delay + 48, 90, 0, *EASE_OUT),
                        kf(delay + 68, 0),
                    ],
                },
                "r": {"a": 1, "k": [kf(delay, 0, 180 if k % 2 == 0 else -180, *EASE_OUT), kf(delay + 65, 180 if k % 2 == 0 else -180)]},
                "p": {"a": 1, "k": [kf(delay, [CX, CY, 0], [tx, ty, 0], *EASE_OUT), kf(delay + 56, [tx, ty, 0])]},
                "a": {"a": 0, "k": [0, 0, 0]},
                "s": {"a": 1, "k": [kf(delay, [20, 20, 100], [105, 105, 100], *EASE_OUT), kf(delay + 28, [105, 105, 100], [40, 40, 100], *EASE_OUT), kf(delay + 65, [40, 40, 100])]},
            },
            "ao": 0,
            "shapes": [{
                "ty": "gr",
                "nm": "Particle",
                "it": [
                    {"ty": "sh", "ks": {"a": 0, "k": star4_path(8, 3) if k % 2 == 0 else diamond_path(6, 9)}},
                    {"ty": "fl", "c": {"a": 0, "k": col}, "o": {"a": 0, "k": 100}},
                    {"ty": "tr", "p": {"a": 0, "k": [0, 0]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
                ],
            }],
            "ip": 0,
            "op": FRAMES,
            "st": 0,
            "bm": 0,
        })
        ind += 1

    # 4. Rotating golden-violet starburst rays behind the crown
    ray_shapes = []
    for r_idx in range(12):
        ray_shapes.append({
            "ty": "gr",
            "nm": f"Ray_{r_idx}",
            "it": [
                {"ty": "sh", "ks": {"a": 0, "k": ray_path(185, 18)}},
                {"ty": "fl", "c": {"a": 0, "k": hex_rgb("#fbbf24" if r_idx % 2 == 0 else "#a855f7")}, "o": {"a": 0, "k": 22 if r_idx % 2 == 0 else 16}},
                {"ty": "tr", "p": {"a": 0, "k": [0, 0]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": r_idx * 30}, "o": {"a": 0, "k": 100}},
            ],
        })
    layers.append({
        "ddd": 0,
        "ind": ind,
        "ty": 4,
        "nm": "StarburstRays",
        "sr": 1,
        "ks": {
            "o": {"a": 1, "k": [kf(0, 0, 100, *EASE_OUT), kf(20, 100)]},
            "r": {"a": 1, "k": [kf(0, 0, 90, *LINEAR), kf(180, 90)]},
            "p": {"a": 0, "k": [CX, CY, 0]},
            "a": {"a": 0, "k": [0, 0, 0]},
            "s": {"a": 1, "k": [kf(0, [30, 30, 100], [100, 100, 100], *EASE_OUT), kf(24, [100, 100, 100])]},
        },
        "ao": 0,
        "shapes": ray_shapes,
        "ip": 0,
        "op": FRAMES,
        "st": 0,
        "bm": 0,
    })

    return {
        "v": "5.9.0",
        "fr": FPS,
        "ip": 0,
        "op": FRAMES,
        "w": W,
        "h": H,
        "nm": "wyx_premium_gift",
        "ddd": 0,
        "assets": [],
        "layers": layers,
    }


if __name__ == "__main__":
    out_path = os.path.join(os.path.dirname(__file__), "../../sux-chat-app/public/lottie/premium-gift.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(build_lottie(), f, separators=(",", ":"))
    print("Generated", os.path.abspath(out_path))
