"""
The hero's spin pose (called from pack_assets.py): the body the game turns under the axe when
you fell a tree or fight (scene.ts pushSpin).

The pack has no pose with the arms held out, so the spin had the axe floating beside a body
whose arms hung down. This draws one from the pack's own rig (source/characters.py): both
fists out in front on a handle held level, leaning back against its weight, the feet shuffling
round as the body turns. Sixteen headings, a full turn in steps of 22.5 degrees:

  char_hero_spin:<j>        the body; j * 22.5 degrees is the way it faces on screen
                            (0 = right, clockwise, so 4 faces the camera)
  char_hero_spin_hands:<j>  just its two mittens with their outline, on the same anchor: the
                            game draws the axe over the body and these over the handle, so
                            the hands close round it

The pack is authored as SVG and rasterised with rsvg-convert; this draws the same shapes with
Pillow at 4x supersampling instead (flat polygons, a few ellipses and the soft ground shadow
are all a character needs), which comes out the same as the pack's own PNGs.

Run on its own (python3 tools/pack_hero.py) it adds just these frames to the atlas already in
public/assets: they go into free space on the last page, and nothing that is there moves.
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

SS = 4
TAU = 2 * math.pi
HEADINGS = 16
BOX = (-72, -112, 72, 32)  # pack px round the feet; frames are trimmed afterwards
# The two fists, out along the way the body faces, and their height (world units: 1 = a tile).
# scene.ts has the same grip in game px (SPIN_GRIP): radius = 32 * sqrt(2) * GRIP[0], height = 32 * GRIP_Z.
GRIP = (0.25, 0.33)
GRIP_Z = 0.47
MARK = '#ff00ff'  # the gloves are drawn in this to find them (see _mittens)


def _rig(src):
    """The pack's character rig, with its Svg swapped for one that keeps the shapes."""
    path = os.path.join(src, 'source')
    keep = sys.dont_write_bytecode
    sys.dont_write_bytecode = True  # the pack is not ours to write into
    sys.path.insert(0, path)
    try:
        import iso
        import characters
    finally:
        sys.path.remove(path)
        sys.dont_write_bytecode = keep

    class Ops(iso.Svg):
        def __init__(self):
            super().__init__()
            self.grads = {}

        def merge(self, other):
            super().merge(other)
            self.grads.update(other.grads)

        def poly2(self, pts, fill, stroke='seam', sw=0.9, op=None, extra=''):
            for x, y in pts:
                self.ext(x, y)
            self.els.append(('poly', list(pts), fill, sw if stroke == 'seam' else 0))

        def line2(self, pts, stroke, sw=1.5, op=None, cap='round', close=False):
            for x, y in pts:
                self.ext(x, y, sw)
            self.els.append(('line', list(pts), stroke, sw))

        def ellipse(self, cx, cy, rx, ry, fill, op=None, extra=''):
            self.ext(cx - rx, cy - ry)
            self.ext(cx + rx, cy + ry)
            self.els.append(('ellipse', (cx, cy, rx, ry), fill, 1 if op is None else op))

        def rad(self, stops, **kw):
            key = f'grad:{id(self)}:{len(self.grads)}'
            self.grads[key] = stops
            return key

    characters.Svg = Ops
    return characters


def _rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _raster(svg):
    """One frame of the rig as an image the size of BOX (1x pack px)."""
    x0, y0, x1, y1 = BOX
    W, H = (x1 - x0) * SS, (y1 - y0) * SS
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    at = lambda x, y: ((x - x0) * SS, (y - y0) * SS)
    for kind, shape, fill, k in svg.els:
        if kind == 'poly':
            q = [at(*p) for p in shape]
            c = _rgb(fill) + (255,)
            d.polygon(q, fill=c)
            if k:  # the hairline in the face's own colour that closes the seams between faces
                d.line(q + [q[0]], fill=c, width=max(1, round(k * SS)), joint='curve')
        elif kind == 'line':
            d.line([at(*p) for p in shape], fill=_rgb(fill) + (255,), width=max(1, round(k * SS)), joint='curve')
        else:
            cx, cy, rx, ry = shape
            px, py = at(cx, cy)
            if fill in svg.grads:
                # The soft ground shadow: alpha along the gradient's stops, across the ellipse.
                stops = svg.grads[fill]
                yy, xx = np.mgrid[0:H, 0:W]
                r = np.hypot((xx + 0.5 - px) / (rx * SS), (yy + 0.5 - py) / (ry * SS))
                a = np.interp(r, [s[0] for s in stops], [s[2] for s in stops], right=0.0)
                layer = np.zeros((H, W, 4), np.uint8)
                layer[..., :3] = _rgb(stops[0][1])
                layer[..., 3] = np.clip(a * 255, 0, 255).astype(np.uint8)
                im.alpha_composite(Image.fromarray(layer, 'RGBA'))
            else:
                layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
                ImageDraw.Draw(layer).ellipse((px - rx * SS, py - ry * SS, px + rx * SS, py + ry * SS), fill=_rgb(fill) + (round(255 * k),))
                im.alpha_composite(layer)
            d = ImageDraw.Draw(im)
    return im.resize((x1 - x0, y1 - y0), Image.LANCZOS)


