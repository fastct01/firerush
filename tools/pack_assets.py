"""
Pack the Firerush asset pack into what the game loads at run time.

    python3 tools/pack_assets.py /path/to/firerush_asset_pack

Writes into public/assets/:
  atlas0.png … atlasN.png   world sprites (every frame of every sheet, trimmed), 2048² pages
  atlas.json                frame rectangles + anchors, sheet layouts, attach points
  ui/*.png                  the UI kit (icons, buttons, panels, bars, HUD pieces) for the DOM HUD
  tex/*.jpg                 the seamless 512² textures (ground shader and HUD materials)

Sprites are packed at the pack's 1x size (a 128x64 tile), which is twice the game's
iso pixel size, so they stay sharp when zoomed in. Needs Pillow.
"""
import json
import math
import os
import shutil
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # also when run with python -I
import pack_extras  # noqa: E402
import pack_furnace  # noqa: E402
import pack_hero  # noqa: E402
import green_fire  # noqa: E402
import pack_mutants  # noqa: E402

PAGE = 2048
GAP = 3  # transparent pixels between frames (mipmap bleed)

# UI pieces that are also drawn inside the world (WebGL), not only in the DOM.
WORLD_UI = ('hp_', 'hud_marker_pin', 'hud_arrow_down', 'icon_hammer', 'icon_paw', 'icon_coin', 'icon_cash')


# Pack sprites the ruins and small stones are derived from (see pack_extras.scenery).
SCENERY_SOURCES = ('building_log_cabin', 'prop_log_cart', 'prop_crate_stack', 'fence_x', 'rock_small')

# World sprites that get a dark ink outline round their silhouette (not ground tiles, fire, zones).
INK_CATS = ('characters', 'animals', 'buildings', 'props', 'nature', 'fences', 'items')
INK = (22, 26, 38)
INK_R = 3  # pack px (drawn at half size in game, so about 1.5 screen px at zoom 1)
_DISK = [(dx, dy) for dy in range(-INK_R, INK_R + 1) for dx in range(-INK_R, INK_R + 1) if dx * dx + dy * dy <= (INK_R + 0.4) ** 2]


def ink(im):
    """Outline the solid parts of a sprite (soft baked shadows stay unoutlined). Returns (image, pad)."""
    pad = INK_R + 1
    w, h = im.width + 2 * pad, im.height + 2 * pad
    src = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    src.paste(im, (pad, pad))
    # Solid coverage: shadows are at most ~35 % alpha, objects are opaque.
    mask = src.getchannel('A').point(lambda a: max(0, min(255, (a - 120) * 4)))
    grown = Image.new('L', (w, h), 0)
    for dx, dy in _DISK:
        sh = Image.new('L', (w, h), 0)
        sh.paste(mask, (dx, dy))
        grown = ImageChops.lighter(grown, sh)
    out = Image.new('RGBA', (w, h), INK + (0,))
    out.putalpha(grown)
    out.alpha_composite(src)
    return out, pad


def trim(im):
    bb = im.getbbox()
    if not bb:
        return im.crop((0, 0, 1, 1)), (0, 0)
    return im.crop(bb), (bb[0], bb[1])


class Skyline:
    """Bottom-left skyline packer for one page."""

    def __init__(self, size):
        self.size = size
        self.sky = [(0, 0, size)]  # (x, y, width) segments

    def fit(self, i, w, h):
        x, y, _ = self.sky[i]
        if x + w > self.size:
            return None
        top = y
        rem = w
        j = i
        while rem > 0:
            if j >= len(self.sky):
                return None
            top = max(top, self.sky[j][1])
            if top + h > self.size:
                return None
            rem -= self.sky[j][2]
            j += 1
        return top

    def insert(self, w, h):
        best = None
        for i in range(len(self.sky)):
            y = self.fit(i, w, h)
            if y is None:
                continue
            key = (y + h, self.sky[i][2])
            if best is None or key < best[0]:
                best = (key, i, self.sky[i][0], y)
        if best is None:
            return None
        _, i, x, y = best
        self.sky.insert(i, (x, y + h, w))
        end = x + w
        k = i + 1
        while k < len(self.sky):
            sx, sy, sw = self.sky[k]
            if sx >= end:
                break
            if sx + sw <= end:
                self.sky.pop(k)
                continue
            self.sky[k] = (end, sy, sx + sw - end)
            break
        # merge equal heights
        k = 0
        while k < len(self.sky) - 1:
            if self.sky[k][1] == self.sky[k + 1][1]:
                self.sky[k] = (self.sky[k][0], self.sky[k][1], self.sky[k][2] + self.sky[k + 1][2])
                self.sky.pop(k + 1)
            else:
                k += 1
        return x, y


