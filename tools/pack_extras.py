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
import os
import random
import sys

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from biohazard import paint as bio_paint  # noqa: E402  the game's one biohazard symbol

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


# ---- the player's gauges (top left): food and stamina --------------------------------------------

def _ell(cx, cy, rx, ry, a0=0, a1=360, n=48):
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

def hunger_icon():
    """A wooden bowl of stew with a bone standing in it and steam curling off. The food icon until
    2026-11-27, when the user asked for something else: drumstick_icon is icon_hunger.png now."""
    p = Pen()
    O = 5.5
    wood, wood_lit, wood_sh = (201, 140, 74, 255), (238, 186, 118, 255), (150, 96, 46, 255)
    stew, stew_lit, stew_sh = (226, 120, 44, 255), (250, 172, 82, 255), (182, 84, 30, 255)
    bone, bone_sh = (250, 244, 230, 255), (214, 200, 176, 255)
    steam = (236, 244, 252, 255)
    bowl = _ell(64, 66, 50, 42, 0, 180)                  # the lower half of the bowl
    rim = _ell(64, 66, 50, 13)
    foot = (44, 102, 84, 114)
    bone_pts = _rot([(56, 42), (72, 42), (72, 72), (56, 72)], 64, 57, 28)
    # steam: two thick wavy wisps
    wave = lambda x0, y0, y1, ph: [(x0 + 5 * math.sin(ph + (y0 - y) / 7.5), y) for y in [y0 - (y0 - y1) * i / 20 for i in range(21)]]
    wisps = [wave(38, 48, 12, 0.0), wave(90, 46, 14, 2.4)]
    # ink
    for w in wisps:
        p.line(w, INK, 10 + 2 * O)
    p.rrect(foot[0] - O, foot[1] - O, foot[2] + O, foot[3] + O, 5 + O, INK)
    p.poly(bowl, INK, O)
    p.poly(rim, INK, O)
    p.poly(bone_pts, INK, O)
    bx, by = _rot([(64, 30)], 64, 57, 28)[0]
    p.disc(bx - 5, by - 2, 8 + O, INK); p.disc(bx + 5, by + 2, 8 + O, INK)
    # fills: steam
    for w in wisps:
        p.line(w, steam, 10)
    # foot and bowl
    p.rrect(*foot, 5, wood_sh)
    p.poly(bowl, wood)
    p.poly(_ell(64, 66, 50, 42, 15, 90), wood_sh)            # shade on the right-hand side
    p.line([(64 + 43 * math.cos(math.radians(a)), 68 + 34 * math.sin(math.radians(a))) for a in range(118, 168, 5)], wood_lit, 5)
    p.poly(rim, wood_lit)
    # the stew and the bone in it
    p.poly(_ell(64, 67, 42, 9), stew)
    p.poly(_ell(64, 69, 42, 7, 0, 180), stew_sh)
    p.disc(46, 64, 5, stew_lit); p.disc(80, 66, 4, stew_lit)
    p.poly(bone_pts, bone)
    p.disc(bx - 5, by - 2, 8, bone); p.disc(bx + 5, by + 2, 8, bone)
    p.poly(_rot([(66, 46), (72, 46), (72, 72), (66, 72)], 64, 57, 28), bone_sh)
    p.disc(56, 69, 6, (150, 52, 40, 255))                   # a chunk of meat
    p.disc(55, 67, 2.5, (214, 96, 80, 255))
    return p.done()


def drumstick_icon():
    """Food (the HUD gauge, and the hunger warning): a roast drumstick, golden brown, with a bite out of it.
    Cooked brown, so it is not the red raw drumstick (icon_meat) of the stores."""
    p = Pen()
    O = 5.5
    meat, meat_lit, meat_sh = (214, 124, 54, 255), (248, 184, 104, 255), (164, 82, 36, 255)
    crust = (134, 64, 30, 255)
    bone, bone_sh = (250, 244, 230, 255), (214, 200, 176, 255)
    flesh = (248, 214, 170, 255)  # the pale meat inside the bite
    # Drawn lying along x (meat left, bone right), then turned so the bone points up and right.
    turn = lambda pts: _rot([(x + 2, y + 2) for x, y in pts], 64, 64, -42)

    def drop(cx, cy, rx, ry, neck, a0=0, a1=360, step=5):
        """The meat: an egg that narrows towards the bone (+x)."""
        out = []
        for a in range(a0, a1 + 1, step):
            t = math.radians(a)
            k = 1 - neck * max(0.0, math.cos(t)) ** 2
            out.append((cx + rx * math.cos(t), cy + ry * math.sin(t) * k))
        return out

    body = turn(drop(46, 64, 32, 28, 0.6))
    shaft = turn([(70, 59), (98, 59), (98, 69), (70, 69)])
    knobs = turn([(100, 56.5), (100, 71.5)])
    # ink
    p.poly(shaft, INK, O)
    for k in knobs:
        p.disc(*k, 8 + O, INK)
    p.poly(body, INK, O)
    # bone
    p.poly(shaft, bone)
    for k in knobs:
        p.disc(*k, 8, bone)
    p.poly(turn([(70, 65), (98, 65), (98, 69), (70, 69)]), bone_sh)
    p.disc(*turn([(102, 74)])[0], 4.5, bone_sh)
    # meat: base, the underside in shade, two crust lines, a highlight along the top
    p.poly(body, meat)
    p.poly(turn(drop(46, 64, 32, 28, 0.6, 20, 160) + [(46, 72)]), meat_sh)
    p.poly(turn(drop(46, 64, 32, 28, 0.6, 30, 150)), meat_sh)
    for a, b in (((36, 58), (50, 54)), ((44, 68), (60, 64))):
        p.line(turn([a, b]), crust, 3.4)
    p.line(turn(drop(46, 63, 25, 21, 0.6, 205, 265, 4)), meat_lit, 5.5)
    # the bite, out of the round end's top: a scalloped hole edged in ink, pale meat inside the edge
    bites = [(*turn([c])[0], r) for c, r in (((20, 48), 10), ((30, 39), 9.5))]

    def mask(grow):
        m = Image.new('L', p.im.size, 0)
        d = ImageDraw.Draw(m)
        for x, y, r in bites:
            d.ellipse([(x - r - grow) * p.k, (y - r - grow) * p.k, (x + r + grow) * p.k, (y + r + grow) * p.k], fill=255)
        return m
    solid = p.im.getchannel('A').point(lambda v: 255 if v > 0 else 0)
    p.im.paste(Image.new('RGBA', p.im.size, flesh), (0, 0), ImageChops.multiply(mask(O * 0.8 + 4), solid))
    p.im.paste(Image.new('RGBA', p.im.size, INK), (0, 0), ImageChops.multiply(mask(O * 0.8), solid))
    p.im.putalpha(ImageChops.subtract(p.im.getchannel('A'), mask(0)))
    return p.done()



