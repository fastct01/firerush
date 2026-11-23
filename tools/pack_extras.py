"""
Extra art made by the packer (imported by pack_assets.py):

  * four dock icons drawn for the game in the style of the pack's UI icons (dark ink outline,
    flat fills with one highlight and one shade): a brass bell (Journal), a cog
    with a fire in its hub (Lab), a flat three-person group glyph (People), and a thermometer
    (Heat map);
  * scenery derived from the pack's own sprites: the ruins of an older camp (a roofless shack, a
    wrecked cart, snowed-in crates, a broken palisade) and small stones.

Needs Pillow.
"""
import math
import random

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

INK = (31, 40, 61, 255)


class Pen:
    """Draws on a 128-unit canvas, supersampled; shapes get an ink edge by drawing them grown first."""

    def __init__(self, n=256, s=4):
        self.n = n
        self.k = n * s / 128.0
        self.im = Image.new('RGBA', (n * s, n * s), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.im)

    def _p(self, pts):
        return [(x * self.k, y * self.k) for x, y in pts]

    def poly(self, pts, fill, grow=0.0):
        p = self._p(pts)
        self.d.polygon(p, fill=fill)
        if grow > 0:
            r = grow * self.k
            self.d.line(p + [p[0]], fill=fill, width=int(round(r * 2)), joint='curve')
            for x, y in p:
                self.d.ellipse([x - r, y - r, x + r, y + r], fill=fill)

    def disc(self, cx, cy, r, fill, ry=None):
        ry = r if ry is None else ry
        self.d.ellipse([(cx - r) * self.k, (cy - ry) * self.k, (cx + r) * self.k, (cy + ry) * self.k], fill=fill)

    def rrect(self, x0, y0, x1, y1, r, fill):
        self.d.rounded_rectangle([x0 * self.k, y0 * self.k, x1 * self.k, y1 * self.k], radius=r * self.k, fill=fill)

    def line(self, pts, fill, width):
        p = self._p(pts)
        self.d.line(p, fill=fill, width=int(round(width * self.k)), joint='curve')
        r = width * self.k / 2
        for x, y in (p[0], p[-1]):
            self.d.ellipse([x - r, y - r, x + r, y + r], fill=fill)

    def done(self):
        return self.im.resize((self.n, self.n), Image.LANCZOS)


def _rot(pts, cx, cy, deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return [(cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c) for x, y in pts]


def camp_bell_icon():
    """Journal: a standard notification bell in brass: knob, round shoulders, flared rim, clapper."""
    p = Pen()
    O = 5.5
    brass, lit, shade = (242, 170, 48, 255), (255, 222, 124, 255), (190, 110, 22, 255)

    def bez(p0, p1, p2, p3, n=24):
        out = []
        for i in range(n + 1):
            t = i / n
            u = 1 - t
            out.append((u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
                        u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1]))
        return out

    # right half of the dome and skirt, from the crown down to the rim
    right = bez((64, 26), (80, 26), (89, 37), (89, 52)) + bez((89, 52), (89, 70), (93, 80), (104, 86))[1:]
    body = right + [(104, 90), (24, 90)] + [(128 - x, y) for x, y in reversed(right)]
    # highlight down the left side, shade down the right, both following the outline
    inset = lambda pts, k: [(64 + (x - 64) * k, y) for x, y in pts]
    lft = [(128 - x, y) for x, y in right if y > 30]
    hi = inset(lft, 0.86) + list(reversed(inset(lft, 0.62)))
    sh = inset(right[4:], 1.0) + list(reversed(inset(right[4:], 0.74)))

    # ink
    p.rrect(57 - O, 13 - O, 71 + O, 28 + O, 6 + O, INK)
    p.disc(64, 100, 10.5 + O, INK)
    p.poly(body, INK, O)
    p.rrect(20 - O, 84 - O, 108 + O, 96 + O, 6 + O, INK)
    # fills
    p.rrect(57, 13, 71, 28, 6, shade)
    p.rrect(59, 15, 65, 22, 3, brass)
    p.disc(64, 100, 10.5, shade)
    p.disc(61, 104, 4, brass)
    p.poly(body, brass)
    p.poly(sh, shade)
    p.poly(hi, lit)
    p.rrect(20, 84, 108, 96, 6, brass)
    p.rrect(20, 91, 108, 96, 5, shade)
    p.rrect(26, 86, 70, 89, 1.5, lit)
    return p.done()