def _spin_pose(f):
    a = TAU * f / 8  # two shuffles of the feet in a full turn
    return dict(lf=0.07 * math.sin(a), rf=-0.07 * math.sin(a), ll=0.04 * max(0, math.cos(a)), rl=0.04 * max(0, -math.cos(a)),
                la=(GRIP[0], 0.02, GRIP_Z), ra=(GRIP[1], -0.02, GRIP_Z), bob=0, lean=-0.05, tool=None)


def _mittens(marked):
    """Where the gloves show, from a frame drawn with them in MARK (no other part of the hero is magenta)."""
    px = np.asarray(marked).astype(int)
    hit = (np.minimum(px[..., 0], px[..., 2]) - px[..., 1] > 90) & (px[..., 3] > 128)
    return Image.fromarray((hit * 255).astype(np.uint8), 'L')


def spin_sprites(src, ink, trim):
    """([(name, image, (ox, oy))], {sheet: info}) for the atlas."""
    characters = _rig(src)
    pose = characters.human_pose
    hero = characters.HUMANS['hero']
    characters.human_pose = lambda anim, f, n: _spin_pose(f) if anim == 'spin' else pose(anim, f, n)
    sprites = []
    ox, oy = -BOX[0], -BOX[1]
    try:
        for j in range(HEADINGS):
            # Screen angle a (on the game's flattened circle) is world heading a - 45 degrees.
            heading = math.radians(360 / HEADINGS * j - 45)
            raw = _raster(characters.human_frame('hero', heading, 'spin', j, HEADINGS))
            characters.HUMANS['hero'] = dict(hero, gloves=MARK)
            mask = _mittens(_raster(characters.human_frame('hero', heading, 'spin', j, HEADINGS)))
            characters.HUMANS['hero'] = hero
            body, pad = ink(raw)
            # The mittens of the outlined frame: their own pixels, and the ink round them where it
            # lies outside the body (so no ring is drawn across the wrists).
            placed = _pad(mask, pad, body.size)
            grown = lambda r: placed.filter(ImageFilter.MaxFilter(2 * r + 1))
            solid = _pad(raw.getchannel('A').point(lambda v: 255 if v > 128 else 0), pad, body.size)
            keep = ImageChops.lighter(grown(1), ImageChops.multiply(grown(pad), ImageChops.invert(solid)))
            hands = body.copy()
            hands.putalpha(ImageChops.multiply(body.getchannel('A'), keep))
            for name, im in ((f'char_hero_spin:{j}', body), (f'char_hero_spin_hands:{j}', hands)):
                fr, off = trim(im)
                sprites.append((name, fr, (ox + pad - off[0], oy + pad - off[1])))
    finally:
        characters.human_pose = pose
        characters.HUMANS['hero'] = hero
    info = {'cols': 1, 'rows': HEADINGS, 'fps': 10, 'loop': True, 'dirs': True}
    return sprites, {'char_hero_spin': dict(info), 'char_hero_spin_hands': dict(info)}


def _pad(im, pad, size):
    out = Image.new('L', size, 0)
    out.paste(im, (pad, pad))
    return out


def append(dst, sprites, sheets, gap):
    """Add the frames to the atlas in `dst` without re-packing it: below everything on its last page."""
    path = os.path.join(dst, 'atlas.json')
    atlas = json.load(open(path))
    last = atlas['pages'] - 1
    page = Image.open(os.path.join(dst, f'atlas{last}.png')).convert('RGBA')
    names = {s[0] for s in sprites}
    for name in [k for k in atlas['frames'] if k in names]:  # run before: take the old ones off
        pi, x, y, w, h = atlas['frames'].pop(name)[:5]
        if pi != last:
            raise SystemExit(f'{name} is on page {pi}, not the last one: re-pack with pack_assets.py')
        page.paste((0, 0, 0, 0), (x, y, x + w, y + h))
    size = atlas['page']
    top = max((f[2] + f[4] for f in atlas['frames'].values() if f[0] == last), default=0) + gap
    x, y, row = 1, top, 0
    for name, im, (ox, oy) in sorted(sprites, key=lambda s: -s[1].height):
        if x + im.width + gap > size:
            x, y, row = 1, y + row + gap, 0
        if y + im.height + 1 > size:
            raise SystemExit('No room left on the last page: re-pack with pack_assets.py')
        page.paste(im, (x, y))
        atlas['frames'][name] = [last, x, y, im.width, im.height, ox, oy]
        x += im.width + gap
        row = max(row, im.height)
    atlas['sheets'].update(sheets)
    page.save(os.path.join(dst, f'atlas{last}.png'), optimize=True)
    json.dump(atlas, open(path, 'w'), separators=(',', ':'))
    print(f'{len(sprites)} frames added to atlas{last}.png, rows {top}..{y + row}')


if __name__ == '__main__':
    import pack_assets

    pack = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/Downloads/firerush_asset_pack')
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets')
    append(out, *spin_sprites(pack, pack_assets.ink, pack_assets.trim), pack_assets.GAP)