def ration_tin_icon():
    """Food (the HUD gauge, and the hunger warning) since 2026-11-28, when the user asked for something
    other than the drumstick: an opened ration tin, its lid peeled back, stew inside and a spoon in it."""
    p = Pen()
    O = 5.5
    tin, tin_lit, tin_sh = (178, 190, 206, 255), (232, 238, 246, 255), (122, 136, 158, 255)
    label, label_lit, label_sh = (214, 74, 58, 255), (244, 120, 96, 255), (160, 44, 40, 255)
    food, food_lit = (196, 112, 56, 255), (232, 158, 92, 255)
    spoon, spoon_sh = (226, 232, 240, 255), (150, 162, 182, 255)
    cx, top, bot, rx, ry = 60, 54, 108, 36, 11
    body = [(cx - rx, top), (cx - rx, bot)] + _ell(cx, bot, rx, ry, 180, 0) + [(cx + rx, top)]
    rim = _ell(cx, top, rx, ry)
    lid = _rot(_ell(cx + 4, top - 26, rx - 2, ry - 1), cx + rx - 4, top - 4, 62)
    handle = _rot([(84, 6), (92, 6), (92, 50), (84, 50)], 88, 28, 24)
    # ink
    p.poly(lid, INK, O)
    p.poly(handle, INK, O)
    p.poly(body, INK, O)
    p.poly(_ell(cx, bot, rx, ry), INK, O)
    p.poly(rim, INK, O)
    # the lid, peeled up behind
    p.poly(lid, tin_sh)
    p.poly(_rot(_ell(cx + 4, top - 26, rx - 9, ry - 5), cx + rx - 4, top - 4, 62), tin)
    # body and label
    p.poly(body, tin)
    p.poly(_ell(cx, bot, rx, ry), tin)
    p.poly([(cx - rx, top + 12), (cx - rx, bot - 10)] + _ell(cx, bot - 10, rx, ry, 180, 0) + [(cx + rx, top + 12)] + _ell(cx, top + 12, rx, ry, 0, 180), label)
    p.poly([(cx + 10, top + 14), (cx + rx, top + 12), (cx + rx, bot - 10), (cx + 14, bot - 2)], label_sh)
    p.poly([(cx - rx + 6, top + 18), (cx - rx + 12, top + 18), (cx - rx + 12, bot - 6), (cx - rx + 6, bot - 9)], label_lit)
    p.disc(cx - 2, top + 32, 9, (250, 236, 210, 255))  # a round badge on the label
    p.disc(cx - 2, top + 32, 4.5, label_sh)
    p.poly([(cx - rx + 4, top + 2), (cx - rx + 9, top + 2), (cx - rx + 9, top + 10), (cx - rx + 4, top + 9)], tin_lit)
    # the open top: the rim, and the stew inside
    p.poly(rim, tin_lit)
    p.poly(_ell(cx, top + 1, rx - 5, ry - 3.5), food)
    p.disc(cx - 12, top, 4, food_lit)
    p.disc(cx + 8, top + 2, 3, food_lit)
    # the spoon
    p.poly(handle, spoon)
    p.poly(_rot([(89, 6), (92, 6), (92, 46), (89, 46)], 88, 28, 24), spoon_sh)
    # The peeled lid reaches the top edge: shrink the whole tin a little into the frame.
    im = p.done()
    n = im.width
    small = im.resize((round(n * 0.9), round(n * 0.9)), Image.LANCZOS)
    out = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    out.alpha_composite(small, ((n - small.width) // 2, n - small.height - round(n * 0.02)))
    return out

def cutlery_icon():
    """Food (the HUD gauge, and the hunger warning): a fork and a knife, upright side by side, in bright amber
    with the game's dark outline and no disc behind them (the user, 2026-11-28: no white background, a colour
    that stands out on the gauge's dark socket)."""
    p = Pen()
    O = 5.5
    gold, gold_lit, gold_sh = (255, 196, 54, 255), (255, 236, 150, 255), (214, 140, 18, 255)
    fx, kx = 42, 84
    tines = [(fx - 15 + i * 8.7, 10, fx - 15 + i * 8.7 + 4.6, 40) for i in range(4)]
    head = (fx - 15, 32, fx + 15, 52)
    fork_handle = (fx - 6, 46, fx + 6, 118)
    blade = [(kx - 8, 116), (kx - 8, 22), (kx - 4, 12), (kx + 3, 8), (kx + 11, 14), (kx + 12, 38), (kx + 11, 66), (kx + 5, 68), (kx + 5, 116)]
    knife_handle = (kx - 8, 62, kx + 6, 118)
    # outline
    for t in tines:
        p.rrect(t[0] - O, t[1] - O, t[2] + O, t[3] + O, 2.3 + O, INK)
    p.rrect(head[0] - O, head[1] - O, head[2] + O, head[3] + O, 9 + O, INK)
    p.rrect(fork_handle[0] - O, fork_handle[1] - O, fork_handle[2] + O, fork_handle[3] + O, 6 + O, INK)
    p.poly(blade, INK, O)
    p.rrect(knife_handle[0] - O, knife_handle[1] - O, knife_handle[2] + O, knife_handle[3] + O, 6 + O, INK)
    # fork
    for t in tines:
        p.rrect(*t, 2.3, gold)
    p.rrect(*head, 9, gold)
    p.rrect(*fork_handle, 6, gold)
    p.rrect(fx + 1.5, 50, fx + 6, 114, 3, gold_sh)
    p.rrect(fx - 4, 54, fx - 1.5, 110, 1.3, gold_lit)
    # knife
    p.poly(blade, gold)
    p.poly([(kx + 1, 12), (kx + 3, 8), (kx + 11, 14), (kx + 12, 38), (kx + 11, 66), (kx + 5, 68), (kx + 1, 68)], gold_sh)
    p.rrect(*knife_handle, 6, gold)
    p.rrect(kx, 66, kx + 6, 114, 3, gold_sh)
    p.rrect(kx - 5, 24, kx - 2.5, 108, 1.3, gold_lit)
    return p.done()


def stamina_disc_icon():
    """Stamina (the HUD gauge): a boot kicking off with speed lines behind it, in lime green with the game's dark
    outline and no disc behind it (the user, 2026-11-28; it was dark on a white disc for a while)."""
    p = Pen()
    O = 5.5
    lime, lime_lit, lime_sh = (156, 214, 46, 255), (214, 244, 128, 255), (104, 160, 24, 255)
    lines = [((10, 46), (34, 46)), ((4, 64), (34, 64)), ((14, 82), (34, 82))]
    boot = [(48, 24), (80, 24), (80, 60), (104, 74), (110, 90), (44, 90), (44, 56)]
    sole = (40, 86, 114, 102)
    cuff = (42, 16, 86, 32)
    for a, b in lines:
        p.line([a, b], INK, 9 + 2 * O)
    p.poly(boot, INK, O)
    p.rrect(sole[0] - O, sole[1] - O, sole[2] + O, sole[3] + O, 6 + O, INK)
    p.rrect(cuff[0] - O, cuff[1] - O, cuff[2] + O, cuff[3] + O, 7 + O, INK)
    for a, b in lines:
        p.line([a, b], lime, 9)
        p.line([a, (a[0] + (b[0] - a[0]) * 0.45, a[1])], lime_lit, 4)
    p.poly(boot, lime)
    p.poly([(68, 34), (80, 34), (80, 60), (104, 74), (110, 90), (84, 90), (98, 82), (70, 66)], lime_sh)
    p.rrect(49, 38, 55, 82, 3, lime_lit)
    p.rrect(*sole, 6, lime_sh)
    p.rrect(44, 88, 110, 92, 2, lime)
    p.rrect(*cuff, 7, lime_lit)
    p.rrect(44, 26, 84, 32, 3, lime)
    return p.done()


def armour_icon():
    """Armour (the Character panel's armour line): a plain steel shield with a flat top and a round bottom, nothing on
    it (the user, 2026-11-30: "remove the dot ... some other frame contour, similar looking but different", then "just
    make it a shield without any elements on it": the chevron band went too; the boss shield before is
    boss_shield_icon). House style: ink outline, flat fill, one highlight, one shade."""
    p = Pen()
    O = 5.5
    steel, steel_lit, steel_sh, steel_mid = (168, 184, 208, 255), (232, 240, 250, 255), (110, 126, 156, 255), (148, 164, 192, 255)
    outer = [(20, 16), (108, 16), (108, 66), (100, 92), (84, 110), (64, 118), (44, 110), (28, 92), (20, 66)]
    inner = [(31, 27), (97, 27), (97, 65), (90, 86), (78, 99), (64, 105), (50, 99), (38, 86), (31, 65)]
    p.poly(outer, INK, O)
    p.poly(outer, steel_sh)
    p.poly(inner, steel)
    p.poly([(64, 27), (97, 27), (97, 65), (90, 86), (78, 99), (64, 105)], steel_mid)   # the right half in shade
    p.poly([(37, 33), (47, 33), (46, 64), (41, 76), (37, 62)], steel_lit)             # a highlight down the left
    return p.done()


def boss_shield_icon():
    """The armour icon until 2026-11-30 (unused): a steel heater shield with an amber boss and a bright rim."""
    p = Pen()
    O = 5.5
    steel, steel_lit, steel_sh = (168, 184, 208, 255), (232, 240, 250, 255), (110, 126, 156, 255)
    amber, amber_lit, amber_sh = (240, 170, 60, 255), (255, 220, 140, 255), (196, 120, 30, 255)
    shield = [(64, 10), (108, 24), (106, 64), (94, 92), (64, 118), (34, 92), (22, 64), (20, 24)]
    inner = [(64, 22), (96, 32), (95, 63), (85, 86), (64, 106), (43, 86), (33, 63), (32, 32)]
    p.poly(shield, INK, O)
    p.poly(shield, steel_sh)
    p.poly(inner, steel)
    p.poly([(64, 22), (96, 32), (95, 63), (85, 86), (64, 106)], (148, 164, 192, 255))  # the right half in shade
    p.poly([(38, 34), (50, 30), (46, 70), (40, 80), (36, 64)], steel_lit)               # a highlight down the left
    p.disc(64, 60, 15 + 3.5, INK)
    p.disc(64, 60, 15, amber_sh)
    p.disc(62, 58, 12, amber)
    p.disc(58, 54, 4.5, amber_lit)
    return p.done()

def snow_boot_icon():
    """Stamina (the HUD gauge): a fur-topped snow boot kicking off, with speed lines behind it."""
    p = Pen()
    O = 5.5
    leather, leather_lit, leather_sh = (196, 108, 56, 255), (236, 156, 92, 255), (146, 72, 36, 255)
    fur, fur_sh = (248, 250, 255, 255), (196, 212, 236, 255)
    sole, sole_lit = (70, 52, 46, 255), (110, 86, 74, 255)
    lime, lime_lit = (156, 204, 46, 255), (214, 240, 128, 255)
    boot = [(46, 30), (82, 30), (82, 66), (106, 80), (112, 94), (40, 94), (40, 60)]
    lines = [((8, 50), (28, 50)), ((4, 66), (30, 66)), ((10, 82), (28, 82))]
    # ink
    for a, b in lines:
        p.line([a, b], INK, 9 + 2 * O)
    p.poly(boot, INK, O)
    p.rrect(36 - O, 92 - O, 116 + O, 106 + O, 6 + O, INK)
    for x in (44, 56, 68, 80):
        p.disc(x, 30, 9 + O, INK)
    p.rrect(38 - O, 24 - O, 88 + O, 40 + O, 8 + O, INK)
    # fills
    for a, b in lines:
        p.line([a, b], lime, 9)
        p.line([a, (a[0] + (b[0] - a[0]) * 0.45, a[1])], lime_lit, 4)
    p.poly(boot, leather)
    p.poly([(70, 40), (82, 40), (82, 66), (106, 80), (112, 94), (84, 94), (98, 86), (72, 70)], leather_sh)
    p.poly([(46, 42), (52, 42), (52, 80), (46, 84)], leather_lit)
    p.line([(84, 70), (92, 64)], leather_sh, 3.5); p.line([(78, 62), (86, 56)], leather_sh, 3.5)
    p.rrect(36, 92, 116, 106, 6, sole)
    p.rrect(40, 93, 112, 97, 2, sole_lit)
    p.rrect(38, 24, 88, 40, 8, fur)
    for x in (44, 56, 68, 80):
        p.disc(x, 30, 9, fur)
    p.rrect(40, 34, 86, 40, 4, fur_sh)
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


def bed_icon():
    """
    The stock bar's bed (2026-11-29, the user wanted the same white and red bed in another style): a cosy bed
    seen from its foot in three-quarter view, chunky like the meat stack and the cash. A puffy red duvet
    quilted in squares hangs over the foot and the side in soft folds, a white sheet is turned down over
    it, two plump white pillows at the head, on a low wooden base. No headboard (the user asked to remove
    the wooden backboard, 2026-11-29), so the bed sits lower in the frame: it is centred again.
    """
    p = Pen()
    O, o = 5.5, 2.4
    red, red_lt, red_dk, red_seam = (222, 58, 52, 255), (244, 104, 86, 255), (168, 34, 40, 255), (150, 28, 36, 255)
    white, white_sh, white_dk = (250, 251, 255, 255), (206, 216, 236, 255), (170, 184, 212, 255)
    # Bed space: u across (0 left .. 1 right), v along (0 foot .. 1 head), h up (units). Screen: oblique.
    ox, oy = 20.75, 96.5  # centred without the headboard (16, 108 with it)
    U, V = (66, 0), (24, -36)

    def P(u, v, h=0.0):
        return (ox + U[0] * u + V[0] * v, oy + U[1] * u + V[1] * v - h)

    def quad(*corners):
        return [P(*c) for c in corners]

    def part(pts, fill, line=o, round_=0.0):
        p.poly(pts, INK, line + round_)
        p.poly(pts, fill, round_)

    base_h, mat_h, duv_h = 12, 24, 28
    # -- shapes --
    base_front = quad((0, 0, 0), (1, 0, 0), (1, 0, base_h), (0, 0, base_h))
    base_side = quad((1, 0, 0), (1, 1, 0), (1, 1, base_h), (1, 0, base_h))
    mat_side = quad((1, 0, base_h), (1, 1, base_h), (1, 1, mat_h), (1, 0, mat_h))
    mat_top = quad((0, 0, mat_h), (1, 0, mat_h), (1, 1, mat_h), (0, 1, mat_h))
    vd = 0.64  # where the duvet ends towards the head
    hem = 3    # how low it hangs: to the floor, so no wooden base peeks out under it (no legs either; was 9)

    def wavy(a, b, n=24, amp=3.4, waves=2.5):
        """A hem from point a to point b, sagging in soft folds."""
        return [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + amp * math.sin(t * math.pi * waves * 2) ** 2) for t in [i / n for i in range(n + 1)]]

    d_top = quad((-0.04, -0.04, duv_h), (1.04, -0.04, duv_h), (1.04, vd, duv_h), (-0.04, vd, duv_h))
    d_front = [P(-0.04, -0.04, duv_h), P(1.04, -0.04, duv_h)] + wavy(P(1.04, -0.04, hem), P(-0.04, -0.04, hem))
    d_side = [P(1.04, -0.04, duv_h), P(1.04, vd, duv_h)] + wavy(P(1.04, vd, hem + 2), P(1.04, -0.04, hem), n=12, waves=1.5)
    sheet_top = quad((-0.04, vd - 0.12, duv_h + 1.5), (1.04, vd - 0.12, duv_h + 1.5), (1.04, vd + 0.02, duv_h + 1), (-0.04, vd + 0.02, duv_h + 1))
    sheet_side = [P(1.04, vd - 0.12, duv_h + 1.5), P(1.04, vd + 0.02, duv_h + 1), P(1.04, vd + 0.02, duv_h - 9), P(1.04, vd - 0.12, duv_h - 6)]

    def pillow(u0, u1):
        v0, v1, h0, h1 = 0.74, 0.97, mat_h, mat_h + 10
        return quad((u0, v0, h1), (u1, v0, h1), (u1, v1, h1), (u0, v1, h1)), quad((u0, v0, h0 + 2), (u1, v0, h0 + 2), (u1, v0, h1), (u0, v0, h1))

    pl, pr = pillow(0.07, 0.47), pillow(0.53, 0.93)
    legs = []  # no legs under the bed (the user, 2026-11-30: "remove the bottom pins from the bed"); was [(P(0.05, 0), P(0.13, 0)), (P(0.87, 0), P(0.95, 0)), (P(0.93, 1), P(0.99, 1))]

    # -- 1. the outer ink round everything --
    for a, b in legs:
        p.rrect(a[0] - O, a[1] - 2 - O, b[0] + O, a[1] + 7 + O, 2 + O, INK)
    # (the mattress top too: with no headboard behind it, its back edge is the outline)
    for pts in (mat_top, base_front, base_side, mat_side, d_top, d_front, d_side, sheet_top):
        p.poly(pts, INK, O)
    for top, front in (pl, pr):
        p.poly(top + front, INK, O + 3)

    # -- 2. back to front --
    for a, b in legs[2:]:
        p.rrect(a[0], a[1] - 2, b[0], a[1] + 7, 2, WOOD_SH)
    part(mat_top, white)
    part(mat_side, white_sh)
    for top, front in (pl, pr):
        part(top, white, round_=3)
        part(front, white_sh, round_=3)
        p.poly(top, white, 3)
        # a soft crease down the middle of each pillow
        c0 = ((top[0][0] + top[1][0]) / 2, (top[0][1] + top[1][1]) / 2)
        c1 = ((top[2][0] + top[3][0]) / 2, (top[2][1] + top[3][1]) / 2)
        p.line([(c0[0] + (c1[0] - c0[0]) * 0.25, c0[1] + (c1[1] - c0[1]) * 0.25), (c0[0] + (c1[0] - c0[0]) * 0.75, c0[1] + (c1[1] - c0[1]) * 0.75)], white_sh, 1.8)
    part(base_side, WOOD_SH)
    part(base_front, WOOD)
    p.line([P(0.02, 0, base_h - 3), P(0.98, 0, base_h - 3)], WOOD_LIT, 2)
    for a, b in legs[:2]:
        p.rrect(a[0], a[1] - 2, b[0], a[1] + 7, 2, WOOD)
    # the duvet: lit top, red front, shaded side, quilted in squares
    part(d_side, red_dk, round_=2.5)
    part(d_front, red, round_=2.5)
    part(d_top, red_lt, round_=2.5)
    # No quilting seams and no fold shadows (the user, 2026-11-30: "make the red sheet on the bed continuous"): the duvet
    # is one unbroken red cover, lit on top, red on the front, shaded on the side. (They were: two seams across the top
    # running on down the side, two along it, and a dark stripe down the front at two dips of the hem.)
    p.line([P(-0.02, -0.04, duv_h - 1.2), P(1.02, -0.04, duv_h - 1.2)], (252, 140, 118, 255), 2.2)  # the lit front edge
    # the white sheet turned down over the top
    part(sheet_side, white_sh)
    part(sheet_top, white)
    p.line([P(0.0, vd - 0.1, duv_h + 1.5), P(1.0, vd - 0.1, duv_h + 1.5)], white_sh, 1.6)
    return p.done()


def _bez(p0, c, p1, n=14):
    """A quadratic Bezier from p0 to p1 bending towards c (without p1)."""
    return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]) for t in [i / n for i in range(n)]]