def furnace_cog_icon():
    """Lab: a steel cog, open in the middle, with frost on its upper teeth."""
    p = Pen()
    O = 5.5
    cx, cy = 64, 66
    steel, lit, shade = (170, 184, 204, 255), (226, 234, 245, 255), (112, 126, 152, 255)
    teeth, r_out, r_root = 8, 53, 40

    def gear(ro, rr, half=0.5):
        pts = []
        for i in range(teeth):
            a = 2 * math.pi * i / teeth - math.pi / 2
            w_out, w_root = 0.21 * half * 2, 0.30 * half * 2
            for da, r in ((-w_root, rr), (-w_out, ro), (w_out, ro), (w_root, rr)):
                pts.append((cx + r * math.cos(a + da), cy + r * math.sin(a + da)))
        return pts

    p.poly(gear(r_out, r_root), INK, O)
    p.poly(gear(r_out, r_root), steel)
    # lit from the upper left: lighter faces on that side, darker opposite
    for i in range(teeth):
        a = 2 * math.pi * i / teeth - math.pi / 2
        k = math.cos(a + 2.2)  # 1 = facing the light
        tone = lit if k > 0.35 else shade if k < -0.35 else None
        if tone:
            tip = [(cx + r * math.cos(a + da), cy + r * math.sin(a + da)) for da, r in ((-0.15, r_out - 3), (0.15, r_out - 3), (0.2, r_root + 2), (-0.2, r_root + 2))]
            p.poly(tip, tone)
    p.disc(cx, cy, r_root - 2, steel)
    p.disc(cx - 2, cy - 2, r_root - 7, lit)
    p.disc(cx + 1.5, cy + 1.5, r_root - 8, steel)
    # the middle is an open hole, ringed in ink, so the button shows through
    p.disc(cx, cy, 24, INK)
    p.disc(cx, cy, 18.5, (0, 0, 0, 0))
    # frost on the three upper teeth
    for i in (7, 0, 1):
        a = 2 * math.pi * i / teeth - math.pi / 2
        cap = [(cx + r * math.cos(a + da), cy + r * math.sin(a + da)) for da, r in ((-0.26, r_out - 9), (-0.24, r_out + 1.5), (-0.08, r_out + 4), (0.1, r_out + 2.5), (0.25, r_out + 3.5), (0.27, r_out - 8), (0.08, r_out - 5), (-0.1, r_out - 7))]
        p.poly(cap, INK, 2.4)
        p.poly(cap, (248, 251, 255, 255))
    return p.done()


def crew_icon():
    """People: a flat group glyph, three head-and-shoulders silhouettes (you in front, in blue)."""
    p = Pen()
    O = 5.5

    def shoulders(cx, top, w, bottom, x_from=None):
        """A bust: a half-ellipse of shoulders on a flat base; from x_from rightwards only, for the shade."""
        rr = w * 0.38
        arc = [(cx - w / 2 * math.cos(t), top + rr - rr * math.sin(t)) for t in [i * math.pi / 32 for i in range(33)]]
        pts = [(cx - w / 2, bottom)] + arc + [(cx + w / 2, bottom)]
        if x_from is None:
            return pts
        t = math.acos(max(-1.0, min(1.0, (cx - x_from) / (w / 2))))
        return [(x_from, bottom), (x_from, top + rr - rr * math.sin(t))] + [q for q in arc if q[0] > x_from] + [(cx + w / 2, bottom)]

    def person(cx, hy, hr, top, w, bottom, fill, shade):
        p.poly(shoulders(cx, top, w, bottom), INK, O)
        p.poly(shoulders(cx, top, w, bottom), fill)
        p.poly(shoulders(cx, top, w, bottom, cx + w * 0.2), shade)
        p.disc(cx, hy, hr + O, INK)            # the ink ring also parts the head from the shoulders
        p.disc(cx, hy, hr, shade)
        p.disc(cx - hr * 0.14, hy, hr * 0.86, fill)

    back, back_sh = (196, 214, 238, 255), (150, 174, 210, 255)
    person(32, 40, 15, 61, 50, 110, back, back_sh)
    person(96, 40, 15, 61, 50, 110, back, back_sh)
    person(64, 47, 20, 75, 72, 121, (64, 140, 232, 255), (40, 104, 196, 255))
    return p.done()


