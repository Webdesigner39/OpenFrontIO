"""Generates the Lenno War soundtrack and its own sound effects.

Everything is synthesized here from sine waves and noise, no samples, so the
files belong to this project (proprietary/sounds is "All Rights Reserved" and
is not shipped). Files with the same name in resources/ win over proprietary/.

    pip install numpy imageio-ffmpeg
    python scripts/branding/make-audio.py            # everything
    python scripts/branding/make-audio.py war victory  # only these

Every track quotes the same theme (THEME below), calm or as a war march.
"""

import math
import os
import subprocess
import sys
import tempfile
import wave
from functools import lru_cache

import numpy as np

SR = 44100
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
OUT = os.path.join(ROOT, "resources", "sounds")
rng = np.random.default_rng(1)


# ------------------------------------------------------------------ building


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def env(n, attack, release, curve=1.0):
    """Attack, hold, release. Times in seconds; the release ends at n."""
    e = np.ones(n, np.float32)
    a = min(n, max(1, int(attack * SR)))
    r = min(n, max(1, int(release * SR)))
    e[:a] = np.linspace(0, 1, a) ** curve
    e[-r:] *= np.linspace(1, 0, r) ** 1.5
    return e


def decay(n, seconds):
    """Falls by 60 dB in `seconds`."""
    return np.exp(-6.9 * np.arange(n, dtype=np.float32) / (seconds * SR))


