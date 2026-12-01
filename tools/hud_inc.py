"""
cold.inc HUD kit (2026-11-29): the shared metal-and-toxic-green pieces of the re-skinned HUD.

The user's mock-up (a riveted gunmetal frame round every box, screw heads in the corners, glowing
green capsule lights, biohazard badges and green/black hazard plates) is copied here as small SVGs
and CSS gradients, written as custom properties to src/ui/skin/inc/kit.css. The area stylesheets
(vitals, supplies, messages, dock, panels in src/ui/skin/inc/) build from them, so the HUD reads
as one set. Standard library only:

    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/hud_inc.py

How the steel is drawn: every rim is a polygon (outer outline) and an inner polygon; the band
between them is cut into one quad per edge ("facet"), and each facet gets a gradient across its
width whose colours depend on which way the edge faces (light falls from above: upward edges are
bright at their outer lip, downward edges dark with a bright inner lip, left edges mid, right edges
darker). A dark ink line runs round the outside and the inside, as in the mock-up.
"""
import math
import os
import sys
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from biohazard import BOX as BIO_BOX, svg_mask as bio_mask  # noqa: E402  the game's one biohazard symbol

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'src', 'ui', 'skin', 'inc', 'kit.css')

# ---- palette (sampled from the mock-up) ----
STEEL_HI = '#dfe3e7'
STEEL = '#6f717c'
STEEL_LO = '#3f424b'
INK = '#120d18'
GREEN = '#a6f52a'       # the mock-up's lime core (it samples #a8f20c..#b0f400)
GREEN_HI = '#eaffb4'
GREEN_DEEP = '#3f9a14'
GLOW = 'rgba(150, 250, 40, 0.55)'
FACE_DARK = ('#3c4049', '#22242b')  # the gunmetal face of the biohazard badge
PLATE = ('#451a5a', '#1f0a2a')      # frost.css --plate (purple faces)

OFFS = (0, 0.2, 0.5, 0.78, 1)
TOP = ('#e6e8ec', '#b9bbc2', '#83858f', '#5d5f6b', '#363843')
BOTTOM = ('#1f2027', '#32333d', '#50525d', '#8a8c96', '#d8dbe0')
LEFT = ('#474854', '#5d5e6b', '#6d6f7b', '#80828d', '#a3a5ae')
RIGHT = ('#3a3b45', '#4e4f5b', '#60626d', '#767883', '#9496a0')


def hexrgb(c):
    c = c.lstrip('#')
    return [int(c[i:i + 2], 16) for i in (0, 2, 4)]


def mix(cols, ws):
    tot = sum(ws) or 1
    rgb = [sum(hexrgb(c)[k] * w for c, w in zip(cols, ws)) / tot for k in range(3)]
    return '#%02x%02x%02x' % tuple(int(round(v)) for v in rgb)


def facet_stops(nx, ny, bright=1.0):
    """Stops (outer -> inner) for an edge whose outward normal is (nx, ny)."""
    wt, wb, ws = max(0.0, -ny), max(0.0, ny), 1 - abs(ny)
    side = LEFT if nx < 0 else RIGHT
    out = []
    for i in range(len(OFFS)):
        c = mix([TOP[i], BOTTOM[i], side[i]], [wt, wb, ws])
        if bright != 1.0:
            c = mix([c, '#ffffff' if bright > 1 else '#000000'], [1, abs(bright - 1)])
        out.append(c)
    return out


def f(v):
    return ('%.2f' % v).rstrip('0').rstrip('.')


def pts(poly):
    return ' '.join(f'{f(x)},{f(y)}' for x, y in poly)


def path(poly):
    return 'M' + ' L'.join(f'{f(x)},{f(y)}' for x, y in poly) + ' Z'


def inset(poly, t):
    """Inset a convex polygon (clockwise on screen) by t."""
    n = len(poly)
    lines = []
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        dx, dy = x1 - x0, y1 - y0
        L = math.hypot(dx, dy)
        nx, ny = dy / L, -dx / L  # outward
        lines.append(((x0 - nx * t, y0 - ny * t), (dx, dy)))
    out = []
    for i in range(n):
        (p, d), (q, e) = lines[i - 1], lines[i]
        den = d[0] * e[1] - d[1] * e[0]
        if abs(den) < 1e-9:
            out.append(q)
            continue
        s = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
        out.append((p[0] + d[0] * s, p[1] + d[1] * s))
    return out