def thermo_icon():
    """Heat map: a thermometer on its own, big enough to read at dock size."""
    p = Pen()
    O = 5.5
    glass, glass_sh = (244, 248, 253, 255), (206, 220, 238, 255)
    red, red_lit = (228, 62, 60, 255), (255, 150, 140, 255)
    # ink: the tube and the bulb
    p.rrect(48 - O, 6 - O, 80 + O, 92 + O, 16 + O, INK)
    p.disc(64, 93, 27 + O, INK)
    # glass, with a shaded right-hand side
    p.rrect(48, 6, 80, 92, 16, glass)
    p.rrect(69, 11, 80, 88, 8, glass_sh)
    p.disc(64, 93, 27, glass)
    # the red column rising from the bulb
    p.disc(64, 93, 19, red)
    p.rrect(57.5, 34, 70.5, 93, 6.5, red)
    p.rrect(59.5, 39, 63.5, 82, 2, red_lit)
    p.disc(56.5, 87, 5, red_lit)
    for y in (20, 31, 42, 53, 64):
        p.line([(71.5, y), (78.5, y)], INK, 3)
    return p.done()


# ---- personal weapons and the Character dock icon ------------------------------------------------

WOOD, WOOD_LIT, WOOD_SH = (201, 140, 74, 255), (238, 186, 118, 255), (150, 96, 46, 255)
STEEL, STEEL_LIT, STEEL_SH = (176, 196, 222, 255), (238, 245, 253, 255), (114, 136, 172, 255)
GOLD, GOLD_LIT, GOLD_SH = (246, 190, 60, 255), (255, 232, 140, 255), (198, 132, 26, 255)
LEATHER, RED, RED_SH = (104, 62, 40, 255), (224, 72, 62, 255), (170, 44, 44, 255)


def _axe_icon(head, lit, shade, beard=0.0, double=False, wrap=None, boss=None):
    """
    An axe leaning to the right like the pack's own axe icon: a wooden handle and a head with a
    honed (lit) cutting edge. `beard` drops the lower horn of the blade, `double` gives it a second
    bit and a spike, `wrap` binds the grip, `boss` puts a rivet on the eye.
    """
    p = Pen()
    O = 5.5
    R = lambda pts: _rot(pts, 62, 68, 40)  # noqa: E731

    def bit(side):
        x = lambda d: 64 + side * d  # noqa: E731
        return [(x(4), 30), (x(20), 27), (x(34), 14), (x(42), 26), (x(45), 42), (x(42), 58 + beard * 0.5),
                (x(34), 70 + beard), (x(20), 55), (x(4), 52)]

    def edge(side):
        x = lambda d: 64 + side * d  # noqa: E731
        return [(x(34), 14), (x(42), 26), (x(45), 42), (x(42), 58 + beard * 0.5), (x(34), 70 + beard),
                (x(30), 61 + beard * 0.8), (x(37), 42), (x(30), 23)]

    def under(side):
        x = lambda d: 64 + side * d  # noqa: E731
        return [(x(4), 43), (x(20), 45), (x(33), 50 + beard * 0.3), (x(30), 61 + beard * 0.8), (x(20), 55), (x(4), 52)]

    handle = [(58, 16), (70, 16), (71, 118), (57, 118)]
    poll = [(51, 31), (60, 31), (60, 51), (51, 51)]
    spike = [(59, 18), (64, 2), (69, 18)]
    sides = (1, -1) if double else (1,)
    # ink
    p.poly(R(handle), INK, O)
    for s in sides:
        p.poly(R(bit(s)), INK, O)
    if double:
        p.poly(R(spike), INK, O)
    else:
        p.poly(R(poll), INK, O)
    # the handle: lit down its left side, shaded down its right
    p.poly(R(handle), WOOD)
    p.poly(R([(65.5, 16), (70, 16), (71, 118), (66, 118)]), WOOD_SH)
    p.poly(R([(59.5, 58), (62, 58), (61.5, 112), (59, 112)]), WOOD_LIT)
    if wrap:
        for y in (86, 96, 106):
            p.poly(R([(57.3, y), (70.7, y), (70.9, y + 6), (57.1, y + 6)]), wrap)
    # the head
    if double:
        p.poly(R(spike), head)
        p.poly(R([(64, 2), (69, 18), (64, 18)]), shade)
    else:
        p.poly(R(poll), shade)
    for s in sides:
        p.poly(R(bit(s)), head)
        p.poly(R(under(s)), shade)
        p.poly(R(edge(s)), lit)
    p.poly(R([(57, 27), (71, 27), (71, 55), (57, 55)]), head)
    p.poly(R([(66.5, 27), (71, 27), (71, 55), (66.5, 55)]), shade)
    if boss:
        (bx, by), = R([(64, 41)])
        p.disc(bx, by, 9, INK)
        p.disc(bx, by, 6, boss[1])
        p.disc(bx - 1.2, by - 1.2, 3.6, boss[0])
    return p.done()


