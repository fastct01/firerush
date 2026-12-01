"""The redesigned buildings (the user's firerush_buildings_redesign, 2026-11-30: "implement all of those with accuracy and
make sure the graphics and textures fit the rest of the game, ... how they should rotate"), as atlas frames.

Source: tools/buildings/svg/<name>.svg, the user's drawings (flat lists of <path>/<circle> in a 512-unit 2:1 iso
projection; each drawn to fill its own canvas, so each gets its own scale to fit its game footprint). Every frame is:

  * the drawing's colour pass (its outline under-layer and its baked glow circles dropped), rendered at 4x by headless
    Chromium and scaled down (LANCZOS) to the pack's 1x (atlas px; a tile diamond is 128 x 64), then given the pack's
    own INK outline (pack_assets.ink) and the soft navy contact shadow of the pack's sprites, so it sits among them;
  * anchored at its footprint's back corner (isoX(x, y), isoY(x, y)) like the old building sprites;
  * for the buildings that turn (game/orient.ts), mirrored as `<name>_m`: the geometry mirrored about the back corner's
    vertical (world x <-> y; anchor x becomes w - ax) and re-lit so the light still comes from the left (planar faces
    swap their lit/shaded tone, linear gradients turn round).

The palisade is cut into a seamless one-tile segment (posts and sign removed, long faces flattened), a post (drawn on
every wall tile) and an end cap for its visible (+x / +y) loose end, keeping the drawing's own outlines (an INK rim
round a segment would show at every joint) at the pack's outline width; the gate comes closed and open (shutter
removed), along x and y; the campfire is a burner base, lit (embers, lamps) or cold, over which the game draws its
own animated flame at extra.fire_at.

Per frame, atlas.json `extra` (pack px from the anchor): footprint [w, h]; smoke_at (chimney mouths); fire_at
(campfire); door {side 'x'|'y', at} as drawn (from config.ts BUILDINGS[t].door; mirrored for _m); lights [{at, r,
color, a, when}] measured from the drawing's own glow circles (windows, lamps, beacons), which the game draws as
glows at night.

    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/pack_buildings.py            # frames -> tools/buildings/frames
    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/pack_buildings.py --install  # ... and into public/assets

--install inserts a new base atlas page in front of the mutant pages the first time (renaming atlas{P..} up by one;
atlas.json addons.buildings records it) and appends the frames there (pack_hero.append), then writes their extra.
tools/pack_assets.py appends tools/buildings/frames on a full re-pack, so Chromium is only needed to regenerate them.
Needs Pillow and a Chromium headless shell ($CHROME, or the newest one in Playwright's cache).
"""
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROOT = os.path.dirname(HERE)
SRC = os.path.join(HERE, 'buildings', 'svg')
FRAMES = os.path.join(HERE, 'buildings', 'frames')
SS = 4                       # render supersampling
INK_HEX = '#161a26'          # pack_assets.INK
OUTLINE_PX = 3.4             # wanted outline reach outside a shape, 1x px (pack_assets INK_R 3 + 0.4)
WALL_S = 64 / 174.92         # the palisade's bay = one tile; the gate shares it so their heights match


def circ(ca, cb, r):
    return (ca - r, ca + r, cb - r, cb + r)