class Svg:
    def __init__(self, w, h):
        self.w, self.h, self.defs, self.body, self.n = w, h, [], [], 0

    def id(self, p='g'):
        self.n += 1
        return f'{p}{self.n}'

    def lin(self, x1, y1, x2, y2, stops, user=True):
        i = self.id()
        units = " gradientUnits='userSpaceOnUse'" if user else ''
        s = ''.join(f"<stop offset='{f(o)}' stop-color='{c}'/>" if isinstance(c, str) else
                     f"<stop offset='{f(o)}' stop-color='{c[0]}' stop-opacity='{f(c[1])}'/>" for o, c in stops)
        self.defs.append(f"<linearGradient id='{i}'{units} x1='{f(x1)}' y1='{f(y1)}' x2='{f(x2)}' y2='{f(y2)}'>{s}</linearGradient>")
        return f'url(#{i})'

    def rad(self, cx, cy, r, stops, fx=None, fy=None):
        i = self.id()
        fxy = f" fx='{f(fx)}' fy='{f(fy)}'" if fx is not None else ''
        s = ''.join(f"<stop offset='{f(o)}' stop-color='{c}'/>" if isinstance(c, str) else
                    f"<stop offset='{f(o)}' stop-color='{c[0]}' stop-opacity='{f(c[1])}'/>" for o, c in stops)
        self.defs.append(f"<radialGradient id='{i}' gradientUnits='userSpaceOnUse' cx='{f(cx)}' cy='{f(cy)}' r='{f(r)}'{fxy}>{s}</radialGradient>")
        return f'url(#{i})'

    def blur(self, sd):
        i = self.id('b')
        self.defs.append(f"<filter id='{i}' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='{f(sd)}'/></filter>")
        return f'url(#{i})'

    def add(self, s):
        self.body.append(s)

    def __str__(self):
        return (f"<svg xmlns='http://www.w3.org/2000/svg' width='{f(self.w)}' height='{f(self.h)}' viewBox='0 0 {f(self.w)} {f(self.h)}'>"
                f"<defs>{''.join(self.defs)}</defs>{''.join(self.body)}</svg>")


def rim(s, outer, inner, face=None, ink=1.4, lip=1.3, bright=1.0):
    """Ink outline, faceted steel band from inset(outer, ink) to inner, ink lip inside, optional face fill."""
    steel = inset(outer, ink)
    if face:
        s.add(f"<path d='{path(outer)}' fill='{INK}'/>")
    else:
        s.add(f"<path d='{path(outer)} {path(inset(inner, lip))}' fill='{INK}' fill-rule='evenodd'/>")
    if face:
        ys = [p[1] for p in inner]
        s.add(f"<path d='{path(inner)}' fill='{s.lin(0, min(ys), 0, max(ys), [(0, face[0]), (1, face[1])])}'/>")
    # base band under the facets so their anti-aliased seams never show the background
    s.add(f"<path d='{path(steel)} {path(inner)}' fill='{STEEL}' fill-rule='evenodd'/>")
    n = len(steel)
    for i in range(n):
        a, b = steel[i], steel[(i + 1) % n]
        c, d = inner[(i + 1) % n], inner[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        nx, ny = dy / L, -dx / L
        mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        imx, imy = (c[0] + d[0]) / 2, (c[1] + d[1]) / 2
        th = abs((imx - mx) * nx + (imy - my) * ny) or 1
        g = s.lin(mx, my, mx - nx * th, my - ny * th, list(zip(OFFS, facet_stops(nx, ny, bright))))
        s.add(f"<polygon points='{pts([a, b, c, d])}' fill='{g}' stroke='{g}' stroke-width='.35' stroke-linejoin='round'/>")
    s.add(f"<path d='{path(inner)} {path(inset(inner, lip))}' fill='{INK}' fill-rule='evenodd' fill-opacity='.92'/>")


# No screws on any panel (the user, 2026-11-29: "remove the screws from this panel and overall screws from all other
# panels"): screw() draws nothing, so the frames, the hex chip and --inc-screw (an empty 12x12 picture now) have none.
SCREWS = False


def screw(s, cx, cy, r, ang=35):
    if not SCREWS:
        return
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(r * 1.32)}' fill='{INK}' fill-opacity='.85'/>")
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(r * 1.16)}' fill='{s.lin(0, cy - r, 0, cy + r, [(0, '#2a2c33'), (1, '#9da1a9')])}'/>")
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(r)}' fill='{s.rad(cx - r * .35, cy - r * .4, r * 1.5, [(0, '#ffffff'), (.3, '#d9dce1'), (.7, '#868a93'), (1, '#43464e')])}'/>")
    a = math.radians(ang)
    dx, dy = math.cos(a) * r * .7, math.sin(a) * r * .7
    s.add(f"<path d='M{f(cx - dx)},{f(cy - dy)} L{f(cx + dx)},{f(cy + dy)}' stroke='#1d1e24' stroke-width='{f(r * .42)}' stroke-linecap='round'/>")
    s.add(f"<path d='M{f(cx - dx + .3)},{f(cy - dy + r * .26)} L{f(cx + dx + .3)},{f(cy + dy + r * .26)}' stroke='#ffffff' stroke-opacity='.35' stroke-width='{f(r * .18)}' stroke-linecap='round'/>")