def steel_axe_icon():
    """Steel Axe: a bearded blade of blue steel, the grip bound in leather."""
    return _axe_icon(STEEL, STEEL_LIT, STEEL_SH, beard=12, wrap=LEATHER)


def battle_axe_icon():
    """Battle Axe: two bits and a spike, a gold rivet on the eye, the grip bound in red."""
    return _axe_icon((150, 166, 196, 255), (232, 240, 252, 255), (98, 114, 150, 255), double=True, wrap=RED, boss=(GOLD_LIT, GOLD))


def _crossbow_icon(prod, prod_lit, prod_sh, w0, w1, heavy=False):
    """A crossbow seen from above, aimed up and to the right: tiller, prod, a drawn string and a bolt on the rail."""
    p = Pen()
    O = 5.5
    R = lambda pts: _rot(pts, 64, 64, 45)  # noqa: E731
    stock = [(57.5, 30), (70.5, 30), (71.5, 88), (76, 104), (72, 122), (56, 122), (52, 104), (56.5, 88)]

    def band(a, b, y_at):
        top, bot = [], []
        for i in range(-16, 17):
            t = i / 16
            x, y = 64 + 50 * t, y_at(t)
            w = a + (b - a) * abs(t)
            top.append((x, y - w / 2))
            bot.append((x, y + w / 2))
        return top + bot[::-1]

    curve = lambda t: 36 + 18 * t * t  # noqa: E731  (the limbs sweep back towards the butt)
    limb = band(w0, w1, curve)
    glint = band(w0 * 0.3, w1 * 0.3, lambda t: curve(t) - w0 * 0.22 + (w0 - w1) * 0.11 * abs(t))
    tip_l, tip_r, nut = (14, 54), (114, 54), (64, 80)
    shaft = [(61.6, 18), (66.4, 18), (66.4, 80), (61.6, 80)]
    point = [(64, 2), (72.5, 20), (55.5, 20)]
    fl_l, fl_r = [(61.6, 62), (54, 70), (54, 78), (61.6, 76)], [(66.4, 62), (74, 70), (74, 78), (66.4, 76)]
    crank = [(42, 113), (86, 113), (86, 119), (42, 119)]
    # ink
    p.line(R([tip_l, nut, tip_r]), INK, 5)
    if heavy:
        p.poly(R(crank), INK, O * 0.8)
        for x in (42, 86):
            (kx, ky), = R([(x, 116)])
            p.disc(kx, ky, 6.5 + O * 0.7, INK)
    p.poly(R(stock), INK, O)
    p.poly(R(limb), INK, O)
    for q in (shaft, point, fl_l, fl_r):
        p.poly(R(q), INK, O * 0.62)
    # the string, pale against the ink
    p.line(R([tip_l, nut, tip_r]), (232, 238, 247, 255), 1.7)
    # the tiller
    if heavy:
        p.poly(R(crank), STEEL_SH)
        for x in (42, 86):
            (kx, ky), = R([(x, 116)])
            p.disc(kx, ky, 6.5, GOLD)
            p.disc(kx - 1.5, ky - 1.5, 3, GOLD_LIT)
    p.poly(R(stock), WOOD)
    p.poly(R([(66, 30), (70.5, 30), (71.5, 88), (76, 104), (72, 122), (66, 122)]), WOOD_SH)
    p.poly(R([(59, 84), (61.5, 84), (58.5, 104), (60, 118), (57.5, 118), (55, 104)]), WOOD_LIT)
    if heavy:
        for y in (44, 94):
            p.poly(R([(57.2, y), (70.8, y), (71, y + 7), (57, y + 7)]), STEEL)
            p.poly(R([(66, y), (70.8, y), (71, y + 7), (66, y + 7)]), STEEL_SH)
    # the prod
    p.poly(R(limb), prod)
    p.poly(R(band(w0 * 0.42, w1 * 0.42, lambda t: curve(t) + w0 * 0.29 - (w0 - w1) * 0.145 * abs(t))), prod_sh)
    p.poly(R(glint), prod_lit)
    # the bolt on the rail
    p.poly(R(shaft), (120, 80, 46, 255))
    p.poly(R(point), STEEL)
    p.poly(R([(64, 2), (72.5, 20), (64, 20)]), STEEL_SH)
    p.poly(R(fl_l), RED)
    p.poly(R(fl_r), RED_SH)
    (nx, ny), = R([nut])
    p.disc(nx, ny, 7.2, INK)
    p.disc(nx, ny, 4.4, GOLD if heavy else STEEL)
    return p.done()


