"""Rasterize favicon.svg: uv run --no-project --with cairosvg --with pillow generate-icons.py.

The mark fills its 32-unit canvas for favicons and "any" install icons.
Home-screen icons (Android maskable, iOS touch) shrink it to HOME_SCALE, keeping every
suite mark inside Android's safe circle (radius 40% of the icon width).
"""

from io import BytesIO
from pathlib import Path
import xml.etree.ElementTree as ET

import cairosvg
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / "public"
SOURCE = (ROOT / "favicon.svg").read_bytes()
HOME_SCALE = 0.703


def raster(size, *, home=False):
    tree = ET.fromstring(SOURCE)
    if home:
        side = 32 / HOME_SCALE
        origin = 16 - side / 2
        tree.set("viewBox", f"{origin:.2f} {origin:.2f} {side:.2f} {side:.2f}")
    png = cairosvg.svg2png(bytestring=ET.tostring(tree), output_width=size * 4, output_height=size * 4)
    # Averaging each 4x4 block keeps pixel-aligned edges sharp at small sizes.
    return Image.open(BytesIO(png)).convert("RGBA").resize((size, size), Image.Resampling.BOX)


if __name__ == "__main__":
    (ROOT / "icons").mkdir(exist_ok=True)
    for size in (192, 512):
        raster(size).save(ROOT / "icons" / f"icon-{size}.png")
        raster(size, home=True).save(ROOT / "icons" / f"maskable-{size}.png")
    raster(180, home=True).save(ROOT / "apple-touch-icon.png")
    # Render each favicon size separately instead of shrinking the largest frame.
    frames = [raster(size) for size in (16, 32, 48, 64)]
    frames[-1].save(ROOT / "favicon.ico", sizes=[frame.size for frame in frames], append_images=frames[:-1])