def green_bar(s, x0, y0, x1, y1, w, glow=True):
    """A short glowing green slot along a line (used on rims)."""
    if glow:
        s.add(f"<path d='M{f(x0)},{f(y0)} L{f(x1)},{f(y1)}' stroke='{GREEN}' stroke-opacity='.75' stroke-width='{f(w * 2.2)}' stroke-linecap='round' filter='{s.blur(w * .6)}'/>")
    s.add(f"<path d='M{f(x0)},{f(y0)} L{f(x1)},{f(y1)}' stroke='{GREEN_DEEP}' stroke-width='{f(w + .8)}' stroke-linecap='round'/>")
    s.add(f"<path d='M{f(x0)},{f(y0)} L{f(x1)},{f(y1)}' stroke='{GREEN}' stroke-width='{f(w)}' stroke-linecap='round'/>")
    s.add(f"<path d='M{f(x0)},{f(y0)} L{f(x1)},{f(y1)}' stroke='{GREEN_HI}' stroke-opacity='.8' stroke-width='{f(w * .35)}' stroke-linecap='round'/>")


# ---------------------------------------------------------------- pieces

def frame(W=64, slice_=22, oc=8, t=10, ic=11, sr=3.6, bright=1.0):
    """Gunmetal frame: outer chamfer oc, band t, inner chamfer ic (thicker corner brackets), a screw in each corner."""
    outer = [(oc, 0), (W - oc, 0), (W, oc), (W, W - oc), (W - oc, W), (oc, W), (0, W - oc), (0, oc)]
    inner = [(t + ic, t), (W - t - ic, t), (W - t, t + ic), (W - t, W - t - ic), (W - t - ic, W - t), (t + ic, W - t), (t, W - t - ic), (t, t + ic)]
    s = Svg(W, W)
    rim(s, outer, inner, bright=bright)
    k = t * .5 + (oc + t + ic) * .25  # screw centre: midway between the two chamfers along the diagonal
    k = (oc / 2 + (t + ic / 2)) / 2 + .6
    # seams: each corner bracket is a separate plate, a dark groove (with a lit edge) where it meets the straight run
    g = slice_ - 1.5
    for x0, y0, x1, y1, lx, ly in ((g, 1.4, g, t + ic - g + t, .9, 0), (W - g, 1.4, W - g, t + ic - g + t, -.9, 0),
                                   (g, W - 1.4, g, W - (t + ic - g + t), .9, 0), (W - g, W - 1.4, W - g, W - (t + ic - g + t), -.9, 0),
                                   (1.4, g, t + ic - g + t, g, 0, .9), (W - 1.4, g, W - (t + ic - g + t), g, 0, .9),
                                   (1.4, W - g, t + ic - g + t, W - g, 0, -.9), (W - 1.4, W - g, W - (t + ic - g + t), W - g, 0, -.9)):
        s.add(f"<path d='M{f(x0)},{f(y0)} L{f(x1)},{f(y1)}' stroke='{INK}' stroke-opacity='.85' stroke-width='1.1'/>")
        s.add(f"<path d='M{f(x0 + lx)},{f(y0 + ly)} L{f(x1 + lx)},{f(y1 + ly)}' stroke='#ffffff' stroke-opacity='.28' stroke-width='.6'/>")
    for (cx, cy), ang in zip([(k, k), (W - k, k), (W - k, W - k), (k, W - k)], (35, 120, 35, 120)):
        screw(s, cx, cy, sr, ang)
    return s


