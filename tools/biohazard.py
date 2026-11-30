"""The one biohazard symbol of cold.inc (the user, 2026-11-30: "the same pattern everywhere in the game").

The reference is the symbol inside the loading screen's emblem in index.html (its `ldBioMask`) and the tab icon it
was drawn from: three round lobes, each hollowed out by a smaller circle further out, a ring through the lobes (cut
where it crosses the hollows) and a round hole in the middle. Everything else that shows the symbol draws it from here:

  tools/hud_inc.py biohazard()     the HUD badges: kit.css --inc-bio, --inc-bio-round, and the red raid badge
                                   (--inc-bio-red in src/ui/skin/inc/vitals.css)
  src/ui/skin/inc/character.css    the Base tab's engraved camp mark (--chg-bio-dark / --chg-bio-light)
  tools/pack_extras.py             the wrecked lab's wall sign (_lab_trefoil -> atlas frame ruin_shack)
  tools/app_icon.py                the iOS home-screen icon (public/apple-touch-icon.png), the emblem itself

Units: D, the distance from the centre to a lobe's centre (the tab icon: D = 13.5 px, the emblem: D = 67.5). With D = 1
the visible symbol spans x -1.675..1.675 and y -1.625..1.325 (y down): its box centre sits 0.15 D above the centre.
The drawing order matters and is the emblem's: lobes, ring, then the hollows and the hole are cut out of both.
"""
import math

LOBE_R = 11 / 13.5                    # each lobe's radius
CUT_D, CUT_R = 17 / 13.5, 8.6 / 13.5   # the hollow cut out of each lobe: its centre's distance and its radius
RING_R, RING_W = 10.5 / 13.5, 2.6 / 13.5  # the ring through the lobes: radius (middle of the stroke) and width
HOLE_R = 3.4 / 13.5                   # the hole in the middle
AXES = (-90, 30, 150)                 # the lobes' directions in degrees, y down (-90 = straight up)
BOX = (-1.675, -1.625, 1.675, 1.325)  # the visible symbol's bounds for D = 1


def _dirs():
    return [(math.cos(math.radians(a)), math.sin(math.radians(a))) for a in AXES]


def _f(v):
    s = f'{v:.2f}'.rstrip('0').rstrip('.')
    return '0' if s == '-0' else s


def svg_mask(cx=0.0, cy=0.0, d=1.0, on='white', off='black'):
    """The symbol as SVG mask elements (`on` = symbol, `off` = cut away), centred at (cx, cy), lobe distance d.
    Put an `off` rect behind them unless the mask is `off` already."""
    out = [f"<circle cx='{_f(cx + d * c)}' cy='{_f(cy + d * s)}' r='{_f(d * LOBE_R)}' fill='{on}'/>" for c, s in _dirs()]
    out.append(f"<circle cx='{_f(cx)}' cy='{_f(cy)}' r='{_f(d * RING_R)}' fill='none' stroke='{on}' stroke-width='{_f(d * RING_W)}'/>")
    out += [f"<circle cx='{_f(cx + d * CUT_D * c)}' cy='{_f(cy + d * CUT_D * s)}' r='{_f(d * CUT_R)}' fill='{off}'/>" for c, s in _dirs()]
    out.append(f"<circle cx='{_f(cx)}' cy='{_f(cy)}' r='{_f(d * HOLE_R)}' fill='{off}'/>")
    return ''.join(out)


def pil_mask(size, cx, cy, d, ss=4):
    """The symbol as a Pillow 'L' mask of `size` (w, h): 255 on the symbol, anti-aliased (drawn `ss` times larger
    and scaled down). (cx, cy) and d are in the mask's own pixels."""
    from PIL import Image, ImageDraw
    w, h = size
    im = Image.new('L', (w * ss, h * ss), 0)
    dr = ImageDraw.Draw(im)
    X, Y, D = cx * ss, cy * ss, d * ss

    def disc(x, y, r, v):
        dr.ellipse([x - r, y - r, x + r, y + r], fill=v)

    for c, s in _dirs():
        disc(X + D * c, Y + D * s, D * LOBE_R, 255)
    R = D * (RING_R + RING_W / 2)
    dr.ellipse([X - R, Y - R, X + R, Y + R], outline=255, width=max(1, round(D * RING_W)))
    for c, s in _dirs():
        disc(X + D * CUT_D * c, Y + D * CUT_D * s, D * CUT_R, 0)
    disc(X, Y, D * HOLE_R, 0)
    return im.resize((w, h), Image.LANCZOS) if ss > 1 else im


def paint(img, cx, cy, d, color, ss=4):
    """Paint the symbol in `color` onto the Pillow image `img` (RGB or RGBA), centred at (cx, cy), lobe distance d.
    Only the symbol's own box is touched."""
    from PIL import ImageColor
    if isinstance(color, str):
        color = ImageColor.getrgb(color)
    if img.mode == 'RGBA' and len(color) == 3:
        color = (*color, 255)
    x0 = max(0, math.floor(cx + d * BOX[0]) - 2)
    y0 = max(0, math.floor(cy + d * BOX[1]) - 2)
    x1 = min(img.width, math.ceil(cx + d * BOX[2]) + 2)
    y1 = min(img.height, math.ceil(cy + d * BOX[3]) + 2)
    if x1 <= x0 or y1 <= y0:
        return
    m = pil_mask((x1 - x0, y1 - y0), cx - x0, cy - y0, d, ss)
    img.paste(color, (x0, y0), m)
