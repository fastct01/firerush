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

It also draws log_bare_x/_y, the pack's logs without their snow, for the stack carried on the back.

Run on its own (python3 tools/pack_hero.py, or ... pack_hero.py logs for just the logs) it adds
these frames to the atlas already in public/assets: they go into free space on the last page of
the base atlas, and nothing that is there moves.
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
    # The hero's armour (2026-11-30): every frame drawn from this rig wears it (hero_armour.py; once per module).
    import hero_armour
    hero_armour.patch(characters)
    return characters


def _rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _raster(svg, scale=1):
    """One frame of the rig as an image the size of BOX, at `scale` x pack px (1 for the atlas)."""
    x0, y0, x1, y1 = BOX
    S = SS * scale
    W, H = (x1 - x0) * S, (y1 - y0) * S
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    at = lambda x, y: ((x - x0) * S, (y - y0) * S)
    for kind, shape, fill, k in svg.els:
        if kind == 'poly':
            q = [at(*p) for p in shape]
            c = _rgb(fill) + (255,)
            d.polygon(q, fill=c)
            if k:  # the hairline in the face's own colour that closes the seams between faces
                d.line(q + [q[0]], fill=c, width=max(1, round(k * S)), joint='curve')
        elif kind == 'line':
            d.line([at(*p) for p in shape], fill=_rgb(fill) + (255,), width=max(1, round(k * S)), joint='curve')
        else:
            cx, cy, rx, ry = shape
            px, py = at(cx, cy)
            if fill in svg.grads:
                # The soft ground shadow: alpha along the gradient's stops, across the ellipse.
                stops = svg.grads[fill]
                yy, xx = np.mgrid[0:H, 0:W]
                r = np.hypot((xx + 0.5 - px) / (rx * S), (yy + 0.5 - py) / (ry * S))
                a = np.interp(r, [s[0] for s in stops], [s[2] for s in stops], right=0.0)
                layer = np.zeros((H, W, 4), np.uint8)
                layer[..., :3] = _rgb(stops[0][1])
                layer[..., 3] = np.clip(a * 255, 0, 255).astype(np.uint8)
                im.alpha_composite(Image.fromarray(layer, 'RGBA'))
            else:
                layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
                ImageDraw.Draw(layer).ellipse((px - rx * S, py - ry * S, px + rx * S, py + ry * S), fill=_rgb(fill) + (round(255 * k),))
                im.alpha_composite(layer)
            d = ImageDraw.Draw(im)
    return im.resize(((x1 - x0) * scale, (y1 - y0) * scale), Image.LANCZOS)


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


# The hero's own sheets, as the pack's build_set makes them (rows the 8 facings S..SE, columns the frames), drawn here
# so the hero wears his armour (hero_armour.py); the pack's pre-rendered char_hero_* PNGs are not used any more.
HERO_ANIMS = (('idle', 4, 5, True), ('walk', 8, 10, True), ('carry', 8, 10, True), ('work', 6, 10, False), ('thrust', 6, 10, False))


def hero_sprites(src, ink, trim):
    """([(name, image, (ox, oy))], {sheet: info}): char_hero_idle/walk/carry/work/thrust and the still char_hero
    (idle, facing SE), with the armour."""
    characters = _rig(src)
    sprites, sheets = [], {}
    ox, oy = -BOX[0], -BOX[1]
    for anim, n, fps, loop in HERO_ANIMS:
        for r in range(8):
            for f in range(n):
                im, pad = ink(_raster(characters.human_frame('hero', characters.HEAD[r], anim, f, n)))
                fr, off = trim(im)
                sprites.append((f'char_hero_{anim}:{r * n + f}', fr, (ox + pad - off[0], oy + pad - off[1])))
        sheets[f'char_hero_{anim}'] = {'cols': n, 'rows': 8, 'fps': fps, 'loop': loop, 'dirs': True}
    im, pad = ink(_raster(characters.human_frame('hero', characters.HEAD[7], 'idle', 0, 4)))
    fr, off = trim(im)
    sprites.append(('char_hero', fr, (ox + pad - off[0], oy + pad - off[1])))
    return sprites, sheets


def bare_logs(src, ink, trim):
    """[(name, image, (ox, oy))]: the pack's log_single_x/_y drawn without their snow, for the logs
    carried on the back (scene.ts pushPile). Same rod, bark, shadow and anchor as the pack's own."""
    characters = _rig(src)
    nature = sys.modules['nature']
    length, r = 1.0, 0.11  # nature.log's defaults
    sprites = []
    for axis in 'xy':
        s = characters.Svg()
        p0, p1 = ((-length / 2, 0, r), (length / 2, 0, r)) if axis == 'x' else ((0, -length / 2, r), (0, length / 2, r))
        nature.shadow(s, 0, 0, length * 0.45, r * 1.5, op=0.3)
        nature.rod(s, p0, p1, r, nature.BARK, segs=20, end=nature.END, snow=False)
        im, pad = ink(_raster(s))
        fr, off = trim(im)
        sprites.append((f'log_bare_{axis}', fr, (-BOX[0] + pad - off[0], -BOX[1] + pad - off[1])))
    return sprites