def hexchip(W=64, H=40, tip=13, vert=12, t=5):
    """Elongated hexagon (short upright ends) with a purple face, screws at the upper ends, green slots on the lower slants."""
    y0, y1 = (H - vert) / 2, (H + vert) / 2
    outer = [(tip, 0), (W - tip, 0), (W, y0), (W, y1), (W - tip, H), (tip, H), (0, y1), (0, y0)]
    inner = inset(inset(outer, 1.3), t)
    s = Svg(W, H)
    rim(s, outer, inner, face=PLATE, lip=1.1)
    screw(s, tip + 2.5, 4.4, 1.7, 30)
    screw(s, W - tip - 2.5, 4.4, 1.7, 150)
    # green slots on the lower slanted edges, along the middle of the steel band
    mid = inset(outer, 1.3 + t / 2)
    for i in (3, 5):
        (px, py), (qx, qy) = mid[i], mid[(i + 1) % len(mid)]
        green_bar(s, px + (qx - px) * .3, py + (qy - py) * .3, px + (qx - px) * .7, py + (qy - py) * .7, 1.5)
    return s


def pill(W=72, H=32, t=4.2, seg=14, glow=True):
    """Capsule with a steel rim, a purple face, and a green glow strip on each rounded end."""
    r = H / 2
    poly = [(r, 0), (W - r, 0)]
    for k in range(1, seg):
        a = -math.pi / 2 + math.pi * k / seg
        poly.append((W - r + r * math.cos(a), r + r * math.sin(a)))
    poly += [(W - r, H), (r, H)]
    for k in range(1, seg):
        a = math.pi / 2 + math.pi * k / seg
        poly.append((r + r * math.cos(a), r + r * math.sin(a)))
    inner = inset(inset(poly, 1.3), t)
    s = Svg(W, H)
    rim(s, poly, inner, face=PLATE, lip=1.1)
    if glow:
        rr = r - 1.3 - t / 2
        for cx, a0, a1 in ((r, 145, 215), (W - r, -35, 35)):
            p0 = (cx + rr * math.cos(math.radians(a0)), r + rr * math.sin(math.radians(a0)))
            p1 = (cx + rr * math.cos(math.radians(a1)), r + rr * math.sin(math.radians(a1)))
            sweep = 1
            d = f"M{f(p0[0])},{f(p0[1])} A{f(rr)},{f(rr)} 0 0 {sweep} {f(p1[0])},{f(p1[1])}"
            s.add(f"<path d='{d}' fill='none' stroke='{GREEN}' stroke-opacity='.7' stroke-width='3.4' filter='{s.blur(1)}'/>")
            s.add(f"<path d='{d}' fill='none' stroke='{GREEN}' stroke-width='1.6' stroke-linecap='round'/>")
    return s


def light(W=22, H=40, horizontal=False):
    """Glowing green capsule lens in a steel housing; a soft halo round it (the SVG is padded for it)."""
    if horizontal:
        W, H = H, W
    s = Svg(W, H)
    pad = 3
    hw, hh = W - 2 * pad, H - 2 * pad
    rx = min(hw, hh) / 2
    halo = s.blur(2.2)
    s.add(f"<rect x='{pad - 1}' y='{pad - 1}' width='{hw + 2}' height='{hh + 2}' rx='{rx + 1}' fill='{GREEN}' fill-opacity='.55' filter='{halo}'/>")
    # housing
    s.add(f"<rect x='{pad}' y='{pad}' width='{hw}' height='{hh}' rx='{rx}' fill='{INK}'/>")
    s.add(f"<rect x='{pad + 1.2}' y='{pad + 1.2}' width='{hw - 2.4}' height='{hh - 2.4}' rx='{rx - 1.2}' "
          f"fill='{s.lin(0, pad, 0, H - pad, [(0, '#eef0f3'), (.25, '#a5a9b1'), (.6, '#666a74'), (.85, '#4a4d56'), (1, '#9a9ea6')])}'/>")
    # lens
    lp = 4.2
    lx, ly, lw, lh = pad + lp, pad + lp, hw - 2 * lp, hh - 2 * lp
    lr = min(lw, lh) / 2
    s.add(f"<rect x='{f(lx - 1)}' y='{f(ly - 1)}' width='{f(lw + 2)}' height='{f(lh + 2)}' rx='{f(lr + 1)}' fill='#10240a'/>")
    s.add(f"<rect x='{f(lx)}' y='{f(ly)}' width='{f(lw)}' height='{f(lh)}' rx='{f(lr)}' "
          f"fill='{s.rad(W / 2, H / 2, max(lw, lh) * .62, [(0, GREEN_HI), (.35, '#c4fb5c'), (.7, GREEN), (1, GREEN_DEEP)])}'/>")
    # inner glow core and specular highlight
    if horizontal:
        s.add(f"<rect x='{f(lx + lr * .8)}' y='{f(H / 2 - .9)}' width='{f(lw - lr * 1.6)}' height='1.8' rx='.9' fill='#ffffff' fill-opacity='.55' filter='{s.blur(.6)}'/>")
        s.add(f"<rect x='{f(lx + lr * .7)}' y='{f(ly + 1)}' width='{f(lw * .45)}' height='1.3' rx='.65' fill='#ffffff' fill-opacity='.8'/>")
    else:
        s.add(f"<rect x='{f(W / 2 - .9)}' y='{f(ly + lr * .8)}' width='1.8' height='{f(lh - lr * 1.6)}' rx='.9' fill='#ffffff' fill-opacity='.55' filter='{s.blur(.6)}'/>")
        s.add(f"<rect x='{f(lx + 1)}' y='{f(ly + lr * .7)}' width='1.3' height='{f(lh * .45)}' rx='.65' fill='#ffffff' fill-opacity='.8'/>")
    return s