def noise(seconds, low, high, seed=0):
    """Noise between two frequencies, with soft edges."""
    n = int(seconds * SR)
    spec = np.fft.rfft(np.random.default_rng(seed).standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    shape = 1 / (1 + (f / high) ** 6) * (f / low) ** 4 / (1 + (f / low) ** 4)
    x = np.fft.irfft(spec * shape, n)
    return (x / (np.abs(x).max() + 1e-9)).astype(np.float32)


def sweep(seconds, start, end, bend):
    """A sine that falls (or rises) from start to end Hz."""
    t = np.arange(int(seconds * SR)) / SR
    f = end + (start - end) * np.exp(-t / bend)
    return np.sin(2 * np.pi * np.cumsum(f) / SR).astype(np.float32)


@lru_cache(maxsize=None)
def voice(midi, seconds, cutoff, detune, seed, vibrato=0.0):
    """A saw-like tone: harmonics that fade out above `cutoff` Hz."""
    n = int(seconds * SR)
    t = np.arange(n, dtype=np.float32) / SR
    r = np.random.default_rng(seed + int(midi) * 7)
    f = hz(midi) * 2 ** (detune / 1200)
    phase = 2 * np.pi * f * t
    if vibrato:
        phase = phase + vibrato * f / 5.2 * np.sin(2 * np.pi * 5.2 * t)
    x = np.zeros(n, np.float32)
    for k in range(1, 25):
        if k * f > 9000:
            break
        gain = 1 / k / (1 + (k * f / cutoff) ** 3)
        if gain < 0.002:
            break
        x += gain * np.sin(k * phase + r.uniform(0, 6.28), dtype=np.float32)
    return x


def pad(midi, seconds, cutoff=900):
    """Wide string pad: three detuned voices per side."""
    n = int(seconds * SR)
    e = env(n, min(1.6, seconds * 0.35), min(2.2, seconds * 0.45))
    sides = [
        sum(voice(midi, seconds, cutoff, d, s + i, 0.003) for i, d in enumerate(ds))
        for s, ds in ((10, (-9, 0, 7)), (20, (-6, 2, 10)))
    ]
    return np.stack(sides) * e * 0.33


def brass(midi, seconds, cutoff=1700):
    """Horns: the tone gets brighter as it swells."""
    n = int(seconds * SR)
    swell = env(n, min(0.16, seconds * 0.3), min(0.35, seconds * 0.5))
    dark = voice(midi, seconds, cutoff * 0.35, -3, 31, 0.002)
    bright = voice(midi, seconds, cutoff, 4, 32, 0.002)
    return (dark * swell + bright * swell**2.5 * 0.7) * 0.6


def staccato(midi, seconds=0.3, cutoff=1500):
    """Short bowed low strings, the engine of the war tracks."""
    n = int(seconds * SR)
    e = env(n, 0.012, seconds * 0.7) * decay(n, seconds * 2.2)
    bow = noise(seconds, 1200, 4500, midi) * decay(n, 0.09) * 0.16
    tone = voice(midi, seconds, cutoff, -5, 41) + voice(midi, seconds, cutoff, 6, 42)
    return (tone * 0.5 + bow) * e


def bell(midi, seconds=3.5):
    """Soft piano-like pluck."""
    n = int(seconds * SR)
    t = np.arange(n, dtype=np.float32) / SR
    x = np.zeros(n, np.float32)
    for k, g in ((1, 1), (2, 0.42), (3, 0.16), (4.01, 0.1), (6.03, 0.04)):
        x += g * np.sin(2 * np.pi * hz(midi) * k * t) * decay(n, seconds / k**0.7)
    x *= env(n, 0.006, 0.4)
    return x * 0.6


def bass(midi, seconds):
    n = int(seconds * SR)
    x = voice(midi, seconds, 220, 0, 51) + 0.5 * voice(midi, seconds, 160, 5, 52)
    return x * env(n, min(0.4, seconds * 0.2), min(0.8, seconds * 0.4)) * 0.6


@lru_cache(maxsize=None)
def drum(kind):
    if kind == "taiko":
        x = sweep(1.3, 150, 52, 0.045) * decay(int(1.3 * SR), 1.1)
        x[: SR // 5] += 0.35 * noise(0.2, 150, 1800, 1) * decay(SR // 5, 0.12)
        return x
    if kind == "low":
        x = sweep(2.2, 95, 34, 0.08) * decay(int(2.2 * SR), 2.0)
        x[: SR // 4] += 0.2 * noise(0.25, 80, 700, 2) * decay(SR // 4, 0.2)
        return x
    if kind == "snare":
        n = int(0.28 * SR)
        body = sweep(0.28, 260, 185, 0.02) * decay(n, 0.12) * 0.5
        return body + noise(0.28, 900, 7500, 3)[:n] * decay(n, 0.22) * 0.7
    if kind == "ghost":
        n = int(0.12 * SR)
        return noise(0.12, 1200, 6500, 4)[:n] * decay(n, 0.09) * 0.5
    if kind == "tick":
        n = int(0.07 * SR)
        return noise(0.07, 5000, 11000, 5)[:n] * decay(n, 0.05) * 0.5
    if kind == "crash":
        n = int(3.2 * SR)
        x = noise(3.2, 2500, 10000, 6)[:n] * decay(n, 2.6) * 0.6
        return x * env(n, 0.004, 1.0)
    raise ValueError(kind)


class Song:
    """A stereo mix with a reverb send."""

    def __init__(self, seconds):
        self.n = int(seconds * SR)
        self.dry = np.zeros((2, self.n + 6 * SR), np.float32)
        self.wet = np.zeros_like(self.dry)

    def add(self, sound, at, gain=1.0, pan=0.0, send=0.3):
        """pan -1 (left) to 1 (right); send = share that goes to the hall."""
        start = int(at * SR)
        if start < 0 or start >= self.n:
            return
        if sound.ndim == 1:
            angle = (pan + 1) * math.pi / 4
            sound = np.stack([sound * math.cos(angle), sound * math.sin(angle)]) * 1.41
        end = min(self.dry.shape[1], start + sound.shape[1])
        part = sound[:, : end - start] * gain
        self.dry[:, start:end] += part
        self.wet[:, start:end] += part * send

    def render(self, hall=2.8, tail=True):
        ir_n = int(hall * SR)
        size = self.dry.shape[1] + ir_n
        out = self.dry.copy()
        for side in range(2):
            ir = noise(hall, 180, 5200, 90 + side) * decay(ir_n, hall)
            ir[: int(0.018 * SR)] = 0
            ir /= math.sqrt(float((ir**2).sum()))
            wet = np.fft.irfft(
                np.fft.rfft(self.wet[side], size) * np.fft.rfft(ir, size), size
            )
            out[side] += wet[: out.shape[1]].astype(np.float32)
        return out if tail else out[:, : self.n]


def ffmpeg():
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def loudness(path):
    log = subprocess.run(
        [ffmpeg(), "-hide_banner", "-i", path, "-af", "ebur128", "-f", "null", "-"],
        capture_output=True,
        text=True,
        errors="replace",
    ).stderr
    return float(log.rsplit("I:", 1)[1].split("LUFS")[0])


def save(name, x, target, bitrate, fade_out=0.0):
    """Brings the mix to `target` LUFS, tames peaks and writes the mp3."""
    if x.ndim == 1:
        x = np.stack([x, x])
    loud = np.abs(x).max(axis=0) > 0.0004 * np.abs(x).max()
    x = x[:, : len(loud) - int(np.argmax(loud[::-1]))]
    x = x / np.abs(x).max()
    if fade_out:
        k = int(fade_out * SR)
        x[:, -k:] *= np.linspace(1, 0, k) ** 1.5
    path = os.path.join(OUT, name + ".mp3")
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "a.wav")

        def write(y):
            pcm = (np.clip(y, -1, 1).T * 32767).astype("<i2")
            with wave.open(wav, "wb") as f:
                f.setnchannels(2)
                f.setsampwidth(2)
                f.setframerate(SR)
                f.writeframes(pcm.tobytes())

        def limit(y):
            # Straight up to 0.6, then a soft knee that never passes 0.86.
            a = np.abs(y)
            knee = 0.6 + 0.26 * np.tanh((a - 0.6) / 0.26)
            return np.where(a > 0.6, np.sign(y) * knee, y)

        y = x * 0.5
        for _ in range(3):
            write(limit(y))
            y = y * 10 ** ((target - loudness(wav)) / 20)
        write(limit(y))
        subprocess.run(
            [ffmpeg(), "-y", "-loglevel", "error", "-i", wav]
            + ["-map_metadata", "-1", "-codec:a", "libmp3lame", "-b:a", bitrate, path],
            check=True,
        )
        print(
            f"{name}: {x.shape[1] / SR:.1f}s, {loudness(path):.1f} LUFS, "
            f"{os.path.getsize(path) // 1024} KB"
        )


# --------------------------------------------------------------------- music

# The theme of the game in D minor: (MIDI note, beats). 32 beats, 8 bars.
THEME = [
    (62, 3), (69, 1), (67, 2), (65, 2), (64, 3), (65, 1), (62, 4),
    (65, 3), (72, 1), (70, 2), (69, 2), (67, 3), (65, 1), (69, 4),
]  # fmt: skip
# Chords under it, one per bar: root, then the notes of the pad.
DM, BB, F, C, GM, A = (
    (38, (57, 62, 65)),
    (34, (58, 62, 65)),
    (41, (57, 60, 65)),
    (36, (55, 60, 64)),
    (43, (58, 62, 67)),
    (33, (57, 61, 64)),
)
THEME_CHORDS = [DM, GM, C, DM, F, BB, GM, A]


def play_theme(song, at, beat, sound, gain, shift=0, pan=0.0, send=0.5, hold=1.0):
    for note, beats in THEME:
        song.add(sound(note + shift, beats * beat * hold), at, gain, pan, send)
        at += beats * beat


def pizzicato(midi, seconds):
    """Plucked strings, short and dry."""
    n = int(0.5 * SR)
    return voice(midi - 12, 0.5, 1400, 0, 61) * env(n, 0.004, 0.2) * decay(n, 0.45)


def calm(bpm, bars, chords, arp, parts, seed, shift=0, pluck=bell):
    """A quiet track. `parts` maps an instrument to the bars it plays in."""
    beat = 60 / bpm
    bar = 4 * beat
    song = Song(bars * bar)
    r = np.random.default_rng(seed)
    for b in range(bars):
        root, notes = chords[b % len(chords)]
        at = b * bar
        if b in parts.get("pad", range(bars)):
            for i, note in enumerate(notes):
                song.add(pad(note + shift, bar * 1.35), at, 0.16, 0, 0.6)
        if b in parts["bass"]:
            song.add(bass(root + shift, bar * 1.05), at, 0.2, 0, 0.1)
        if b in parts["arp"]:
            scale = [n + 12 + shift for n in notes] + [notes[0] + 24 + shift]
            for step, i in enumerate(arp):
                if i is None:
                    continue
                late = r.uniform(0, 0.012)
                gain = 0.15 * r.uniform(0.75, 1.1)
                when = at + step * bar / len(arp) + late
                song.add(pluck(scale[i], 2.6), when, gain, 0.5 * math.sin(step), 0.7)
        if b in parts.get("pulse", ()):
            for step in range(8):
                gain = 0.13 if step % 4 == 0 else 0.075
                song.add(staccato(root + 12 + shift, 0.26, 900), at + step * beat / 2,
                         gain, -0.25, 0.4)  # fmt: skip
        if b in parts.get("drum", ()):
            song.add(drum("low"), at, 0.4, 0, 0.4)
            song.add(drum("taiko"), at + 2.5 * beat, 0.13, 0.3, 0.5)
            song.add(drum("taiko"), at + 3 * beat, 0.18, -0.3, 0.5)
        if b in parts.get("tick", ()):
            for step in range(8):
                song.add(drum("tick"), at + step * beat / 2,
                         0.05 if step % 2 else 0.09, 0.4, 0.3)  # fmt: skip
    for b in parts["theme"]:
        play_theme(song, b * bar, beat, brass, 0.2, shift, -0.15, 0.7)
    for b in parts.get("solo", ()):
        play_theme(song, b * bar, beat, lambda n, s: bell(n, max(s, 2.2)), 0.3,
                   12 + shift, 0.1, 0.8)  # fmt: skip
    return song.render(3.4)


def span(*pairs):
    return {b for start, end in pairs for b in range(start, end)}


def gameplay_1():
    # "Lagekarte": pulse and distant horns.
    return calm(
        84, 56, [DM, DM, C, BB, F, C, GM, A], [0, 1, 2, 3, 2, 1, None, 1],
        {
            "bass": span((4, 54)), "arp": span((0, 24), (32, 56)),
            "pulse": span((8, 24), (32, 48)), "tick": span((16, 24), (40, 48)),
            "drum": span((40, 48)), "theme": (24, 40), "solo": (),
        }, 2,
    )  # fmt: skip


def gameplay_2():
    # "Ruhe vor dem Sturm": no drums at all, piano over strings, lower key.
    return calm(
        68, 48, [DM, F, GM, BB, DM, C, BB, A], [3, None, None, 1, 2, None, 0, None],
        {
            "bass": span((8, 46)), "arp": span((0, 48)),
            "theme": (24,), "solo": (8, 32),
        }, 3, -3,
    )  # fmt: skip


def gameplay_3():
    # "Nachschub": the busiest calm one, built on the string pulse.
    return calm(
        92, 64, [DM, BB, C, DM, F, C, BB, A], [0, 2, 1, 3, 0, 2, 1, 3],
        {
            "bass": span((0, 62)), "arp": span((8, 32), (40, 60)),
            "pulse": span((0, 32), (40, 64)), "tick": span((8, 32), (40, 56)),
            "drum": span((16, 32), (48, 56)), "theme": (16, 48), "solo": (),
        }, 4, 2, pizzicato,
    )  # fmt: skip


def war(bpm, bars, chords, riff, parts, shift=0):
    """A battle track: string riff in eighths or sixteenths, drums, horns."""
    beat = 60 / bpm
    bar = 4 * beat
    song = Song(bars * bar)
    song.add(drum("low"), 0, 0.7, 0, 0.5)
    song.add(drum("crash"), 0, 0.2, 0.2, 0.5)
    for b in range(bars):
        root, notes = chords[b % len(chords)]
        at = b * bar
        step_len = bar / len(riff)
        if b in parts["riff"]:
            for step, hit in enumerate(riff):
                if hit is None:
                    continue
                offset, accent = hit
                note = root + 12 + offset + shift
                gain = 0.32 if accent else 0.17
                song.add(staccato(note, 0.24), at + step * step_len, gain, -0.3, 0.25)
                if b in parts.get("high", ()):
                    song.add(staccato(note + 12, 0.2, 2200), at + step * step_len,
                             gain * 0.45, 0.4, 0.3)  # fmt: skip
        if b in parts["drums"]:
            for s, kind, gain, pan in (
                (0, "low", 0.55, 0), (0, "taiko", 0.4, -0.2), (1.5, "taiko", 0.24, 0.3),
                (2, "taiko", 0.36, -0.2), (3, "taiko", 0.24, 0.3),
                (3.5, "taiko", 0.3, 0.1),
            ):  # fmt: skip
                song.add(drum(kind), at + s * beat, gain, pan, 0.3)
        if b in parts["snare"]:
            for s in range(16):
                hit = s in (4, 12)
                if hit or s in (7, 10, 14, 15):
                    song.add(drum("snare" if hit else "ghost"), at + s * beat / 4,
                             0.24 if hit else 0.15, 0.15, 0.25)  # fmt: skip
        if b in parts["pad"]:
            for note in notes:
                song.add(pad(note + shift, bar * 1.2, 1300), at, 0.12, 0, 0.5)
        if b in parts["bass"]:
            song.add(bass(root + shift, bar), at, 0.26, 0, 0.05)
        if b in parts["stabs"]:
            for s in (0, 1.5):
                for note in notes:
                    song.add(brass(note - 12 + shift, 0.5, 2200), at + s * beat, 0.15,
                             0.25, 0.4)  # fmt: skip
        if b % 8 == 0 and b in parts["drums"]:
            song.add(drum("crash"), at, 0.16, 0.3, 0.4)
    for b in parts["theme"]:
        # The theme in long notes would drag at this tempo; horns in octaves.
        play_theme(song, b * bar, beat, lambda n, s: brass(n, s, 2600), 0.3, shift,
                   0.1, 0.45)  # fmt: skip
        play_theme(song, b * bar, beat, lambda n, s: brass(n, s, 1500), 0.24,
                   shift - 12, -0.2, 0.4)  # fmt: skip
    return song.render(2.0)


def war_1():
    # Only root, fifth and octave, which fit major and minor chords alike.
    riff = [(0, 1), (0, 0), (0, 0), (7, 1), (0, 0), (0, 0), (12, 1), (7, 0)]
    return war(
        126, 72, THEME_CHORDS, riff,
        {
            "riff": span((0, 40), (44, 70)), "high": span((16, 40), (52, 70)),
            "drums": span((4, 40), (48, 72)), "snare": span((8, 40), (52, 70)),
            "pad": span((8, 72)), "bass": span((4, 72)),
            "stabs": span((8, 16), (32, 40)), "theme": (16, 24, 56),
        },
    )  # fmt: skip


def menu_theme():
    # A slow, heroic march: horns and drums, none of the piano of the calm ones.
    riff = [(0, 1), None, (0, 0), (0, 0), (7, 1), None, (0, 0), None]
    return war(
        88, 48, THEME_CHORDS, riff,
        {
            "riff": span((4, 46)), "high": span((24, 40)),
            "drums": span((8, 24), (28, 48)), "snare": span((16, 24), (32, 46)),
            "pad": span((0, 48)), "bass": span((0, 48)),
            "stabs": span((24, 28)), "theme": (0, 8, 16, 32),
        }, -2,
    )  # fmt: skip


def war_2():
    # Faster, in a 3-3-2 gallop, a tone higher.
    riff = [(0, 1), (0, 0), (0, 0), (0, 1), (0, 0), (0, 0), (7, 1), (0, 0),
            (0, 1), (0, 0), (0, 0), (0, 1), (0, 0), (0, 0), (12, 1), (7, 0)]  # fmt: skip
    return war(
        108, 60, [DM, BB, C, DM, F, BB, GM, A], riff,
        {
            "riff": span((0, 32), (36, 58)), "high": span((24, 32), (44, 58)),
            "drums": span((4, 32), (40, 60)), "snare": span((12, 32), (44, 58)),
            "pad": span((4, 60)), "bass": span((0, 60)),
            "stabs": span((4, 12), (24, 28), (40, 44)), "theme": (12, 44),
        }, 2,
    )  # fmt: skip


# ------------------------------------------------------------------- effects


def fx(seconds, layers, hall=1.2):
    """layers: (sound, at, gain, pan, send)"""
    song = Song(seconds)
    for layer in layers:
        song.add(*layer)
    return song.render(hall)


def rumble(seconds, low, high, fall, seed=0):
    n = int(seconds * SR)
    return noise(seconds, low, high, seed)[:n] * decay(n, fall) * env(n, 0.004, 0.2)


def engine(seconds, freq, end, buzz, seed=0, attack=0.25):
    """Motor: a buzzy tone sliding from freq to end, plus wind."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    f = freq + (end - freq) * (t / seconds) ** 1.5
    phase = 2 * np.pi * np.cumsum(f) / SR
    x = sum(np.sin(k * phase) / k**buzz for k in range(1, 14)).astype(np.float32)
    x = x / np.abs(x).max()
    x *= 0.8 + 0.2 * np.sin(2 * np.pi * 23 * t)
    x += 0.5 * noise(seconds, 300, 2500, seed)[:n]
    return x * env(n, attack, seconds * 0.55)


def fanfare(notes, beat, cutoff=2400):
    out = []
    at = 0.0
    for chord, beats in notes:
        for i, note in enumerate(chord):
            pan = (i - 1) * 0.3
            out.append((brass(note, beats * beat, cutoff), at, 0.3, pan, 0.5))
        at += beats * beat
    return out


def metal(freqs, seconds, seed=0):
    """A struck piece of metal."""
    n = int(seconds * SR)
    t = np.arange(n, dtype=np.float32) / SR
    x = sum(np.sin(2 * np.pi * f * t) * decay(n, seconds / (1 + i * 0.4)) / (1 + i)
            for i, f in enumerate(freqs))  # fmt: skip
    k = int(0.03 * SR)
    x[:k] += noise(0.03, 1500, 8000, seed)[:k] * decay(k, 0.03)
    return x.astype(np.float32) * 0.5


def boots():
    n = int(0.16 * SR)
    step = noise(0.16, 120, 1600, 11)[:n] * decay(n, 0.13)
    return [(step, i * 0.17, 0.5 - i * 0.05, (-0.3, 0.3)[i % 2], 0.2) for i in range(5)]


def sonar():
    n = int(1.6 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1180 * t) * decay(n, 1.1)).astype(np.float32) * env(
        n, 0.01, 0.4
    )


MIN = (62, 65, 69)
MAJ = (62, 66, 69)

# name: (sound, LUFS)
EFFECTS = {
    "victory": (lambda: fx(5, fanfare([((57, 62), .75), ((57, 62), .25),
        (MAJ, 1), ((64, 67, 73), 1), ((66, 69, 74), 4)], 0.42) + [
        (drum("low"), 0.42, .5, 0, .4), (drum("taiko"), 0.84, .4, 0, .4),
        (drum("low"), 1.26, .6, 0, .4), (drum("crash"), 1.26, .35, 0, .5)], 2.4), -17),
    "defeat": (lambda: fx(5, fanfare([(MIN, 1.5), ((60, 63, 67), 1.5),
        ((58, 62, 65), 1.5), ((57, 61, 64), 1), ((50, 57, 62), 3)], 0.45, 1000) + [
        (drum("low"), 0, .5, 0, .5), (drum("low"), 2.47, .6, 0, .5)], 2.8), -18),
    "game-start": (lambda: fx(3, [(drum("taiko"), i * .16, .25 + i * .08, 0, .4)
        for i in range(4)] + [(brass(n, 1.5, 2600), .64, .3, 0, .5)
        for n in (50, 57, 62, 69)] + [(drum("low"), .64, .6, 0, .4),
        (drum("crash"), .64, .25, 0, .4)], 2.0), -18),
    "game-start-alert": (lambda: fx(2.4, [(bell(n, 1.8), i * .16, .5, 0, .5)
        for i, n in enumerate((69, 74, 81, 74, 81))]), -18),
    "conquered": (lambda: fx(2.4, fanfare([((57, 62), .5), ((62, 65), .5),
        ((57, 62, 69), 2.5)], 0.3) + [(drum("taiko"), 0, .5, 0, .3),
        (drum("low"), .3, .5, 0, .3), (drum("crash"), .3, .2, 0, .4)], 1.6), -16),
    # The world: only heard when it happens on screen.
    "shell-shot": (lambda: fx(1, [(sweep(.5, 190, 48, .035) * decay(SR // 2, .4), 0, .8,
        0, .3), (rumble(.45, 200, 3200, .3, 21), 0, .5, 0, .4)]), -21),
    "bomb-hit": (lambda: fx(2.6, [(sweep(2, 120, 28, .12) * decay(2 * SR, 1.6), .03, 1,
        0, .3), (rumble(2.2, 60, 1400, 1.7, 22), .03, .9, 0, .4),
        (rumble(.3, 900, 7000, .22, 23), 0, .6, 0, .3)], 2.0), -15),
    "unit-lost": (lambda: fx(1.5, [(rumble(1, 90, 2200, .7, 24), 0, .8, 0, .3),
        (metal((310, 497, 811, 1270), 1.0, 25), .06, .35, .2, .4)]), -19),
    # Your own orders.
    "build-tank": (lambda: fx(1.6, [(engine(1.4, 38, 62, .7, 26), 0, .7, 0, .2),
        (metal((220, 370, 590), .4, 27), .1, .5, -.2, .3),
        (metal((180, 330, 540), .4, 28), .32, .4, .2, .3)]), -20),
    "build-infantry": (lambda: fx(1.2, boots()), -21),
    "build-artillery": (lambda: fx(1.5, [(metal((260, 420, 980), .5, 29), 0, .6, -.2, .3),
        (metal((190, 340, 700), .6, 30), .28, .7, .2, .3),
        (drum("taiko"), .3, .4, 0, .3)]), -20),
    "build-submarine": (lambda: fx(2.4, [(sonar(), .1, .5, 0, .9),
        (rumble(1.4, 60, 500, 1.6, 31), 0, .5, 0, .3)], 2.6), -21),
    "build-airfield": (lambda: fx(2, [(metal((330, 560, 910), .5, 32), 0, .5, -.2, .3),
        (engine(1.8, 90, 210, .9, 33), .15, .5, .2, .4)]), -20),
    "build-university": (lambda: fx(2.2, [(bell(n, 1.8), i * .12, .4, 0, .6)
        for i, n in enumerate((62, 69, 74, 78))]), -21),
    "plane-launch": (lambda: fx(2.2, [(rumble(2, 250, 5200, 9, 34) * env(2 * SR, .7, 1.2),
        0, .8, 0, .3), (engine(2, 140, 420, 1.3, 35, .5), 0, .35, .2, .3)]), -20),
    "drone-launch": (lambda: fx(1.7, [(engine(1.5, 170, 300, .8, 36, .15), 0, .6, -.15, .2),
        (engine(1.5, 176, 309, .8, 37, .15), 0, .5, .15, .2)]), -23),
    # News.
    "research-done": (lambda: fx(1.8, [(bell(n, 1.4), i * .09, .5, 0, .5)
        for i, n in enumerate((74, 78, 81, 86))]), -19),
    "under-attack": (lambda: fx(1.6, [(brass(n, .26, 3000), t, .4, 0, .4)
        for t in (0, .34) for n in (57, 58, 69)] + [(drum("taiko"), 0, .6, 0, .3),
        (drum("taiko"), .34, .6, 0, .3)], 1.4), -17),
    "point-won": (lambda: fx(2, fanfare([((62, 66), .5), ((66, 69, 74), 2)], 0.3) + [
        (drum("low"), .15, .45, 0, .3)], 1.6), -18),
    "point-lost": (lambda: fx(2, fanfare([((62, 65), .5), ((57, 60, 63), 2)], 0.3, 1000) + [
        (drum("low"), .15, .5, 0, .4)], 1.8), -18),
}  # fmt: skip

MUSIC = {
    "menu-theme": menu_theme,
    "gameplay": gameplay_1,
    "gameplay-2": gameplay_2,
    "gameplay-3": gameplay_3,
    "war": war_1,
    "war-2": war_2,
}


def main():
    wanted = sys.argv[1:] or [*MUSIC, *EFFECTS]
    for name in wanted:
        if name in MUSIC:
            save(f"music/{name}", MUSIC[name](), -17, "128k", 3)
        else:
            make, target = EFFECTS[name]
            save(f"effects/{name}", make(), target, "96k", 0.05)


if __name__ == "__main__":
    main()