def crossbow_icon():
    """Crossbow: a wooden prod on a wooden tiller, a bolt on the rail."""
    return _crossbow_icon((176, 116, 58, 255), (226, 170, 104, 255), (128, 80, 40, 255), 10, 6)


def arbalest_icon():
    """Arbalest: a heavy steel prod, steel bands on the tiller and a windlass at the butt."""
    return _crossbow_icon(STEEL, STEEL_LIT, STEEL_SH, 13, 7.5, heavy=True)


def hero_icon():
    """Character: your own bust (the blue figure of the People glyph) and a gold star for what you have earned."""
    p = Pen()
    O = 5.5
    blue, blue_sh = (64, 140, 232, 255), (40, 104, 196, 255)
    cx, hy, hr, top, w, bottom = 54, 38, 23, 70, 86, 122
    rr = w * 0.38
    arc = [(cx - w / 2 * math.cos(t), top + rr - rr * math.sin(t)) for t in [i * math.pi / 32 for i in range(33)]]
    bust = [(cx - w / 2, bottom)] + arc + [(cx + w / 2, bottom)]
    x_from = cx + w * 0.2
    t = math.acos((cx - x_from) / (w / 2))
    shade = [(x_from, bottom), (x_from, top + rr - rr * math.sin(t))] + [q for q in arc if q[0] > x_from] + [(cx + w / 2, bottom)]
    p.poly(bust, INK, O)
    p.poly(bust, blue)
    p.poly(shade, blue_sh)
    p.disc(cx, hy, hr + O, INK)
    p.disc(cx, hy, hr, blue_sh)
    p.disc(cx - hr * 0.14, hy, hr * 0.86, blue)

    def star(sx, sy, r1, r2):
        return [(sx + (r1 if i % 2 == 0 else r2) * math.sin(i * math.pi / 5), sy - (r1 if i % 2 == 0 else r2) * math.cos(i * math.pi / 5)) for i in range(10)]

    p.poly(star(95, 90, 29, 13.5), INK, O)
    p.poly(star(95, 90, 29, 13.5), GOLD)
    p.poly([q for q in star(95, 90, 29, 13.5) if q[0] >= 95] + [(95, 90)], GOLD_SH)
    p.poly(star(91.5, 86, 11, 5.2), GOLD_LIT)
    return p.done()