# The hero building and mining (2026-11-28, the user asked for a hammer when building and a pick when mining
# coal; both had used the pack's generic "work" swing, and mining the axe spin): two more tools for the pack's
# rig, a builder's hammer and a pickaxe, each with its own swing, in the pack's 8 facings x 6 frames.
SWINGS = {  # per frame: the arm's angle (degrees, up from level) and how far the body leans into it
    'hammer': ([40, 90, 125, 55, -20, 10], [0, -0.02, -0.03, 0.03, 0.06, 0.02]),
    'pick': ([15, 95, 150, 85, -45, -20], [0, -0.03, -0.05, 0.03, 0.09, 0.03]),
}
TOOL_SRC = """            if C['tool'] in ('hammer', 'pick') and anim in ('hammer', 'pick'):
                reach = 0.24 if C['tool'] == 'hammer' else 0.36
                tip = (hd[0] + reach * tx, hd[1], hd[2] + reach * tz); butt = (hd[0] - 0.07 * tx, hd[1], hd[2] - 0.07 * tz)
                def tool(sv, tip=tip, butt=butt, tx=tx, tz=tz, kind=C['tool']):
                    rod(sv, w(butt), w(tip), 0.017, '#a8743f', segs=6, rings=False)
                    px, pz = -tz, tx
                    if kind == 'hammer':
                        a = (tip[0] - 0.07 * px, tip[1], tip[2] - 0.07 * pz); b = (tip[0] + 0.06 * px, tip[1], tip[2] + 0.06 * pz)
                        rod(sv, w(a), w(b), 0.042, '#8d97a8', segs=8, rings=False, end='#c9d1dc')
                    else:
                        a = (tip[0] - 0.18 * px - 0.04 * tx, tip[1], tip[2] - 0.18 * pz - 0.04 * tz)
                        b = (tip[0] + 0.15 * px - 0.04 * tx, tip[1], tip[2] + 0.15 * pz - 0.04 * tz)
                        rod(sv, w(a), w(tip), 0.022, '#8d97a8', segs=6, rings=False)
                        rod(sv, w(tip), w(b), 0.022, '#8d97a8', segs=6, rings=False)
                rig.part(lerp(hd, tip, 0.6), tool, bias=-0.01)
"""


def _tool_pose(anim, f):
    angs, leans = SWINGS[anim]
    a = math.radians(angs[f])
    p = dict(lf=0, rf=0, ll=0, rl=0, bob=[0, 0.01, 0.015, 0, -0.012, 0][f], lean=leans[f])
    p['ra'] = (0.2 * math.cos(a) + 0.02, -0.21, 0.5 + 0.2 * math.sin(a))
    p['tool'] = (math.cos(a + 0.5), math.sin(a + 0.5))
    # The hammer is one-handed; the pick takes both hands, the left one lower on the handle.
    p['la'] = (0.06 + p['lean'], 0.2, 0.32) if anim == 'hammer' else (0.14 * math.cos(a) + 0.04, -0.08, 0.46 + 0.14 * math.sin(a))
    return p


def tool_sprites(src, ink, trim):
    """([(name, image, (ox, oy))], {sheet: info}): char_hero_hammer and char_hero_pick, the hero swinging a
    builder's hammer and a pickaxe, rows the 8 facings as the pack's sheets (S, SW, W, NW, N, NE, E, SE)."""
    import inspect
    characters = _rig(src)
    code = inspect.getsource(characters.human_frame)
    anchor = "            if C['tool'] == 'spear' and anim != 'carry':"
    if code.count(anchor) != 1:
        raise SystemExit('The pack\'s human_frame has changed: tool_sprites needs updating.')
    frame0, pose0 = characters.human_frame, characters.human_pose
    exec(compile(code.replace(anchor, TOOL_SRC + anchor), characters.__file__, 'exec'), characters.__dict__)
    characters.human_pose = lambda anim, f, n: _tool_pose(anim, f) if anim in SWINGS else pose0(anim, f, n)
    characters.HERO_TOOL.update(hammer='hammer', pick='pick')
    sprites, sheets = [], {}
    ox, oy = -BOX[0], -BOX[1]
    try:
        for anim in SWINGS:
            for r in range(8):
                for f in range(6):
                    im, pad = ink(_raster(characters.human_frame('hero', characters.HEAD[r], anim, f, 6)))
                    fr, off = trim(im)
                    sprites.append((f'char_hero_{anim}:{r * 6 + f}', fr, (ox + pad - off[0], oy + pad - off[1])))
            sheets[f'char_hero_{anim}'] = {'cols': 6, 'rows': 8, 'fps': 10, 'loop': False, 'dirs': True}
    finally:
        characters.human_frame, characters.human_pose = frame0, pose0
        for k in SWINGS:
            characters.HERO_TOOL.pop(k, None)
    return sprites, sheets