BIO_D = 12.4  # the symbol's lobe distance in biohazard()'s units: sized to sit inside the badge's hexagon face with a margin


def biohazard(s, cx, cy, sc, color=GREEN, glow=True):
    """The biohazard symbol, centred at cx, cy: the game's one symbol (tools/biohazard.py, the loading emblem's;
    the user, 2026-11-30: "the same pattern everywhere"). Until then the kit drew its own, with spokes."""
    m = s.id('m')
    els = "<rect x='-40' y='-40' width='80' height='80' fill='black'/>" + bio_mask(0, 0, BIO_D)
    s.defs.append(f"<mask id='{m}' maskUnits='userSpaceOnUse' x='-40' y='-40' width='80' height='80'>{els}</mask>")
    tr = f"translate({f(cx)} {f(cy)}) scale({f(sc)})"
    if glow:
        s.add(f"<g transform='{tr}' filter='{s.blur(1.1 / sc)}' opacity='.75'><rect x='-30' y='-30' width='60' height='60' fill='{color}' mask='url(#{m})'/></g>")
    g = s.rad(0, -4, 30, [(0, GREEN_HI), (.45, color), (1, '#7fd21a')])
    s.add(f"<g transform='{tr}'><rect x='-30' y='-30' width='60' height='60' fill='{g}' mask='url(#{m})'/></g>")


# How far below a badge's middle the symbol's origin goes: its visible box centred where the old symbol's was (1.3
# units below the middle; the box centre is 0.15 D above the origin).
SYM_C = 0.4 - BIO_D * (BIO_BOX[1] + BIO_BOX[3]) / 2


def bio(W=60, H=44, t=4.2):
    """Biohazard badge as in the mock-up: a steel hexagon plate (pointed left and right), dark gunmetal face, glowing symbol."""
    tip = 13
    outer = [(tip, 0), (W - tip, 0), (W, H / 2), (W - tip, H), (tip, H), (0, H / 2)]
    inner = inset(inset(outer, 1.4), t)
    s = Svg(W, H)
    rim(s, outer, inner, face=FACE_DARK, lip=1.2)
    s.add(f"<path d='{path(inner)}' fill='{s.rad(W / 2, H / 2, H * .5, [(0, (GREEN, .22)), (1, (GREEN, 0))])}'/>")
    sc = (H - 2 * t - 4) / 47
    biohazard(s, W / 2, H / 2 + SYM_C * sc, sc)
    return s


def bio_round(D=44, t=5):
    s = Svg(D, D)
    r = D / 2
    ring(s, r, r, r, t)
    s.add(f"<circle cx='{r}' cy='{r}' r='{f(r - t - 1.6)}' fill='{s.lin(0, 0, 0, D, [(0, FACE_DARK[0]), (1, FACE_DARK[1])])}'/>")
    s.add(f"<circle cx='{r}' cy='{r}' r='{f(r - t - 1.6)}' fill='{s.rad(r, r, r * .7, [(0, (GREEN, .22)), (1, (GREEN, 0))])}'/>")
    sc = (D - 2 * t - 9) / 49
    biohazard(s, r, r + SYM_C * sc, sc)
    return s


