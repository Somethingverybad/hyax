"""Синтез звука «Клубничной феи» на тап: нежный феечный звон колокольчиков и взмах крылышек.

- Лёгкий воздушный взмах крылышек в самом начале (мягкий отфильтрованный шум с тремоло).
- Тёплое хрустально-челестовое арпеджио (F5–A5–C6–E6–F6–A6) с мягкой атакой и
  гармониками музыкальной шкатулки.
- Рассыпающиеся в конце невесомые «клубничные искорки» (тихие высокие звоночки).

    /opt/homebrew/bin/python3 design/pets/strawberry/make_sound.py
"""
import math
import os
import random
import struct
import subprocess
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 44100
DUR = 0.78


def biquad_bp(samples, fc, q):
    w0 = 2.0 * math.pi * fc / SR
    alpha = math.sin(w0) / (2.0 * q)
    b0, b1, b2 = alpha, 0.0, -alpha
    a0, a1, a2 = 1.0 + alpha, -2.0 * math.cos(w0), 1.0 - alpha
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    out = [0.0] * len(samples)
    x1 = x2 = y1 = y2 = 0.0
    for i, x0 in enumerate(samples):
        y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        out[i] = y0
        x2, x1, y2, y1 = x1, x0, y1, y0
    return out


def add_chime(buf, t0, freq, amp, decay=0.22):
    """Мягкая нота челесты / волшебного колокольчика с тёплым обертоном."""
    i0 = int(t0 * SR)
    length = min(len(buf) - i0, int((decay * 4.5 + 0.02) * SR))
    if length <= 0:
        return
    atk = max(1, int(0.0045 * SR))
    partials = [(1.0, 1.0, 1.0), (2.0, 0.34, 1.5), (3.005, 0.14, 2.2), (4.02, 0.05, 3.0)]
    for k in range(length):
        t = k / SR
        env = (k / atk) if k < atk else math.exp(-(t - atk / SR) / decay)
        s = 0.0
        for ratio, gain, dmul in partials:
            pe = math.exp(-t * (dmul - 1.0) / decay) if dmul > 1.0 else 1.0
            s += gain * pe * math.sin(2.0 * math.pi * freq * ratio * t)
        buf[i0 + k] += amp * env * s


def synth():
    n = int(SR * DUR)
    buf = [0.0] * n
    rng = random.Random(2026)

    # 1. Мягкий порхающий взмах крылышек (0.00..0.19 с)
    raw_noise = [rng.uniform(-1.0, 1.0) for _ in range(n)]
    flutter = biquad_bp(raw_noise, 1350.0, 1.6)
    for i in range(int(0.22 * SR)):
        t = i / SR
        env = math.sin(math.pi * t / 0.22) ** 1.6
        mod = 0.55 + 0.45 * math.sin(2.0 * math.pi * 24.0 * t)
        buf[i] += 0.14 * env * mod * flutter[i]

    # 2. Волшебное мажорное арпеджио челесты (Fmaj9 — тёплое, сказочное, не писклявое)
    notes = [
        (0.020, 698.46, 0.22, 0.18),   # F5
        (0.068, 880.00, 0.24, 0.19),   # A5
        (0.116, 1046.50, 0.25, 0.20),  # C6
        (0.164, 1318.51, 0.23, 0.22),  # E6
        (0.215, 1396.91, 0.26, 0.26),  # F6
        (0.275, 1760.00, 0.20, 0.28),  # A6
    ]
    for t0, f, a, dec in notes:
        add_chime(buf, t0, f, a, dec)

    # 3. Нежные рассыпающиеся искорки в хвосте
    sparkles = [
        (0.355, 2093.00, 0.11, 0.14),  # C7
        (0.410, 2637.02, 0.08, 0.12),  # E7
        (0.468, 2349.32, 0.07, 0.13),  # D7
        (0.525, 2793.83, 0.06, 0.14),  # F7
    ]
    for t0, f, a, dec in sparkles:
        add_chime(buf, t0, f, a, dec)

    # Плавный fade-out в конце
    fade = int(0.05 * SR)
    for k in range(fade):
        buf[n - 1 - k] *= k / fade

    peak = max(abs(x) for x in buf) or 1.0
    scale = 0.84 / peak
    pcm = [max(-32767, min(32767, int(x * scale * 32767))) for x in buf]

    wav_path = os.path.join(HERE, "_tap.wav")
    mp3_path = os.path.join(HERE, "tap.mp3")
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(struct.pack(f"<{len(pcm)}h", *pcm))
    subprocess.run(
        ["/opt/homebrew/bin/ffmpeg", "-y", "-loglevel", "error", "-i", wav_path, "-b:a", "96k", "-ac", "1", mp3_path],
        check=True,
    )
    os.remove(wav_path)
    print(f"→ {mp3_path} ({os.path.getsize(mp3_path)} B)")


if __name__ == "__main__":
    synth()
