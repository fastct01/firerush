"""Metal crates and the waste drum (the user, 2026-11-30: "replace the wood boxes with metal boxes"; then "make the
barrel like a contamination waste barrel and the box also to have more scratches").

The camp's crates (prop_crate, prop_crate_stack) and the ruins' crate pile (ruin_crates) are the pack's wooden
crates recoloured to steel: every wood-coloured pixel (brown/orange/tan) takes a gunmetal-to-light-steel ramp by its
own lightness, a little harder in contrast, so the planks' shading, the X braces and the frame read as a braced steel
case; the ink outline, the snow on top and the shadow keep their colours. The weathered ruin pile keeps 30% of its old
colour, so it reads as rusty steel. Every steel face is scratched: short light gouges, each with a dark lip under it,
scattered over the steel only (never the outline or the snow), more on the ruin pile.

The camp's barrel (prop_barrel) is redrawn as a waste drum: a ribbed steel drum in hazard yellow, rust at its seams and
foot, the game's one biohazard symbol (tools/biohazard.py) in black on its front, green sludge pooled on the lid and
running down over the rim, a little snow at the back of the lid, inked like the pack's sprites.

    python3 tools/metal_crates.py        recolour the three crate frames, draw the drum, and append the four to the atlas
                                         (pack_hero.append: the last base page; old pixels stay as dead space)
    python3 tools/metal_crates.py preview out.png    the four on snow, enlarged, without touching the atlas
pack_assets.py calls metalise() on the crate frames and waste_drum() for prop_barrel, so a full re-pack keeps them.
metalise() expects the pack's WOODEN crates: on frames already metal it only adds more scratches.
Homebrew's python3 (it has Pillow).
"""
import colorsys
import json
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter

NAMES = ('prop_crate', 'prop_crate_stack', 'ruin_crates')
# gunmetal -> steel -> light steel, faintly blue
DARK, MID, LIGHT = (52, 58, 70), (112, 122, 138), (196, 204, 216)


def _ramp(t):
    t = max(0.0, min(1.0, t))
    a, b, k = (DARK, MID, t / 0.5) if t < 0.5 else (MID, LIGHT, (t - 0.5) / 0.5)
    return tuple(round(a[i] + (b[i] - a[i]) * k) for i in range(3))


def metal(im, rust=0.0, smin=0.15, steel=None):
    """The image with its wood-coloured pixels turned to steel (rust: how much of the old colour stays). Pass a set as
    `steel` to collect the (x, y) of the pixels that became steel."""
    im = im.convert('RGBA')
    out = im.copy()
    src, dst = im.load(), out.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = src[x, y]
            if a == 0:
                continue
            h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
            if 5 <= h * 360 <= 60 and s > smin and l > 0.08:
                t = 0.5 + ((l - 0.18) / 0.55 - 0.5) * 1.15
                c = _ramp(t)
                dst[x, y] = tuple(round(c[i] * (1 - rust) + (r, g, b)[i] * rust) for i in range(3)) + (a,)
                if steel is not None:
                    steel.add((x, y))
    return out