def generated():
    """Small procedural helpers the renderer needs (solid pixel, soft glow, soft puff)."""
    out = {}
    px = Image.new('RGBA', (8, 8), (255, 255, 255, 255))
    out['px'] = (px, (4, 4))
    n = 256
    glow = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    for r in range(n // 2, 0, -1):
        t = r / (n / 2)
        a = int(255 * (1 - t) ** 1.6)
        ImageDraw.Draw(glow).ellipse((n / 2 - r, n / 2 - r, n / 2 + r, n / 2 + r), fill=(255, 255, 255, a))
    out['glow'] = (glow.filter(ImageFilter.GaussianBlur(2)), (n // 2, n // 2))
    m = 96
    puff = Image.new('RGBA', (m, m), (0, 0, 0, 0))
    for r in range(m // 2, 0, -1):
        t = r / (m / 2)
        a = int(235 * (1 - t * t))
        ImageDraw.Draw(puff).ellipse((m / 2 - r, m / 2 - r, m / 2 + r, m / 2 + r), fill=(255, 255, 255, a))
    out['puff'] = (puff.filter(ImageFilter.GaussianBlur(3)), (m // 2, m // 2))
    out['tool_axe'] = axe()
    return out


def tools_icon(hammer_path):
    """Crossed hammer and wrench (the Build button), in the style of the pack's UI icons."""
    S = 4
    N = 128
    ink = (31, 40, 61, 255)
    metal = (196, 205, 219, 255)
    shine = (234, 239, 247, 255)
    s = lambda *p: [v * S for v in p]
    o = 7                       # outline width (px at 128)
    cx, cy, r = 64, 32, 23      # wrench head
    jw = 9                      # half width of the jaw opening

    def shape(grow):
        m = Image.new('L', (N * S, N * S), 0)
        d = ImageDraw.Draw(m)
        d.ellipse(s(cx - r - grow, cy - r - grow, cx + r + grow, cy + r + grow), fill=255)
        d.rounded_rectangle(s(55 - grow, cy, 73 + grow, 116 + grow), radius=(9 + grow) * S, fill=255)
        d.rectangle(s(cx - jw + grow, 0, cx + jw - grow, cy + 1 - grow), fill=0)   # the open jaw
        return m

    wr = Image.new('RGBA', (N * S, N * S), ink[:3] + (0,))
    wr.putalpha(shape(o))
    body = Image.new('RGBA', (N * S, N * S), metal)
    d = ImageDraw.Draw(body)
    d.rounded_rectangle(s(58, 46, 63, 108), radius=2 * S, fill=shine)
    d.ellipse(s(cx - r + 4, cy - 6, cx - r + 10, cy + 8), fill=shine)
    wr.paste(body, (0, 0), shape(0))
    # A criss-cross: the wrench (jaw up-left) and the hammer (head up-right) cross at their handles.
    # Each tool is slid towards its head end so the heads stay clear of the other tool.
    wr = wr.resize((N, N), Image.LANCZOS).rotate(45, resample=Image.BICUBIC, center=(64, 64))
    ham = Image.open(hammer_path).convert('RGBA')
    k, slide = int(round(N * 0.82)), 20 / 2 ** 0.5

    def place(im, dx, dy):
        out = Image.new('RGBA', (N * 2, N * 2), (0, 0, 0, 0))
        out.alpha_composite(im.resize((k, k), Image.LANCZOS), (round(N - k / 2 + dx), round(N - k / 2 + dy)))
        return out

    both = place(wr, -slide, -slide)
    both.alpha_composite(place(ham, slide, -slide))   # the hammer lies over the wrench
    x0, y0, x1, y1 = both.getbbox()
    out = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    out.alpha_composite(both, (round(N / 2 - (x0 + x1) / 2), round(N / 2 - (y0 + y1) / 2)))
    return out

    out = place(wr, gap)
    out.alpha_composite(place(ham, -gap))
    return out


def build_hammer_icon(N=256, sparkle=False):
    """
    The Build button's hammer: a small 3D model (a faceted steel head with a brass collar and a rivet,
    a tapered shaft, a leather-wrapped grip and a brass pommel) turned towards the viewer, lit from the
    upper left with one flat tone per facet, and outlined in the ink of the pack's UI icons.
    """
    S = 4                                   # supersampling
    W = N * S
    U = S * N / 128                         # one "icon pixel" (the pack's icons are 128 px)
    INK = (31, 40, 61, 255)
    # View: turn the head towards the viewer, tip the top forward, then lean the whole tool.
    ay, ax, az = math.radians(-36), math.radians(26), math.radians(-40)
    light = (-0.50, 0.72, 0.48)
    ll = math.sqrt(sum(v * v for v in light))
    light = tuple(v / ll for v in light)

    def rot(p):
        x, y, z = p
        x, z = x * math.cos(ay) + z * math.sin(ay), -x * math.sin(ay) + z * math.cos(ay)
        y, z = y * math.cos(ax) - z * math.sin(ax), y * math.sin(ax) + z * math.cos(ax)
        x, y = x * math.cos(az) - y * math.sin(az), x * math.sin(az) + y * math.cos(az)
        return (x, y, z)

    def mix(a, b, t):
        return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3)) + (255,)

    def shade(mat, n):
        """Dark -> base -> light by how squarely the facet faces the light (each facet one flat tone)."""
        k = n[0] * light[0] + n[1] * light[1] + n[2] * light[2]
        dark, base, lit = mat
        if k < 0.35:
            return mix(dark, base, max(0.0, (k + 0.35) / 0.70))
        return mix(base, lit, min(1.0, (k - 0.35) / 0.55))

    #         shadow            base              lit
    STEEL = ((86, 100, 128), (160, 174, 196), (232, 239, 249))
    FACE = ((112, 126, 152), (190, 202, 220), (252, 253, 255))
    BRASS = ((168, 96, 22), (236, 164, 44), (255, 224, 128))
    WOOD = ((128, 78, 40), (190, 130, 70), (236, 184, 118))
    GRIP = ((60, 34, 28), (104, 60, 42), (150, 94, 64))
    GRIP2 = ((48, 28, 24), (84, 48, 36), (124, 76, 54))

    def prism(axis, a0, a1, ring0, ring1=None):
        """Faces of a prism (or a taper) along an axis; ring = cross-section points."""
        ring1 = ring1 or ring0
        def pt(a, uv):
            u, v = uv
            return (a, u, v) if axis == 'x' else (u, a, v)
        A = [pt(a0, q) for q in ring0]
        B = [pt(a1, q) for q in ring1]
        n = len(A)
        return [[A[i], A[(i + 1) % n], B[(i + 1) % n], B[i]] for i in range(n)] + [list(reversed(A)), B]

    def octagon(h, c):
        return [(h, -h + c), (h, h - c), (h - c, h), (-h + c, h), (-h, h - c), (-h, -h + c), (-h + c, -h), (h - c, -h)]

    def circle(r, n=16):
        return [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n)) for i in range(n)]

    def normal(v):
        (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = v[0], v[1], v[2]
        ux, uy, uz, vx, vy, vz = x1 - x0, y1 - y0, z1 - z0, x2 - x0, y2 - y0, z2 - z0
        n = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        l = math.sqrt(sum(c * c for c in n)) or 1
        return tuple(c / l for c in n)

    parts = []      # (material, [(view-space polygon, normal)], inner outline width)

    def add(mat, faces, o=2.0):
        pts = [p for f in faces for p in f]
        c = rot(tuple(sum(p[i] for p in pts) / len(pts) for i in range(3)))
        vis = []
        for f in faces:
            v = [rot(p) for p in f]
            n = normal(v)
            fc = tuple(sum(p[i] for p in v) / len(v) for i in range(3))
            if sum((fc[i] - c[i]) * n[i] for i in range(3)) < 0:      # make the normal point outwards
                n = tuple(-q for q in n)
            if n[2] > 0.02:                                           # facing the viewer
                vis.append((v, n))
        parts.append((mat, vis, o))

    # ---- the model: handle along y, head along x, origin at the centre of the head ----
    add(WOOD, prism('y', -1.30, 0.0, circle(0.086), circle(0.072)))                   # shaft
    for i in range(6):                                                                # leather wrap
        y0 = -1.26 + i * 0.088
        add(GRIP if i % 2 == 0 else GRIP2, prism('y', y0, y0 + 0.088, circle(0.112)), o=1.4)
    add(BRASS, prism('y', -0.732, -0.672, circle(0.120)), o=1.4)                      # ferrule above the grip
    add(BRASS, prism('y', -1.385, -1.26, circle(0.100), circle(0.136)))               # pommel
    near = 1 if rot((1, 0, 0))[2] > 0 else -1                                         # which end of the head is nearer
    xs = (lambda a, b: (a, b)) if near > 0 else (lambda a, b: (-b, -a))
    h, c = 0.205, 0.062
    add(FACE, prism('x', *xs(-0.62, -0.46), octagon(0.255, 0.078)))                   # far striking face
    add(STEEL, prism('x', *xs(-0.46, -0.15), octagon(h, c)))
    add(BRASS, prism('x', *xs(-0.15, 0.15), octagon(0.236, 0.072)))                   # collar round the eye
    add(STEEL, prism('x', *xs(0.15, 0.46), octagon(h, c)))
    add(FACE, prism('x', *xs(0.46, 0.62), octagon(0.255, 0.078)))                     # near striking face
    add(FACE, prism('x', *xs(0.62, 0.635), octagon(0.185, 0.056)), o=1.2)             # its raised boss
    add(WOOD, prism('y', 0.236, 0.292, circle(0.078)), o=1.4)                         # handle end, wedged through the eye
    # a rivet on the front of the collar
    rivet = [(0.0 + 0.052 * math.cos(t), 0.052 * math.sin(t), 0.236) for t in [2 * math.pi * i / 14 for i in range(14)]]
    rivet_face = [rot(p) for p in rivet]

    # ---- fit the icon ----
    allp = [p for _, vis, _ in parts for v, _ in vis for p in v]
    x0, x1 = min(p[0] for p in allp), max(p[0] for p in allp)
    y0, y1 = min(p[1] for p in allp), max(p[1] for p in allp)
    pad = 9 * U
    scale = min((W - 2 * pad) / (x1 - x0), (W - 2 * pad) / (y1 - y0))
    ox = W / 2 - (x0 + x1) / 2 * scale
    oy = W / 2 + (y0 + y1) / 2 * scale
    P = lambda p: (ox + p[0] * scale, oy - p[1] * scale)

    im = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    def blob(polys, grow, fill):
        r = grow * U
        for pts in polys:
            d.polygon(pts, fill=fill)
            d.line(pts + [pts[0]], fill=fill, width=int(round(r * 2)), joint='curve')
            for x, y in pts:
                d.ellipse([x - r, y - r, x + r, y + r], fill=fill)

    # 1. the whole silhouette, grown by the outline width
    blob([[P(p) for p in v] for _, vis, _ in parts for v, _ in vis], 5.2, INK)
    # 2. each part back to front: a thin ink edge, then its shaded facets
    for mat, vis, o in parts:
        blob([[P(p) for p in v] for v, _ in vis], o, INK)
        for v, n in vis:
            d.polygon([P(p) for p in v], fill=shade(mat, n))
    # 3. details: rivet, glints
    rp = [P(p) for p in rivet_face]
    blob([rp], 1.3, INK)
    d.polygon(rp, fill=(255, 236, 170, 255))
    def seg(a, b, width, fill=(255, 255, 255, 255)):
        a, b = P(rot(a)), P(rot(b))
        d.line([a, b], fill=fill, width=int(round(width * U)))
        r = width * U / 2
        for x, y in (a, b):
            d.ellipse([x - r, y - r, x + r, y + r], fill=fill)
    e = h - c / 2
    for a, b in [xs(0.21, 0.40), xs(-0.40, -0.21)]:                 # light catching the top front edge of the head
        seg((a, e + 0.012, e + 0.012), (b, e + 0.012, e + 0.012), 2.4)
    seg((-0.03, -0.58, 0.078), (-0.03, -0.16, 0.070), 2.2, (250, 214, 160, 255))   # a streak down the shaft
    if sparkle:
        # a four-point glint on the corner of the striking face
        gx, gy = P(rot((near * 0.60, 0.27, -0.10)))
        for r_out, fill in ((12.5 * U, INK), (9.2 * U, (255, 255, 255, 255))):
            r_in = r_out * 0.26
            star = []
            for i in range(8):
                r = r_out if i % 2 == 0 else r_in
                t = math.pi / 4 * i - math.pi / 2
                star.append((gx + r * math.cos(t), gy + r * math.sin(t)))
            d.polygon(star, fill=fill)
            if fill == INK:
                d.line(star + [star[0]], fill=fill, width=int(round(2.0 * U)), joint='curve')

    return im.resize((N, N), Image.LANCZOS)


def bell_icon():
    """A brass bell (the Journal and its notifications) in the style of the pack's UI icons."""
    S = 4
    N = 128
    im = Image.new('RGBA', (N * S, N * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    ink = (31, 40, 61, 255)
    brass, lit, shade = (242, 170, 48, 255), (255, 220, 120, 255), (196, 116, 24, 255)
    sc = lambda pts: [(x * S, y * S) for x, y in pts]
    O = 6

    def poly(pts, fill, grow=0):
        d.polygon(sc(pts), fill=fill)
        if grow:
            d.line(sc(pts + [pts[0]]), fill=fill, width=grow * 2 * S, joint='curve')

    def disc(cx, cy, r, fill):
        d.ellipse([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S], fill=fill)

    body = [(40, 58), (42, 45), (48, 35), (56, 29), (64, 27), (72, 29), (80, 35), (86, 45), (88, 58), (90, 74), (99, 89), (29, 89), (38, 74)]
    # ink first: knob, clapper, body and lip, each grown by the outline width
    disc(64, 20, 8 + O, ink)
    disc(64, 104, 10 + O, ink)
    poly(body, ink, O)
    d.rounded_rectangle([(20 - O) * S, (86 - O) * S, (108 + O) * S, (98 + O) * S], radius=(6 + O) * S, fill=ink)
    # fills
    disc(64, 20, 8, brass)
    disc(62, 18, 3, lit)
    disc(64, 104, 10, shade)
    disc(61, 101, 4, brass)
    poly(body, brass)
    poly([(72, 29), (80, 35), (86, 45), (88, 58), (90, 74), (99, 89), (82, 89), (78, 74), (76, 58), (74, 45)], shade)
    poly([(47, 58), (49, 46), (54, 38), (60, 33), (61, 40), (57, 47), (55, 58), (53, 74), (49, 86), (39, 86), (45, 74)], lit)
    d.rounded_rectangle([20 * S, 86 * S, 108 * S, 98 * S], radius=6 * S, fill=brass)
    d.rounded_rectangle([24 * S, 88 * S, 70 * S, 92 * S], radius=2 * S, fill=lit)
    return im.resize((N, N), Image.LANCZOS)


def people_icon():
    """Two flat person silhouettes (People button) in the style of the pack's UI icons."""
    S = 4
    N = 128
    im = Image.new('RGBA', (N * S, N * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    ink = (31, 43, 61, 255)
    O = 6  # outline width, icon px

    def person(cx, head_y, head_r, body, fill):
        x0, y0, x1, y1 = body
        r = (x1 - x0) / 2
        # Outline first (everything grown by O), then the fills, so the front figure cuts a clean ink edge over the back one.
        d.rounded_rectangle([(x0 - O) * S, (y0 - O) * S, (x1 + O) * S, (y1 + O) * S], radius=(r + O) * S, fill=ink, corners=(True, True, False, False))
        d.ellipse([(cx - head_r - O) * S, (head_y - head_r - O) * S, (cx + head_r + O) * S, (head_y + head_r + O) * S], fill=ink)
        d.rounded_rectangle([x0 * S, y0 * S, x1 * S, y1 * S], radius=r * S, fill=fill, corners=(True, True, False, False))
        d.ellipse([(cx - head_r) * S, (head_y - head_r) * S, (cx + head_r) * S, (head_y + head_r) * S], fill=fill)

    # Back figure (cool blue), then the front one (snow white) overlapping it.
    person(84, 38, 15, (60, 62, 110, 106), (126, 172, 228, 255))
    person(50, 46, 19, (16, 76, 84, 118), (244, 248, 255, 255))
    return im.resize((N, N), Image.LANCZOS)


def plain_zone(im):
    """A drop-zone platform without its painted symbol, so only the goods really stored show on it."""
    im = im.copy()
    w, h = im.size
    px = im.load()
    fill = px[int(w * 0.2), int(h * 0.48)]  # the platform's inner colour, clear of the symbol
    cx, cy, hw, hh = w / 2, 61, w / 2, 60
    for y in range(h):
        for x in range(w):
            r = abs(x - cx) / hw + abs(y - cy) / hh
            c = px[x, y]
            off = sum(abs(c[i] - fill[i]) for i in range(3)) > 40
            warm = abs(c[0] - c[2]) > 18 or abs(c[1] - c[2]) > 30  # wood, meat or cash, not the blue-grey slab
            if c[3] > 0 and (r < 0.66 or (r < 0.84 and off) or (r < 1.0 and warm)):
                px[x, y] = fill
    return im


RIM_STEEL = ((184, 188, 198), (138, 143, 155), (92, 97, 110))  # lit top edge, middle, shaded bottom edge
RIM_INK, RIM_INSET = (30, 33, 44), (24, 26, 34)


def steel_rim(im, width=10.0, ss=4):
    """
    A bevelled steel rim round a drop zone's top face (the user, 2026-11-30, from a mock-up: the pads framed in
    steel, without the mock-up's green corner lights): an ink edge, steel lit from the top, a dark inset line.
    """
    import numpy as np
    px = np.asarray(im.convert('RGBA')).astype(np.float64)
    h, w = px.shape[:2]
    luma = px[..., :3] @ np.array([0.299, 0.587, 0.114])
    face = np.where(luma < 52, 0.0, px[..., 3] / 255)  # the top face: everything but the dark lip under it
    # supersampled and stretched x2 vertically, so a square erosion follows the iso diamond evenly
    # (with a clear margin round it, as the trimmed sprite's face can touch its top edge)
    P = 4
    padded = np.pad(face, P)
    big = Image.fromarray((padded * 255).astype(np.uint8)).resize(((w + 2 * P) * ss, (h + 2 * P) * ss * 2), Image.BILINEAR)
    big = big.point(lambda v: 255 if v >= 128 else 0)
    def inner(d):
        n = int(round(d * ss)) * 2 + 1
        er = big.filter(ImageFilter.MinFilter(n)) if n > 1 else big
        return np.asarray(er.resize((w + 2 * P, h + 2 * P), Image.BOX)).astype(np.float64)[P:P + h, P:P + w] / 255
    f0 = inner(0)
    f1 = inner(1.2)          # inside the ink edge
    f2 = inner(width)        # inside the steel
    f3 = inner(width + 1.3)  # inside the inset line
    yy, xx = np.mgrid[0:h, 0:w]
    t = np.clip(yy / (h - 1), 0, 1)[..., None]
    lo, mid, hi = (np.array(c, dtype=np.float64) for c in RIM_STEEL)
    steel = np.where(t < 0.5, lo + (mid - lo) * (t / 0.5), mid + (hi - mid) * ((t - 0.5) / 0.5))
    steel *= (1.0 - 0.1 * np.clip((xx - w * 0.35) / (w * 0.3), 0, 1))[..., None]  # the right-hand edges a shade darker
    # the bevel: lighter on the outer half of the band, darker towards the face
    fb = inner(width / 2)
    steel_c = steel * (1.06 * (f1 - fb) / np.maximum(f1 - f2, 1e-9))[..., None] + steel * (0.9 * (fb - f2) / np.maximum(f1 - f2, 1e-9))[..., None]
    out = px.copy()
    rgb = px[..., :3]
    a_ink, a_steel, a_inset, a_face = f0 - f1, f1 - f2, f2 - f3, f3
    tot = np.maximum(f0, 1e-9)[..., None]
    mix = (np.array(RIM_INK) * a_ink[..., None] + steel_c * a_steel[..., None] + np.array(RIM_INSET) * a_inset[..., None]
           + rgb * a_face[..., None]) / tot
    sel = f0 > 0.02
    out[..., :3] = np.where(sel[..., None], mix, rgb)
    return Image.fromarray(np.clip(np.round(out), 0, 255).astype(np.uint8), 'RGBA')


def cook_slab(slab):
    """
    The pack's raw meat slab, seared (2026-11-29: the user wanted cooked meat to be the same icon as raw,
    cooked): the red face browned with grill marks across it, the cut side dark, the white fat rim and
    the bone crisped golden. Outline and shading are the slab's own; only the colours change.
    """
    out = slab.copy()
    px = out.load()
    lerp = lambda a, b, t: tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            v = (r + g + b) / 3
            if r > 150 and r - g > 55:                          # the meat's face
                c = lerp((118, 58, 28), (206, 136, 80), min(1, max(0, (v - 110) / 75)))
                if (x - y * 0.85) % 13 < 2.6:                   # grill marks
                    c = lerp(c, (58, 26, 12), 0.8)
            elif r > 90 and r - g > 55:                         # its dark cut side
                c = lerp((72, 34, 18), (104, 52, 26), min(1, max(0, (v - 55) / 30)))
            elif v > 165 and max(r, g, b) - min(r, g, b) < 50:  # the fat rim and the bone
                c = lerp((166, 102, 48), (230, 172, 98), min(1, max(0, (v - 185) / 55)))
            else:
                continue
            px[x, y] = c + (a,)
    return out


def meat_stack_icon(src, cooked=False):
    """The food icon: three of the meat slabs the villager carries, stacked like on his back (raw meat);
    `cooked` sears them (icon_meat_stack_cooked, cooked meat)."""
    slab = Image.open(os.path.join(src, '2x', 'items', 'item_meat_slab.png')).convert('RGBA')
    if cooked:
        slab = cook_slab(slab)
    slab, _ = trim(slab)
    N = 128
    k = min(104 / slab.width, 60 / slab.height)
    slab = slab.resize((round(slab.width * k), round(slab.height * k)), Image.LANCZOS)
    im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    x = (N - slab.width) // 2
    for i, (dx, dy) in enumerate([(-3, 62), (4, 38), (-2, 14)]):
        im.alpha_composite(slab, (x + dx, dy))
    return im


def greenhouse():
    """
    A heated greenhouse (the pack has none): a 2x2 timber base with potato rows under a
    glass house with a gable roof, drawn in the pack's isometric projection and lighting.
    Returns (image, origin) with the origin at the back corner of the footprint.
    """
    S = 3
    W, H, ox, oy = 284, 208, 142, 62
    im = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))

    def P(i, j, z=0.0):
        return ((ox + (i - j) * 64) * S, (oy + (i + j) * 32 - z * 64) * S)

    def poly(pts, fill):
        layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
        ImageDraw.Draw(layer).polygon([P(*q) for q in pts], fill=fill)
        im.alpha_composite(layer)

    def line(a, b, fill, width):
        ImageDraw.Draw(im).line([P(*a), P(*b)], fill=fill, width=int(width * S))

    # Soft ground shadow (kept under the outline threshold).
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0))
    cx, cy = P(1.12, 1.12)
    ImageDraw.Draw(sh).ellipse((cx - 104 * S, cy - 44 * S, cx + 104 * S, cy + 44 * S), fill=(60, 80, 130, 60))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(6 * S)))

    a0, a1, zb, ze, zr = 0.12, 1.88, 0.14, 0.8, 1.26
    wood, wood_l, wood_d = (150, 100, 58, 255), (196, 150, 98, 255), (118, 78, 46, 255)
    # Timber base.
    poly([(a0, a1, 0), (a1, a1, 0), (a1, a1, zb), (a0, a1, zb)], wood)
    poly([(a1, a0, 0), (a1, a1, 0), (a1, a1, zb), (a1, a0, zb)], wood_d)
    poly([(a0, a0, zb), (a1, a0, zb), (a1, a1, zb), (a0, a1, zb)], wood_l)
    # Soil bed and three rows of potato plants.
    poly([(0.26, 0.26, zb), (1.74, 0.26, zb), (1.74, 1.74, zb), (0.26, 1.74, zb)], (104, 72, 48, 255))
    d = ImageDraw.Draw(im)
    for j in (0.5, 1.0, 1.5):
        for k in range(6):
            x, y = P(0.42 + k * 0.23, j, zb + 0.05)
            d.ellipse((x - 9 * S, y - 7 * S, x + 9 * S, y + 5 * S), fill=(74, 150, 70, 255))
            d.ellipse((x - 6 * S, y - 9 * S, x + 3 * S, y - 1 * S), fill=(122, 196, 96, 255))
    # Far glass (back walls and the back slope of the roof).
    far = (206, 236, 248, 150)
    poly([(a0, a0, zb), (a1, a0, zb), (a1, a0, ze), (a0, a0, ze)], far)
    poly([(a0, a0, zb), (a0, a1, zb), (a0, a1, ze), (a0, a0, ze)], far)
    poly([(a0, a0, ze), (a1, a0, ze), (a1, 1.0, zr), (a0, 1.0, zr)], (220, 242, 251, 190))
    # A warm lamp inside.
    glow = Image.new('RGBA', im.size, (0, 0, 0, 0))
    gx, gy = P(1.0, 1.0, 0.62)
    ImageDraw.Draw(glow).ellipse((gx - 44 * S, gy - 30 * S, gx + 44 * S, gy + 30 * S), fill=(255, 190, 90, 120))
    im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(9 * S)))
    # Near glass walls, the gable, and the front slope of the roof.
    poly([(a0, a1, zb), (a1, a1, zb), (a1, a1, ze), (a0, a1, ze)], (178, 224, 244, 196))
    poly([(a1, a0, zb), (a1, a1, zb), (a1, a1, ze), (a1, a0, ze)], (150, 204, 232, 200))
    poly([(a1, a0, ze), (a1, a1, ze), (a1, 1.0, zr)], (164, 214, 238, 204))
    poly([(a0, a1, ze), (a1, a1, ze), (a1, 1.0, zr), (a0, 1.0, zr)], (228, 246, 253, 206))
    # Door in the gable wall.
    poly([(a1, 0.78, zb), (a1, 1.22, zb), (a1, 1.22, 0.7), (a1, 0.78, 0.7)], (112, 72, 42, 255))
    poly([(a1, 0.86, zb + 0.08), (a1, 1.14, zb + 0.08), (a1, 1.14, 0.62), (a1, 0.86, 0.62)], (142, 96, 58, 255))
    # Timber frame.
    frame = (126, 84, 50, 255)
    for i in (a0, 0.56, 1.0, 1.44, a1):
        line((i, a1, zb), (i, a1, ze), frame, 4)
        line((i, a1, ze), (i, 1.0, zr), frame, 4)
    for j in (a0, 0.7, 1.3, a1):
        line((a1, j, zb), (a1, j, ze), frame, 4)
    line((a0, a1, ze), (a1, a1, ze), frame, 5)
    line((a1, a0, ze), (a1, a1, ze), frame, 5)
    line((a1, a0, ze), (a1, 1.0, zr), frame, 4)
    line((a1, a1, ze), (a1, 1.0, zr), frame, 4)
    line((a0, 1.0, zr), (a1, 1.0, zr), frame, 6)
    # Snow along the ridge and caught on the eave.
    poly([(a0, 1.0, zr + 0.05), (a1, 1.0, zr + 0.05), (a1, 1.3, zr - 0.1), (0.9, 1.36, zr - 0.13), (a0, 1.26, zr - 0.08)], (250, 252, 255, 255))
    poly([(a0, 1.0, zr + 0.05), (a1, 1.0, zr + 0.05), (a1, 0.84, zr - 0.03), (a0, 0.84, zr - 0.03)], (226, 236, 250, 255))
    poly([(a0, a1 + 0.03, ze + 0.03), (0.8, a1 + 0.03, ze + 0.03), (0.66, a1 - 0.14, ze + 0.1), (a0, a1 - 0.1, ze + 0.08)], (250, 252, 255, 255))
    return im.resize((W, H), Image.LANCZOS), (ox, oy)


