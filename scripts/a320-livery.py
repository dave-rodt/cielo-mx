# Repaints the FlightGear A320 textures in the made-up "Cielo MX" livery (the hangar card's colors):
#   python3 scripts/a320-livery.py <upstream A320-family/Models> <out Models dir>
# Upstream paints the airframe in green factory primer with the real registration N680AW, and the engines carry the
# engine maker's logo. This keeps every panel line, door and window (it recolors by luminance ratio to the local base
# tone) and changes only the paint: white fuselage and radome, gray belly fairing and wings, dark blue fin with a sun
# ring, "CIELO MX" titles, the made-up registration XA-CMX, and the engine logos painted out.
# Pixel boxes below are for the upstream 4096 px Fuse-Main.png and 2048 px engine-leap1a.png (commit 26555dec).
import sys, os, colorsys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SRC, OUT = sys.argv[1], sys.argv[2]
WHITE, GRAY, WING, FIN = (0.96, 0.965, 0.97), (0.80, 0.82, 0.85), (0.78, 0.80, 0.82), (0x0f / 255, 0x45 / 255, 0x77 / 255)
SKY, SUN = (0x39, 0xb4, 0xff), (0xff, 0xd1, 0x66)
FONT = '/System/Library/Fonts/HelveticaNeue.ttc'  # macOS; index 1 is Bold

def hsv(a):
    mx, mn = a.max(2), a.min(2); v = mx; s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]; d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == r, (g - b) / d % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    return h, s, v

def blur(x, r):
    # Box blur of radius r, twice along each axis (close to a Gaussian). PIL cannot blur float images.
    for _ in range(2):
        for ax in (0, 1):
            c = np.cumsum(np.pad(x, [((r + 1, r) if i == ax else (0, 0)) for i in range(2)], mode='edge'), axis=ax)
            x = (np.take(c, range(2 * r + 1, c.shape[ax]), axis=ax) - np.take(c, range(0, c.shape[ax] - 2 * r - 1), axis=ax)) / (2 * r + 1)
    return x

def recolor(a, mask, target, r=6):
    # Keep the detail: luminance over the local base luminance (normalized blur inside the mask), times the new color.
    L = a.mean(2); m = mask.astype(np.float32)
    base = blur(L * m, r) / np.maximum(blur(m, r), 1e-3)
    ratio = np.clip(L / np.maximum(base, 1e-3), 0, 1.15)[..., None]
    a[mask] = (np.array(target, np.float32) * ratio)[mask]

def box(shape, x0, y0, x1, y1):
    m = np.zeros(shape[:2], bool); m[y0:y1, x0:x1] = True; return m

# Fuselage, wings and fin: Models/Fuselage/res/Fuse-Main.png
im = Image.open(os.path.join(SRC, 'Fuselage/res/Fuse-Main.png')); alpha = im.getchannel('A') if 'A' in im.mode else None
a = np.asarray(im.convert('RGB')).astype(np.float32) / 255
h, s, v = hsv(a)
primer = (h > 30) & (h < 85) & (s > 0.15) & (v > 0.25)
blue = (h > 185) & (h < 225) & (s > 0.2)
dark = v < 0.12
top = np.zeros(a.shape[:2], bool); top[:1850] = True            # fuselage rows; below them wings, stabilizers, fin
belly = box(a.shape, 1160, 480, 2400, 1290)                      # wing-to-body fairing (blue, tan and black primer)
belly_paint = belly & (blue | dark | (primer & (h < 44) & (s > 0.34)))
radome = (box(a.shape, 0, 420, 150, 650) | box(a.shape, 0, 1120, 150, 1350) | box(a.shape, 40, 630, 260, 830)) & (s < 0.15)  # black, shaded
fin = box(a.shape, 3130, 1760, 4030, 2620) & ((primer & (h < 52)) | dark)
recolor(a, belly_paint & ~dark, GRAY); a[belly_paint & dark] = GRAY  # flat black has no detail to keep
recolor(a, top & primer & ~belly_paint, WHITE)
a[radome] = WHITE
recolor(a, ~top & primer & ~fin, WING)
a[fin] = FIN
for x0, y0, x1, y1 in ((2650, 455, 2860, 503), (2650, 1267, 2860, 1315)):  # the old registration (left, right side)
    a[y0:y1, x0:x1] = WHITE

