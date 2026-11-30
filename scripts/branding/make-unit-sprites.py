"""
Lenno War unit sprites (own artwork, CC BY-SA like the rest of resources/).

Sprites are tiny grayscale masks: the game recolours the three greys per
player (180, 130, 70). This script draws them from the text art below and

  * writes resources/sprites/<name>.png (used by the HUD sprite loader),
  * appends/replaces their 13x13 cells in resources/atlases/unit-atlas.png
    after the 12 upstream cells, in the order of LENNO_UNITS (that order
    must match UNIT_ORDER in src/client/render/gl/passes/UnitPass.ts).

Run from the repo root:  python scripts/branding/make-unit-sprites.py
"""

from PIL import Image

GREYS = {"O": 180, "T": 130, "D": 70}
CELL = 13
UPSTREAM_CELLS = 12

# O = outline/tracks, D = hull, T = turret and barrel. 11x11, top = front.
TANK = """
.....T.....
.....T.....
OOO..T..OOO
OOODDTDDOOO
OODDTTTDDOO
OODTTTTTDOO
OODDTTTDDOO
OODDDDDDDOO
OODDDDDDDOO
OOODDDDDOOO
OOO.....OOO
"""

# Infantry: a small squad (three soldiers), 7x7.
INFANTRY = """
.O...O.
OTO.OTO
.D...D.
...O...
..OTO..
...D...
..D.D..
"""

# Artillery: gun on a wheeled carriage, long barrel pointing up, 11x11.
ARTILLERY = """
.....T.....
.....T.....
.....T.....
.....T.....
....TTT....
...DTTTD...
..DDDDDDD..
.OODDDDDOO.
.OO.....OO.
.OO.....OO.
...........
"""

# Destroyer: slim fast hull with two gun turrets, bow up, 7x11.
DESTROYER = """
...O...
..OTO..
..ODO..
.OTDTO.
.ODDDO.
.ODDDO.
.ODDDO.
.OTDTO.
.ODDDO.
..ODO..
..OOO..
"""

# Submarine: rounded hull with a conning tower, 5x11.
SUBMARINE = """
..O..
.ODO.
.ODO.
ODDDO
ODTDO
ODTDO
ODDDO
ODDDO
.ODO.
.ODO.
..O..
"""

LENNO_UNITS = [
    ("tank", TANK),
    ("infantry", INFANTRY),
    ("artillery", ARTILLERY),
    ("destroyer", DESTROYER),
    ("submarine", SUBMARINE),
]


def draw(art: str) -> Image.Image:
    rows = [r for r in art.strip("\n").split("\n")]
    h, w = len(rows), len(rows[0])
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        assert len(row) == w, f"row {y} has {len(row)} chars, want {w}"
        for x, ch in enumerate(row):
            if ch in GREYS:
                g = GREYS[ch]
                img.putpixel((x, y), (g, g, g, 255))
    return img


def main() -> None:
    atlas_path = "resources/atlases/unit-atlas.png"
    atlas = Image.open(atlas_path).convert("RGBA")
    upstream = atlas.crop((0, 0, UPSTREAM_CELLS * CELL, CELL))
    out = Image.new(
        "RGBA", ((UPSTREAM_CELLS + len(LENNO_UNITS)) * CELL, CELL), (0, 0, 0, 0)
    )
    out.paste(upstream, (0, 0))
    for i, (name, art) in enumerate(LENNO_UNITS):
        sprite = draw(art)
        sprite.save(f"resources/sprites/{name}.png")
        col = UPSTREAM_CELLS + i
        ox = col * CELL + (CELL - sprite.width) // 2
        oy = (CELL - sprite.height) // 2
        out.paste(sprite, (ox, oy))
        print(f"{name}: sprite {sprite.size}, atlas column {col}")
    out.save(atlas_path)
    print(f"atlas {out.size}")


if __name__ == "__main__":
    main()
