"""Build every Valere icon asset from one square picture of the mark on plain navy.

Source: design/src/valere-icon-gemini.png (made with Gemini: an ivory marble V with a
red Spartan helmet crest, on the app's navy). The script cuts the mark off the navy,
then lays it back down at the right size for each place the icon is used.
The icon before this one (the marble helmet tile) is still in design/src/valere-tile-original.png.

Run from the repo root:   python design/build_icon.py
Try another picture:      python design/build_icon.py --source <picture.png> --out <folder>
"""

from __future__ import annotations

import argparse
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "design", "src", "valere-icon-gemini.png")
OUT = os.path.join(ROOT, "assets", "images")

NAVY = (0x1B, 0x2A, 0x44)  # same navy as the splash screen and adaptive icon in app.config.ts
NAVY_GLOW = (0x2B, 0x41, 0x69)  # a little lighter behind the mark, so the icon is not dead flat


def cut_out(src: Image.Image) -> Image.Image:
    """The mark with the navy removed, cropped tight."""
    rgb = np.asarray(src.convert("RGB"), np.float32)
    edge = np.concatenate([rgb[:12].reshape(-1, 3), rgb[-12:].reshape(-1, 3), rgb[:, :12].reshape(-1, 3), rgb[:, -12:].reshape(-1, 3)])
    bg = np.median(edge, axis=0)
    dist = np.sqrt(((rgb - bg) ** 2).sum(axis=2))
    alpha = np.clip((dist - 24) / 40, 0, 1)
    # Drop specks: keep only what touches the solid part of the mark.
    solid = Image.fromarray(((alpha > 0.5) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9))
    alpha *= np.asarray(solid, np.float32) / 255
    # Take the navy back out of the soft edge pixels so no dark fringe is left.
    a = alpha[..., None]
    colour = np.where(a > 0.02, (rgb - (1 - a) * bg) / np.maximum(a, 0.02), rgb)
    out = np.dstack([np.clip(colour, 0, 255), alpha * 255]).astype(np.uint8)
    im = Image.fromarray(out, "RGBA")
    return im.crop(im.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox())


def reach(mark: Image.Image) -> float:
    """How far the mark reaches from its own centre, in its own pixels."""
    a = np.asarray(mark.getchannel("A")) > 128
    ys, xs = np.nonzero(a)
    return float(np.sqrt((xs - mark.width / 2) ** 2 + (ys - mark.height / 2) ** 2).max())


def place(mark: Image.Image, size: int, *, radius: float | None = None, width: float | None = None, lift: float = 0.0) -> Image.Image:
    """The mark centred on a clear square. radius: keep it inside a circle of this share
    of the square. width: make its longer side this share of the square."""
    scale = (radius * size) / reach(mark) if radius is not None else (width * size) / max(mark.size)
    m = mark.resize((round(mark.width * scale), round(mark.height * scale)), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2 - round(lift * size)))
    return out


def navy(size: int) -> Image.Image:
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    t = np.clip(np.sqrt((xx - 0.5) ** 2 + (yy - 0.47) ** 2) / 0.62, 0, 1)[..., None] ** 1.4
    px = np.array(NAVY_GLOW, np.float32) * (1 - t) + np.array(NAVY, np.float32) * t
    return Image.fromarray(px.astype(np.uint8), "RGB")


def one_colour(layer: Image.Image) -> Image.Image:
    """White shape for Android's themed icons. The crest is lighter than the helmet so the
    two still read apart when the phone tints the whole thing one colour."""
    px = np.asarray(layer, np.float32)
    r, g, b, a = px[..., 0], px[..., 1], px[..., 2], px[..., 3]
    red = (r > 90) & (r > g * 1.7) & (r > b * 1.7)
    red = np.asarray(Image.fromarray((red * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5)), np.float32) / 255
    alpha = a * (1 - 0.5 * red)
    out = np.dstack([np.full_like(a, 255)] * 3 + [alpha]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def build(source: str, out: str) -> None:
    os.makedirs(out, exist_ok=True)
    mark = cut_out(Image.open(source))

    # iPhone and store icon: full square, no see-through, the phone rounds the corners.
    icon = navy(1024).convert("RGBA")
    icon.alpha_composite(place(mark, 1024, radius=0.40))
    icon.convert("RGB").save(os.path.join(out, "icon.png"))

    # Android adaptive: launchers crop to a circle or squircle, so the mark stays in the safe middle.
    front = place(mark, 1024, radius=0.29)
    front.save(os.path.join(out, "android-icon-foreground.png"))
    navy(1024).save(os.path.join(out, "android-icon-background.png"))
    one_colour(front).save(os.path.join(out, "android-icon-monochrome.png"))

    # Splash: just the mark; the navy comes from app.config.ts.
    place(mark, 1024, width=0.96).save(os.path.join(out, "splash-icon.png"))

    # Web icon: a rounded navy tile, since browsers do not round it for us.
    big = 196 * 4
    tile = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=big * 0.22, fill=255)
    tile.paste(navy(big), (0, 0), mask)
    tile.alpha_composite(place(mark, big, radius=0.42))
    tile.resize((196, 196), Image.LANCZOS).save(os.path.join(out, "favicon.png"))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--source", default=SRC)
    p.add_argument("--out", default=OUT)
    args = p.parse_args()
    build(args.source, args.out)
    print("wrote icon files to", args.out)
