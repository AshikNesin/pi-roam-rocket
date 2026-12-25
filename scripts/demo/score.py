"""Three original scores for the demo film: python3 score.py calm|lofi|pulse out.wav
59 s, two-second bars like the film's cuts; the last chord lands with the logo at 54 s."""
import sys
import numpy as np

SR, LENGTH, END = 48000, 59, 54
kind, out = sys.argv[1:3]
rng = np.random.default_rng(7)
N = SR * LENGTH
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
time = lambda d: np.arange(int(d * SR)) / SR


def place(bus, sig, at, gain=1.0, pan=0.0):
    i = int(at * SR)
    if i >= N: return
    sig = sig[: N - i]
    a = (pan + 1) * np.pi / 4
    bus[i : i + len(sig), 0] += sig * np.cos(a) * gain
    bus[i : i + len(sig), 1] += sig * np.sin(a) * gain


def band(x, lo=0, hi=0):
    f = np.fft.rfftfreq(len(x), 1 / SR)
    m = np.ones_like(f)
    if lo: m /= 1 + (lo / np.maximum(f, 1)) ** 4
    if hi: m /= 1 + (f / hi) ** 4
    return np.fft.irfft(np.fft.rfft(x, axis=0) * (m[:, None] if x.ndim == 2 else m), n=len(x), axis=0)


def room(x, seconds, hi):
    """Reverb: the sound through decaying noise, another on each side."""
    t = time(seconds * 1.6)
    size = 2 ** int(np.ceil(np.log2(N + len(t))))
    wet = np.zeros_like(x)
    for side in (0, 1):
        ir = band(rng.standard_normal(len(t)), 180, hi) * np.exp(-t * 6.9 / seconds) * np.minimum(1, t / 0.012)
        ir /= np.sqrt((ir**2).sum())
        wet[:, side] = np.fft.irfft(np.fft.rfft(x[:, side], size) * np.fft.rfft(ir, size), size)[:N]
    return wet


def fades(s, up, down):
    n = len(s)
    a, b = max(1, int(up * SR)), max(1, int(down * SR))
    s[:a] *= np.linspace(0, 1, a)
    s[max(0, n - b):] *= np.linspace(1, 0, min(b, n))
    return s


def felt(m, d, vel=0.7):
    """A soft piano: slightly stretched partials, the high ones gone first, and a hint of the hammer."""
    t, f = time(d), hz(m)
    s = np.zeros_like(t)
    for k in range(1, 9):
        fk = f * k * np.sqrt(1 + 0.0004 * k * k)
        if fk > 9000: break
        s += np.sin(2 * np.pi * fk * t + k) * np.exp(-t * (0.8 + 0.5 * k) * (f / 262) ** 0.4) * vel ** (k * 0.7) / k**1.25
    s += band(rng.standard_normal(len(t)), 200, 900) * np.exp(-t * 70) * 0.05
    return fades(s, 0.004, 0.25)


def keys(m, d, vel=0.7):
    """An electric piano: a sine bent by another, with a slow tremble."""
    t, f = time(d), hz(m)
    bend = np.sin(2 * np.pi * f * t) * 1.5 * vel * np.exp(-t * 2.5) + np.sin(2 * np.pi * f * 14 * t) * 0.1 * np.exp(-t * 16)
    return fades(np.sin(2 * np.pi * f * t + bend) * np.exp(-t * 1.1) * (1 + 0.1 * np.sin(2 * np.pi * 4.4 * t)), 0.003, 0.12)


def pad(m, d, bright=5):
    t = time(d)
    s = sum(np.sin(2 * np.pi * hz(m + c) * k * t + rng.uniform(0, 6.28)) / k**1.8 for c in (-0.06, 0, 0.05) for k in range(1, bright + 1))
    return fades(s / 3, min(0.9, d / 3), min(1.0, d / 3))


def synth(m, d, bright):
    t, f = time(d), hz(m)
    s = sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (6 + k * 5 / bright)) / k for k in range(1, 12) if f * k < 10000)
    return fades(s, 0.002, 0.03)


def bass(m, d):
    t, f = time(d), hz(m)
    return fades(np.tanh(1.3 * (np.sin(2 * np.pi * f * t) + 0.2 * np.sin(4 * np.pi * f * t))) * np.exp(-t * 0.7), 0.012, 0.06)


def kick(soft=1.0):
    t = time(0.4)
    return fades(np.sin(2 * np.pi * np.cumsum(48 + 80 * np.exp(-t * 34)) / SR) * np.exp(-t * 9 * soft), 0.002, 0.05)


def noise(d, lo, hi, decay):
    t = time(d)
    return fades(band(rng.standard_normal(len(t)), lo, hi) * np.exp(-t * decay), 0.001, 0.02)


dry, wet = np.zeros((N, 2)), np.zeros((N, 2))
BARS = END // 2


def both(sig, at, gain, pan=0.0, send=0.4):
    place(dry, sig, at, gain, pan)
    place(wet, sig, at, gain * send, pan)


