"""Build every Valere icon asset from the marble Spartan-helmet tile.

Source: design/src/valere-tile-original.png (the tile on a white background).
Run from the repo root:  python3 design/tile_icon.py
"""

from __future__ import annotations

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "design", "src", "valere-tile-original.png")
OUT = os.path.join(ROOT, "assets", "images")

# Measured on the source image (1376x768).
TILE = (427, 124, 952, 646)  # outer edge of the bronze frame
MARBLE = (482, 175, 882, 575)  # square inside the marble face, clear of frame and bevel
HELMET_CENTER = (682, 330)  # helmet + laurel, without the VALERE lettering


def up(im: Image.Image, size: int) -> Image.Image:
    im = im.resize((size, size), Image.LANCZOS)
    return im.filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))


def marble_canvas(src: Image.Image) -> tuple[Image.Image, tuple[int, int]]:
    """The marble face padded outward with soft marble, so crops can go past it."""
    face = np.asarray(src.crop(MARBLE), np.float32)
    pad = 300
    big = np.pad(face, ((pad, pad), (pad, pad), (0, 0)), mode="edge")
    soft = np.asarray(Image.fromarray(big.astype(np.uint8)).filter(ImageFilter.GaussianBlur(40)), np.float32)
    inside = np.zeros(big.shape[:2], np.float32)
    inside[pad : pad + face.shape[0], pad : pad + face.shape[1]] = 1
    inside = np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(6)), np.float32)[..., None] / 255
    out = big * inside + soft * (1 - inside)
    # Smooth the VALERE lettering away (helmet-only crops reach down to it).
    y0, y1 = 492 - MARBLE[1] + pad, 600 - MARBLE[1] + pad
    fade = np.zeros(big.shape[:2], np.float32)
    fade[y0:y1, :] = 1
    fade = np.asarray(Image.fromarray((fade * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10)), np.float32)[..., None] / 255
    out = out * (1 - fade) + soft * fade
    return Image.fromarray(out.astype(np.uint8)), (MARBLE[0] - pad, MARBLE[1] - pad)


def main() -> None:
    src = Image.open(SRC).convert("RGB")

    # iOS / store icon: full-bleed marble face with helmet and name (OS rounds the corners).
    icon = up(src.crop(MARBLE), 1024)
    icon.save(os.path.join(OUT, "icon.png"))

    # Android adaptive: helmet only, centred so the lettering stays outside the visible mask.
    canvas, origin = marble_canvas(src)
    side = 500
    cx, cy = HELMET_CENTER[0] - origin[0], HELMET_CENTER[1] - origin[1]
    helmet = canvas.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))
    up(helmet, 512).save(os.path.join(OUT, "android-icon-foreground.png"))
    up(helmet, 512).save(os.path.join(OUT, "android-icon-background.png"))

    # Monochrome (themed icons): the carved lines, crest and laurel as a white mask.
    g = np.asarray(helmet.convert("L").resize((432, 432), Image.LANCZOS), np.float32)
    paper = np.asarray(Image.fromarray(g.astype(np.uint8)).filter(ImageFilter.GaussianBlur(25)), np.float32)
    a = np.clip((paper - g - 18) * 6, 0, 255)
    yy, xx = np.mgrid[0:432, 0:432]
    a *= ((xx - 216) ** 2 + (yy - 216) ** 2) < 150**2  # keep it inside the safe zone
    mono = Image.new("RGBA", (432, 432), (255, 255, 255, 0))
    mono.putalpha(Image.fromarray(a.astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)))
    mono.save(os.path.join(OUT, "android-icon-monochrome.png"))

    # Splash: the whole tile with its bronze frame, background removed.
    tile = src.crop(TILE)
    m = Image.new("L", (tile.width * 4, tile.height * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((6, 6, m.width - 7, m.height - 7), radius=62 * 4, fill=255)
    m = m.resize(tile.size, Image.LANCZOS)
    tile = tile.convert("RGBA")
    tile.putalpha(m)
    splash = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    t = tile.resize((480, round(480 * tile.height / tile.width)), Image.LANCZOS)
    splash.alpha_composite(t, ((512 - t.width) // 2, (512 - t.height) // 2))
    splash.save(os.path.join(OUT, "splash-icon.png"))

    # Favicon: helmet only, the lettering is unreadable at 48 px.
    helmet.resize((48, 48), Image.LANCZOS).save(os.path.join(OUT, "favicon.png"))


if __name__ == "__main__":
    main()