# Per drawing, in SVG ground units (a = game x, b = game y; screen X = a - b, Y = (a + b) / 2): the game type, its
# footprint, the box the drawing must fit in (strictly inside the footprint), the body that casts the contact shadow,
# an optional fixed scale (centred), elements to drop, the chimney mouth, and when its lights glow.
SPECS = {
    'tent':        dict(type='tent', fp=(2, 2), fit=(373.86, 577.34, 87.34, 398.37), body=(373.86, 577.34, 87.34, 343.14),
                        lights='occupied'),
    'greenhouse':  dict(type='greenhouse', fp=(2, 2), fit=(274.48, 640.02, 28.35, 345.33), body=circ(432.97, 186.84, 158.49),
                        smoke=(246.13, 104.91), lights='working'),
    'lumber_camp': dict(type='sawmill', fp=(3, 2), fit=(293.05, 575.47, 85.47, 271.05), body=(293.05, 575.47, 85.47, 271.05)),
    'storage':     dict(type='storage', fp=(3, 3), fit=(295.85, 628.89, 82.30, 334.80), body=(295.85, 557.07, 82.30, 273.85),
                        lights='night'),
    'log_cabin':   dict(type='cabin', fp=(2, 2), fit=(307.30, 578.35, 74.70, 285.30), body=(307.30, 564.70, 74.70, 285.30),
                        smoke=(170.82, 102.73), lights='occupied'),
    'yurt':        dict(type='yurt', fp=(2, 2), fit=(387.27, 641.99, 131.27, 405.00), body=circ(514.63, 258.63, 127.36),
                        smoke=(256.0, 33.75), lights='occupied'),
    'cookhouse':   dict(type='cookhouse', fp=(3, 2), fit=(362.19, 685.57, 179.80, 330.15), body=(362.19, 656.65, 179.80, 330.15),
                        smoke=(161.35, 39.08), lights='working'),
    # Round: no mirror. A little under the full 2x2 (0.809) so it doesn't tower over the camp: plinth r 0.95 tile.
    'watchtower':  dict(type='watchtower', fp=(2, 2), fit=circ(562.08, 306.08, 79.08), body=circ(562.08, 306.08, 79.08),
                        scale=0.77, lights='night'),
    'gate':        dict(type='gate', fp=(2, 1), fit=(339.44, 692.34, 232.10, 287.66), body=(339.44, 692.34, 232.10, 287.66),
                        scale=WALL_S, lights='night'),
    # The burner pad fitted to the tile's inscribed circle; the log stump seat (outside the tile) and the pipe's ground
    # stub (just past the +x edge) are left out.
    'campfire':    dict(type='campfire', fp=(1, 1), fit=circ(553.92, 266.59, 112.79), body=circ(553.92, 266.59, 112.79),
                        drop=[2, 3, 4, 5] + list(range(38, 45))),
}
GAME_NAME = {'tent': 'tent', 'greenhouse': 'greenhouse', 'lumber_camp': 'sawmill', 'storage': 'storage', 'log_cabin': 'cabin',
             'yurt': 'yurt', 'cookhouse': 'cookhouse', 'watchtower': 'watchtower'}
TURNS = {'tent', 'greenhouse', 'lumber_camp', 'storage', 'log_cabin', 'yurt', 'cookhouse'}
# Door data as drawn (keep in step with src/game/config.ts BUILDINGS[t].door).
DOORS = {'tent': ('y', 0.5), 'yurt': ('y', 0.55), 'log_cabin': ('x', 0.5), 'greenhouse': ('x', 0.5), 'cookhouse': ('x', 0.5),
         'storage': ('y', 0.34)}

# ---------------------------------------------------------------------------------------------------- SVG helpers
_EL = re.compile(r'<(path|circle)\b[^>]*/>', re.S)
_ALLOWED = {'svg', 'defs', 'linearGradient', 'radialGradient', 'stop', 'path', 'circle'}


def load(name):
    svg = open(os.path.join(SRC, name + '.svg')).read()
    tags = set(re.findall(r'<([a-zA-Z]+)', svg))
    assert tags <= _ALLOWED, f'{name}: unexpected tags {tags - _ALLOWED}'
    assert not re.search(r'href|script|on\w+=|<style|foreignObject', svg, re.I), name
    i = svg.find('</defs>') + len('</defs>')
    head, body = svg[:i], svg[i:]
    els = [m.group(0) for m in _EL.finditer(body)]
    assert _EL.sub('', body).strip() == '</svg>', name
    return head, els


def build(head, els):
    return head + ''.join(els) + '</svg>'


def outline_count(els):
    """The outline under-layer: the first elements, filled and stroked #1f2142 at width >= 9.9."""
    n = 0
    for e in els:
        m = re.search(r'stroke-width="([\d.]+)"', e)
        if 'fill="#1f2142" stroke="#1f2142"' in e and m and float(m.group(1)) >= 9.9:
            n += 1
        else:
            break
    return n


