"""
The HUD's box shapes (2026-11-28): one style, many silhouettes. Colours warmed the same day (dark wood
plates, brass rims, an ember glow; see the note at the top of src/ui/frost.css).

The user wanted every box to differ in shape and form while keeping one colour scheme and one
style. Every shape here is drawn the same way: the steel plate fill of src/ui/frost.css (a dark blue
gradient with a frost haze in the top-left corner) and the same frame: a bright steel hairline at
the edge, a dark band inside it, and a faint line inside that. Only the outline differs.

Each shape is a small SVG used as a 9-slice CSS border image (border-image ... fill), so the
corners keep their exact form and only the straight runs stretch: every slanted or curved piece
sits inside a corner slice. The images are written as custom properties to
src/ui/skin/shapes.css; the per-box files in src/ui/skin/ use them, for example
`border: 0 solid transparent; border-image: var(--bi-banner);`.

    PYTHONDONTWRITEBYTECODE=1 python3 tools/hud_shapes.py
"""
import os
from urllib.parse import quote

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'src', 'ui', 'skin', 'shapes.css')

PLATE = [('#421557', 0.96), ('#1e0829', 0.97)]  # top, bottom (frost.css --plate)
DANGER = [('#97303a', 0.97), ('#5e1820', 0.97)]
RAISED = [('#5f1c81', 0.97), ('#360f49', 0.97)]  # frost.css --plate-hi
LIT = [('#d08c3c', 0.97), ('#8e5a22', 0.97)]  # a chosen option, lit with ice
LINE = '#e8b46e'  # frost.css --steel-line


def svg(w, h, d, fill=PLATE, extra=''):
    """A shape of the house style: fill, frost haze, and the three-line frame kept inside the outline."""
    (c0, a0), (c1, a1) = fill
    return (
        f"<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}' viewBox='0 0 {w} {h}'>"
        f"<defs><linearGradient id='f' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='{c0}' stop-opacity='{a0}'/>"
        f"<stop offset='1' stop-color='{c1}' stop-opacity='{a1}'/></linearGradient>"
        f"<radialGradient id='h' gradientUnits='userSpaceOnUse' cx='0' cy='0' r='34'><stop offset='0' stop-color='#ffc67c' stop-opacity='.28'/>"
        f"<stop offset='1' stop-color='#ffc67c' stop-opacity='0'/></radialGradient>"
        f"<clipPath id='c'><path d='{d}'/></clipPath></defs>"
        f"<path d='{d}' fill='url(#f)'/><path d='{d}' fill='url(#h)'/>"
        f"<g clip-path='url(#c)' fill='none' stroke-linejoin='miter' stroke-miterlimit='8'>"
        f"<path d='{d}' stroke='{LINE}' stroke-opacity='.16' stroke-width='8'/>"
        f"<path d='{d}' stroke='#15051d' stroke-opacity='.82' stroke-width='6'/>"
        f"<path d='{d}' stroke='{LINE}' stroke-opacity='.7' stroke-width='2.2'/></g>{extra}</svg>"
    )


def prop(name, w, h, d, slices, fill=PLATE, extra='', outset='0'):
    """`--bi-<name>: url(...) T R B L fill / Tpx Rpx Bpx Lpx / outset stretch;`"""
    t, r, b, l = slices
    url = "url(\"data:image/svg+xml," + quote(svg(w, h, d, fill, extra), safe="/:=' ,.-#()") + "\")"
    url = url.replace('#', '%23')
    return f"  --bi-{name}: {url} {t} {r} {b} {l} fill / {t}px {r}px {b}px {l}px / {outset} stretch;"