def _path(start, segs):
    """A closed outline: from `start`, each (control, end) a curve; the joints stay sharp (tips, notches)."""
    pts, cur = [], start
    for c, end in segs:
        pts += _bez(cur, c, end)
        cur = end
    return pts


def tongue_flame_icon():
    """
    The fire (icon_heat: the furnace's bar, its Light button, the heaters' switch, the fire reminders),
    drawn 2026-11-29 when the user wanted it more realistic than the pack's teardrop: a flame of licking
    tongues, the tall middle one leaning left, a shorter one to the right and a small one on the left,
    over a round bowl, with a flicker torn off above and two embers; layered from deep red-orange
    outside through orange and yellow to white-hot at the root, with a warm glow round it.
    """
    p = Pen()
    O = 4.6
    # The flame: a tall middle tongue leaning left, a shorter one licking up to the right, a small one
    # on the left, over a round bowl at the base; and a loose flicker torn off above.
    outer = _path((55, 5), [
        ((71, 21), (71, 46)),     # down the right of the middle tongue to the notch
        ((82, 37), (90, 19)),     # up to the right tongue's tip
        ((99, 44), (101, 70)),    # down the right side
        ((104, 100), (84, 114)),  # round the bowl
        ((64, 126), (43, 114)),
        ((23, 100), (27, 74)),    # up the left side
        ((25, 55), (33, 38)),     # to the small left tongue's tip
        ((41, 50), (44, 60)),     # into its notch
        ((42, 27), (55, 5)),      # and up the middle tongue
    ])
    flick = _path((80, 3), [((86, 12), (83, 18)), ((78, 24), (74, 18)), ((73, 11), (80, 3))])

    def scaled(pts, k, kx=None, ax=64.0, ay=116.0, dx=0.0):
        kx = k if kx is None else kx
        return [(ax + (x - ax) * kx + dx, ay + (y - ay) * k) for x, y in pts]

    mid = scaled(outer, 0.76, 0.74, dx=-1.5)
    core = scaled(outer, 0.5, 0.5, dx=-2.5)
    hot = scaled(outer, 0.26, 0.34, ay=117, dx=-2.0)

    # A warm glow round it all.
    glow = Image.new('RGBA', p.im.size, (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    g.polygon(p._p(scaled(outer, 1.06, 1.1)), fill=(255, 120, 30, 120))
    glow = glow.filter(ImageFilter.GaussianBlur(7 * p.k))
    p.im.alpha_composite(glow)
    # Ink, then the layers: deep red-orange outside, orange, yellow, and white-hot at the root.
    p.poly(outer, INK, O)
    p.poly(flick, INK, O * 0.8)
    _grad_poly(p, outer, (206, 44, 22, 255), (255, 112, 28, 255), 5, 118)
    _grad_poly(p, flick, (214, 58, 24, 255), (250, 104, 30, 255), 3, 24)
    _grad_poly(p, mid, (255, 120, 24, 255), (255, 178, 46, 255), 30, 118)
    _grad_poly(p, core, (255, 204, 70, 255), (255, 236, 130, 255), 56, 118)
    _grad_poly(p, hot, (255, 246, 196, 255), (255, 255, 240, 255), 86, 118)
    # Streaks of brighter flame licking up the middle tongue and the right one.
    def lick(p0, c, p1, w):
        """A thin tongue of flame along a curve, widest at its root and coming to a point."""
        pts = _bez(p0, c, p1, 16) + [p1]
        left, right = [], []
        for i, (x, y) in enumerate(pts):
            nx_, ny_ = pts[min(i + 1, len(pts) - 1)][0] - pts[max(i - 1, 0)][0], pts[min(i + 1, len(pts) - 1)][1] - pts[max(i - 1, 0)][1]
            l = (nx_ * nx_ + ny_ * ny_) ** 0.5 or 1
            h = w * (1 - i / (len(pts) - 1)) / 2
            left.append((x - ny_ / l * h, y + nx_ / l * h)); right.append((x + ny_ / l * h, y - nx_ / l * h))
        return left + right[::-1]

    p.poly(lick((54, 74), (49, 46), (57, 20), 6.5), (255, 146, 50, 255))
    p.poly(lick((77, 76), (79, 56), (87, 32), 5.5), (255, 138, 44, 255))
    # Two embers drifting up.
    for x, y, r in ((97, 12, 2.6), (30, 22, 2.0)):
        p.disc(x, y, r + 2.2, INK)
        p.disc(x, y, r, (255, 196, 80, 255))
    return p.done()


def flame_icon():
    """
    The fire (icon_heat: the furnace's bar, its Light button, the heaters' switch, the fire reminders) since
    2026-11-30, when the user wanted it more realistic and a bit wider: a broad flame of five curling tongues out of
    a round bowl, its colours melting into each other (deep red at the tips and edges, orange, gold, yellow, white at
    the root) instead of flat bands, brighter licks up the tongues and darker ones between them, a soft glow, a torn
    flicker and three sparks. The ink edge stays, as on every icon. The flame before it is tongue_flame_icon().
    """
    p = Pen()
    W, H = p.im.size
    O = 4.2
    # A broad flame: five tongues of different heights curling up out of a round bowl, the tallest just left of
    # the middle, and a flicker torn off above the right.
    outer = _path((58, 4), [
        ((72, 22), (69, 47)),      # down the right of the tall middle tongue to a notch
        ((76, 30), (85, 17)),      # up to the right-middle tongue's tip
        ((95, 36), (91, 55)),      # down into the next notch
        ((101, 45), (112, 37)),    # up to the right tongue's tip, curling out
        ((119, 58), (113, 80)),    # down the right side
        ((110, 104), (88, 116)),   # round the bowl
        ((64, 126), (40, 116)),
        ((17, 104), (15, 80)),     # up the left side
        ((13, 62), (19, 48)),      # to the small far-left tongue's tip
        ((27, 58), (31, 62)),      # into its notch
        ((24, 42), (37, 25)),      # up to the left tongue's tip
        ((47, 40), (46, 52)),      # into the notch beside the tall one
        ((40, 24), (58, 4)),       # and up the tall middle tongue
    ])
    flick = _path((96, 3), [((103, 10), (99, 18)), ((93, 23), (90, 16)), ((89, 9), (96, 3))])

    def scaled(pts, kx, ky, ax=64.0, ay=118.0, dx=0.0):
        return [(ax + (x - ax) * kx + dx, ay + (y - ay) * ky) for x, y in pts]

    def mask_of(pts):
        m = Image.new('L', (W, H), 0)
        ImageDraw.Draw(m).polygon(p._p(pts), fill=255)
        return m

    def soft(pts, colour, blur, clip):
        """A layer of flame colour, its edge melted `blur` units, kept inside `clip`."""
        m = mask_of(pts).filter(ImageFilter.GaussianBlur(blur * p.k))
        m = ImageChops.multiply(m, clip)
        p.im.paste(Image.new('RGBA', (W, H), colour), (0, 0), m)

    silhouette = ImageChops.lighter(mask_of(outer), mask_of(flick))

    # The glow round it.
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).polygon(p._p(scaled(outer, 1.07, 1.05)), fill=(255, 110, 30, 130))
    p.im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(7 * p.k)))
    # Ink, then the body: deep red at the tips and edges warming to orange low down.
    p.poly(outer, INK, O)
    p.poly(flick, INK, O * 0.8)
    ramp = Image.linear_gradient('L').resize((W, H))
    body = Image.composite(Image.new('RGBA', (W, H), (255, 104, 26, 255)), Image.new('RGBA', (W, H), (178, 30, 20, 255)), ramp)
    p.im.paste(body, (0, 0), silhouette)
    # Hotter layers inside, each melted into the one round it: orange, gold, yellow, and white at the root.
    soft(scaled(outer, 0.8, 0.84, dx=-1), (255, 126, 30, 255), 1.8, silhouette)
    soft(scaled(outer, 0.6, 0.64, dx=-1.5), (255, 170, 44, 255), 1.8, silhouette)
    soft(scaled(outer, 0.4, 0.42, dx=-2), (255, 216, 96, 255), 1.6, silhouette)
    core = Image.new('L', (W, H), 0)
    ImageDraw.Draw(core).ellipse([46 * p.k, 96 * p.k, 80 * p.k, 116 * p.k], fill=255)
    core = ImageChops.multiply(core.filter(ImageFilter.GaussianBlur(3 * p.k)), silhouette)
    p.im.paste(Image.new('RGBA', (W, H), (255, 246, 206, 255)), (0, 0), core)

    # Licks of brighter flame up the tongues, and darker red ones between them, all soft.
    def lick(p0, c, p1, w):
        pts = _bez(p0, c, p1, 16) + [p1]
        left, right = [], []
        for i, (x, y) in enumerate(pts):
            a, b = pts[max(i - 1, 0)], pts[min(i + 1, len(pts) - 1)]
            nx, ny = b[0] - a[0], b[1] - a[1]
            ln = (nx * nx + ny * ny) ** 0.5 or 1
            h = w * (1 - i / (len(pts) - 1)) / 2
            left.append((x - ny / ln * h, y + nx / ln * h))
            right.append((x + ny / ln * h, y - nx / ln * h))
        return left + right[::-1]
    for (p0, c, p1, w, col, bl) in [
        ((56, 80), (50, 46), (57, 14), 7.0, (255, 196, 80, 230), 1.3),
        ((76, 82), (80, 52), (85, 26), 6.0, (255, 186, 70, 220), 1.3),
        ((40, 84), (32, 58), (37, 34), 5.0, (255, 170, 60, 210), 1.2),
        ((96, 84), (104, 64), (109, 46), 4.5, (255, 160, 56, 200), 1.2),
        ((66, 70), (63, 52), (66, 38), 3.0, (200, 50, 22, 170), 1.0),
        ((48, 72), (44, 60), (45, 52), 2.6, (196, 46, 20, 150), 1.0),
    ]:
        m = Image.new('L', (W, H), 0)
        ImageDraw.Draw(m).polygon(p._p(lick(p0, c, p1, w)), fill=col[3])
        m = ImageChops.multiply(m.filter(ImageFilter.GaussianBlur(bl * p.k)), silhouette)
        p.im.paste(Image.new('RGBA', (W, H), col[:3] + (255,)), (0, 0), m)

    # Sparks rising off it.
    for x, y, r in ((108, 16, 2.4), (22, 34, 2.0), (80, 3, 1.6)):
        g = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(g).ellipse([(x - r * 2.4) * p.k, (y - r * 2.4) * p.k, (x + r * 2.4) * p.k, (y + r * 2.4) * p.k], fill=(255, 150, 40, 140))
        p.im.alpha_composite(g.filter(ImageFilter.GaussianBlur(1.6 * p.k)))
        p.disc(x, y, r + 1.8, INK)
        p.disc(x, y, r, (255, 214, 110, 255))
    return p.done()