def scratch(im, steel, n, seed):
    """Short gouges on the steel pixels only: a bright line (the scraped metal) with a dark lip a pixel below it."""
    rng = random.Random(seed)
    px = im.load()
    spots = sorted(steel)
    for _ in range(n):
        x0, y0 = spots[rng.randrange(len(spots))]
        ang = rng.choice((-0.5, -0.35, 0.4, 0.55, 2.6, 0.1)) + rng.uniform(-0.25, 0.25)
        ln = rng.uniform(3.5, 9.0)
        for k in range(int(ln * 2) + 1):
            t = k / 2
            x = round(x0 + math.cos(ang) * t)
            y = round(y0 + math.sin(ang) * t)
            if (x, y) in steel:
                r, g, b, a = px[x, y]
                px[x, y] = (min(255, r + 42), min(255, g + 44), min(255, b + 46), a)
            if (x, y + 1) in steel and rng.random() < 0.6:
                r, g, b, a = px[x, y + 1]
                px[x, y + 1] = (r * 78 // 100, g * 78 // 100, b * 78 // 100, a)
    return im


def metalise(name, im):
    """The metal version of one of NAMES (the ruin pile is weathered: lower saturation, some rust kept), scratched."""
    steel = set()
    out = metal(im, 0.3, 0.05, steel) if name == 'ruin_crates' else metal(im, steel=steel)
    if not steel:  # already steel (an earlier run): scratch the cool grey pixels instead
        px = out.load()
        for y in range(out.height):
            for x in range(out.width):
                r, g, b, a = px[x, y]
                if a > 200 and 60 < r < 215 and b - r > 6 and b > 70:
                    steel.add((x, y))
    if steel:
        scratch(out, steel, len(steel) // (110 if name == 'ruin_crates' else 150), sum(map(ord, name)))
    return out


def waste_drum():
    """The camp's barrel as a waste drum, ink outline included: (image, (anchor x, anchor y)), the anchor in the middle
    of its foot like the pack's barrel."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import biohazard
    import pack_assets
    SS = 8
    W, H = 44, 55
    cx, top, bot, rx, ry = 22.0, 10.0, 44.0, 18.5, 6.5
    big = Image.new('RGBA', (W * SS, H * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    S = lambda v: v * SS

    def ell(x, y, ax, ay, **kw):
        d.ellipse([S(x - ax), S(y - ay), S(x + ax), S(y + ay)], **kw)

    # soft shadow on the snow (under 35 % alpha, so the ink leaves it alone)
    sh = Image.new('L', big.size, 0)
    ImageDraw.Draw(sh).ellipse([S(cx - rx - 1), S(bot - ry + 2), S(cx + rx + 5), S(bot + ry + 3)], fill=80)
    sh = sh.filter(ImageFilter.GaussianBlur(S(1.6)))
    big.paste((30, 40, 70, 255), (0, 0), sh)
    # the body: hazard yellow, lit from the left, a cylinder
    body = Image.new('L', big.size, 0)
    bd = ImageDraw.Draw(body)
    bd.rectangle([S(cx - rx), S(top), S(cx + rx), S(bot)], fill=255)
    bd.ellipse([S(cx - rx), S(bot - ry), S(cx + rx), S(bot + ry)], fill=255)
    col = Image.new('RGBA', big.size)
    cp = col.load()
    for X in range(big.width):
        t = (X / SS - (cx - rx)) / (2 * rx)
        lit = 0.66 + 0.5 * math.exp(-((t - 0.3) / 0.2) ** 2) - 0.22 * max(0.0, t - 0.55) / 0.45
        c = (min(255, round(236 * lit)), min(255, round(178 * lit)), min(255, round(32 * lit)), 255)
        for Y in range(big.height):
            cp[X, Y] = c
    big.paste(col, (0, 0), body)
    # rolling hoops: a dark groove and a lit lip under it, following the drum's curve
    for yy in (19.5, 36.0):
        d.arc([S(cx - rx), S(yy - ry), S(cx + rx), S(yy + ry)], 0, 180, fill=(120, 84, 18, 255), width=round(S(1.3)))
        d.arc([S(cx - rx), S(yy - ry + 1.2), S(cx + rx), S(yy + ry + 1.2)], 10, 170, fill=(255, 226, 120, 255), width=round(S(0.7)))
    # the symbol, black, on the front between the hoops
    sym = biohazard.pil_mask(big.size, S(cx + 3.5), S(28.5), S(4.4), ss=1)
    big.paste((24, 22, 20, 255), (0, 0), sym)
    # rust: blotches along the foot and the seams, kept inside the body
    rng = random.Random(7)
    rust = Image.new('L', big.size, 0)
    rd = ImageDraw.Draw(rust)
    for _ in range(12):
        yy = rng.choice((bot + 3.5, bot + 4.5, bot + 5, 20.5, 37))
        xx = rng.uniform(cx - rx + 1, cx + rx - 1)
        r0 = rng.uniform(0.5, 1.5)
        rd.ellipse([S(xx - r0 * 1.6), S(yy - r0 * 0.6), S(xx + r0 * 1.6), S(yy + r0 * 0.6)], fill=rng.randrange(110, 190))
    rust = Image.composite(rust, Image.new('L', big.size, 0), body)
    big.paste((128, 64, 24, 255), (0, 0), rust)
    # a few scratches through the paint
    for _ in range(9):
        x0, y0 = rng.uniform(cx - rx + 3, cx + rx - 3), rng.uniform(top + 4, bot - 2)
        a = rng.uniform(-0.6, 0.6)
        ln = rng.uniform(2, 5)
        d.line([S(x0), S(y0), S(x0 + math.cos(a) * ln), S(y0 + math.sin(a) * ln)], fill=(190, 186, 172, 255), width=round(S(0.5)))
    # the lid: a darker disc with a lit rim, its bung, green sludge pooled on it and running down the front
    ell(cx, top, rx, ry, fill=(176, 128, 20, 255))
    ell(cx, top, rx, ry, outline=(255, 222, 110, 255), width=round(S(1.0)))
    ell(cx, top + 0.5, rx - 2.2, ry - 1.6, outline=(120, 84, 16, 255), width=round(S(0.8)))
    ell(cx + 8, top - 1.5, 2.2, 1.1, fill=(70, 52, 20, 255))
    snow = (244, 248, 252, 255)
    ell(cx + 6, top - 3.4, 7.5, 2.6, fill=snow)
    goo, goo_hi, goo_dk = (150, 232, 44, 255), (214, 255, 140, 255), (64, 150, 20, 255)
    ell(cx - 5, top + 1.0, 9.5, 3.8, fill=goo_dk)
    ell(cx - 5, top + 0.6, 9.0, 3.3, fill=goo)
    for dx, ln, w in ((-13.0, 7.0, 1.8), (-8.5, 12.5, 2.4), (-3.5, 5.5, 1.7)):
        x = cx + dx
        y0 = top + ry * math.sqrt(max(0.0, 1 - (dx / rx) ** 2)) - 1.5
        d.rounded_rectangle([S(x - w / 2), S(y0), S(x + w / 2), S(y0 + ln)], radius=S(w / 2), fill=goo)
        d.line([S(x - w / 4), S(y0 + 1), S(x - w / 4), S(y0 + ln - 1.5)], fill=goo_hi, width=round(S(0.5)))
        ell(x, y0 + ln - w / 2, w * 0.62, w * 0.62, fill=goo)
    ell(cx - 8, top - 0.2, 3.2, 1.0, fill=goo_hi)
    im = big.resize((W, H), Image.LANCZOS)
    im, pad = pack_assets.ink(im)
    im, off = pack_assets.trim(im)
    return im, (round(cx) + pad - off[0], round(bot) + pad - off[1])


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import pack_hero

    dst = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets')
    atlas = json.load(open(os.path.join(dst, 'atlas.json')))
    sprites = []
    for n in NAMES:
        pi, x, y, w, h, ox, oy = atlas['frames'][n][:7]
        im = Image.open(os.path.join(dst, f'atlas{pi}.png')).convert('RGBA').crop((x, y, x + w, y + h))
        sprites.append((n, metalise(n, im), (ox, oy)))
    drum, anchor = waste_drum()
    sprites.append(('prop_barrel', drum, anchor))
    if sys.argv[1:2] == ['preview']:
        bg = Image.new('RGBA', (560, 150), (226, 232, 240, 255))
        x = 6
        for n, im, _ in sprites:
            big = im.resize((im.width * 2, im.height * 2), Image.LANCZOS)
            bg.alpha_composite(big, (x, 140 - big.height))
            x += big.width + 12
        bg.save(sys.argv[2])
    else:
        pack_hero.append(dst, sprites, {}, 3)  # pack_assets.GAP