img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB')
# Smooth the fin's painted edge against the background (it was a hard mask).
fm = Image.fromarray((fin * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1))
img.paste(Image.new('RGB', img.size, tuple(int(c * 255) for c in FIN)), (0, 0), fm)

def text_img(parts, size, spacing):
    f = ImageFont.truetype(FONT, size, index=1)
    w = sum(f.getlength(t) + spacing * len(t) for t, _ in parts); asc, desc = f.getmetrics()
    t = Image.new('RGBA', (int(w) + 4, asc + desc), (0, 0, 0, 0)); d = ImageDraw.Draw(t); x = 0
    for txt, col in parts:
        for ch in txt: d.text((x, 0), ch, font=f, fill=col); x += f.getlength(ch) + spacing
    return t.crop(t.getbbox())

def stamp(t, x0, cy_left):
    # Left side: upright, crown toward smaller y. Right side: the same rows mirrored about y = 885 and turned 180 degrees.
    img.paste(t, (x0, cy_left - t.height // 2), t)
    r = t.rotate(180); img.paste(r, (x0, 1770 - cy_left - r.height // 2), r)

stamp(text_img([('CIELO ', (0x0f, 0x45, 0x77)), ('MX', SKY)], 112, 10), 760, 300)
stamp(text_img([('XA-CMX', (40, 44, 50))], 50, 3), 2665, 479)
# Sun ring on both sides of the fin, at each side's center (the fin halves lie either side of a diagonal gap).
ys, xs = np.nonzero(fin); side = ys < 1945 - 1.125 * (xs - 3800)
d = ImageDraw.Draw(img)
for sel in (side, ~side):
    cx, cy = xs[sel].mean(), ys[sel].mean()
    d.ellipse((cx - 120, cy - 120, cx + 120, cy + 120), outline=SKY, width=34)
    d.ellipse((cx - 47, cy - 47, cx + 47, cy + 47), fill=SUN)
if alpha is not None: img.putalpha(alpha)
os.makedirs(os.path.join(OUT, 'Fuselage/res'), exist_ok=True)
img.save(os.path.join(OUT, 'Fuselage/res/Fuse-Main.png'), optimize=True)

# Engines: Models/Fuselage/res/engine-leap1a.png. Paint out the red maker badges; gray the green primer on the pylons.
im = Image.open(os.path.join(SRC, 'Fuselage/res/engine-leap1a.png')); alpha = im.getchannel('A') if 'A' in im.mode else None
e = np.asarray(im.convert('RGB')).astype(np.float32) / 255
h, s, v = hsv(e)
red = ((h < 15) | (h > 345)) & (s > 0.5) & (v > 0.4)
recolor(e, (h > 55) & (h < 95) & (s > 0.2), (0.80, 0.81, 0.83))
eimg = Image.fromarray((np.clip(e, 0, 1) * 255).astype(np.uint8), 'RGB'); d = ImageDraw.Draw(eimg)
lab = np.zeros(red.shape, np.int32); seen = red.copy()
for y, x in zip(*np.nonzero(red)):  # each badge: flood its red pixels, then fill its bounding box (logo text included)
    if not seen[y, x]: continue
    stack, ys_, xs_ = [(y, x)], [], []
    seen[y, x] = False
    while stack:
        cy, cx = stack.pop(); ys_.append(cy); xs_.append(cx)
        for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
            if 0 <= ny < red.shape[0] and 0 <= nx < red.shape[1] and seen[ny, nx]: seen[ny, nx] = False; stack.append((ny, nx))
    if len(ys_) < 200: continue
    y0, y1, x0, x1 = min(ys_) - 3, max(ys_) + 3, min(xs_) - 3, max(xs_) + 3
    ring = np.concatenate([e[y0 - 4, x0:x1], e[y1 + 4, x0:x1]])  # the paint just outside the badge
    d.rectangle((x0, y0, x1, y1), fill=tuple(int(c * 255) for c in np.median(ring, 0)))
if alpha is not None: eimg.putalpha(alpha)
eimg.save(os.path.join(OUT, 'Fuselage/res/engine-leap1a.png'), optimize=True)
print('repainted')
