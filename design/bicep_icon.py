"""Render the Valere app icon: a chiseled marble bicep, Greco-Roman statue style.

The arm is modelled as a height field built from overlapping muscle volumes
(deltoid, biceps, triceps, forearm, fist), lit like carved stone, and given a
procedural Carrara-marble texture. Run from the repo root:

    python3 design/bicep_icon.py

It writes every icon asset under assets/images/ plus design/bicep-arm.png
(the transparent arm on its own).
"""

from __future__ import annotations

import math
import os

import numpy as np
from PIL import Image

S = 1024  # working resolution of the arm layer (rendered 2x then downsampled)
R = S * 2
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "images")

NAVY_IN = np.array([0x2B, 0x41, 0x70], float)
NAVY_OUT = np.array([0x12, 0x1D, 0x33], float)
BRAND_BG = (0x1B, 0x2A, 0x44)

yy, xx = np.mgrid[0:R, 0:R].astype(np.float32) / 2.0  # coordinates in 1024 space


# ---------------------------------------------------------------- helpers
def blur(a: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur via FFT (sigma in 2x pixels)."""
    n = a.shape[0]
    f = np.fft.fftfreq(n)
    g = np.exp(-2 * (math.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g)).astype(np.float32)


def ellipsoid(cx, cy, a, b, angle_deg, hz):
    """Height of an ellipsoid with semi-axes a (along angle) and b, peak hz."""
    t = math.radians(angle_deg)
    dx, dy = xx - cx, yy - cy
    s = dx * math.cos(t) + dy * math.sin(t)
    p = -dx * math.sin(t) + dy * math.cos(t)
    q = 1 - (s / a) ** 2 - (p / b) ** 2
    return hz * np.sqrt(np.clip(q, 0, None))


def capsule(x0, y0, x1, y1, r0, r1, hz=1.0):
    """Height of a tapered capsule (round cross-section) between two points."""
    vx, vy = x1 - x0, y1 - y0
    L2 = vx * vx + vy * vy
    t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / L2, 0, 1)
    px, py = x0 + t * vx, y0 + t * vy
    d2 = (xx - px) ** 2 + (yy - py) ** 2
    r = r0 + (r1 - r0) * t
    return hz * np.sqrt(np.clip(r * r - d2, 0, None))


def smax(a, b, k=6.0):
    """Max with a small rounding so muscle seams read as carved grooves."""
    h = np.clip(k - np.abs(a - b), 0, None) / k
    return np.maximum(a, b) + h * h * k * 0.25


def value_noise(freq: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    g = rng.random((freq + 3, freq + 3)).astype(np.float32)
    img = Image.fromarray(g, mode="F").resize((R, R), Image.BICUBIC, box=(1, 1, freq + 1, freq + 1))
    return np.asarray(img, np.float32)


def fbm(base: int, octaves: int, seed: int) -> np.ndarray:
    out = np.zeros((R, R), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        out += amp * value_noise(base * 2**o, seed + o)
        tot += amp
        amp *= 0.5
    return out / tot


# ---------------------------------------------------------------- the arm
def bezier_path(points, steps=40):
    """Chain of cubic Beziers: p0, c1, c2, p1, c1, c2, p2, ... -> polyline."""
    out = []
    for i in range(0, len(points) - 1, 3):
        p0, c1, c2, p1 = (np.array(points[i + k], float) for k in range(4))
        for t in np.linspace(0, 1, steps, endpoint=False):
            out.append(((1 - t) ** 3) * p0 + 3 * ((1 - t) ** 2) * t * c1 + 3 * (1 - t) * t * t * c2 + t**3 * p1)
    out.append(np.array(points[-1], float))
    return np.array(out)


# Outline of a flexed right arm: shoulder at the lower left (where the statue
# is broken off), biceps peaking on top, forearm rising to a clenched fist.
OUTLINE = [
    (120, 600),
    (190, 545), (270, 515), (345, 522),  # deltoid
    (365, 524), (380, 520), (395, 512),  # deltoid / biceps notch
    (455, 455), (540, 420), (600, 455),  # biceps peak
    (640, 478), (655, 505), (652, 532),  # down into the elbow crease
    (628, 500), (604, 445), (618, 392),  # brachioradialis bulging toward the biceps
    (628, 360), (640, 345), (636, 330),  # wrist (inner)
    (600, 318), (572, 290), (578, 250),  # curled fingers
    (582, 200), (600, 165), (640, 152),  # top knuckle
    (690, 138), (750, 150), (772, 192),  # top of the fist
    (790, 228), (782, 290), (768, 335),  # back of the hand to the wrist
    (790, 380), (830, 450), (842, 540),  # forearm extensors
    (852, 610), (860, 690), (828, 742),  # elbow
    (800, 785), (735, 790), (660, 800),  # under the elbow
    (560, 815), (430, 842), (330, 820),  # triceps
    (240, 800), (170, 790), (120, 780),  # into the break
]

GROOVES = [
    # (bezier points, width, depth)
    ([(395, 512), (380, 590), (370, 650), (395, 735)], 9, 26),  # deltoid | biceps
    ([(395, 735), (470, 680), (600, 670), (700, 690)], 10, 22),  # biceps | triceps
    ([(300, 545), (285, 620), (300, 700), (320, 790)], 12, 14),  # deltoid front head
    ([(652, 532), (668, 585), (700, 640), (735, 700)], 8, 30),  # elbow crease
    ([(735, 370), (725, 440), (730, 520), (760, 610)], 9, 18),  # forearm split
    ([(636, 334), (680, 344), (730, 344), (768, 335)], 7, 16),  # wrist
    ([(578, 248), (600, 250), (630, 250), (660, 246)], 6, 22),  # finger 1|2
    ([(586, 290), (608, 292), (636, 292), (664, 288)], 6, 22),  # finger 2|3
    ([(590, 206), (612, 208), (640, 208), (668, 204)], 6, 20),  # finger 3|4
    ([(662, 175), (668, 220), (670, 270), (664, 322)], 6, 18),  # finger tips | palm
    ([(640, 328), (680, 316), (715, 306), (745, 300)], 9, 10),  # thumb
]

BUMPS = [
    # (cx, cy, a, b, angle, amp)
    (515, 545, 165, 110, -12, 85),  # biceps belly
    (545, 505, 95, 70, -18, 40),  # biceps peak
    (510, 770, 170, 55, 4, 40),  # triceps
    (250, 640, 120, 110, -20, 45),  # deltoid
    (770, 700, 60, 55, 0, 10),  # elbow
    (675, 450, 50, 95, -10, 35),  # brachioradialis
    (790, 470, 45, 120, -8, 30),  # extensors
    (720, 220, 70, 70, 0, 30),  # back of the fist
]


def poly_dist(line: np.ndarray) -> np.ndarray:
    d2 = np.full(xx.shape, np.inf, np.float32)
    for (x0, y0), (x1, y1) in zip(line[:-1], line[1:]):
        vx, vy = x1 - x0, y1 - y0
        L2 = vx * vx + vy * vy or 1e-6
        t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / L2, 0, 1)
        d2 = np.minimum(d2, (xx - x0 - t * vx) ** 2 + (yy - y0 - t * vy) ** 2)
    return np.sqrt(d2)


def fill(poly: np.ndarray) -> np.ndarray:
    from PIL import ImageDraw

    im = Image.new("L", (R, R), 0)
    ImageDraw.Draw(im).polygon([(float(x) * 2, float(y) * 2) for x, y in poly], fill=255)
    return np.asarray(im, np.float32) / 255


def build_height():
    outline = bezier_path(OUTLINE)
    # Inflate the arm as if it continued past the break, then slice it off so
    # the fracture reads as a cut edge rather than a rounded end.
    ext = np.concatenate([[(-200, 640)], outline, [(-200, 760)]])
    m_ext = fill(ext)
    mask = fill(outline)
    n = fbm(10, 4, 99)
    cut = (xx - 150) * 0.9 + (yy - 680) * -0.1 + (n - 0.5) * 60
    mask = mask * (cut > 0)

    h = np.sqrt(np.clip(blur(m_ext, 60), 0, 1)) * 150 + blur(m_ext, 20) * 70 + blur(m_ext, 7) * 40
    for cx, cy, a, b, ang, amp in BUMPS:
        q = ellipsoid(cx, cy, a, b, ang, 1) ** 2  # 1 - r^2, clipped
        h += q**1.5 * amp * 2.2
    for pts, w, depth in GROOVES:
        d = poly_dist(bezier_path(pts, 30))
        h -= depth * np.exp(-((d / (w * 1.9)) ** 2)) * 1.1
    return h * mask, mask


def render_arm() -> Image.Image:
    h, mask = build_height()
    hs = blur(h, 2.0)

    gy, gx = np.gradient(hs)
    nz = np.full_like(hs, 1.0)
    nx, ny = -gx * 0.85, -gy * 0.85
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / ln, ny / ln, nz / ln

    L = np.array([-0.55, -0.62, 0.56])
    L /= np.linalg.norm(L)
    lam = np.clip(nx * L[0] + ny * L[1] + nz * L[2], 0, 1)
    Hh = L + np.array([0, 0, 1.0])
    Hh /= np.linalg.norm(Hh)
    spec = np.clip(nx * Hh[0] + ny * Hh[1] + nz * Hh[2], 0, 1) ** 28

    # Cavity / ambient occlusion: carved seams between muscles go dark.
    ao = np.clip(1.0 - (blur(hs, 18) - hs) * 0.006, 0.6, 1.0)
    rim = np.clip(1 - nz, 0, 1) ** 2  # cool bounce light at the silhouette

    # Carrara marble: warm white base, soft clouds, fine grey veins.
    turb = fbm(4, 6, 7)
    clouds = fbm(8, 4, 21)
    v = np.abs(np.sin((xx * 0.9 + yy * 0.45) / 70.0 + turb * 9.0))
    veins = np.exp(-v / 0.06) * 0.7 + np.exp(-np.abs(np.sin(turb * 22 + yy / 160)) / 0.025) * 0.3
    veins = blur(veins, 1.2) * 0.75 + blur(veins, 6) * 0.5
    base = np.stack([0.955, 0.940, 0.915]) [:, None, None] * np.ones((3, R, R), np.float32)
    base -= (clouds - 0.5)[None] * 0.10
    vein_col = np.array([0.48, 0.47, 0.47])[:, None, None]
    base = base * (1 - veins[None] * 0.7) + vein_col * veins[None] * 0.7

    light = 0.20 + 0.92 * lam**1.25
    shade = light * ao
    # Marble scatters light: shadows stay warm and never go fully grey.
    warm = np.array([1.0, 0.95, 0.88])[:, None, None]
    col = base * shade[None] * (warm + (1 - warm) * shade[None])
    col += np.array([0.20, 0.24, 0.34])[:, None, None] * rim[None] * 0.55 * mask[None]
    col += spec[None] * 0.22
    col = np.clip(col, 0, 1)

    alpha = blur(mask, 0.8)
    rgba = np.concatenate([col, np.clip(alpha, 0, 1)[None]], 0)
    img = Image.fromarray((np.moveaxis(rgba, 0, -1) * 255).astype(np.uint8), "RGBA")
    return img.resize((S, S), Image.LANCZOS)


# ---------------------------------------------------------------- assets
def navy_background(size: int) -> Image.Image:
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / size
    d = np.clip(np.sqrt((x - 0.5) ** 2 + (y - 0.38) ** 2) / 0.75, 0, 1)[..., None]
    rgb = NAVY_IN * (1 - d) + NAVY_OUT * d
    return Image.fromarray(rgb.astype(np.uint8), "RGB")


def place(arm: Image.Image, size: int, scale: float, shadow: bool, dx=0.0, dy=0.0) -> Image.Image:
    """Arm centred on a transparent canvas, scaled to `scale` of its width."""
    bbox = arm.getbbox()
    crop = arm.crop(bbox)
    w, h = crop.size
    k = scale * size / max(w, h)
    crop = crop.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ox = (size - crop.width) // 2 + round(dx * size)
    oy = (size - crop.height) // 2 + round(dy * size)
    if shadow:
        a = np.asarray(crop.split()[3], np.float32) / 255
        sh = np.zeros((size, size), np.float32)
        sx, sy = ox + round(size * 0.012), oy + round(size * 0.02)
        sh[sy : sy + crop.height, sx : sx + crop.width] = a[: size - sy, : size - sx]
        sh = Image.fromarray((sh * 255 * 0.55).astype(np.uint8), "L")
        from PIL import ImageFilter

        sh = sh.filter(ImageFilter.GaussianBlur(size * 0.016))
        shadow_img = Image.new("RGBA", (size, size), (4, 8, 20, 0))
        shadow_img.putalpha(sh)
        canvas = Image.alpha_composite(canvas, shadow_img)
    canvas.alpha_composite(crop, (ox, oy))
    return canvas


def main() -> None:
    arm = render_arm()
    arm.save(os.path.join(ROOT, "design", "bicep-arm.png"))

    # App icon (iOS + store): full-bleed navy, arm inside the safe area.
    icon = navy_background(1024).convert("RGBA")
    icon = Image.alpha_composite(icon, place(arm, 1024, 0.78, True, dy=0.01))
    icon.convert("RGB").save(os.path.join(OUT, "icon.png"))

    # Android adaptive icon: foreground must sit in the inner 66% circle.
    place(arm, 512, 0.56, True).save(os.path.join(OUT, "android-icon-foreground.png"))
    navy_background(512).save(os.path.join(OUT, "android-icon-background.png"))
    mono = place(arm, 432, 0.56, False)
    a = mono.split()[3]
    white = Image.new("RGBA", mono.size, (255, 255, 255, 0))
    white.putalpha(a)
    white.save(os.path.join(OUT, "android-icon-monochrome.png"))

    # Splash: the arm alone on the brand navy (transparent PNG).
    place(arm, 512, 0.92, False).save(os.path.join(OUT, "splash-icon.png"))

    # Favicon
    icon.convert("RGB").resize((48, 48), Image.LANCZOS).save(os.path.join(OUT, "favicon.png"))


if __name__ == "__main__":
    main()