PORTRAIT_SCALE = 3  # pack px per portrait px; the Character panel shows it about 88 px tall (176 on a 2x screen)


def portraits(src, ink_rgb, ink_r):
    """{kind: image}: every character's still (the pack's char_<kind>: idle, facing SE) drawn at
    PORTRAIT_SCALE x pack px for the Character panel, outlined like the world sprites (ink_r pack px,
    so the same weight at any size) and trimmed. The atlas copy is drawn at half size and looked soft
    blown up in the panel (the user, 2026-11-29: "improve the quality of the avatar")."""
    characters = _rig(src)
    out = {}
    r = ink_r * PORTRAIT_SCALE
    for kind in characters.HUMANS:
        raw = _raster(characters.human_frame(kind, characters.HEAD[7], 'idle', 0, 4), PORTRAIT_SCALE)
        pad = r + 2
        w, h = raw.width + 2 * pad, raw.height + 2 * pad
        body = Image.new('RGBA', (w, h), (0, 0, 0, 0))
        body.paste(raw, (pad, pad))
        # The outline round the solid parts only (the soft ground shadow stays unoutlined), as pack_assets.ink.
        solid = body.getchannel('A').point(lambda a: max(0, min(255, (a - 120) * 4)))
        yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
        disk = np.argwhere(xx * xx + yy * yy <= (r + 0.4) ** 2) - r
        m = np.asarray(solid)
        grown = np.zeros_like(m)
        for dy, dx in disk:
            grown = np.maximum(grown, np.roll(np.roll(m, dy, 0), dx, 1))
        im = Image.new('RGBA', (w, h), tuple(ink_rgb) + (0,))
        im.putalpha(Image.fromarray(grown, 'L'))
        im.alpha_composite(body)
        out[kind] = im.crop(im.getbbox())
    return out


def _pad(im, pad, size):
    out = Image.new('L', size, 0)
    out.paste(im, (pad, pad))
    return out


def append(dst, sprites, sheets, gap):
    """Add the frames to the atlas in `dst` without re-packing it: below everything on the last page
    of the base atlas (the mutant pack's pages after it are replaced whenever pack_mutants.py runs)."""
    path = os.path.join(dst, 'atlas.json')
    atlas = json.load(open(path))
    last = atlas.get('addons', {}).get('mutants', {}).get('firstPage', atlas['pages']) - 1
    page = Image.open(os.path.join(dst, f'atlas{last}.png')).convert('RGBA')
    names = {s[0] for s in sprites}
    for name in [k for k in atlas['frames'] if k in names]:  # run before: take the old ones off
        pi, x, y, w, h = atlas['frames'].pop(name)[:5]
        if pi == last:
            page.paste((0, 0, 0, 0), (x, y, x + w, y + h))
        # On an earlier page the old pixels stay as dead space (that page is not rewritten); a re-pack drops them.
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

    args = [a for a in sys.argv[1:] if a not in ('logs', 'portraits', 'armour')]
    pack = args[0] if args else os.path.expanduser('~/Downloads/firerush_asset_pack')
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets')
    if 'portraits' in sys.argv[1:]:  # python3 tools/pack_hero.py portraits: public/assets/ui/portrait_<kind>.png
        for kind, im in portraits(pack, pack_assets.INK, pack_assets.INK_R).items():
            im.save(os.path.join(out, 'ui', f'portrait_{kind}.png'), optimize=True)
            print(f'portrait_{kind}.png', im.size)
        raise SystemExit
    if 'logs' in sys.argv[1:]:  # python3 tools/pack_hero.py logs: just the snow-free carried logs
        append(out, bare_logs(pack, pack_assets.ink, pack_assets.trim), {}, pack_assets.GAP)
    elif 'armour' in sys.argv[1:]:  # python3 tools/pack_hero.py armour: every hero frame again, armoured, + his portrait
        frames, sheets = hero_sprites(pack, pack_assets.ink, pack_assets.trim)
        for more in (spin_sprites, tool_sprites):
            f2, s2 = more(pack, pack_assets.ink, pack_assets.trim)
            frames += f2
            sheets.update(s2)
        append(out, frames, sheets, pack_assets.GAP)
        portraits(pack, pack_assets.INK, pack_assets.INK_R)['hero'].save(os.path.join(out, 'ui', 'portrait_hero.png'), optimize=True)
        print('portrait_hero.png')
    else:
        append(out, *spin_sprites(pack, pack_assets.ink, pack_assets.trim), pack_assets.GAP)