def ring(s, cx, cy, R, t, accents=False):
    """Chrome socket ring from radius R (outside of the ink) to R - t; transparent inside."""
    rc = R - 1.2 - t / 2
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(R - .6)}' fill='none' stroke='{INK}' stroke-width='1.2'/>")
    chrome = s.lin(cx - R, cy - R, cx + R, cy + R, [(0, '#f6f8fa'), (.16, '#c3c7cd'), (.36, '#5d616a'), (.5, '#7c808a'),
                                                     (.66, '#3f424a'), (.84, '#c9ccd2'), (1, '#8b8f97')])
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(rc)}' fill='none' stroke='{chrome}' stroke-width='{f(t)}'/>")
    # bevel: a bright upper outer lip, a dark upper inner lip (the socket is let in)
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(R - 1.2 - t * .14)}' fill='none' stroke='{s.lin(0, cy - R, 0, cy + R, [(0, ('#ffffff', .75)), (.5, ('#ffffff', 0)), (1, ('#ffffff', .15))])}' stroke-width='{f(t * .22)}'/>")
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(R - 1.2 - t * .86)}' fill='none' stroke='{s.lin(0, cy - R, 0, cy + R, [(0, ('#000000', .55)), (.5, ('#000000', .1)), (1, ('#ffffff', .45))])}' stroke-width='{f(t * .22)}'/>")
    s.add(f"<circle cx='{f(cx)}' cy='{f(cy)}' r='{f(R - 1.2 - t - .7)}' fill='none' stroke='{INK}' stroke-width='1.4'/>")
    if accents:
        bl = s.blur(t * .3)
        for a0, a1, w in ((115, 65, .3),):
            p0 = (cx + rc * math.cos(math.radians(a0)), cy + rc * math.sin(math.radians(a0)))
            p1 = (cx + rc * math.cos(math.radians(a1)), cy + rc * math.sin(math.radians(a1)))
            d = f"M{f(p0[0])},{f(p0[1])} A{f(rc)},{f(rc)} 0 0 0 {f(p1[0])},{f(p1[1])}"
            s.add(f"<path d='{d}' fill='none' stroke='{GREEN}' stroke-opacity='.55' stroke-width='{f(t * .7)}' filter='{bl}'/>")
            s.add(f"<path d='{d}' fill='none' stroke='{GREEN}' stroke-width='{f(t * w)}' stroke-linecap='round'/>")
        for a in (180, 0):
            c, d = math.cos(math.radians(a)), math.sin(math.radians(a))
            green_bar(s, cx + (rc - t * .28) * c, cy + (rc - t * .28) * d, cx + (rc + t * .28) * c, cy + (rc + t * .28) * d, t * .2, glow=False)


def socket(D=100, t=15, accents=True):
    s = Svg(D, D)
    ring(s, D / 2, D / 2, D / 2, t, accents)
    return s


def hazard_plate(W=80, H=16, t=2.6):
    """A steel tab, narrower at the bottom, holding green/black stripes."""
    sl = 6
    outer = [(0, 0), (W, 0), (W - sl, H), (sl, H)]
    inner = inset(inset(outer, 1.2), t)
    s = Svg(W, H)
    rim(s, outer, inner, lip=.9)
    c = s.id('c')
    p = s.id('p')
    s.defs.append(f"<clipPath id='{c}'><path d='{path(inner)}'/></clipPath>")
    s.defs.append(f"<pattern id='{p}' patternUnits='userSpaceOnUse' width='11' height='{H}' patternTransform='skewX(-40)'>"
                  f"<rect width='11' height='{H}' fill='#16171d'/><rect x='.6' width='5.4' height='{H}' fill='{GREEN_DEEP}'/>"
                  f"<rect x='1' width='4.6' height='{H}' fill='{GREEN}'/></pattern>")
    s.add(f"<g clip-path='url(#{c})'><rect width='{W}' height='{H}' fill='url(#{p})'/>"
          f"<rect width='{W}' height='{H}' fill='{s.lin(0, 0, 0, H, [(0, ('#ffffff', .3)), (.45, ('#ffffff', 0)), (1, ('#000000', .4))])}'/></g>")
    return s


# ---------------------------------------------------------------- css

def uri(svg):
    q = quote(str(svg), safe="/:=' ,.-()")
    return 'url("data:image/svg+xml,' + q + '")'