def axe():
    """A big felling axe in the pack's style, drawn upright: grip at the bottom, blade facing +x."""
    S = 4  # supersampling
    W, H = 64, 120
    im = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    s = lambda *p: [v * S for v in p]
    ink = (45, 30, 22, 255)
    # Handle: dark outline, then a lit wooden shaft with a highlight stripe and a leather grip.
    d.rounded_rectangle(s(24, 22, 36, 116), radius=6 * S, fill=ink)
    d.rounded_rectangle(s(26, 24, 34, 114), radius=4 * S, fill=(176, 116, 62, 255))
    d.rectangle(s(26, 26, 29, 112), fill=(214, 156, 92, 255))
    for y in range(92, 112, 5):
        d.rectangle(s(25, y, 35, y + 2), fill=(92, 52, 32, 255))
    # Head: a bearded blade with a dark poll at the back.
    blade = [(22, 8), (40, 10), (50, 4), (60, 2), (63, 22), (60, 44), (50, 42), (40, 32), (22, 32)]
    d.polygon([(x * S, y * S) for x, y in blade], fill=ink)
    inner = [(25, 11), (40, 13), (50, 7), (58, 5), (60, 22), (58, 40), (50, 38), (40, 29), (25, 29)]
    d.polygon([(x * S, y * S) for x, y in inner], fill=(170, 182, 198, 255))
    d.polygon([(x * S, y * S) for x, y in [(40, 13), (50, 7), (58, 5), (60, 22), (58, 40), (50, 38), (40, 29)]], fill=(214, 224, 236, 255))
    d.line([(x * S, y * S) for x, y in [(57, 6), (59.5, 22), (57, 39)]], fill=(255, 255, 255, 255), width=3 * S)
    d.rectangle(s(18, 9, 27, 31), fill=ink)
    d.rectangle(s(20, 11, 26, 29), fill=(92, 100, 114, 255))
    im = im.resize((W, H), Image.LANCZOS)
    return im, (30, 108)


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/Downloads/firerush_asset_pack')
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    dst = os.path.join(root, 'public', 'assets')
    manifest = json.load(open(os.path.join(src, 'assets.json')))['assets']

    if os.path.isdir(dst):
        shutil.rmtree(dst)
    os.makedirs(os.path.join(dst, 'ui'))
    os.makedirs(os.path.join(dst, 'tex'))

    sprites = []  # (name, image, (ox, oy))
    raw = {}      # pack sprites that scenery is derived from, as drawn (before outlining)
    sheets = {}
    extra = {}
    for key, a in manifest.items():
        cat = a['category']
        if cat == 'textures':
            im = Image.open(os.path.join(src, 'textures', os.path.basename(a['file']))).convert('RGB')
            im.save(os.path.join(dst, 'tex', key + '.jpg'), quality=86, optimize=True)
            continue
        if cat == 'ui':
            shutil.copy(os.path.join(src, '1x', a['file']), os.path.join(dst, 'ui', key + '.png'))
            if not key.startswith(WORLD_UI):
                continue
        im = Image.open(os.path.join(src, '1x', a['file'])).convert('RGBA')
        im = pack_furnace.strip_logs(key, im, src)  # no firewood baked onto the furnace
        ox, oy = a['origin']
        if key in SCENERY_SOURCES:
            raw[key] = (im, (ox, oy))
        if key in ('zone_wood_drop', 'zone_meat_drop', 'zone_cash_collect'):
            fr, off = trim(steel_rim(plain_zone(im)))
            sprites.append((key + '_plain', fr, (ox - off[0], oy - off[1])))
        for k in ('fire_at', 'smoke_at', 'footprint', 'nine_slice'):
            if k in a:
                extra.setdefault(key, {})[k] = a[k]
        if key in pack_furnace.OPEN:
            extra.setdefault(key, {})['door'] = pack_furnace.door_box(src, key)
        if a.get('sheet'):
            fw, fh = a['frameWidth'], a['frameHeight']
            cols, rows = a['cols'], a['rows']
            sheets[key] = {'cols': cols, 'rows': rows, 'fps': a.get('fps', 10), 'loop': a.get('loop', True),
                           'dirs': bool(a.get('rows_are_directions'))}
            for r in range(rows):
                for c in range(cols):
                    fr, pad = im.crop((c * fw, r * fh, c * fw + fw, r * fh + fh)), 0
                    if cat in INK_CATS:
                        fr, pad = ink(fr)
                    fr = pack_furnace.open_door(key, fr, pad, src, r * cols + c)
                    fr = pack_furnace.hazard_bands(key, fr)  # hazard stripes on the plinth
                    fr, off = trim(fr)
                    sprites.append((f'{key}:{r * cols + c}', fr, (ox + pad - off[0], oy + pad - off[1])))
        else:
            fr, pad = (ink(im) if cat in INK_CATS else (im, 0))
            fr = pack_furnace.open_door(key, fr, pad, src)
            fr = pack_furnace.hazard_bands(key, fr)  # hazard stripes on the plinth
            fr, off = trim(fr)
            sprites.append((key, fr, (ox + pad - off[0], oy + pad - off[1])))
    for name, (im, o) in generated().items():
        sprites.append((name, im, o))
    # The firewood burning inside the furnace's firebox.
    sprites.append(('furnace_log',) + pack_furnace.log_sprite(src))
    # Ruins of an older camp and small stones, made from the pack's own sprites.
    sprites.extend(pack_extras.scenery(raw, ink, trim))
    # The furnace's fire light painted green (2026-11-30, tools/green_fire.py; its flames are recoloured as drawn).
    sprites[:] = [(n, green_fire.furnace_bowl(im) if n == 'building_furnace_lit_nofire' else im, o) for n, im, o in sprites]
    # The hero in his armour (2026-11-30): his own sheets re-drawn by pack_hero (hero_armour.py), in place of the pack's PNGs.
    hero, hero_sheets = pack_hero.hero_sprites(src, ink, trim)
    hero_names = {s[0] for s in hero}
    sprites[:] = [s for s in sprites if s[0] not in hero_names]
    sprites.extend(hero)
    sheets.update(hero_sheets)
    # A pose the pack does not have: the hero with both hands on the axe, for the spin.
    spin, spin_sheets = pack_hero.spin_sprites(src, ink, trim)
    sprites.extend(spin)
    sheets.update(spin_sheets)
    # The logs carried on the back, without the snow the pack's lying logs have.
    sprites.extend(pack_hero.bare_logs(src, ink, trim))
    # The hero building with a hammer and mining with a pick (2026-11-28).
    tool_frames, tool_sheets = pack_hero.tool_sprites(src, ink, trim)
    sprites.extend(tool_frames)
    sheets.update(tool_sheets)
    # A building the pack does not have, outlined like the rest.
    gh, (gox, goy) = greenhouse()
    gh, pad = ink(gh)
    gh, off = trim(gh)
    sprites.append(('building_greenhouse', gh, (gox + pad - off[0], goy + pad - off[1])))
    extra['building_greenhouse'] = {'footprint': [2, 2]}
    # UI icons the pack does not have, drawn in its style.
    pack_extras.flame_icon().save(os.path.join(dst, 'ui', 'icon_heat.png'))  # a more natural fire than the pack's teardrop (2026-11-29; wider and softer-shaded 2026-11-30)
    pack_extras.green_flame_icon().save(os.path.join(dst, 'ui', 'icon_heat_green.png'))  # the same fire in toxic green: the fire's row on the top-left card (2026-11-30)
    pack_extras.bed_icon().save(os.path.join(dst, 'ui', 'icon_bed.png'))  # a cosy bed with a red quilted duvet (2026-11-29; cabin_bed_icon before)
    pack_extras.stamina_disc_icon().save(os.path.join(dst, 'ui', 'icon_stamina.png'))
    pack_extras.cutlery_icon().save(os.path.join(dst, 'ui', 'icon_hunger.png'))
    pack_extras.armour_icon().save(os.path.join(dst, 'ui', 'icon_armour.png'))
    people_icon().save(os.path.join(dst, 'ui', 'icon_people.png'))
    meat_stack_icon(src).save(os.path.join(dst, 'ui', 'icon_meat_stack.png'))
    meat_stack_icon(src, cooked=True).save(os.path.join(dst, 'ui', 'icon_meat_stack_cooked.png'))
    # The wood icon is the user's own picture of three logs since 2026-12-02 (tools/icon-source/wood.png, cut out by
    # pack_extras.user_wood_icon); after the copy loop, so it replaces the pack's. (textured_wood_icon(<pack icon>), the
    # pack's log ends with more grain painted in, was the one before.)
    pack_extras.user_wood_icon().save(os.path.join(dst, 'ui', 'icon_wood.png'))
    tools_icon(os.path.join(src, '1x', manifest['icon_hammer']['file'])).save(os.path.join(dst, 'ui', 'icon_tools.png'))
    build_hammer_icon().save(os.path.join(dst, 'ui', 'icon_build_hammer.png'))
    bell_icon().save(os.path.join(dst, 'ui', 'icon_bell.png'))
    # The dock's own icons.
    pack_extras.thermo_icon().save(os.path.join(dst, 'ui', 'icon_dock_heat.png'))
    pack_extras.crew_icon().save(os.path.join(dst, 'ui', 'icon_dock_crew.png'))
    pack_extras.camp_bell_icon().save(os.path.join(dst, 'ui', 'icon_dock_bell.png'))
    pack_extras.furnace_cog_icon().save(os.path.join(dst, 'ui', 'icon_dock_lab.png'))
    # The Character panel: its dock icon and the weapons sold there.
    pack_extras.hero_icon().save(os.path.join(dst, 'ui', 'icon_dock_hero.png'))
    # icon_dock_bag.png is the user's own backpack art since 2026-11-28 (cut out of their mock-up; since 2026-11-30 the
    # blue pack with a bedroll and a radio), so it is not redrawn here; pack_extras.backpack_icon() is the drawn one it replaced.
    pack_extras.steel_axe_icon().save(os.path.join(dst, 'ui', 'icon_steel_axe.png'))
    pack_extras.battle_axe_icon().save(os.path.join(dst, 'ui', 'icon_battle_axe.png'))
    pack_extras.crossbow_icon().save(os.path.join(dst, 'ui', 'icon_crossbow.png'))
    pack_extras.arbalest_icon().save(os.path.join(dst, 'ui', 'icon_arbalest.png'))
    for n in range(1, len(pack_extras.LEVEL_BADGES) + 1):  # the hero's level badge, one per level (hud.ts)
        pack_extras.level_badge(n).save(os.path.join(dst, 'ui', f'lv_badge_{n}.png'))
    # The HUD's axe is the hero's own axe sprite, in the colours of each axe tier.
    for suffix, tint in pack_extras.HERO_AXE_ICONS:
        pack_extras.hero_axe_icon(axe()[0], tint).save(os.path.join(dst, 'ui', f'icon_hero_axe{suffix}.png'))

    # Scratched steel crates in place of the pack's wooden ones, and the barrel as a waste drum (the user, 2026-11-30;
    # tools/metal_crates.py).
    import metal_crates
    sprites = [(n, metal_crates.metalise(n, im), o) if n in metal_crates.NAMES else (n, im, o) for n, im, o in sprites]
    sprites = [s for s in sprites if s[0] != 'prop_barrel'] + [('prop_barrel',) + metal_crates.waste_drum()]

    # The redesigned buildings (the user's drawings, 2026-12-01): the frames tools/pack_buildings.py rendered from
    # tools/buildings/svg, kept in tools/buildings/frames so a re-pack needs no browser. Their lights, chimneys,
    # doors and footprints go in extra.
    import pack_buildings
    if os.path.exists(os.path.join(pack_buildings.FRAMES, 'frames.json')):
        bsp, bextra = pack_buildings.sprites()
        sprites += bsp
        extra.update(bextra)

    sprites.sort(key=lambda s: (-s[1].height, -s[1].width))
    pages = []
    frames = {}
    for name, im, (ox, oy) in sprites:
        w, h = im.width + GAP, im.height + GAP
        spot = None
        for pi, (packer, _) in enumerate(pages):
            p = packer.insert(w, h)
            if p:
                spot = (pi, p)
                break
        if not spot:
            packer = Skyline(PAGE)
            pages.append((packer, Image.new('RGBA', (PAGE, PAGE), (0, 0, 0, 0))))
            spot = (len(pages) - 1, packer.insert(w, h))
        pi, (x, y) = spot
        pages[pi][1].paste(im, (x + 1, y + 1))
        frames[name] = [pi, x + 1, y + 1, im.width, im.height, ox, oy]

    for i, (_, img) in enumerate(pages):
        img.save(os.path.join(dst, f'atlas{i}.png'), optimize=True)
    json.dump({'page': PAGE, 'pages': len(pages), 'frames': frames, 'sheets': sheets, 'extra': extra},
              open(os.path.join(dst, 'atlas.json'), 'w'), separators=(',', ':'))
    print(f'{len(frames)} frames on {len(pages)} pages of {PAGE}²; '
          f'{sum(1 for k in manifest)} assets in the pack')
    # The mutant pack (the animals and bosses of the attacks) goes on its own pages after everything
    # else, so that it can be re-added on its own (tools/pack_mutants.py) without a re-pack.
    mutants = os.path.join(os.path.dirname(os.path.abspath(src.rstrip('/'))), 'firerush-mutant-pack')
    if os.path.isdir(mutants):
        pack_mutants.run(mutants, dst)
    else:
        print(f'No mutant pack at {mutants}: run tools/pack_mutants.py <pack> to add the mutants')


if __name__ == '__main__':
    main()