def green_flame_icon():
    """flame_icon() burning toxic green, for the fire's row on the top-left card (the user, 2026-11-30: "make the fire
    and the bar green"; the furnace's flames are green too). Its warm hues (red through yellow) move to lime, keeping
    their brightness and saturation; the white-hot core and the dark outline stay as they are."""
    im = flame_icon().convert('RGBA')
    a = im.getchannel('A')
    h, s, v = im.convert('RGB').convert('HSV').split()
    # Pillow's hue runs 0..255: red 0, orange ~21, yellow ~43, lime ~64..75. Warm hues (and reds that wrap round past
    # 240) map to 56..74, the deeper reds to the darker yellow-green end, the yellows to the bright lime.
    lut = [56 + min(h_, 50) * 18 / 50 if h_ <= 50 else 56 if h_ >= 235 else h_ for h_ in range(256)]
    h = h.point([round(x) for x in lut])
    out = Image.merge('HSV', (h, s, v)).convert('RGB').convert('RGBA')
    out.putalpha(a)
    return out


def cabin_bed_icon():
    """Unused since 2026-11-29 (the stock bar's bed before bed_icon): a wooden cabin bed seen from its side
    and a little above: knobbed posts, a plank headboard and a lower footboard, a plump pillow, and a red
    tartan wool blanket turned down at the top and draped over the side in soft folds, on a side rail."""
    p = Pen()
    O, o = 5.5, 2.4                       # outer ink, inner lines
    dx, dy = 16, -17                      # depth: from the near side to the far side (seen from a little above)
    red, red_dk, red_lt, cream = (204, 64, 54, 255), (150, 38, 40, 255), (234, 112, 92, 255), (244, 226, 186, 255)
    white, white_sh = (248, 250, 253, 255), (186, 200, 224, 255)
    sh = lambda pts: [(x + dx, y + dy) for x, y in pts]

    def part(pts, fill, line=o, round_=0.0):
        p.poly(pts, INK, line + round_)
        p.poly(pts, fill, round_)

    def post(x0, x1, top, bot, knob, line=o):
        cx = (x0 + x1) / 2
        p.rrect(x0 - line, top - line, x1 + line, bot + line, 3 + line, INK)
        p.disc(cx, top - 2, knob + line, INK)
        p.rrect(x0, top, x1, bot, 3, WOOD)
        p.rrect(x1 - 4, top + 2, x1, bot, 2, WOOD_SH)
        p.rrect(x0 + 2, top + 3, x0 + 5, bot - 5, 1.5, WOOD_LIT)
        p.disc(cx, top - 2, knob, WOOD)
        p.disc(cx - 2, top - 4, knob * 0.4, WOOD_LIT)

    x0, x1, ytop, ybot = 22, 88, 62, 80   # the mattress's near face
    head_back, head_front = (22, 35, 30, 96), (6, 20, 44, 113)
    foot_back, foot_front = (102, 114, 52, 96), (86, 98, 66, 113)
    m_top = [(x0, ytop), (x1, ytop)] + sh([(x1, ytop), (x0, ytop)])
    m_front = [(x0, ytop), (x1, ytop), (x1, ybot), (x0, ybot)]
    rail = [(14, ybot), (92, ybot), (92, ybot + 11), (14, ybot + 11)]
    head_panel = [(13, 50), (29, 33), (29, 76), (13, 92)]
    foot_panel = [(92, 70), (108, 53), (108, 80), (92, 96)]
    b0 = 50                                # where the blanket starts
    blanket_top = [(b0, ytop), (x1, ytop)] + sh([(x1, ytop), (b0, ytop)])
    hem_y = ybot + 8
    wave = lambda t: hem_y + 3.2 * math.sin(t * math.pi * 3)       # three soft folds along the hem
    hem = [(x1 - (x1 - b0) * i / 24, wave(i / 24)) for i in range(25)]
    blanket_side = [(b0, ytop), (x1, ytop)] + hem
    turn = [(b0 - 8, ytop), (b0, ytop)] + sh([(b0, ytop), (b0 - 8, ytop)])
    # The pillow lies across the head end: a soft, rounded slab with its far edge up near the headboard.
    pil = [(27, 58), (41, 58)] + sh([(41, 58), (27, 58)])
    pil = [(x + (2 if i in (0, 3) else -2), y) for i, (x, y) in enumerate(pil)]

    # 1. The outer ink: everything grown.
    for a, b, top, bot in (head_back, head_front, foot_back, foot_front):
        p.rrect(a - O, top - O, b + O, bot + O, 3 + O, INK)
        p.disc((a + b) / 2, top - 2, 7 + O, INK)
    for pts in (m_top, m_front, rail, head_panel, foot_panel, blanket_side):
        p.poly(pts, INK, O)
    p.poly(pil, INK, O + 4)

    # 2. Back to front.
    post(*head_back, knob=7)
    post(*foot_back, knob=6)
    part(head_panel, WOOD)
    p.line([(14.5, 62), (27.5, 49)], WOOD_SH, 2)                        # the planks
    p.line([(14.5, 76), (27.5, 63)], WOOD_SH, 2)
    part(m_top, white)
    part(m_front, white_sh)
    part(pil, white, round_=4)
    p.line([(28, 59), (40, 59)], white_sh, 3)                            # its plump near edge in shade
    p.line([(34, 51), (42, 51)], white_sh, 1.8)                          # and the dent where a head was
    part(turn, cream)
    part(blanket_top, red)
    for k in (0.3, 0.68):                                                # tartan: dark bands both ways, thin cream lines
        x = b0 + (x1 - b0) * k
        p.line([(x, ytop), (x + dx, ytop + dy)], red_dk, 3.2)
        p.line([(x + 5, ytop), (x + 5 + dx, ytop + dy)], cream, 1.1)
    for k in (0.4,):
        p.line([(b0 + dx * k, ytop + dy * k), (x1 + dx * k, ytop + dy * k)], red_dk, 3.2)
    part(blanket_side, red)
    p.poly([(b0, ytop), (x1, ytop), (x1, ytop + 5), (b0, ytop + 5)], red_lt)  # the fold over the edge, lit
    for k in (0.3, 0.68):
        x = b0 + (x1 - b0) * k
        p.line([(x, ytop + 5), (x, wave(1 - k) - 1.5)], red_dk, 3.2)
        p.line([(x + 5, ytop + 5), (x + 5, wave(1 - k - 5 / (x1 - b0)) - 1.5)], cream, 1.1)
    p.line([(b0 + 1, ytop + 15), (x1 - 1, ytop + 15)], red_dk, 3.2)
    for i in (1, 2):                                                     # the folds' shadows, down to each dip
        x = x1 - (x1 - b0) * (i / 3 - 1 / 6)
        p.line([(x, ytop + 8), (x - 1, hem_y)], (176, 50, 46, 255), 2.4)
    part(rail, WOOD)
    p.rrect(15, ybot + 1.5, 91, ybot + 4.5, 1, WOOD_LIT)
    p.rrect(15, ybot + 8, 91, ybot + 10.5, 1, WOOD_SH)
    part(foot_panel, WOOD)
    p.line([(93.5, 84), (106.5, 71)], WOOD_SH, 2)
    post(*foot_front, knob=6)
    post(*head_front, knob=7)
    return p.done()


