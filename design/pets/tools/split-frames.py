"""Раскадровка референса: GIF/APNG/WebP → кадры PNG и лист-превью (8 в ряд).

    python3 design/pets/tools/split-frames.py <референс.gif> <папка для кадров>

Печатает размер, число кадров, длительности и есть ли прозрачность. Лист
(sheet.png) кладёт рядом с папкой кадров — его отдают модели со зрением на
разбор стиля и анимации (design/pets/PIPELINE.md, шаг 1). Нужен Pillow.
"""
import sys, os
from PIL import Image, ImageSequence
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src)
print("size", im.size, "frames", getattr(im, "n_frames", 1), "loop", im.info.get("loop"))
durs = []
frames = []
for i, f in enumerate(ImageSequence.Iterator(im)):
    fr = f.convert("RGBA")
    fr.save(os.path.join(out, f"f{i:03d}.png"))
    durs.append(f.info.get("duration", 0)); frames.append(fr)
print("durations ms:", durs[:20], "... total", sum(durs))
# лист-превью: 8 в ряд, масштаб до 160px
n = len(frames); cols = 8; th = 160
w, h = frames[0].size; k = th / h; tw = int(w * k)
rows = (n + cols - 1) // cols
sheet = Image.new("RGBA", (cols * tw, rows * th), (40, 40, 48, 255))
for i, fr in enumerate(frames):
    t = fr.resize((tw, th), Image.NEAREST)
    sheet.alpha_composite(t, ((i % cols) * tw, (i // cols) * th))
sheet.save(os.path.join(os.path.dirname(out), "sheet.png"))
# прозрачность?
a = frames[0].getchannel("A"); print("alpha min/max", a.getextrema())
