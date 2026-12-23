"""Builds the app's icons from assets/logo-source.png (the gold helmet badge).

Two crops: the full badge for 64 px and up, and a tight helmet-forward disk with a crisp gold rim for 16-48 px,
where the full badge's ring and banner turn to mush. Writes:
  assets/icon.ico        Windows exe + shortcut icon: 16 24 32 48 (tight) and 64 128 256 (full), PNG-compressed
  assets/logo.png        512 px full badge (README, release page)
  assets/icon-*.png      the sizes ui.html embeds as data URIs (favicon, app window, sidebar)
Run: python3 scripts/make-icons.py   (needs Pillow)
"""
import io, struct
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

A = Path(__file__).resolve().parent.parent / "assets"
src = Image.open(A / "logo-source.png").convert("RGBA")
al = np.array(src)[..., 3]
ys, xs = np.where(al > 20)
x0, y0, x1, y1 = xs.min(), ys.min(), xs.max(), ys.max()

# full badge, centred on a square canvas
c = src.crop((x0, y0, x1 + 1, y1 + 1)); s = max(c.size) + 8
full = Image.new("RGBA", (s, s), (0, 0, 0, 0)); full.paste(c, ((s - c.width) // 2, (s - c.height) // 2), c)

# tight disk around the helmet, with a gold rim drawn supersampled
r = (x1 - x0) / 2; cx = (x0 + x1) / 2
rows = [y for y in range(y0, y1) if al[y, x0:x0 + 4].max() > 128]
cy = (rows[0] + rows[-1]) / 2 if rows else y0 + r
hr, hx, hy, N, SS = 0.745 * r, cx, cy - 0.062 * r, 1024, 4
crop = src.crop((int(hx - hr), int(hy - hr), int(hx + hr), int(hy + hr))).resize((N, N), Image.LANCZOS)
mask = Image.new("L", (N * SS, N * SS), 0); ImageDraw.Draw(mask).ellipse([0, 0, N * SS - 1, N * SS - 1], fill=255)
tight = Image.new("RGBA", (N, N), (0, 0, 0, 0)); tight.paste(crop, (0, 0), mask.resize((N, N), Image.LANCZOS))
ring = Image.new("RGBA", (N * SS, N * SS), (0, 0, 0, 0)); d = ImageDraw.Draw(ring)
for inset, width, col in ((0, 70, (40, 26, 4, 255)), (6, 58, (201, 150, 38, 255)), (14, 22, (247, 214, 120, 255)), (58, 10, (10, 10, 14, 255))):
    d.ellipse([inset * SS, inset * SS, (N - inset) * SS - 1, (N - inset) * SS - 1], outline=col, width=int(width * SS))
tight = Image.alpha_composite(tight, ring.resize((N, N), Image.LANCZOS))

def at(size):
    img = (tight if size <= 48 else full).resize((size, size), Image.LANCZOS)
    return img.filter(ImageFilter.UnsharpMask(radius=0.6, percent=60, threshold=1)) if size <= 32 else img

def png(img):
    b = io.BytesIO(); img.save(b, "PNG", optimize=True); return b.getvalue()

# .ico with PNG entries (Vista+): header, directory, images
sizes = [16, 24, 32, 48, 64, 128, 256]
blobs = [png(at(z)) for z in sizes]
out = struct.pack("<HHH", 0, 1, len(sizes)); off = 6 + 16 * len(sizes)
for z, b in zip(sizes, blobs):
    out += struct.pack("<BBBBHHII", z % 256, z % 256, 0, 0, 1, 32, len(b), off); off += len(b)
(A / "icon.ico").write_bytes(out + b"".join(blobs))
full.resize((512, 512), Image.LANCZOS).save(A / "logo.png", optimize=True)
for z in (32, 68, 192):
    at(z).save(A / f"icon-{z}.png", optimize=True)
print("wrote", ", ".join(p.name for p in sorted(A.glob("*")) if p.name != "logo-source.png"))