def backpack_icon():
    """Character (the dock's gold button): a rucksack with a carry loop, a flap, side pockets, a strap and a steel buckle.
    (The flap's white toggle was taken off on 2026-11-27: the user did not want the little white dot.)
    Since 2026-11-28 a little more detail (the user asked): stitching along the flap and the front pocket, a
    strap and buckle on each side pocket, and a highlight down the left side (no white dots on the flap)."""
    p = Pen()
    O = 5.5
    sack, sack_lit, sack_sh = (250, 196, 44, 255), (255, 226, 120, 255), (214, 148, 22, 255)
    stitch = (176, 108, 14, 255)
    strap, strap_sh = (150, 94, 52, 255), (112, 66, 34, 255)

    def stitches(y, x0, x1, skip=(54, 74)):
        """A seam of short dashes along y, broken where the strap runs."""
        x = x0
        while x + 4 <= x1:
            if not (skip[0] - 4 < x < skip[1]):
                p.line([(x, y), (x + 4, y)], stitch, 2.2)
            x += 7.5

    # The silhouette in ink: loop, side pockets, body.
    p.rrect(48 - O, 12 - O, 80 + O, 38 + O, 10 + O, INK)
    for x0 in (16, 90):
        p.rrect(x0 - O, 64 - O, x0 + 22 + O, 102 + O, 8 + O, INK)
    p.rrect(28 - O, 28 - O, 100 + O, 114 + O, 16 + O, INK)
    # Carry loop, its hole dark.
    p.rrect(48, 12, 80, 38, 10, sack)
    p.rrect(56, 19, 72, 30, 4, INK)
    # Side pockets, shaded under their lids, each held by a little strap with a buckle.
    for x0 in (16, 90):
        p.rrect(x0, 64, x0 + 22, 102, 8, sack)
        p.rrect(x0, 84, x0 + 22, 102, 8, sack_sh)
        p.rrect(x0 + 3, 67, x0 + 19, 72, 2.5, sack_lit)
        sx = x0 + 3 if x0 < 50 else x0 + 13  # on the part of the pocket the body leaves in view
        p.rrect(sx - 1.5, 62 - 1.5, sx + 6 + 1.5, 86 + 1.5, 2 + 1.5, INK)
        p.rrect(sx, 62, sx + 6, 86, 2, strap)
        p.rrect(sx - 1.5 - 1.5, 75 - 1.5, sx + 7.5 + 1.5, 81 + 1.5, 1.5 + 1.5, INK)
        p.rrect(sx - 1.5, 75, sx + 7.5, 81, 1.5, STEEL)
    # Body, darker towards the right, lit down the left.
    p.rrect(28, 28, 100, 114, 16, sack)
    p.poly([(82, 30), (92, 34), (99, 46), (100, 100), (96, 110), (84, 113)], sack_sh)
    p.rrect(31, 78, 35, 104, 2, sack_lit)
    # Lower front pocket, with a seam along its top.
    p.rrect(38 - 3, 82 - 3, 90 + 3, 110 + 3, 9 + 3, INK)
    p.rrect(38, 82, 90, 110, 9, sack)
    p.rrect(78, 84, 90, 110, 9, sack_sh)
    stitches(88, 43, 86)
    # The flap over the top, its edge in ink so it reads as a layer of its own; a seam along its hem.
    p.rrect(26 - 3.5, 26 - 3.5, 102 + 3.5, 74 + 3.5, 18 + 3.5, INK)
    p.rrect(26, 26, 102, 74, 18, sack)
    p.poly([(84, 27), (96, 33), (101, 44), (101, 62), (96, 72), (84, 74)], sack_sh)
    p.rrect(34, 32, 70, 39, 3.5, sack_lit)
    stitches(67, 34, 96)
    # Strap down the middle, with a steel buckle at the flap's edge.
    p.rrect(57 - 3, 24 - 3, 71 + 3, 114 + 3, 3 + 3, INK)
    p.rrect(57, 24, 71, 114, 3, strap)
    p.rrect(66, 24, 71, 114, 2, strap_sh)
    p.rrect(51 - 3, 62 - 3, 77 + 3, 86 + 3, 5 + 3, INK)
    p.rrect(51, 62, 77, 86, 5, STEEL_LIT)
    p.rrect(71, 62, 77, 86, 4, STEEL)
    p.rrect(58 - 2, 68 - 2, 70 + 2, 80 + 2, 2 + 2, INK)
    p.rrect(58, 68, 70, 80, 2, strap)
    return p.done()


# The hero's level badges (the "Lv" hexagon of the player card, hud.ts): one per level, each in its own
# metal or stone and with a little more trim than the last; past the last, the last one stays.
# (name, face light, face dark, rim light, rim dark). The number is HTML text over the badge.
LEVEL_BADGES = [
    ('bone', (255, 251, 244), (222, 204, 180), (150, 132, 116), (84, 70, 62)),
    ('copper', (255, 212, 178), (206, 122, 80), (178, 98, 58), (100, 46, 22)),
    ('bronze', (252, 226, 156), (192, 142, 62), (150, 106, 44), (84, 56, 20)),
    ('steel', (236, 243, 252), (152, 172, 198), (128, 142, 168), (58, 68, 92)),
    ('jade', (188, 246, 204), (48, 160, 104), (214, 222, 234), (110, 120, 140)),
    ('sapphire', (168, 210, 255), (40, 96, 208), (214, 222, 234), (110, 120, 140)),
    ('amethyst', (228, 192, 255), (126, 64, 200), (255, 222, 120), (176, 116, 20)),
    ('ruby', (255, 168, 156), (196, 36, 50), (255, 222, 120), (176, 116, 20)),
    ('gold', (255, 246, 184), (234, 172, 40), (255, 214, 96), (150, 90, 10)),
    ('ember', (96, 64, 104), (28, 16, 34), (255, 206, 96), (214, 96, 18)),
]


def _inset(pts, d):
    """A convex outline moved `d` inwards, edge by edge."""
    cx = sum(x for x, _ in pts) / len(pts)
    cy = sum(y for _, y in pts) / len(pts)
    lines = []
    for (ax, ay), (bx, by) in zip(pts, pts[1:] + pts[:1]):
        ex, ey = bx - ax, by - ay
        l = math.hypot(ex, ey)
        nx, ny = -ey / l, ex / l
        if nx * (cx - (ax + bx) / 2) + ny * (cy - (ay + by) / 2) < 0:
            nx, ny = -nx, -ny
        lines.append(((ax + nx * d, ay + ny * d), (ex, ey)))
    out = []
    for (p0, v0), (p1, v1) in zip(lines[-1:] + lines[:-1], lines):
        den = v0[0] * v1[1] - v0[1] * v1[0]
        t = ((p1[0] - p0[0]) * v1[1] - (p1[1] - p0[1]) * v1[0]) / den
        out.append((p0[0] + v0[0] * t, p0[1] + v0[1] * t))
    return out


def _grad_poly(p, pts, top, bottom, y0, y1):
    """Fill an outline on a Pen with a vertical gradient from `top` (at y0) to `bottom` (at y1)."""
    w, h = p.im.size
    ramp = Image.new('L', (w, h), 0)
    a, b = int(y0 * p.k), int(y1 * p.k)
    ramp.paste(Image.linear_gradient('L').resize((w, max(1, b - a))), (0, a))
    ramp.paste(255, (0, b, w, h))
    mask = Image.new('L', (w, h), 0)
    ImageDraw.Draw(mask).polygon(p._p(pts), fill=255)
    p.im.paste(Image.composite(Image.new('RGBA', (w, h), bottom), Image.new('RGBA', (w, h), top), ramp), (0, 0), mask)


