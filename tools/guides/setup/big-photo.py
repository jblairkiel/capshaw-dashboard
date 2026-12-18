"""A made-up phone-sized photo for the photo-sizes guide: cartoon people in
front of a soft backdrop, with grain like a real camera's, saved as a large
JPEG. Nothing in it is a real person.

    python3 setup/big-photo.py <out.jpg> <width> <height> <people> <seed>
"""
import random, sys
from PIL import Image, ImageDraw, ImageFilter

out, W, H, N, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
r = random.Random(seed)

SKIN = [(255, 224, 189), (241, 194, 125), (224, 172, 105), (198, 134, 66), (141, 85, 36)]
HAIR = [(40, 30, 20), (90, 56, 37), (180, 140, 70), (120, 120, 120), (160, 60, 30)]
SHIRT = [(56, 95, 153), (170, 60, 60), (60, 130, 90), (200, 150, 50), (110, 80, 150)]

im = Image.new('RGB', (W, H))
d = ImageDraw.Draw(im)
top, bottom = (214, 230, 242), (150, 180, 205)
for y in range(H):
    t = y / H
    d.line([(0, y), (W, y)], fill=tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3)))
# A hedge and a lawn, for detail to keep or lose.
for x in range(0, W, max(6, W // 300)):
    d.ellipse([x - W * 0.02, H * 0.52 - r.random() * H * 0.05, x + W * 0.02, H * 0.62], fill=(60 + r.randint(0, 30), 110 + r.randint(0, 40), 60))
d.rectangle([0, H * 0.62, W, H], fill=(110, 160, 80))
for _ in range(W * 2):
    x, y = r.random() * W, H * 0.62 + r.random() * H * 0.38
    d.line([x, y, x + r.uniform(-4, 4), y - H * 0.008], fill=(80, 140 + r.randint(0, 40), 60), width=2)

s = min(W / (N * 2.6 + 0.4), H / 4.2)
for i in range(N):
    cx = W / 2 if N == 1 else W * (i + 0.5) / N
    cy = H * 0.38
    skin, hair, shirt = r.choice(SKIN), r.choice(HAIR), r.choice(SHIRT)
    d.ellipse([cx - 1.25 * s, cy + 0.85 * s, cx + 1.25 * s, cy + 3.2 * s], fill=shirt)
    d.rectangle([cx - 0.25 * s, cy + 0.6 * s, cx + 0.25 * s, cy + 1.0 * s], fill=skin)
    d.ellipse([cx - 0.8 * s, cy - 0.95 * s, cx + 0.8 * s, cy + 0.85 * s], fill=skin)
    d.chord([cx - 0.85 * s, cy - 1.1 * s, cx + 0.85 * s, cy + 0.35 * s], 180, 360, fill=hair)
    for ex in (-0.32, 0.32):
        d.ellipse([cx + (ex - 0.1) * s, cy - 0.02 * s, cx + (ex + 0.1) * s, cy + 0.18 * s], fill=(255, 255, 255))
        d.ellipse([cx + (ex - 0.055) * s, cy + 0.03 * s, cx + (ex + 0.055) * s, cy + 0.14 * s], fill=(40, 40, 50))
    d.ellipse([cx - 0.06 * s, cy + 0.22 * s, cx + 0.06 * s, cy + 0.34 * s], fill=tuple(max(0, v - 35) for v in skin))
    d.arc([cx - 0.28 * s, cy + 0.25 * s, cx + 0.28 * s, cy + 0.6 * s], 20, 160, fill=(150, 60, 60), width=max(2, int(0.05 * s)))
    # Fine stripes on the shirt.
    for k in range(-12, 13):
        x = cx + k * s * 0.09
        d.line([x, cy + 1.3 * s, x, cy + 3.0 * s], fill=tuple(min(255, v + 40) for v in shirt), width=max(1, int(s * 0.012)))

im = im.filter(ImageFilter.GaussianBlur(1.2))
grain = Image.effect_noise((W, H), 28).convert('RGB')
im = Image.blend(im, grain, 0.06)
im.save(out, 'JPEG', quality=93)