def props():
    out = []
    a = out.append
    a('  /* colours */')
    a(f'  --inc-steel-hi: {STEEL_HI};')
    a(f'  --inc-steel: {STEEL};')
    a(f'  --inc-steel-lo: {STEEL_LO};')
    a(f'  --inc-ink: {INK};')
    a(f'  --inc-green: {GREEN};')
    a(f'  --inc-green-hi: {GREEN_HI};')
    a(f'  --inc-green-deep: {GREEN_DEEP};')
    a(f'  --inc-glow: {GLOW};')
    a(f'  --inc-face-dark: linear-gradient(180deg, {FACE_DARK[0]}, {FACE_DARK[1]});')
    a(f'  --inc-steel-grad: linear-gradient(180deg, {TOP[0]} 0, {TOP[1]} 18%, {TOP[2]} 45%, {TOP[3]} 75%, {TOP[4]} 100%);')
    a(f'  --inc-glow-shadow: 0 0 6px {GLOW}, 0 0 2px rgba(200, 255, 120, 0.8);')
    a('')
    a('  /* frames (9-slice border images) */')
    a(f'  --inc-frame-src: {uri(frame())};')
    a('  --inc-frame: var(--inc-frame-src) 22 / 22px / 6px stretch;')
    a(f'  --inc-frame-thin-src: {uri(frame(W=40, slice_=14, oc=5, t=6, ic=7, sr=2.3, bright=1.06))};')
    a('  --inc-frame-thin: var(--inc-frame-thin-src) 14 / 14px / 4px stretch;')
    a(f'  --inc-hex-src: {uri(hexchip())};')
    a('  --inc-hex: var(--inc-hex-src) 14 18 14 18 fill / 14px 18px 14px 18px / 0 stretch;')
    a(f'  --inc-pill-src: {uri(pill())};')
    a('  --inc-pill: var(--inc-pill-src) 15 17 15 17 fill / 15px 17px 15px 17px / 0 stretch;')
    a('')
    a('  /* images (background-image / content) */')
    sc = Svg(12, 12)
    screw(sc, 6, 6, 4.2)
    a(f'  --inc-screw: {uri(sc)};')
    a(f'  --inc-light-v: {uri(light())};')
    a(f'  --inc-light-h: {uri(light(horizontal=True))};')
    a(f'  --inc-bio: {uri(bio())};')
    a(f'  --inc-bio-round: {uri(bio_round())};')
    a(f'  --inc-hazard-plate: {uri(hazard_plate())};')
    a(f'  --inc-ring: {uri(socket())};')
    a(f'  --inc-ring-plain: {uri(socket(accents=False))};')
    a('')
    a('  /* hazard stripes (comma lists of gradients: use as background / background-image) */')
    a(f'  --inc-hazard: linear-gradient(180deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0) 45%, rgba(0, 0, 0, 0.38)), '
      f'repeating-linear-gradient(-50deg, #16171d 0 5px, {GREEN_DEEP} 5px 5.8px, {GREEN} 5.8px 10.4px, {GREEN_DEEP} 10.4px 11.2px, #16171d 11.2px 12px);')
    a(f'  --inc-hazard-fine: linear-gradient(180deg, rgba(255, 255, 255, 0.2), rgba(0, 0, 0, 0.3)), '
      f'repeating-linear-gradient(-50deg, #16171d 0 3px, {GREEN} 3px 6px);')
    return out