def level_badge(level):
    """
    The level badge: a flat-topped hexagon with a metal rim round a face of the level's metal or stone,
    lit from above. The trim grows with the level: a bevel (2), rivets at the corners (3), a double rim
    (4), a stone set at the top (5), spikes at the sides (6), small wings (7), full wings (8), a crown
    (9), and a crown, wings and a burst of fire behind (10). The hexagon is drawn the size and place of
    the old CSS emblem (30x26 px when the 128-unit canvas is shown 44 px wide); the trim reaches past it.
    """
    n = min(level, len(LEVEL_BADGES))
    _, face_lt, face_dk, rim_lt, rim_dk = [c if isinstance(c, str) else c + (255,) for c in LEVEL_BADGES[n - 1]]
    ink = (22, 13, 27, 255)
    p = Pen()
    cx, cy, hw, hh = 64, 64, 44, 38
    hexa = [(cx - hw / 2, cy - hh), (cx + hw / 2, cy - hh), (cx + hw, cy), (cx + hw / 2, cy + hh), (cx - hw / 2, cy + hh), (cx - hw, cy)]
    O = 4.5  # outer ink

    if n >= 10:  # a burst of fire behind the badge
        rays = []
        for i in range(28):
            a = i * math.pi / 14 + math.pi / 28
            r = 62 if i % 2 == 0 else 44
            rays.append((cx + r * math.cos(a), cy + r * math.sin(a) * 0.92))
        p.poly(rays, ink, 3)
        _grad_poly(p, rays, (255, 236, 140, 255), (236, 72, 24, 255), cy - 60, cy + 60)
        p.poly([(cx + (q[0] - cx) * 0.8, cy + (q[1] - cy) * 0.8) for q in rays], (255, 160, 56, 255))
    if n >= 7:  # wings: feathers fanned out from each side, longest at the top
        feathers = [(-20, 26, 9), (0, 21, 8), (20, 15, 7)] if n >= 8 else [(-14, 20, 8), (10, 14, 7)]
        for side in (-1, 1):
            for pass_ in (0, 1):
                for ang, length, width in feathers:
                    a = math.radians(ang)
                    ux, uy = side * math.cos(a), math.sin(a)
                    vx, vy = -uy, ux
                    bx, by = cx + side * (hw - 10), cy - 4 + ang * 0.25
                    tip = (bx + ux * (length + 10), by + uy * (length + 10))
                    pts = [(bx + vx * width / 2, by + vy * width / 2), (bx + ux * (length + 2) + vx * width * 0.42, by + uy * (length + 2) + vy * width * 0.42),
                           tip, (bx + ux * (length + 2) - vx * width * 0.42, by + uy * (length + 2) - vy * width * 0.42), (bx - vx * width / 2, by - vy * width / 2)]
                    if pass_ == 0:
                        p.poly(pts, ink, 3)
                    else:
                        p.poly(pts, rim_lt)
                        p.line([(bx + ux * 4, by + uy * 4), (bx + ux * (length + 4), by + uy * (length + 4))], rim_dk, 1.4)
    elif n == 6:  # spikes at the sides
        for side in (-1, 1):
            sp = [(cx + side * (hw - 6), cy - 8), (cx + side * (hw + 15), cy), (cx + side * (hw - 6), cy + 8)]
            p.poly(sp, ink, 3)
            p.poly(sp, rim_lt)
            p.poly([sp[0], sp[1], (cx + side * (hw - 6), cy)], rim_dk if side > 0 else rim_lt)
    if n >= 9:  # a crown standing on the top edge
        crown = [(cx - 19, cy - hh + 6), (cx - 21, cy - hh - 14), (cx - 10, cy - hh - 6), (cx, cy - hh - 21), (cx + 10, cy - hh - 6), (cx + 21, cy - hh - 14), (cx + 19, cy - hh + 6)]
        p.poly(crown, ink, 3)
        for x, y in (crown[1], crown[3], crown[5]):
            p.disc(x, y, 3.6 + 3, ink)
        _grad_poly(p, crown, (255, 246, 190, 255), (214, 138, 24, 255), cy - hh - 21, cy - hh + 6)
        for x, y in (crown[1], crown[3], crown[5]):
            p.disc(x, y, 3.6, (255, 236, 150, 255))
            p.disc(x - 1, y - 1, 1.4, (255, 255, 255, 255))

    # The rim, the face, the light.
    p.poly(hexa, ink, O)
    rim_w = 4.2 if n <= 3 else 6.0
    _grad_poly(p, hexa, rim_lt, rim_dk, cy - hh, cy + hh)
    face = _inset(hexa, rim_w)
    p.poly(face, ink, 1.1)
    _grad_poly(p, face, face_lt, face_dk, cy - hh + rim_w, cy + hh - rim_w)
    if n >= 4:  # a groove round the middle of the rim
        p.line(_inset(hexa, rim_w / 2) + _inset(hexa, rim_w / 2)[:1], rim_dk, 1.0)
    if n >= 2:  # a bevel: the face's upper edges catch the light, the lower ones fall into shade
        f = face
        p.line([f[5], f[0], f[1], f[2]], (255, 255, 255, 150), 1.4)
        p.line([f[2], f[3], f[4], f[5]], face_dk[:3] + (255,) if n != 10 else (12, 6, 16, 255), 1.4)
    # A soft sheen over the upper half of the face.
    sheen = Image.new('RGBA', p.im.size, (0, 0, 0, 0))
    sp = Pen.__new__(Pen)
    sp.n, sp.k, sp.im, sp.d = p.n, p.k, sheen, ImageDraw.Draw(sheen)
    top = _inset(hexa, rim_w + 2.5)
    sp.d.polygon(sp._p([top[5], top[0], top[1], top[2], (top[2][0] - 6, cy - 6), (top[5][0] + 6, cy - 6)]), fill=(255, 255, 255, 46 if n != 10 else 28))
    p.im.alpha_composite(sheen)
    if n == 10:  # embers glowing in the dark stone
        rng = random.Random(10)
        for _ in range(9):
            a, r = rng.uniform(0, 2 * math.pi), rng.uniform(20, 30)
            p.disc(cx + r * math.cos(a) * 1.05, cy + r * math.sin(a) * 0.9, rng.uniform(0.9, 1.6), (255, 150, 60, 200))
    if n >= 3:  # rivets at the corners
        for x, y in _inset(hexa, rim_w / 2):
            p.disc(x, y, 2.9, ink)
            p.disc(x, y, 2.0, rim_lt)
            p.disc(x - 0.6, y - 0.6, 0.8, (255, 255, 255, 220))
    if 5 <= n <= 8:  # a stone set at the top, in the face's colour
        gx, gy = cx, cy - hh - 2
        p.disc(gx, gy, 8.6, ink)
        p.disc(gx, gy, 7.0, rim_lt)
        p.disc(gx, gy + 0.8, 4.6, rim_dk)
        p.disc(gx, gy, 4.6, face_dk)
        p.disc(gx - 0.5, gy - 0.8, 3.4, face_lt)
        p.disc(gx - 1.6, gy - 1.8, 1.3, (255, 255, 255, 255))
    return p.done()


def hero_icon(with_star=False):
    """Character: your own bust (the blue figure of the People glyph); `with_star` adds the gold star it used to wear."""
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

    if with_star:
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


# ---- the wood icon, textured ------------------------------------------------------------------------

# The three log ends of the pack's icon_wood (128 px): centre and the radius of the pale face inside the bark.
WOOD_LOG_ENDS = ((63.5, 43.5), (38.0, 83.5), (87.5, 83.5))
WOOD_FACE_R = 19.6


