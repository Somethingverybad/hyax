"""Синтез звука кровососа на тап: «кран хлюпает и рычит, когда воды нет».

Импульсная модель сухого крана с воздушными пробками:
- Вместо ровного тона — серия хаотических гидроударов/хлопков клапана (12..34 Гц)
  с паузами воздуха, глухим металлическим стуком трубы и хриплым срывом потока.
- Мокрое хлюпанье и бульканье остатков воды в изливе (каскады пузырьков + брызги).
- Короткий вакуумный «всхлип» обратного подсоса воздуха в конце.

    /opt/homebrew/bin/python3 design/pets/bloodsucker/make_sound.py
"""
import math
import os
import random
import struct
import subprocess
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 44100
DUR = 0.96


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


def biquad_lp(samples, fc, q=0.707):
    w0 = 2.0 * math.pi * fc / SR
    cs = math.cos(w0)
    alpha = math.sin(w0) / (2.0 * q)
    b1 = 1.0 - cs
    b0 = b2 = b1 * 0.5
    a0, a1, a2 = 1.0 + alpha, -2.0 * cs, 1.0 - alpha
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    out = [0.0] * len(samples)
    x1 = x2 = y1 = y2 = 0.0
    for i, x0 in enumerate(samples):
        y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        out[i] = y0
        x2, x1, y2, y1 = x1, x0, y1, y0
    return out


def spout_cavity(samples):
    """Короткие негармонические отражения внутри металлического носика крана (без нотного звона)."""
    taps = [(37, 0.34), (83, 0.24), (149, -0.18), (241, 0.12)]
    out = [0.0] * len(samples)
    for i, x in enumerate(samples):
        acc = x
        for d, g in taps:
            if i >= d:
                acc += g * out[i - d]
        out[i] = acc * 0.76
    return out


def add_bubble(buf, t0, dur, f0, f1, amp):
    n = len(buf)
    i0 = max(0, int(t0 * SR))
    i1 = min(n, int((t0 + dur) * SR))
    if i1 <= i0:
        return
    ph = 0.0
    for i in range(i0, i1):
        u = (i - i0) / (i1 - i0)
        f = f0 + (f1 - f0) * (u ** 1.75)
        ph += f / SR
        att = min(1.0, u / 0.14)
        env = att * math.exp(-3.1 * u)
        buf[i] += amp * env * (math.sin(2.0 * math.pi * ph) + 0.22 * math.sin(4.0 * math.pi * ph))


def add_valve_chug(thud_buf, air_gate, wet_gate, t0, strength, pitch, rng):
    """Один рычащий хлопок сухого клапана + плевок воздуха с каплями."""
    n = len(thud_buf)
    dur = rng.uniform(0.022, 0.044)
    i0 = max(0, int(t0 * SR))
    i1 = min(n, int((t0 + dur) * SR))
    ph1 = 0.0
    ph2 = rng.uniform(0, 1)
    for i in range(i0, i1):
        u = (i - i0) / max(1, i1 - i0)
        # Глухой удар прокладки в седле крана (быстрый спад частоты 150 -> 58 Гц)
        f1 = pitch * (1.45 - 0.72 * (u ** 0.55))
        f2 = f1 * 2.37  # негармонический металлический обертон корпуса крана
        ph1 += f1 / SR
        ph2 += f2 / SR
        env = math.sin(math.pi * min(1.0, u / 0.09)) * math.exp(-4.2 * u)
        thud_buf[i] += strength * env * (0.78 * math.sin(2.0 * math.pi * ph1) + 0.34 * math.sin(2.0 * math.pi * ph2))
        # Срыв струи воздуха сразу за хлопком клапана
        ag = strength * (math.sin(math.pi * u) ** 0.55)
        if ag > air_gate[i]:
            air_gate[i] = ag
        if u > 0.12:
            wg = strength * math.exp(-2.8 * (u - 0.12))
            if wg > wet_gate[i]:
                wet_gate[i] = wg