HEADER = """/* GENERATED by tools/hud_inc.py: the cold.inc HUD kit. Edit the script, not this file.

   Shared pieces for the re-skinned HUD (riveted gunmetal, toxic green), copied from the user's mock-up.
   Every area file (vitals, supplies, messages, dock, panels) builds from these. All sizes are CSS px at
   the game's 1280-wide desktop layout; SVG images scale cleanly to any size you give them.

   COLOURS
     --inc-steel-hi / --inc-steel / --inc-steel-lo   gunmetal highlight #dfe3e7, mid #8a8e97, shadow #3f424b
     --inc-ink          the dark outline round every metal part (#120d18)
     --inc-green        the lime light core (#a6f52a); --inc-green-hi its hot centre; --inc-green-deep its dark edge
     --inc-glow         rgba glow colour for box-shadow / drop-shadow halos
     --inc-glow-shadow  a ready box-shadow halo:   box-shadow: var(--inc-glow-shadow);
     --inc-face-dark    the dark gunmetal face (badges, slots):   background: var(--inc-face-dark);
     --inc-steel-grad   a vertical brushed-steel gradient for bars and small plates

   FRAMES (9-slice border images, centre transparent unless noted). Each has a ...-src with the bare url().
     --inc-frame        riveted gunmetal frame: chamfered corners, a thick bracket with a screw head in each
                        corner, ink outline outside and in. Source 64x64, slice 22, drawn 22px wide, outset 6px:
                        the steel band is 10 of the 22 px, so the box's own background (its purple face) shows
                        from about 5px inside its edge and its square corners hide under the brackets. Pad the
                        content ~8px (10px past the corners' screws).
                          border: 0 solid transparent; border-image: var(--inc-frame); background: var(--plate);
                        Smaller/larger: keep the slice, change the width, e.g.
                          border-image: var(--inc-frame-src) 22 / 16px / 4px stretch;
     --inc-frame-thin   the same frame, lighter weight for small boxes: source 40x40, slice 14, 14px wide,
                        outset 4px (steel band 6 of the 14 px; the face shows from ~3px inside the box edge).
                          border: 0 solid transparent; border-image: var(--inc-frame-thin);
     --inc-hex          stock chip: elongated hexagon with short upright ends, steel rim, PURPLE FACE INCLUDED
                        (fill), two screws at the upper ends, green slots on the lower slants. Source 64x40,
                        slices 14 18 14 18, drawn at those px, no outset. Made for a 40px-tall chip.
                          border: 0 solid transparent; border-image: var(--inc-hex); background: none;
     --inc-pill         capsule with a steel rim, PURPLE FACE INCLUDED, green glow strips in both round ends.
                        Source 72x32, slices 15 17 15 17. Keep the box height = 2 x the top/bottom width
                        (32px as given; for a 28px pill: border-image-width: 13px 15px).
                          border: 0 solid transparent; border-image: var(--inc-pill); background: none;

   IMAGES (use as background-image or ::before/::after content; they keep their aspect ratio)
     --inc-screw        one screw head, 12x12 (draw it 7-10px).
                          .x::after { content: ''; position: absolute; width: 8px; height: 8px; background: var(--inc-screw) center / contain no-repeat; }
     --inc-light-v      glowing green capsule lens in a steel housing, upright, 22x40 incl. a 3px halo
                        (draw 11x20 to 14x26 on card/banner/dock edges).
                          .x::before { content: ''; position: absolute; right: -9px; top: 40%; width: 13px; height: 24px; background: var(--inc-light-v) center / contain no-repeat; }
     --inc-light-h      the same, lying down, 40x22 (draw 26x14 on top edges).
                          background: var(--inc-light-h) center / contain no-repeat;
     --inc-bio          biohazard badge as in the mock-up: steel hexagon plate pointed left and right, dark
                        gunmetal face, glowing green symbol. 60x44 (draw 46x34 on the banner, 50x37 on the card).
                          .x::after { content: ''; width: 46px; height: 34px; background: var(--inc-bio) center / contain no-repeat; }
     --inc-bio-round    the round variant (chrome ring, dark face, symbol), 44x44 (draw 28-40px).
                          background: var(--inc-bio-round) center / contain no-repeat;
     --inc-hazard-plate small steel tab, narrower at the bottom, holding green/black stripes. 80x16
                        (draw 64x13 to 90x18, under the card, the banner and the dock).
                          .x::after { content: ''; position: absolute; left: 50%; bottom: -8px; width: 72px; height: 14px; transform: translateX(-50%); background: var(--inc-hazard-plate) center / contain no-repeat; }
     --inc-ring         chrome socket ring for round gauges and buttons: ink outline, chrome band (15% of the
                        diameter), bevelled lips, green glow arc at the bottom and green ticks at 9, 12 and 3
                        o'clock. 100x100, centre transparent; size it 6-8px larger than the gauge and centre it.
                          .x::before { content: ''; position: absolute; inset: -4px; background: var(--inc-ring) center / 100% 100% no-repeat; }
     --inc-ring-plain   the same ring with no green.

   HAZARD STRIPES (comma lists of gradients, so they go in `background` and can be followed by more layers)
     --inc-hazard       green/black diagonal stripes ("/" slant, 12px period) with a top sheen.
                          background: var(--inc-hazard);
     --inc-hazard-fine  thin stripes (6px period) for the narrow strip under each stock chip.
                          .res::after { ... height: 4px; background: var(--inc-hazard-fine); }
*/"""


if __name__ == '__main__':
    lines = [HEADER, ':root {'] + props() + ['}', '']
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, 'w').write('\n'.join(lines))
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')
