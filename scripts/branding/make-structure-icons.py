"""
Lenno War structure icons (own artwork, CC BY-SA like the rest of resources/).

Appends/replaces the cells after the 6 upstream ones in
resources/atlases/icon-atlas.png. The order must match STRUCTURE_ORDER in
src/client/render/gl/passes/StructurePass.ts.

Run from the repo root:  python scripts/branding/make-structure-icons.py
"""

from PIL import Image, ImageDraw

CELL = 64
UPSTREAM_CELLS = 6
SCALE = 8  # drawn large, then shrunk for smooth edges
PATH = "resources/atlases/icon-atlas.png"


def university() -> Image.Image:
    """A temple front: roof, four columns, steps (UniversityIconWhite.svg)."""
    img = Image.new("L", (32 * 2 * SCALE,) * 2, 0)
    d = ImageDraw.Draw(img)
    k = 2 * SCALE

    # The icon sits in the middle of the shape, so it is drawn at 70 %.
    def p(x: float, y: float) -> tuple[float, float]:
        return ((16 + (x - 16) * 0.7) * k, (16 + (y - 16) * 0.7) * k)

    d.polygon([p(16, 3), p(2, 10), p(2, 13), p(30, 13), p(30, 10)], fill=255)
    for x in (5, 11, 17, 23):
        d.rectangle([p(x, 15), p(x + 4, 24)], fill=255)
    d.rectangle([p(2, 26), p(30, 29)], fill=255)
    return img.resize((CELL, CELL), Image.LANCZOS)


def airfield() -> Image.Image:
    """A plane seen from above, nose up (AirfieldIconWhite.svg)."""
    img = Image.new("L", (32 * 2 * SCALE,) * 2, 0)
    d = ImageDraw.Draw(img)
    k = 2 * SCALE

    def p(x: float, y: float) -> tuple[float, float]:
        return ((16 + (x - 16) * 0.8) * k, (16 + (y - 16) * 0.8) * k)

    d.polygon(
        [
            p(*xy)
            for xy in (
                (16, 2), (18, 5), (18, 12), (30, 19), (30, 22), (18, 19),
                (18, 25), (22, 28), (22, 30), (16, 28.5), (10, 30), (10, 28),
                (14, 25), (14, 19), (2, 22), (2, 19), (14, 12), (14, 5),
            )
        ],
        fill=255,
    )
    return img.resize((CELL, CELL), Image.LANCZOS)


ICONS = [university, airfield]

atlas = Image.open(PATH).convert("RGBA")
out = Image.new("RGBA", (CELL * (UPSTREAM_CELLS + len(ICONS)), CELL))
out.paste(atlas.crop((0, 0, CELL * UPSTREAM_CELLS, CELL)), (0, 0))
for i, draw in enumerate(ICONS):
    cell = Image.new("RGBA", (CELL, CELL), (255, 255, 255, 0))
    cell.putalpha(draw())
    out.paste(cell, (CELL * (UPSTREAM_CELLS + i), 0))
out.save(PATH)
print(f"{PATH}: {out.size}")