def shapes():
    out = []
    # Stock bar: one hexagonal cell per resource (pointed ends; 40 px tall, as .res is).
    w, h = 48, 40
    out.append(prop('cell', w, h, f'M14,0 H{w-14} L{w},{h/2} L{w-14},{h} H14 L0,{h/2} Z', (20, 15, 20, 15)))
    # Story card: a banner with swallow-tail ends (an inward notch at each end).
    w, h = 80, 60
    banner = f'M0,0 H{w} L{w-14},16 V{h-16} L{w},{h} H0 L14,{h-16} V16 Z'
    out.append(prop('banner', w, h, banner, (18, 18, 18, 18)))
    out.append(prop('banner-danger', w, h, banner, (18, 18, 18, 18), fill=DANGER))
    # Reminder: a tab with a pointer up at the player card above it (drawn 8 px above the box).
    w, h = 80, 50
    pointer = 'M0,18 Q0,11 7,11 H16 L28,0 L40,11 H73 Q80,11 80,18 V43 Q80,50 73,50 H7 Q0,50 0,43 Z'
    out.append(prop('pointer', w, h, pointer, (21, 10, 10, 44), outset='11px 0 0 0'))
    out.append(prop('pointer-danger', w, h, pointer, (21, 10, 10, 44), fill=DANGER, outset='11px 0 0 0'))
    # Notices: a slanted strip (a parallelogram at one line's height; taller ones get a short upright piece mid-edge).
    w, h = 80, 34
    strip = f'M14,0 H{w} L{w-7},16 V18 L{w-14},{h} H0 L7,18 V16 Z'
    out.append(prop('strip', w, h, strip, (16, 16, 16, 16)))
    out.append(prop('strip-danger', w, h, strip, (16, 16, 16, 16), fill=DANGER))
    # Alert chips: a tag with a notched tail and an arrow head (about 30 px tall).
    w, h = 60, 30
    chip = f'M0,0 H{w-14} L{w},13 V17 L{w-14},{h} H0 L8,17 V13 Z'
    out.append(prop('chip', w, h, chip, (13, 15, 13, 10)))
    out.append(prop('chip-danger', w, h, chip, (13, 15, 13, 10), fill=DANGER))
    # Stock tags on the pads: a shipping tag, pointed at the left with a string hole.
    w, h = 44, 24
    hole = f"<circle cx='9' cy='12' r='2.6' fill='#15051d' stroke='{LINE}' stroke-opacity='.8' stroke-width='1.2'/>"
    out.append(prop('tag', w, h, f'M13,0 H{w-5} Q{w},0 {w},5 V{h-5} Q{w},{h} {w-5},{h} H13 L0,13 V11 Z', (11, 6, 11, 16), extra=hole))
    # Character panel: a folder, its tab up at the top left where the title sits.
    w, h = 260, 80
    out.append(prop('folder', w, h, f'M0,8 Q0,0 8,0 H164 Q170,0 173,5 L178,12 H{w-8} Q{w},12 {w},20 V{h-8} Q{w},{h} {w-8},{h} H8 Q0,{h} 0,{h-8} Z', (26, 14, 14, 186)))
    # Journal: a book, with a bound spine down its left side.
    w, h = 80, 60
    spine = (f"<rect x='3' y='3' width='17' height='{h-6}' fill='#15051d' fill-opacity='.72'/>"
             f"<path d='M20.5,3 V{h-3}' stroke='{LINE}' stroke-opacity='.75' stroke-width='1.6'/>"
             f"<path d='M3,11 H20 M3,15 H20 M3,{h-15} H20 M3,{h-11} H20' stroke='{LINE}' stroke-opacity='.55' stroke-width='1.4'/>")
    out.append(prop('book', w, h, f'M0,0 H{w-10} Q{w},0 {w},10 V{h-10} Q{w},{h} {w-10},{h} H0 Z', (20, 14, 20, 24), extra=spine))
    # Trader: a ticket, with a half-round bite out of each side under its heading.
    w, h = 80, 90
    out.append(prop('ticket', w, h, f'M6,0 H{w-6} Q{w},0 {w},6 V40 A9,9 0 0 0 {w},58 V{h-6} Q{w},{h} {w-6},{h} H6 Q0,{h} 0,{h-6} V58 A9,9 0 0 0 0,40 V6 Q0,0 6,0 Z', (64, 14, 14, 14)))
    # Build: square notches cut out of every corner.
    w, h = 60, 60
    out.append(prop('notched', w, h, f'M12,0 H{w-12} V12 H{w} V{h-12} H{w-12} V{h} H12 V{h-12} H0 V12 H12 Z', (16, 16, 16, 16)))
    # Pause menu: an octagon, its corners cut deep.
    w, h = 80, 80
    out.append(prop('octagon', w, h, f'M28,0 H{w-28} L{w},28 V{h-28} L{w-28},{h} H28 L0,{h-28} V28 Z', (30, 30, 30, 30)))
    # Building inspector: one long angled edge across the top left, the other corners square-cut.
    w, h = 90, 70
    out.append(prop('angled', w, h, f'M26,0 H{w-6} L{w},6 V{h-6} L{w-6},{h} H6 L0,{h-6} V26 Z', (28, 8, 8, 28)))
    # End-of-game dialog: a plaque with its corners scooped inward.
    w, h = 60, 60
    out.append(prop('plaque', w, h, f'M16,0 H{w-16} A16,16 0 0 0 {w},16 V{h-16} A16,16 0 0 0 {w-16},{h} H16 A16,16 0 0 0 0,{h-16} V16 A16,16 0 0 0 16,0 Z', (18, 18, 18, 18)))
    # Toggle and option keys (pause menu): small slanted keys.
    w, h = 40, 30
    key = f'M6,0 H{w} L{w-6},{h} H0 Z'
    out.append(prop('key', w, h, key, (8, 8, 8, 8), fill=RAISED))
    out.append(prop('key-on', w, h, key, (8, 8, 8, 8), fill=LIT))
    return out


if __name__ == '__main__':
    lines = ["/* GENERATED by tools/hud_shapes.py: the HUD's box shapes as 9-slice border images, one style many silhouettes. Edit the script, not this file. */",
             ':root {'] + shapes() + ['}', '']
    open(OUT, 'w').write('\n'.join(lines))
    print('wrote', OUT, len(lines) - 3, 'shapes')