def synthesize():
    rng = random.Random(9071)
    n = int(SR * DUR)
    thud = [0.0] * n
    air_gate = [0.0] * n
    wet_gate = [0.0] * n
    bubbles = [0.0] * n

    # Три рваные очереди «рычания и плевков» сухого крана:
    # 1) резкий первый плевок-хлюп (0.02..0.16)
    # 2) хриплая рычащая очередь пустой трубы (0.21..0.58) — 11 неровных ударов прокладки
    # 3) затухающее хлюпанье и обратный подсос воздуха в стояк (0.63..0.91)
    chugs = [
        # (time, strength, base_pitch_hz)
        (0.020, 0.95, 118),
        (0.056, 0.78, 102),
        (0.105, 0.62, 92),
        # рычащая серия (кран трясётся без воды: «грр-хрр-брр»)
        (0.210, 1.05, 112),
        (0.241, 0.92, 104),
        (0.269, 0.98, 98),
        (0.301, 0.86, 94),
        (0.330, 1.02, 101),
        (0.364, 0.88, 90),
        (0.395, 0.94, 86),
        (0.431, 0.80, 82),
        (0.468, 0.88, 85),
        (0.508, 0.74, 78),
        (0.552, 0.62, 73),
        # финальный всхлип-плевок
        (0.640, 0.85, 95),
        (0.686, 0.70, 82),
        (0.742, 0.52, 70),
    ]
    for ct, cstr, cpitch in chugs:
        add_valve_chug(thud, air_gate, wet_gate, ct, cstr, cpitch, rng)
        # На каждый второй-третий хлопок вылетают хлюпающие капли/пузырьки
        nb = rng.choice([1, 2, 2, 3])
        for b in range(nb):
            bt = ct + rng.uniform(0.006, 0.036)
            bdur = rng.uniform(0.016, 0.038)
            bf0 = rng.uniform(210, 470)
            bf1 = bf0 * rng.uniform(1.9, 3.0)
            add_bubble(bubbles, bt, bdur, bf0, bf1, cstr * rng.uniform(0.34, 0.68))

    # Финальный вакуумный «хлюп-вдох» обратно в пустую трубу (0.76..0.92 с)
    suck_bubbles = [
        (0.755, 0.045, 520, 210, 0.68),
        (0.788, 0.050, 430, 165, 0.74),
        (0.828, 0.055, 350, 135, 0.60),
        (0.868, 0.045, 290, 118, 0.44),
    ]
    for bt, bdur, bf0, bf1, bamp in suck_bubbles:
        add_bubble(bubbles, bt, bdur, bf0, bf1, bamp)

    # Шумовые компоненты: шипение воздуха в аэраторе + мокрые брызги + глухой подсос
    white = [rng.uniform(-1.0, 1.0) for _ in range(n)]
    throat_air = biquad_bp(white, 560.0, 1.6)
    wet_slosh = biquad_bp(white, 1380.0, 2.1)
    aerator_spit = biquad_bp(white, 3100.0, 1.8)
    suck_air = biquad_bp(white, 390.0, 2.6)

    # Мелкая турбулентная зернистость струи
    grain = [rng.uniform(-1.0, 1.0) for _ in range(n)]
    grain = biquad_lp(grain, 65.0)

    airflow = [0.0] * n
    for i in range(n):
        t = i / SR
        turb = max(0.25, min(1.6, 0.85 + 1.8 * grain[i]))
        ag = air_gate[i] * turb
        wg = wet_gate[i] * turb
        v = ag * (0.68 * throat_air[i] + 0.34 * aerator_spit[i]) + wg * 0.78 * wet_slosh[i]
        # Плавный вакуумный подсос в конце (0.75..0.93 с)
        if 0.745 <= t <= 0.935:
            u = (t - 0.745) / 0.190
            s_env = (math.sin(math.pi * u) ** 0.75) * 0.82
            v += s_env * turb * (0.85 * suck_air[i] + 0.35 * throat_air[i])
        airflow[i] = v

    # Пропускаем через короткую полость металлического излива + низкий рык стояка
    groan = [0.0] * n
    gph = 0.0
    for i in range(n):
        t = i / SR
        if 0.19 <= t <= 0.61:
            u = (t - 0.19) / 0.42
            ge = math.sin(math.pi * u) ** 0.7
            # Хриплый горловой рык пустой трубы (78 -> 54 Гц с модуляцией клапана ~29 Гц)
            gf = (78.0 - 24.0 * u) * (1.0 + 0.16 * grain[i] + 0.11 * math.sin(2.0 * math.pi * 29.0 * t))
            gph = (gph + gf / SR) % 1.0
            raw = math.tanh(2.4 * ((2.0 * gph - 1.0) + 0.6 * math.sin(2.0 * math.pi * gph)))
            groan[i] = ge * raw * (0.55 + 0.45 * math.sin(2.0 * math.pi * 31.0 * t))
    groan_body = biquad_bp(groan, 245.0, 1.15)

    cavity_mix = spout_cavity([0.72 * thud[i] + 0.84 * airflow[i] + 0.80 * bubbles[i] + 0.62 * groan_body[i] for i in range(n)])
    sub_body = biquad_lp([thud[i] + 0.55 * groan[i] for i in range(n)], 210.0)

    mix = [0.0] * n
    peak = 1e-6
    for i in range(n):
        t = i / SR
        fade = min(1.0, t / 0.005) * min(1.0, (DUR - t) / 0.035)
        v = (0.88 * cavity_mix[i] + 0.52 * sub_body[i]) * fade
        v = math.tanh(1.35 * v)
        mix[i] = v
        if abs(v) > peak:
            peak = abs(v)

    wav_path = os.path.join(HERE, "tap.wav")
    mp3_path = os.path.join(HERE, "tap.mp3")
    scale = 0.90 / peak
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(b"".join(struct.pack("<h", max(-32767, min(32767, int(v * scale * 32767)))) for v in mix))

    subprocess.run([
        "/opt/homebrew/bin/ffmpeg", "-y", "-loglevel", "error",
        "-i", wav_path, "-ac", "1", "-ar", "44100", "-b:a", "96k", mp3_path,
    ], check=True)
    os.remove(wav_path)
    print(f"→ {mp3_path} ({os.path.getsize(mp3_path)} bytes)")


if __name__ == "__main__":
    synthesize()