def glow_idx(els):
    return [k for k, e in enumerate(els) if e.startswith('<circle') and 'url(#g' in e]


def colour_pass(name, drop=(), keep=None, outline=False):
    """Element strings of the drawing: the colour pass (or everything if outline), glows and `drop` removed."""
    head, els = load(name)
    n = outline_count(els)
    gone = set(glow_idx(els)) | set(drop) | set(SPECS.get(name, {}).get('drop', []))
    keepset = set(range(len(els))) if keep is None else set(keep)
    return head, [e for k, e in enumerate(els) if k in keepset and k not in gone and (outline or k >= n)]


# --------------------------------------------------------------------------------------------- mirror + re-light
_DARK = (0.81, 0.81, 0.835)   # the shaded (+x) face's tone relative to the lit (+y) one


def _scale_hex(h, k):
    r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)
    return '#%02x%02x%02x' % tuple(max(0, min(255, round(v * f))) for v, f in zip((r, g, b), k))


def _face(d):
    """'+y' (lit, lower left) or '+x' (shaded, lower right) for a vertical planar quad, else None."""
    if re.search(r'[QC]', d):
        return None
    nums = [float(v) for v in re.findall(r'-?\d+\.?\d*', d)]
    pts = list(zip(nums[0::2], nums[1::2]))
    if len(pts) != 4:
        return None
    e = [(pts[(i + 1) % 4][0] - pts[i][0], pts[(i + 1) % 4][1] - pts[i][1]) for i in range(4)]
    sl = [dy / dx for dx, dy in e if abs(dx) >= 0.01]
    if sum(1 for dx, _ in e if abs(dx) < 0.01) == 2 and len(sl) == 2 and all(abs(abs(v) - 0.5) < 0.02 for v in sl) and sl[0] * sl[1] > 0:
        return '+y' if sl[0] > 0 else '+x'
    return None


def mirrored(head, els):
    """The drawing mirrored about the canvas centre (x -> 512 - x) and re-lit from the left."""
    grads = {m.group(2): m.group(1) for m in re.finditer(r'(<linearGradient id="(\w+)".*?</linearGradient>)', head, re.S)}
    made, out = {}, []
    for e in els:
        if e.startswith('<path'):
            fc = _face(re.search(r' d="([^"]*)"', e).group(1))
            if fc:
                k = _DARK if fc == '+y' else tuple(1 / v for v in _DARK)
                tag = 'd' if fc == '+y' else 'l'

                def sub(m, k=k, tag=tag):
                    f = m.group(1)
                    g = re.match(r'url\(#(\w+)\)', f)
                    if g and g.group(1) in grads:
                        nid = g.group(1) + tag
                        if nid not in made:
                            src = grads[g.group(1)].replace(f'id="{g.group(1)}"', f'id="{nid}"')
                            made[nid] = re.sub(r'stop-color="(#[0-9a-fA-F]{6})"', lambda q: f'stop-color="{_scale_hex(q.group(1), k)}"', src)
                        return f'fill="url(#{nid})"'
                    if f.startswith('#') and len(f) == 7:
                        return f'fill="{_scale_hex(f, k)}"'
                    return m.group(0)
                e = re.sub(r'fill="([^"]*)"', sub, e, count=1)
        out.append(e)
    head = head.replace('</defs>', ''.join(made.values()) + '</defs>')
    head = re.sub(r'x1="0" y1="0" x2="1"', 'x1="1" y1="0" x2="0"', head)   # gradients fall off from the left again
    return head, ['<g transform="translate(512 0) scale(-1 1)">'] + out + ['</g>']


# ----------------------------------------------------------------------------------------------------- rendering
def chrome():
    exe = os.environ.get('CHROME') or (sorted(glob.glob(os.path.expanduser(
        '~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell'))) or [None])[-1]
    if not exe:
        raise SystemExit('no headless Chromium: set $CHROME')
    return exe