def textured_wood_icon(src):
    """The stock's wood icon (2026-12-01, the user: "make the logs just have a bit more texture inside them"): the pack's
    three log ends, each with a little more wood in it: a warmer heartwood, a few more uneven growth
    rings, a radial crack from the pith and a short check in from the bark. Painted on its own supersampled layer
    and laid only on the pale faces, so the pack's outline, bark and dot stay exactly as they were."""
    base = Image.open(src).convert('RGBA')
    w, h = base.size
    S = 4
    lay = Image.new('RGBA', (w * S, h * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    rng = random.Random(7)
    ring = (196, 146, 84)
    crack = (140, 92, 50)
    for i, (cx, cy) in enumerate(WOOD_LOG_ENDS):
        # heartwood: a warmer, slightly darker middle fading out
        heart = Image.new('L', lay.size, 0)
        ImageDraw.Draw(heart).ellipse([(cx - 8) * S, (cy - 8) * S, (cx + 8) * S, (cy + 8) * S], fill=110)
        heart = heart.filter(ImageFilter.GaussianBlur(3.5 * S))
        hl = Image.new('RGBA', lay.size, (206, 150, 86, 255))
        hl.putalpha(heart)
        lay.alpha_composite(hl)
        # growth rings: thin, a little wobbly, unevenly spaced
        ph = rng.uniform(0, math.tau)
        for r, a in ((4.6, 150), (7.6, 135), (10.2, 120), (16.2, 140), (18.3, 110)):
            pts = []
            for k in range(73):
                t = math.tau * k / 72
                rr = r * (1 + 0.045 * math.sin(3 * t + ph) + 0.025 * math.sin(7 * t + ph * 1.7))
                pts.append(((cx + rr * math.cos(t)) * S, (cy + rr * math.sin(t)) * S))
            d.line(pts, fill=ring + (a,), width=int(0.75 * S), joint='curve')
        # a crack from the pith outwards, and a short check in from the bark
        for (r0, r1, ang, wd) in ((2.6, 13.5, (-1.1, 3.4, 0.4)[i], 1.0), (19.6, 14.5, (2.2, -0.5, 4.3)[i], 0.85)):
            pts = []
            n = 6
            for k in range(n + 1):
                f = k / n
                rr = r0 + (r1 - r0) * f
                aa = ang + rng.uniform(-0.09, 0.09) * (0 < k < n)
                pts.append(((cx + rr * math.cos(aa)) * S, (cy + rr * math.sin(aa)) * S))
            d.line(pts, fill=crack + (215,), width=int(wd * S), joint='curve')
    lay = lay.convert('RGBa').resize((w, h), Image.LANCZOS).convert('RGBA')  # premultiplied, or the clear edges grey it
    # only on the faces: inside each bark ring
    m = Image.new('L', (w * S, h * S), 0)
    md = ImageDraw.Draw(m)
    for cx, cy in WOOD_LOG_ENDS:
        md.ellipse([(cx - WOOD_FACE_R) * S, (cy - WOOD_FACE_R) * S, (cx + WOOD_FACE_R) * S, (cy + WOOD_FACE_R) * S], fill=255)
    m = m.resize((w, h), Image.LANCZOS)
    lay.putalpha(ImageChops.multiply(lay.getchannel('A'), m))
    out = base.copy()
    out.alpha_composite(lay)
    # the pith dot back on top, so the crack starts under it
    dots = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    bp = base.load()
    dp = dots.load()
    for cx, cy in WOOD_LOG_ENDS:
        for y in range(int(cy) - 3, int(cy) + 4):
            for x in range(int(cx) - 3, int(cx) + 4):
                r, g, b, a = bp[x, y]
                if r < 190 and r > 150:  # the dot's brown
                    dp[x, y] = (r, g, b, a)
    out.alpha_composite(dots)
    return out


WOOD_PICTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icon-source', 'wood.png')


def user_wood_icon(path=WOOD_PICTURE, size=128, pad=8):
    """The wood icon since 2026-12-02: the user's own picture of three cut logs ("I want this to be the new default
    picture for wood everywhere"), kept as tools/icon-source/wood.png, a crop of their mock-up: the logs on a violet
    panel, with a violet contact shadow under them and a bit of the steel frame round it. The logs are cut out: the wood
    is the warm browns and tans (red well over blue; the panel is violet, the frame grey), and their dark outline is
    drawn again round it at the width the picture's own outline has where it meets the panel (so it stays even along
    the bottom, where in the picture it runs into the shadow); inside that the picture's own pixels, the panel or
    shadow left there painted the outline's colour. Fitted into size x size with `pad` round it, like the pack's icons."""
    import numpy as np
    panel_c = np.array([69, 32, 87])
    ink = np.array([30, 17, 27])
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    h, w, _ = a.shape
    panel = np.abs(a - panel_c).sum(2) < 45
    wood = (a.max(2) > 80) & ~panel & (a[..., 0] - a[..., 2] > 50)
    # distance to the wood (pixels, up to R), from shifted copies
    R = 22
    d = np.full((h, w), 99.0)
    pw = np.pad(wood, R)
    for dx, dy in sorted(((x, y) for x in range(-R, R + 1) for y in range(-R, R + 1) if x * x + y * y <= R * R), key=lambda o: o[0] ** 2 + o[1] ** 2):
        far = (dx * dx + dy * dy) ** 0.5
        d[pw[R + dy:R + dy + h, R + dx:R + dx + w] & (d > far)] = far
    t = float(np.median(d[panel & (d < 30)])) - 0.5  # the outline's width where the panel meets it
    alpha = np.clip(t + 0.5 - d, 0, 1)
    shadow = (a.max(2) < 60) & (a[..., 2] - a[..., 1] >= 20)
    rgb = np.where(((panel | shadow) & (alpha > 0))[..., None], ink, a)
    im = Image.fromarray(np.dstack([rgb, alpha * 255]).round().astype('uint8'), 'RGBA')
    im = im.crop(im.getbbox())
    k = (size - 2 * pad) / max(im.size)
    im = im.convert('RGBa').resize((round(im.width * k), round(im.height * k)), Image.LANCZOS).convert('RGBA')  # premultiplied
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.alpha_composite(im, ((size - im.width) // 2, (size - im.height) // 2))
    return out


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


# ---- the lab ruin (2026-11-30) ------------------------------------------------------------------------
# The user asked for the camp's ruined log shack to be a broken-down, destroyed lab building instead. It keeps the
# shack's frame name (ruin_shack), anchor (its back ground corner) and footprint (walls along x 0..2.08 and y 0..1.84,
# as bodies.ts RUIN_BODIES['ruin_shack']), so the game places and collides with it exactly as before. Drawn flat-shaded
# in the pack's projection at its 1x size (a tile is 128 x 64 px), light from the left; scenery() adds the snow and the
# ink outline like the other ruins.

_LAB_S = 4                         # supersampling
_LAB_W, _LAB_H = 330, 300          # canvas, pack px
_LAB_AX, _LAB_AY = 150, 122        # the anchor on it
_LAB_X1, _LAB_Y1, _LAB_T = 2.08, 1.84, 0.13
_LAB = dict(
    lit=(178, 184, 192), shade=(110, 116, 130),                # outer faces: turned to +y / to +x
    in_lit=(138, 144, 154), in_shade=(94, 100, 113),           # the back walls' inner faces, in shadow
    top=(206, 211, 218), floor=(92, 97, 108), slab=(158, 164, 176),
    base_l=(78, 90, 104), base_s=(60, 70, 84),                 # the dark plinth band
    stripe_l=(72, 138, 150), stripe_s=(56, 108, 120),          # the facility's teal stripe
    seam=(0, 0, 0, 38), glass=(164, 206, 224), hole=(34, 39, 52), crack=(70, 74, 86), crack_l=(110, 114, 124),
    lime=(166, 245, 42), lime_hi=(226, 255, 160), lime_lo=(84, 168, 24), rust=(128, 74, 52), sign_ink=(24, 26, 32),
)


def _lab_p(x, y, z=0.0):
    """A point of the world (tiles from the anchor, z up) on the supersampled canvas."""
    return ((_LAB_AX + (x - y) * 64) * _LAB_S, (_LAB_AY + (x + y) * 32 - z * 64) * _LAB_S)


class _IsoPen:
    def __init__(self):
        self.im = Image.new('RGBA', (_LAB_W * _LAB_S, _LAB_H * _LAB_S), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.im)

    def poly(self, pts, fill):
        self.d.polygon([_lab_p(*q) for q in pts], fill=fill)

    def line(self, pts, fill, width):
        self.d.line([_lab_p(*q) for q in pts], fill=fill, width=max(1, int(width * _LAB_S)), joint='curve')

    def layer(self):
        return Image.new('RGBA', self.im.size, (0, 0, 0, 0))

    def clipped(self, draw, outline):
        """Run draw(ImageDraw) on a fresh layer and lay it on, kept inside the polygon `outline` (world points)."""
        lay = self.layer()
        draw(ImageDraw.Draw(lay))
        m = Image.new('L', lay.size, 0)
        ImageDraw.Draw(m).polygon([_lab_p(*q) for q in outline], fill=255)
        lay.putalpha(ImageChops.multiply(lay.getchannel('A'), m))
        self.im.alpha_composite(lay)


def _lab_face_y(yf, prof):
    return [(prof[0][0], yf, 0), (prof[-1][0], yf, 0)] + [(x, yf, h) for x, h in reversed(prof)]


def _lab_face_x(xf, prof):
    return [(xf, prof[0][0], 0), (xf, prof[-1][0], 0)] + [(xf, y, h) for y, h in reversed(prof)]


def _lab_wall_y(p, yf, prof, face):
    """A wall with its face in the plane y = yf (turned to +y) and a broken top `prof` [(x, h)]; its top runs back
    to yf - T (where the top steps down, that strip is the broken end of the slab)."""
    p.poly(_lab_face_y(yf, prof), face)
    for (xa, ha), (xb, hb) in zip(prof, prof[1:]):
        p.poly([(xa, yf - _LAB_T, ha), (xb, yf - _LAB_T, hb), (xb, yf, hb), (xa, yf, ha)], _LAB['top'])


def _lab_wall_x(p, xf, prof, face):
    """The same for a wall with its face in the plane x = xf (turned to +x), `prof` [(y, h)]."""
    p.poly(_lab_face_x(xf, prof), face)
    for (ya, ha), (yb, hb) in zip(prof, prof[1:]):
        p.poly([(xf - _LAB_T, ya, ha), (xf - _LAB_T, yb, hb), (xf, yb, hb), (xf, ya, ha)], _LAB['top'])


def _lab_window(d, plane, t0, t1, z0, z1, rng, frame=(92, 98, 110)):
    """A smashed window on a wall: a dark hole, glass shards left hanging from its edges, the frame and its mullion.
    plane(t, z) gives the world point of a spot on the wall."""
    q = lambda t, z: _lab_p(*plane(t, z))
    d.polygon([q(t0, z0), q(t1, z0), q(t1, z1), q(t0, z1)], fill=_LAB['hole'])
    for _ in range(5):
        side = rng.choice('tblr')
        if side in 'tb':
            a = rng.uniform(t0, t1 - 0.06)
            b = min(t1, a + rng.uniform(0.05, 0.14))
            z = z1 if side == 't' else z0
            tip = ((a + b) / 2 + rng.uniform(-0.03, 0.03), z + (-1 if side == 't' else 1) * rng.uniform(0.06, 0.16) * (z1 - z0) / 0.4)
            d.polygon([q(a, z), q(b, z), q(*tip)], fill=_LAB['glass'])
        else:
            a = rng.uniform(z0, z1 - 0.06)
            b = min(z1, a + rng.uniform(0.05, 0.12))
            t = t0 if side == 'l' else t1
            d.polygon([q(t, a), q(t, b), q(t + (1 if side == 'l' else -1) * rng.uniform(0.05, 0.12), (a + b) / 2)], fill=_LAB['glass'])
    w = int(1.4 * _LAB_S)
    d.line([q(t0, z0), q(t1, z0), q(t1, z1), q(t0, z1), q(t0, z0)], fill=frame, width=w)
    d.line([q((t0 + t1) / 2, z0), q((t0 + t1) / 2, z1)], fill=frame, width=w)


def _lab_trefoil(d, c, r, col, bg):
    """The biohazard sign's symbol, centred on screen point c, size r: the game's one symbol (tools/biohazard.py, the
    loading emblem's; the user, 2026-11-30: "the same pattern everywhere"), as wide and tall as the trefoil drawn here
    before (lobe distance 0.47 r). Only the symbol is painted, so the plate (`bg`) shows through its hollows."""
    bio_paint(d._image, c[0], c[1], 0.47 * r, col)


def _lab_chunk(p, x, y, s, h, rng):
    """A broken lump of concrete: a small block with a tilted top."""
    a, b = s * rng.uniform(0.7, 1.0), s * rng.uniform(0.6, 1.0)
    h0, h1 = h * rng.uniform(0.6, 1.0), h * rng.uniform(0.8, 1.2)
    p.poly([(x + a, y, 0), (x + a, y + b, 0), (x + a, y + b, h1), (x + a, y, h0)], _LAB['shade'])
    p.poly([(x, y + b, 0), (x + a, y + b, 0), (x + a, y + b, h1), (x, y + b, h1 * 0.9)], _LAB['lit'])
    p.poly([(x, y, h0 * 0.9), (x + a, y, h0), (x + a, y + b, h1), (x, y + b, h1 * 0.9)], _LAB['top'])


def _lab_ooze(p, cx, cy, rx, ry, rng):
    """A glowing pool of toxic ooze on the ground (a lumpy ellipse in the ground plane)."""
    pts = []
    for k in range(18):
        a, f = 2 * math.pi * k / 18, rng.uniform(0.78, 1.12)
        pts.append((cx + rx * f * math.cos(a), cy + ry * f * math.sin(a), 0.02))
    glow = p.layer()
    ImageDraw.Draw(glow).polygon([_lab_p(*q) for q in pts], fill=_LAB['lime'] + (150,))
    p.im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(5 * _LAB_S)))
    p.poly(pts, _LAB['lime_lo'])
    p.poly([(cx + (x - cx) * 0.8, cy + (y - cy) * 0.8 - 0.01, z) for x, y, z in pts], _LAB['lime'])
    p.poly([(cx + (x - cx) * 0.35 - rx * 0.15, cy + (y - cy) * 0.35 - ry * 0.15, z) for x, y, z in pts], _LAB['lime_hi'])


def _lab_tank(p, cx, cy, r, rng):
    """A specimen tank: a steel base and a glass column smashed open at the top, ooze inside."""
    S = _LAB_S
    rx, ry = r * 64 * S, r * 32 * S
    ell = lambda z: (lambda x, y: [x - rx, y - ry, x + rx, y + ry])(*_lab_p(cx, cy, z))
    rim = lambda z, ks: [(_lab_p(cx, cy, z)[0] + rx * math.cos(math.pi * k / 12), _lab_p(cx, cy, z)[1] + ry * math.sin(math.pi * k / 12)) for k in ks]
    base, lvl = 0.2, 0.42
    p.d.rectangle([ell(0.07)[0], _lab_p(cx, cy, base)[1], ell(0.07)[2], _lab_p(cx, cy, 0.07)[1]], fill=(70, 78, 92))
    p.d.ellipse(ell(0.07), fill=(70, 78, 92))
    p.d.ellipse(ell(base), fill=(96, 104, 118))
    lay = p.layer()
    g = ImageDraw.Draw(lay)
    x0, x1, yb = ell(base)[0], ell(base)[2], _lab_p(cx, cy, base)[1]
    jag = []
    for k in range(10):
        t = k / 9
        z = 0.82 - (0.35 if 0.35 < t < 0.75 else 0) - rng.uniform(0, 0.12) - (0.18 if k % 3 == 1 else 0)
        jag.append((x0 + (x1 - x0) * t, _lab_p(cx, cy, z)[1] + ry * math.sin(math.pi * t) * 0.6))
    g.polygon([(x0, yb)] + jag + [(x1, yb)] + rim(base, range(13)), fill=_LAB['glass'] + (255,))
    g.polygon(rim(lvl, range(13)) + rim(base, range(12, -1, -1)), fill=_LAB['lime_lo'] + (255,))
    lx, ly = _lab_p(cx, cy, lvl)
    g.ellipse([lx - rx, ly - ry, lx + rx, ly + ry], fill=_LAB['lime'])
    g.line([(x0 + rx * 0.35, _lab_p(cx, cy, 0.25)[1]), (x0 + rx * 0.35, _lab_p(cx, cy, 0.7)[1])], fill=(235, 248, 255, 220), width=int(1.6 * S))
    p.im.alpha_composite(lay)


def lab_ruin(seed=7):
    """The ruin of a contamination lab: concrete walls broken down in steps with rebar sticking out, smashed
    windows, a breach with rubble spilling out, the lab door hanging off under a hazard-striped lintel, a biohazard
    sign, the roof slab fallen in, a smashed specimen tank leaking glowing ooze, and a bent antenna mast on the back
    corner. Returns (image, anchor) on the pack's 1x scale, before snow and outline."""
    rng = random.Random(seed)
    L, X1, Y1, T = _LAB, _LAB_X1, _LAB_Y1, _LAB_T
    p = _IsoPen()

    # The foundation slab and the floor.
    e = 0.07
    p.poly([(-e, Y1 + e, 0), (X1 + e, Y1 + e, 0), (X1 + e, Y1 + e, e), (-e, Y1 + e, e)], L['base_l'])
    p.poly([(X1 + e, -e, 0), (X1 + e, Y1 + e, 0), (X1 + e, Y1 + e, e), (X1 + e, -e, e)], L['base_s'])
    p.poly([(-e, -e, e), (X1 + e, -e, e), (X1 + e, Y1 + e, e), (-e, Y1 + e, e)], L['floor'])
    for a, b in (((0.5, 0.5), (0.9, 0.8)), ((0.9, 0.8), (1.0, 1.3)), ((0.9, 0.8), (1.5, 0.9))):
        p.line([(a[0], a[1], e), (b[0], b[1], e)], (60, 64, 74), 1.2)

    # The back walls (their inner faces show): full height at the back corner, broken away towards the front.
    # Concrete breaks in steps: level runs and sudden drops.
    back_y = [(0, 1.15), (0.62, 1.15), (0.64, 0.96), (0.84, 0.95), (0.9, 0.72), (1.02, 0.66), (1.06, 0.44), (1.3, 0.42),
              (1.34, 0.58), (1.52, 0.57), (1.57, 0.32), (X1, 0.24)]
    back_x = [(0, 1.15), (0.42, 1.15), (0.45, 0.92), (0.72, 0.9), (0.77, 0.62), (1.08, 0.58), (1.12, 0.76), (1.42, 0.75),
              (1.47, 0.52), (Y1, 0.5)]
    _lab_wall_x(p, T, back_x, L['in_shade'])
    _lab_wall_y(p, T, back_y, L['in_lit'])
    p.clipped(lambda d: _lab_window(d, lambda t, z: (t, T, z), 0.16, 0.5, 0.62, 0.98, random.Random(3), (78, 84, 96)), _lab_face_y(T, back_y))
    p.clipped(lambda d: _lab_window(d, lambda t, z: (T, t, z), 0.12, 0.36, 0.64, 0.98, random.Random(4), (70, 76, 88)), _lab_face_x(T, back_x))

    # Inside: the roof slab fallen in against the back wall, rebar out of its broken edge; the smashed tank and its
    # ooze; lumps of concrete.
    p.poly([(0.92, 0.22, 0.5), (0.98, 0.22, 0.44), (1.04, 0.84, 0.0), (0.98, 0.84, 0.07)], L['shade'])
    p.poly([(0.24, 0.26, 0.6), (0.92, 0.22, 0.5), (0.98, 0.84, 0.07), (0.2, 0.92, 0.07)], L['slab'])
    p.line([(0.4, 0.5, 0.42), (0.6, 0.55, 0.36), (0.66, 0.75, 0.2)], (110, 116, 128), 1.2)
    for k in range(3):
        y = 0.32 + 0.2 * k
        z = 0.5 - (y - 0.22) * 0.7
        p.line([(0.95, y, z), (1.08, y - 0.02, z + 0.16 + 0.04 * k)], L['rust'], 1.6)
    _lab_ooze(p, 1.6, 0.96, 0.36, 0.26, random.Random(9))
    _lab_tank(p, 1.48, 0.62, 0.2, rng)
    for x, y, s, h in ((0.55, 1.2, 0.2, 0.14), (0.78, 1.3, 0.16, 0.1), (1.75, 1.2, 0.18, 0.12), (1.0, 1.42, 0.14, 0.09)):
        _lab_chunk(p, x, y, s, h, rng)

    # The front walls. Right (x = X1, in shade): broken low along most of it, standing at the front corner with a
    # smashed window. Left (y = Y1, lit): the biohazard sign, a breach, the lab door. Both: a dark plinth band, the
    # teal stripe, panel seams.
    right = [(0, 0.22), (0.3, 0.24), (0.33, 0.38), (0.6, 0.4), (0.64, 0.3), (0.9, 0.32), (0.94, 0.55), (1.12, 0.57),
             (1.16, 0.84), (1.28, 0.86), (1.31, 1.05), (Y1, 1.05)]
    left = [(0, 0.8), (0.34, 0.8), (0.37, 0.64), (0.5, 0.62), (0.55, 0.3), (0.62, 0.14), (0.9, 0.12), (0.95, 0.3),
            (1.0, 0.5), (1.06, 0.7), (1.1, 0.9), (1.16, 1.05), (X1, 1.05)]

    _lab_wall_x(p, X1, right, L['shade'])

    def right_face(d):
        q = lambda y, z: _lab_p(X1, y, z)
        d.polygon([q(0, 0), q(Y1, 0), q(Y1, 0.2), q(0, 0.2)], fill=L['base_s'])
        d.polygon([q(0, 0.2), q(Y1, 0.2), q(Y1, 0.29), q(0, 0.29)], fill=L['stripe_s'])
        for y in (0.62, 1.3):
            d.line([q(y, 0.29), q(y, 1.2)], fill=L['seam'], width=int(1.2 * _LAB_S))
        _lab_window(d, lambda t, z: (X1, t, z), 1.38, 1.74, 0.5, 0.88, random.Random(5))
        d.line([q(1.14, 0.56), q(1.2, 0.44), q(1.16, 0.36), q(1.22, 0.3)], fill=L['crack'], width=int(1.3 * _LAB_S))
    p.clipped(right_face, _lab_face_x(X1, right))
    for y, h in ((0.33, 0.38), (0.62, 0.3), (0.94, 0.55), (1.16, 0.84)):
        p.line([(X1 - 0.06, y, h - 0.02), (X1 - 0.05, y + 0.03, h + 0.16)], L['rust'], 1.5)

    _lab_wall_y(p, Y1, left, L['lit'])
    dx0, dx1, dz = 1.36, 1.74, 0.8          # the doorway

    def left_face(d):
        q = lambda x, z: _lab_p(x, Y1, z)
        d.polygon([q(0, 0), q(X1, 0), q(X1, 0.2), q(0, 0.2)], fill=L['base_l'])
        d.polygon([q(0, 0.2), q(X1, 0.2), q(X1, 0.29), q(0, 0.29)], fill=L['stripe_l'])
        for x in (0.3, 1.22, 1.9):
            d.line([q(x, 0.29), q(x, 1.2)], fill=L['seam'], width=int(1.2 * _LAB_S))
        d.polygon([q(dx0, 0.0), q(dx1, 0.0), q(dx1, dz), q(dx0, dz)], fill=L['hole'])
        sx0, sx1, sz0, sz1 = 0.06, 0.32, 0.36, 0.66
        d.polygon([q(sx0, sz0), q(sx1, sz0), q(sx1, sz1), q(sx0, sz1)], fill=L['sign_ink'])
        d.polygon([q(sx0 + 0.02, sz0 + 0.03), q(sx1 - 0.02, sz0 + 0.03), q(sx1 - 0.02, sz1 - 0.03), q(sx0 + 0.02, sz1 - 0.03)], fill=L['lime'])
        _lab_trefoil(d, _lab_p((sx0 + sx1) / 2, Y1, (sz0 + sz1) / 2), 0.105 * 64 * _LAB_S, L['sign_ink'], L['lime'])
        d.line([q(0.98, 0.32), q(1.04, 0.2), q(1.0, 0.1)], fill=L['crack_l'], width=int(1.3 * _LAB_S))
        d.line([q(0.5, 0.62), q(0.44, 0.5), q(0.48, 0.38)], fill=L['crack_l'], width=int(1.3 * _LAB_S))
    p.clipped(left_face, _lab_face_y(Y1, left))

    # The lintel over the door: hazard stripes, lime and black.
    lint = [(dx0 - 0.04, Y1, dz), (dx1 + 0.04, Y1, dz), (dx1 + 0.04, Y1, dz + 0.1), (dx0 - 0.04, Y1, dz + 0.1)]

    def lintel(d):
        d.polygon([_lab_p(*q) for q in lint], fill=(18, 20, 26))
        for k in range(9):
            a = dx0 - 0.04 + k * 0.05
            d.polygon([_lab_p(a, Y1, dz), _lab_p(a + 0.025, Y1, dz), _lab_p(a + 0.05, Y1, dz + 0.1), _lab_p(a + 0.025, Y1, dz + 0.1)], fill=L['lime'])
    p.clipped(lintel, lint)
    # The steel door, torn half off its hinges and swung out of the doorway.
    p.poly([(dx0 + 0.02, Y1 + 0.02, 0.0), (dx0 + 0.04, Y1 + 0.3, 0.0), (dx0 + 0.06, Y1 + 0.26, 0.72), (dx0 + 0.02, Y1 + 0.02, 0.76)], (118, 126, 140))
    p.line([(dx0 + 0.03, Y1 + 0.1, 0.05), (dx0 + 0.05, Y1 + 0.12, 0.66)], (88, 94, 108), 1.2)
    p.poly([(dx0 + 0.04, Y1 + 0.14, 0.42), (dx0 + 0.05, Y1 + 0.24, 0.41), (dx0 + 0.055, Y1 + 0.235, 0.5), (dx0 + 0.045, Y1 + 0.135, 0.51)], (40, 44, 54))
    for x, h in ((0.37, 0.64), (0.55, 0.3), (0.95, 0.3), (1.06, 0.7)):
        p.line([(x, Y1 - 0.06, h - 0.02), (x + 0.04 * rng.choice((-1, 1)), Y1 - 0.06, h + 0.18)], L['rust'], 1.5)

    # Rubble spilled out of the breach, with ooze seeping out from under it.
    _lab_ooze(p, 0.86, Y1 + 0.3, 0.3, 0.16, random.Random(13))
    for x, y, s, h in ((0.58, Y1 + 0.04, 0.2, 0.16), (0.8, Y1 + 0.1, 0.16, 0.12), (1.0, Y1 + 0.02, 0.18, 0.18), (0.7, Y1 + 0.24, 0.12, 0.08)):
        _lab_chunk(p, x, y, s, h, rng)

    # A bent antenna mast on the back corner, its dish hanging.
    p.line([(0.08, 0.08, 1.18), (0.14, 0.04, 1.62), (0.3, 0.02, 1.74)], (70, 76, 88), 2.4)
    dx, dy = _lab_p(0.3, 0.02, 1.74)
    p.d.ellipse([dx - 9 * _LAB_S, dy - 5 * _LAB_S, dx + 9 * _LAB_S, dy + 5 * _LAB_S], fill=(196, 202, 210))
    p.d.ellipse([dx - 6 * _LAB_S, dy - 3 * _LAB_S, dx + 6 * _LAB_S, dy + 3 * _LAB_S], fill=(150, 156, 168))
    return p.im.resize((_LAB_W, _LAB_H), Image.LANCZOS), (_LAB_AX, _LAB_AY)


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

    # The camp's big ruin: a wrecked lab since 2026-11-30 (until then the log cabin with its roof torn off:
    # _snow_cap(_weather(_break_top(raw['building_log_cabin'][0], 0.5, random.Random(11), 34)), 12, random.Random(12))).
    lab, o = lab_ruin()
    add('ruin_shack', _snow_cap(lab, 12, random.Random(12)), o)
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