if kind == "calm":
    # Piano and warm pads, no drums. D major, a slow falling line that fills in as the story does.
    chords = [(38, [57, 62, 66]), (35, [57, 62, 66]), (43, [59, 62, 66]), (45, [57, 61, 64])]
    tune = [[78, 74], [76, 74], [74, 71], [73, 69], [78, 81], [78, 74], [79, 78], [76, 73]]
    for bar in range(BARS):
        t0, (low, notes) = bar * 2, chords[bar // 2 % 4]
        full = 5 <= bar < 21
        if bar % 2 == 0:
            both(felt(low, 4.2, 0.6), t0, 0.5, -0.1, 0.35)
            if bar >= 2:
                for n in notes: both(pad(n, 4.6, 4), t0, 0.05, (n - 62) / 14, 0.9)
        for step in range(4 if bar >= 2 else 2):
            n = (notes + [notes[1] + 12])[step] if bar >= 2 else notes[step]
            both(felt(n, 2.4, 0.5), t0 + step * (0.5 if bar >= 2 else 1.0) + rng.uniform(0, 0.012), 0.24, (n - 62) / 20)
        if full or bar % 2:
            for i, n in enumerate(tune[bar % 8]): both(felt(n, 2.8, 0.62), t0 + i * 1.0, 0.3, 0.15, 0.6)
    last, space, voice = [38, 50, 57, 62, 66, 69, 74], (3.2, 5200, 0.5), felt
elif kind == "lofi":
    # Electric piano, brushed drums at half time with a late swing, and a little tape. F major sevenths.
    chords = [(41, [57, 60, 64, 67]), (40, [55, 59, 62, 67]), (38, [57, 60, 65, 69]), (36, [58, 62, 64, 67])]
    lick = {1: [(0.75, 76), (1.17, 74)], 3: [(0.5, 72), (1.17, 69), (1.5, 72)], 5: [(0.75, 79), (1.17, 76)], 7: [(0.5, 74), (1.0, 72), (1.5, 67)]}
    for bar in range(BARS):
        t0, (low, notes) = bar * 2, chords[bar % 4]
        for at, gain in ((0, 0.17), (1.17, 0.1)):
            for i, n in enumerate(notes): both(keys(n, 1.7 if at == 0 else 0.7, 0.6), t0 + at + i * 0.012, gain, (n - 62) / 16)
        if bar >= 2:
            both(bass(low, 0.95), t0, 0.42, 0, 0.04)
            both(bass(low + (7 if bar % 2 else 0), 0.4), t0 + 1.17, 0.32, 0, 0.04)
            if not 23 <= bar < 25:
                for at in (0, 1.17): both(kick(), t0 + at, 0.5, 0, 0.03)
                both(noise(0.22, 900, 5200, 22), t0 + 1.0 - 0.5, 0.2, 0.05, 0.25)
                both(noise(0.22, 900, 5200, 22), t0 + 1.5, 0.2, 0.05, 0.25)
            for e in range(8):
                both(noise(0.06, 6500, 11000, 70), t0 + e * 0.25 + (0.045 if e % 2 else 0), 0.07 if e % 2 else 0.11, 0.3, 0.1)
        if bar >= 5:
            for at, n in lick.get(bar % 8, []): both(keys(n, 1.2, 0.8), t0 + at, 0.17, 0.25, 0.7)
    tape = band(rng.standard_normal((N, 2)), 400, 5000) * 0.0035
    for _ in range(320): place(tape, noise(0.004, 1500, 7000, 900), rng.uniform(0, LENGTH - 1), rng.uniform(0.01, 0.05), rng.uniform(-0.8, 0.8))
    dry += tape
    last, space, voice = [29, 41, 57, 60, 64, 67, 72], (1.5, 4200, 0.35), keys
else:
    # A clean synth figure over a soft four-to-the-floor. A minor to F, opening up through the film.
    chords = [(33, [57, 60, 64, 71]), (29, [57, 60, 65, 72]), (36, [55, 60, 64, 71]), (31, [55, 59, 62, 69])]
    order = [0, 2, 3, 1, 2, 3, 2, 1]
    for bar in range(BARS):
        t0, (low, notes) = bar * 2, chords[bar // 2 % 4]
        rise = min(1, bar / 14)
        hush = 23 <= bar < 25
        for s in range(16):
            n = notes[order[s % 8]] + (12 if s % 16 in (6, 11, 14) else 0)
            g = 0.2 if s % 4 == 0 else 0.13
            both(synth(n, 0.5, 0.7 + 1.6 * rise), t0 + s * 0.125, g, 0.5 * np.sin(s * 0.9), 0.5)
        if bar % 2 == 0:
            for n in notes[:3]: both(pad(n, 4.4, 6), t0, 0.045 + 0.02 * rise, (n - 60) / 10, 0.7)
        if bar >= 2:
            for b in range(8 if bar >= 5 else 4):
                step = 0.25 if bar >= 5 else 0.5
                if bar < 5 or b % 2: both(bass(low + 12, step * 0.9), t0 + b * step, 0.32, 0, 0.02)
            if not hush:
                for b in range(4): both(kick(1.2), t0 + b * 0.5, 0.55, 0, 0.02)
        if bar >= 5 and not hush:
            for b in range(4): both(noise(0.08, 7000, 12000, 50), t0 + b * 0.5 + 0.25, 0.12, -0.2, 0.15)
            for b in (1, 3): both(noise(0.18, 1200, 6500, 26), t0 + b * 0.5, 0.15, 0.1, 0.35)
    last, space, voice = [33, 45, 57, 60, 64, 71, 76], (2.2, 7000, 0.42), lambda m, d, v=0: pad(m, d, 6) * 0.35 * np.exp(-time(d) * 0.6) + np.pad(synth(m, 1.0, 2), (0, int(d * SR) - SR))

for i, n in enumerate(last): both(voice(n, 5.0, 0.6), END + i * 0.03, 0.26, (i - 3) / 8, 0.8)
if kind != "calm": both(kick(), END, 0.5, 0, 0.1)
mix = dry + room(wet, space[0], space[1]) * space[2]
if kind == "lofi": mix = band(mix, 35, 7500)
mix = band(mix, 28)
fade = int(1.8 * SR)
mix[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.5
mix *= 0.8 / np.abs(mix).max()
import wave
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype("<i2").tobytes())