def render(svg, s):
    """The 512-unit drawing at s px per unit: a ceil(512 s) square image, the canvas origin unchanged."""
    T = math.ceil(512 * s)
    d = tempfile.mkdtemp()
    try:
        open(os.path.join(d, 'a.svg'), 'w').write(svg)
        open(os.path.join(d, 'a.html'), 'w').write(
            '<!DOCTYPE html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}'
            f'img{{display:block;width:{512 * s * SS}px;height:{512 * s * SS}px}}</style></head><body><img src="a.svg"></body></html>')
        out = os.path.join(d, 'a.png')
        subprocess.run([chrome(), '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', f'--user-data-dir={d}/prof',
                        '--default-background-color=00000000', '--force-device-scale-factor=1', f'--window-size={T * SS},{T * SS}',
                        f'--screenshot={out}', 'file://' + os.path.join(d, 'a.html')], check=True, capture_output=True, timeout=120)
        return Image.open(out).convert('RGBA').resize((T, T), Image.LANCZOS)
    finally:
        shutil.rmtree(d, ignore_errors=True)


def shadow(size, pts, blur=7, alpha=118, grow=1.10):
    """The pack sprites' soft navy contact shadow ((43, 57, 106), peak alpha ~0.46) under a ground polygon (px)."""
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon([(cx + (x - cx) * grow, cy + (y - cy) * grow) for x, y in pts], fill=alpha)
    sh = Image.new('RGBA', size, (43, 57, 106, 0))
    sh.putalpha(m.filter(ImageFilter.GaussianBlur(blur)))
    return sh


def fit(spec):
    """Scale (px per unit) and the footprint's back corner (A0, B0) in ground units: the fit box centred in it."""
    w, h = spec['fp']
    a0, a1, b0, b1 = spec['fit']
    s = spec.get('scale') or min(w * 64 / (a1 - a0), h * 64 / (b1 - b0))
    return s, ((a0 + a1) / 2 - w * 32 / s, (b0 + b1) / 2 - h * 32 / s)


