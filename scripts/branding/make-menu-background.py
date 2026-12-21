"""
Lenno War menu background, drawn from the game's own world map (CC BY-SA, like
the rest of resources/). Same look as the in-game war-room map: shaded relief,
depth lines, glowing fronts and strike arcs. Deterministic.

Run from the repo root:  python scripts/branding/make-menu-background.py
"""

import json

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

W, H = 2500, 1382
MAP = "resources/maps/world"
rng = np.random.default_rng(7)


def blur(a, sigma):
    """Gaussian blur for float arrays (Pillow only blurs 8-bit images)."""
    fy, fx = np.fft.fftfreq(a.shape[0])[:, None], np.fft.rfftfreq(a.shape[1])
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (fy**2 + fx**2))
    return np.fft.irfft2(np.fft.rfft2(a) * k, a.shape)


meta = json.load(open(f"{MAP}/manifest.json", encoding="utf8"))["map"]
raw = np.fromfile(f"{MAP}/map.bin", dtype=np.uint8).reshape(meta["height"], meta["width"])
# Drop the polar strips so the continents fill the frame.
raw = raw[: int(raw.shape[0] * 0.88)]
ch = int(raw.shape[1] * H / W)
raw = raw[: min(ch, raw.shape[0])]
raw = np.asarray(Image.fromarray(raw).resize((W, H), Image.NEAREST))

land = (raw & 0x80) != 0
mag = (raw & 0x1F).astype(np.float32)
# Impassable tiles frame the round world: draw them as open sea.
wall = land & (mag == 31)
land, mag = land & ~wall, np.where(wall, 24, mag)
height = np.where(land, 2 + mag, 0)
height = blur(height, 1.6)
gy, gx = np.gradient(height)
shade = np.clip(1 - (gx + gy) * 0.55, 0.45, 1.7)

img = np.zeros((H, W, 3), np.float32)
depth = np.clip(mag, 0, 24) / 24
sea = np.array([15, 40, 50]) * (1.25 - 0.8 * np.sqrt(depth))[..., None]
sea += ((mag % 6 == 0) & (mag > 1))[..., None] * np.array([5, 14, 16]) * (1 - depth)[..., None]
soil = np.where(mag[..., None] < 10, [52, 62, 47], np.where(mag[..., None] < 20, [72, 66, 50], [112, 112, 108]))
img = np.where(land[..., None], soil * shade[..., None], sea)

# Fronts: borders of a jittered Voronoi, kept on land.
seeds = rng.uniform([0, 0], [H, W], (150, 2))
yy, xx = np.mgrid[0:H:2, 0:W:2].astype(np.float32)
jitter = blur(rng.normal(0, 1, yy.shape), 9) * 260
owner = np.zeros(yy.shape, np.int32)
best = np.full(yy.shape, 1e12, np.float32)
for i, (sy, sx) in enumerate(seeds):
    d = (yy + jitter - sy) ** 2 + (xx - jitter - sx) ** 2
    m = d < best
    best[m], owner[m] = d[m], i
edge = np.zeros(owner.shape, bool)
edge[:, 1:] |= owner[:, 1:] != owner[:, :-1]
edge[1:] |= owner[1:] != owner[:-1]
hot = rng.random(len(seeds)) < 0.4
lines = Image.fromarray((edge * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR)
fire = Image.fromarray((edge & hot[owner]).astype(np.uint8) * 255).resize((W, H), Image.BILINEAR)
on_land = Image.fromarray(land.astype(np.uint8) * 255)
lines, fire = ImageChops.multiply(lines, on_land), ImageChops.multiply(fire, on_land)


def add(mask, color, radius, gain):
    global img
    m = np.asarray(mask.filter(ImageFilter.GaussianBlur(radius)) if radius else mask, np.float32) / 255
    img = img + (m * gain)[..., None] * np.array(color, np.float32)


add(lines, (150, 165, 150), 0, 0.45)
add(fire, (255, 90, 40), 9, 1.6)
add(fire, (255, 150, 90), 0, 1.0)

# Strike arcs with an impact glow.
arcs, hits = Image.new("L", (W, H)), Image.new("L", (W, H))
da, dh = ImageDraw.Draw(arcs), ImageDraw.Draw(hits)
ly, lx = np.nonzero(land)
for _ in range(9):
    a, b = rng.integers(0, len(ly), 2)
    p, q = np.array([lx[a], ly[a]], float), np.array([lx[b], ly[b]], float)
    lift = min(260, np.hypot(*(q - p)) * 0.32)
    t = np.linspace(0, 1, 90)[:, None]
    pts = p + (q - p) * t
    pts[:, 1] -= np.sin(t[:, 0] * np.pi) * lift
    for k in range(89):
        if k % 3 != 2:
            da.line([tuple(pts[k]), tuple(pts[k + 1])], fill=60 + int(k * 1.7), width=2)
    dh.ellipse([q[0] - 9, q[1] - 9, q[0] + 9, q[1] + 9], fill=255)
add(arcs, (255, 170, 120), 0, 0.9)
add(hits, (255, 100, 40), 16, 2.6)
add(hits, (255, 220, 170), 3, 0.9)

# Chart grid and a vignette that keeps the middle calm behind the menu.
grid = np.zeros((H, W), np.float32)
grid[::125] = 1
grid[:, ::125] = 1
img += grid[..., None] * np.array([9, 15, 16])
vy, vx = np.mgrid[-1 : 1 : H * 1j, -1 : 1 : W * 1j]
img *= (1.02 - 0.42 * np.clip(vx**2 * 0.8 + vy**2, 0, 1.4))[..., None]
img *= (1 - 0.35 * np.exp(-((vx / 0.42) ** 2 + (vy / 0.8) ** 2)))[..., None]

Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save("resources/images/background.webp", quality=82, method=6)
print("wrote resources/images/background.webp")