def hero_axe_icon(sprite, tint=(1, 1, 1)):
    """
    The HUD's axe icon, made from the very sprite the hero swings (the packer's tool_axe), so the
    story strip, the "Chop tree" prompt and the work button show the axe that is on screen: the
    grey poll, the flared blade, the dark outline and the banded grip. A piece is taken out of the
    middle of the (uniform) shaft so the head stays readable at icon size, and the whole axe leans
    to the right. `tint` multiplies its colours the way the renderer tints the Steel Axe and the
    Battle Axe in the hero's hands (AXE_LOOK in src/render/scene.ts).
    """
    n, k, pad, lean = 256, 4, 14, 40
    w, h = sprite.size
    a, b = round(h * 0.483), round(h * 0.733)
    sprite = sprite.convert('RGBA')
    top, grip = sprite.crop((0, 0, w, a)), sprite.crop((0, b, w, h))
    im = Image.new('RGBA', (w, top.height + grip.height), (0, 0, 0, 0))
    im.paste(top, (0, 0))
    im.paste(grip, (0, top.height))
    # Scale with premultiplied alpha, so the outline does not pick up a dark fringe.
    im = im.convert('RGBa').resize((im.width * k, im.height * k), Image.LANCZOS).convert('RGBA')
    if tuple(tint) != (1, 1, 1):
        r, g, bl, al = im.split()
        im = Image.merge('RGBA', (r.point(lambda v: int(v * tint[0])), g.point(lambda v: int(v * tint[1])), bl.point(lambda v: int(v * tint[2])), al))
    im = im.rotate(-lean, resample=Image.BICUBIC, expand=True)
    im = im.crop(im.getbbox())
    s = min((n - 2 * pad) / im.width, (n - 2 * pad) / im.height)
    im = im.convert('RGBa').resize((round(im.width * s), round(im.height * s)), Image.LANCZOS).convert('RGBA')
    out = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    out.alpha_composite(im, ((n - im.width) // 2, (n - im.height) // 2))
    return out


# The hero's axe icon for each axe tier: file name suffix and tint (the same tints as AXE_LOOK in src/render/scene.ts).
HERO_AXE_ICONS = (('', (1, 1, 1)), ('_steel', (0.7, 0.86, 1)), ('_battle', (1, 0.8, 0.36)))


# ---- scenery derived from the pack's sprites ----------------------------------------------------

def _weather(im, colour=0.5, bright=0.82):
    """Old, grey and frozen: less colour, less light, a touch of blue."""
    a = im.getchannel('A')
    rgb = ImageEnhance.Brightness(ImageEnhance.Color(im.convert('RGB')).enhance(colour)).enhance(bright)
    rgb = Image.blend(rgb, Image.new('RGB', im.size, (120, 140, 176)), 0.14)
    out = rgb.convert('RGBA')
    out.putalpha(a)
    return out


def _snow_cap(im, depth=9, rng=None, cover=1.0):
    """Snow lying on whatever faces up: a white band below the top edge of every column."""
    rng = rng or random.Random(3)
    w, h = im.size
    a = im.getchannel('A').load()
    snow = Image.new('L', (w, h), 0)
    px = snow.load()
    wob = [rng.uniform(0.55, 1.25) for _ in range(w // 9 + 3)]
    for x in range(w):
        top = next((y for y in range(h) if a[x, y] > 128), None)
        if top is None:
            continue
        t = x / 9.0
        k = wob[int(t)] * (1 - (t % 1)) + wob[int(t) + 1] * (t % 1)
        d = int(depth * k * cover)
        for y in range(top, min(h, top + d)):
            if a[x, y] > 128:
                px[x, y] = 255
    snow = snow.filter(ImageFilter.GaussianBlur(1.1)).point(lambda v: 255 if v > 110 else 0)
    out = im.copy()
    out.paste((247, 250, 255, 255), (0, 0), snow)
    # a soft blue shade under the snow's lower edge
    edge = ImageChops.subtract(ImageChops.offset(snow, 0, 3), snow)
    edge = ImageChops.multiply(edge, im.getchannel('A'))
    out.paste((150, 176, 214, 255), (0, 0), edge.point(lambda v: 90 if v > 0 else 0))
    return out


def _break_top(im, keep=0.55, rng=None, tooth=26):
    """Tear the top off along a jagged line (a roof gone, stakes snapped)."""
    rng = rng or random.Random(5)
    x0, y0, x1, y1 = im.getbbox()
    cut = y0 + (y1 - y0) * (1 - keep)
    pts = [(x0 - 4, y0 - 4)]
    x = x0 - 4
    while x < x1 + tooth:
        pts.append((x, cut + rng.uniform(-0.16, 0.16) * (y1 - y0)))
        x += rng.uniform(0.5, 1.0) * tooth
    pts += [(x1 + 4, y0 - 4)]
    mask = Image.new('L', im.size, 255)
    ImageDraw.Draw(mask).polygon(pts, fill=0)
    out = im.copy()
    out.putalpha(ImageChops.multiply(im.getchannel('A'), mask))
    return out


def scenery(raw, ink, trim):
    """
    raw: {name: (RGBA image as drawn in the pack, (ox, oy))}. Returns [(name, image, (ox, oy))]
    ready for the atlas (outlined and trimmed like the pack's own props).
    """
    out = []

    def add(name, im, origin):
        fr, pad = ink(im)
        fr, off = trim(fr)
        out.append((name, fr, (origin[0] + pad - off[0], origin[1] + pad - off[1])))

    def canvas(im, origin, margin=24):
        big = Image.new('RGBA', (im.width + 2 * margin, im.height + 2 * margin), (0, 0, 0, 0))
        big.alpha_composite(im, (margin, margin))
        return big, (origin[0] + margin, origin[1] + margin)

    if 'building_log_cabin' in raw:
        im, o = raw['building_log_cabin']
        add('ruin_shack', _snow_cap(_weather(_break_top(im, 0.5, random.Random(11), 34)), 12, random.Random(12)), o)
    if 'prop_log_cart' in raw:
        im, o = raw['prop_log_cart']
        big, bo = canvas(im, o)
        tilted = big.rotate(13, resample=Image.BICUBIC, center=bo)
        add('ruin_cart', _snow_cap(_weather(tilted, 0.55, 0.85), 8, random.Random(31)), bo)
    if 'prop_crate_stack' in raw:
        im, o = raw['prop_crate_stack']
        add('ruin_crates', _snow_cap(_weather(im, 0.5, 0.82), 9, random.Random(41)), o)
    if 'fence_x' in raw:
        im, o = raw['fence_x']
        broken = _break_top(im, 0.6, random.Random(51), 9)
        big, bo = canvas(broken, o)
        add('ruin_fence', _snow_cap(_weather(big.rotate(-7, resample=Image.BICUBIC, center=bo), 0.55, 0.85), 5, random.Random(52)), bo)
    if 'rock_small' in raw:
        im, o = raw['rock_small']
        for name, parts in (('rock_pebbles_a', [(0.42, -20, 2), (0.3, 16, 8), (0.24, 2, -8)]), ('rock_pebbles_b', [(0.36, 10, 2), (0.26, -18, 7)])):
            w, h = 150, 96
            cv = Image.new('RGBA', (w, h), (0, 0, 0, 0))
            for k, dx, dy in parts:
                s = im.resize((max(1, int(im.width * k)), max(1, int(im.height * k))), Image.LANCZOS)
                cv.alpha_composite(s, (int(w / 2 + dx - o[0] * k), int(h * 0.6 + dy - o[1] * k)))
            add(name, cv, (w // 2, int(h * 0.6)))
    return out