def ground_pts(spec, s, flip):
    a0, a1, b0, b1 = spec['body']
    if spec['type'] in ('greenhouse', 'watchtower', 'yurt', 'campfire'):
        ca, cb, r = (a0 + a1) / 2, (b0 + b1) / 2, (a1 - a0) / 2
        pts = [(ca + r * math.cos(2 * math.pi * i / 48), cb + r * math.sin(2 * math.pi * i / 48)) for i in range(48)]
    else:
        pts = [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
    scr = [(a - b, (a + b) / 2) for a, b in pts]
    return [((512 - X if flip else X) * s, Y * s) for X, Y in scr]


def finish(im, anchor, pts=None):
    """INK outline, contact shadow, trim; returns (image, anchor) in the trimmed frame (px)."""
    import pack_assets
    im, pad = pack_assets.ink(im)
    ax, ay = anchor[0] + pad, anchor[1] + pad
    if pts:
        base = shadow(im.size, [(x + pad, y + pad) for x, y in pts])
        base.alpha_composite(im)
        im = base
    bb = im.getbbox()
    return im.crop(bb), (round(ax - bb[0], 2), round(ay - bb[1], 2))


def lights_of(name, s, anchor_svg, flip, when):
    """The drawing's own glow circles (radial gradient fills): where its windows and lamps shine (px from the anchor)."""
    head, els = load(name)
    stops = {m.group(1): (m.group(2), float(m.group(3) or 1)) for m in re.finditer(
        r'<radialGradient id="(g\d+)"[^>]*><stop offset="0" stop-color="(#[0-9a-fA-F]{6})"(?: stop-opacity="([\d.]+)")?', head)}
    out = []
    for k in glow_idx(els):
        if k in SPECS[name].get('drop', []):
            continue
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', els[k]))
        g = re.search(r'url\(#(g\d+)\)', a['fill']).group(1)
        color, alpha = stops.get(g, ('#ffd66b', 0.5))
        x = (float(a['cx']) - anchor_svg[0]) * s
        out.append({'at': [round(-x if flip else x, 1), round((float(a['cy']) - anchor_svg[1]) * s, 1)],
                    'r': round(float(a['r']) * s, 1), 'color': color, 'a': round(alpha, 2), 'when': when})
    return out


# -------------------------------------------------------------------------------------------------- the frames
def building_frames(name):
    spec = SPECS[name]
    s, (A0, B0) = fit(spec)
    anchor_svg = (A0 - B0, (A0 + B0) / 2)
    head, els = colour_pass(name)
    base = 'bld_' + GAME_NAME[name]
    res = {}
    for flip in ((False, True) if name in TURNS else (False,)):
        h2, e2 = mirrored(head, els) if flip else (head, els)
        im = render(build(h2, e2), s)
        ax = (512 - anchor_svg[0] if flip else anchor_svg[0]) * s
        im, anchor = finish(im, (ax, anchor_svg[1] * s), ground_pts(spec, s, flip))
        w, h = spec['fp']
        ex = {'footprint': [h, w] if flip else [w, h]}
        if spec.get('smoke'):
            x = (spec['smoke'][0] - anchor_svg[0]) * s
            ex['smoke_at'] = [round(-x if flip else x, 1), round((spec['smoke'][1] - anchor_svg[1]) * s, 1)]
        if name in DOORS:
            side, at = DOORS[name]
            ex['door'] = {'side': ({'x': 'y', 'y': 'x'}[side] if flip else side), 'at': at}
        if spec.get('lights'):
            ex['lights'] = lights_of(name, s, anchor_svg, flip, spec['lights'])
        res[base + ('_m' if flip else '')] = (im, anchor, ex)
    return res


def gate_frames():
    spec = SPECS['gate']
    s, (A0, B0) = fit(spec)
    anchor_svg = (A0 - B0, (A0 + B0) / 2)
    res = {}
    for state, drop in (('closed', ()), ('open', list(range(6, 22)) + list(range(137, 177)))):
        head, els = colour_pass('gate', drop=drop)
        for flip in (False, True):
            h2, e2 = mirrored(head, els) if flip else (head, els)
            im = render(build(h2, e2), s)
            ax = (512 - anchor_svg[0] if flip else anchor_svg[0]) * s
            im, anchor = finish(im, (ax, anchor_svg[1] * s), ground_pts(spec, s, flip))
            res[f"bld_gate_{'y' if flip else 'x'}_{state}"] = (im, anchor, {
                'footprint': [1, 2] if flip else [2, 1], 'lights': lights_of('gate', s, anchor_svg, flip, 'night')})
    return res


def campfire_frames():
    spec = SPECS['campfire']
    s, (A0, B0) = fit(spec)
    anchor_svg = (A0 - B0, (A0 + B0) / 2)
    res = {}
    for state in ('lit', 'cold'):
        head, els = colour_pass('campfire', drop=range(87, 94) if state == 'lit' else range(86, 94))
        if state == 'cold':   # the four lamps on the bowl's rim go dark
            els = [e.replace('#ffc04a', '#5b4c36') for e in els]
        im = render(build(head, els), s)
        im, anchor = finish(im, (anchor_svg[0] * s, anchor_svg[1] * s), ground_pts(spec, s, False))
        # The flame stands on the coals, 16.08 game px above the tile's centre (32 pack px below the back corner).
        res[f'bld_campfire_{state}'] = (im, anchor, {'footprint': [1, 1], 'fire_at': [0.0, round(32 - 16.08 * 2, 2)]})
    return res


def wall_frames():
    """The palisade as a seamless one-tile segment along x, a post, and the +x loose-end cap; their y mirrors."""
    s = WALL_S
    BC = 251.915                                     # the wall's centre line (b)
    POSTS = list(range(21, 33)) + list(range(78, 96))
    SIGN = [8] + list(range(58, 64))
    LONG = [33, 34, 35, 50, 52, 53]                  # long-face gradients: flattened to their middle tone

    def flat(head, els):
        grads = {m.group(1): (m.group(2), m.group(3)) for m in re.finditer(
            r'<linearGradient id="(l\d+)"[^>]*><stop offset="0" stop-color="(#[0-9a-fA-F]{6})"/><stop offset="1" stop-color="(#[0-9a-fA-F]{6})"/>', head)}
        out = list(els)
        for k in LONG:
            m = re.search(r'fill="url\(#(l\d+)\)"', out[k])
            if m and m.group(1) in grads:
                c0, c1 = grads[m.group(1)]
                mid = '#%02x%02x%02x' % tuple((int(c0[i:i + 2], 16) + int(c1[i:i + 2], 16)) // 2 for i in (1, 3, 5))
                out[k] = out[k].replace(m.group(0), f'fill="{mid}"')
        return out

    def outlined(els):
        """The drawing's own outlines (no INK rim: it would show at the joints) at the pack's outline width and colour."""
        k = (2 * OUTLINE_PX / s) / 10.5
        return [re.sub(r'stroke-width="([\d.]+)"', lambda m: 'stroke-width="%.2f"' % (float(m.group(1)) * k), e).replace('#1f2142', INK_HEX) for e in els]

    head, els = load('palisade')
    els = flat(head, els)
    gl = set(glow_idx(els))
    run = outlined([e for k, e in enumerate(els) if k not in set(POSTS) | set(SIGN) | gl])
    post = outlined([e for k, e in enumerate(els) if k in {25, 26, 27, 28} | set(range(84, 90))])   # post 2 (a = 507.93)
    M = 512 * s                                      # the canvas width in px: a mirror maps column x to M - x
    X = lambda a: (a - BC) * s                       # screen column (px) of the wall line at a, as drawn
    Y = lambda a: (a + BC) / 2 * s                   # its ground row
    res = {}
    for flip in (False, True):
        h2, r2 = mirrored(head, run) if flip else (head, run)
        _, p2 = mirrored(head, post) if flip else (head, post)
        wall = render(build(h2, r2), s)
        pim = render(build(h2, p2), s)
        col = (lambda x: M - x) if flip else (lambda x: x)
        step = -64 if flip else 64                   # one tile along the wall: 64 px across (left for y), 32 down
        PAD = 80

        def band(a0, a1):
            """The wall between the lines a0 and a1, on a canvas PAD px wider each side."""
            x0, x1 = sorted((col(X(a0)), col(X(a1))))
            m = Image.new('L', wall.size, 0)
            ImageDraw.Draw(m).rectangle((math.floor(x0), 0, math.ceil(x1) - 1, wall.height), fill=255)
            o = Image.new('RGBA', (wall.width + 2 * PAD, wall.height + 40), (0, 0, 0, 0))
            o.paste(wall, (PAD, 0), m)
            return o
        # One tile: the second half of bay 1 (a 420.47..507.93), then its first half (333.00..420.47) moved one tile on.
        tile = band(420.47, 507.93)
        tile.alpha_composite(band(333.00, 420.47), (step, 32))
        start = col(X(420.47)) + PAD                 # the segment's west (x) / north (y) end, on the centre line
        left = round(start) if not flip else round(start) - 64
        seg = tile.crop((left, 0, left + 64, tile.height))
        bb = seg.getbbox()
        seg = seg.crop((0, bb[1], 64, bb[3]))
        res['bld_wall_' + ('y' if flip else 'x')] = (seg, (round(start - left, 2), round(Y(420.47) - bb[1], 2)), {})
        # The visible (+x / +y) loose end: from the last post's centre (a 682.83) to the slab's end face, anchored there.
        x0 = col(X(682.83))
        c0, c1 = (round(x0), wall.width) if not flip else (0, round(x0))
        cap = wall.crop((c0, 0, c1, wall.height))
        cb = cap.getbbox()
        res['bld_wall_' + ('y' if flip else 'x') + '_end'] = (cap.crop(cb), (round(x0 - c0 - cb[0], 2), round(Y(682.83) - cb[1], 2)), {})
        pb = pim.getbbox()
        res['bld_wall_post' + ('_m' if flip else '')] = (pim.crop(pb), (round(col(X(507.93)) - pb[0], 2), round(Y(507.93) - pb[1], 2)), {})
    return res


def all_frames():
    res = {}
    for name in ('tent', 'greenhouse', 'lumber_camp', 'storage', 'log_cabin', 'yurt', 'cookhouse', 'watchtower'):
        res.update(building_frames(name))
        print(name, 'done', flush=True)
    res.update(gate_frames())
    print('gate done', flush=True)
    res.update(campfire_frames())
    print('campfire done', flush=True)
    res.update(wall_frames())
    print('palisade done', flush=True)
    return res


def save(res, out=FRAMES):
    os.makedirs(out, exist_ok=True)
    meta = {}
    for name, (im, anchor, ex) in sorted(res.items()):
        im.save(os.path.join(out, name + '.png'), optimize=True)
        meta[name] = {'size': [im.width, im.height], 'anchor': list(anchor), 'extra': ex}
    json.dump(meta, open(os.path.join(out, 'frames.json'), 'w'), indent=1)
    return meta


def sprites(out=FRAMES):
    """The saved frames as (name, image, (ox, oy)) for pack_hero.append / pack_assets, and their extra."""
    meta = json.load(open(os.path.join(out, 'frames.json')))
    sp = [(n, Image.open(os.path.join(out, n + '.png')).convert('RGBA'), (round(m['anchor'][0]), round(m['anchor'][1]))) for n, m in meta.items()]
    return sp, {n: m['extra'] for n, m in meta.items() if m['extra']}


def install(dst=os.path.join(ROOT, 'public', 'assets')):
    """Into the atlas: a base page of their own (inserted in front of the mutant pages the first time), then appended."""
    import pack_assets
    import pack_hero
    path = os.path.join(dst, 'atlas.json')
    atlas = json.load(open(path))
    if 'buildings' not in atlas.get('addons', {}):
        mut = atlas['addons']['mutants']
        P, N = mut['firstPage'], atlas['pages']
        assert all(os.path.exists(os.path.join(dst, f'atlas{i}.png')) for i in range(N)), 'missing pages'
        assert not os.path.exists(os.path.join(dst, f'atlas{N}.png')), f'atlas{N}.png already exists'
        for i in range(N - 1, P - 1, -1):                       # top-down, never overwriting
            os.rename(os.path.join(dst, f'atlas{i}.png'), os.path.join(dst, f'atlas{i + 1}.png'))
        for f in atlas['frames'].values():
            if f[0] >= P:
                f[0] += 1
        atlas['pages'] = N + 1
        mut['firstPage'] = P + 1
        if 'prey' in mut:
            mut['prey']['firstPage'] += 1
        atlas['addons']['buildings'] = {'page': P}
        Image.new('RGBA', (atlas['page'], atlas['page']), (0, 0, 0, 0)).save(os.path.join(dst, f'atlas{P}.png'), optimize=True)
        json.dump(atlas, open(path, 'w'), separators=(',', ':'))
        print(f'inserted base page atlas{P}.png in front of the mutant pages (now from {P + 1})')
    sp, extra = sprites()
    pack_hero.append(dst, sp, {}, pack_assets.GAP)
    atlas = json.load(open(path))
    for n in [k for k in atlas.get('extra', {}) if k.startswith('bld_')]:
        del atlas['extra'][n]
    atlas.setdefault('extra', {}).update(extra)
    json.dump(atlas, open(path, 'w'), separators=(',', ':'))
    print(f'{len(sp)} building frames on page {atlas["addons"]["buildings"]["page"]}, {len(extra)} with extra')


if __name__ == '__main__':
    if '--from-frames' not in sys.argv:
        meta = save(all_frames())
        for n, m in meta.items():
            print(n, m['size'], m['anchor'], json.dumps(m['extra'])[:160])
    if '--install' in sys.argv:
        install()
