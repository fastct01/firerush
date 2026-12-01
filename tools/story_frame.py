"""
The story banner's frame ("Find your feet"), in the dialogs' look (the user, 2026-11-30: "match the dialogs").

The same parts as the dialog frame (--pn-lite in src/ui/skin/inc/panels.css): a faceted steel band with mitred
corners, a bracket plate by each corner of the top and bottom bands, one lime light high on the left band and a
hazard plate beside the bottom-right bracket. Drawn here for the banner's size (a 8px band, not 12px), with the kit's
own code (tools/hud_inc.py), as a 9-slice whose corner tiles hold every decoration, so nothing stretches. Writes the
block between the story-frame markers at the end of src/ui/skin/inc/messages.css:

    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/story_frame.py
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hud_inc as K  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSS = os.path.join(ROOT, 'src', 'ui', 'skin', 'inc', 'messages.css')

PAD = 3            # room round the frame for the brackets' overhang and the light's halo (border-image-outset)
WF, HF = 170, 44   # the frame itself
T, OC, IC = 8, 6, 5  # band, outer chamfer, inner chamfer (bigger: the corners read as brackets, as on the dialogs)
# Slices (from the canvas edge): every decoration lies wholly inside a corner tile.
TOP, RIGHT, BOTTOM, LEFT = PAD + 24, PAD + 74, PAD + 16, PAD + 32

RED = {K.GREEN: '#ff3b2e', K.GREEN_HI: '#ffe4dc', '#c4fb5c': '#ff8a6a', K.GREEN_DEEP: '#8c1010', '#10240a': '#2a0a0a'}


def nest(s, piece, x, y, w, h, tag, recolour=None):
    """Draw another kit picture into s at (x, y), w x h, its ids made unique."""
    src = str(piece)
    if recolour:
        for a, b in recolour.items():
            src = src.replace(a, b)
    defs = src[src.index('<defs>') + 6:src.index('</defs>')]
    body = src[src.index('</defs>') + 7:src.rindex('</svg>')]
    ren = lambda t: re.sub(r"id='([a-z]+\d+)'", lambda m: f"id='{tag}{m.group(1)}'", re.sub(r'url\(#([a-z]+\d+)\)', lambda m: f'url(#{tag}{m.group(1)})', t))
    s.defs.append(ren(defs))
    vw, vh = piece.w, piece.h
    s.add(f"<svg x='{K.f(x)}' y='{K.f(y)}' width='{K.f(w)}' height='{K.f(h)}' viewBox='0 0 {K.f(vw)} {K.f(vh)}' preserveAspectRatio='none' overflow='visible'>{ren(body)}</svg>")


def bracket(s, x, y, w, h):
    """A bolted bracket plate over the band, as on the dialogs: ink edge, a thin faceted rim, a brushed face."""
    c = 2.2
    outer = [(x + c, y), (x + w - c, y), (x + w, y + c), (x + w, y + h - c), (x + w - c, y + h), (x + c, y + h), (x, y + h - c), (x, y + c)]
    inner = K.inset(outer, 1.1 + 1.5)
    K.rim(s, outer, inner, face=('#a4a8b1', '#5b5e69'), ink=1.1, lip=.6)


def build(red=False):
    s = K.Svg(WF + 2 * PAD, HF + 2 * PAD)
    s.add(f"<g transform='translate({PAD} {PAD})'>")
    outer = [(OC, 0), (WF - OC, 0), (WF, OC), (WF, HF - OC), (WF - OC, HF), (OC, HF), (0, HF - OC), (0, OC)]
    inner = [(T + IC, T), (WF - T - IC, T), (WF - T, T + IC), (WF - T, HF - T - IC), (WF - T - IC, HF - T), (T + IC, HF - T), (T, HF - T - IC), (T, T + IC)]
    K.rim(s, outer, inner, lip=1.0)
    # (No mitre seams where the side bands meet the corner pieces: two hairlines, an ink one and a half-pixel white one,
    # on each side band. They rasterised as grey fuzz on the bands in some browsers; the user, 2026-11-30: "smoothen out
    # the lines of this block". The facets of the corners already show where the corner starts.)
    bw, bh = 18, 9.6
    for bx in (13, WF - 13 - bw):
        bracket(s, bx, -.4, bw, bh)
        bracket(s, bx, HF - bh + .4, bw, bh)
    hz = K.hazard_plate(54, 12, t=2.6)  # drawn at the dialogs' size, shrunk: the stripes keep their pitch
    nest(s, hz, WF - 13 - bw - 4 - 36, HF - 6, 36, 8, 'h')
    nest(s, K.light(), -.45, 8, 8.9, 16.2, 'l', RED if red else None)
    s.add('</g>')
    return s


def main():
    g, r = K.uri(build()), K.uri(build(red=True))
    sl = f'{TOP} {RIGHT} {BOTTOM} {LEFT}'
    block = (
        '/* @story-frame:start (written by tools/story_frame.py) */\n'
        f'html #hud {{\n  --msg-dlg-frame: {g};\n  --msg-dlg-frame-red: {r};\n'
        f'  --msg-dlg-slice: {sl} / {TOP}px {RIGHT}px {BOTTOM}px {LEFT}px / {PAD}px stretch;\n'
        f'  --msg-dlg-slice-touch: {sl} / {TOP * .75:g}px {RIGHT * .75:g}px {BOTTOM * .75:g}px {LEFT * .75:g}px / {PAD * .75:g}px stretch;\n}}\n'
        '/* @story-frame:end */'
    )
    css = open(CSS).read()
    pat = re.compile(r'/\* @story-frame:start.*?/\* @story-frame:end \*/', re.S)
    if not pat.search(css):
        sys.exit('messages.css has no story-frame markers')
    open(CSS, 'w').write(pat.sub(lambda m: block, css))
    open(os.environ.get('STORY_FRAME_SVG', os.devnull), 'w').write(str(build()))
    print('wrote', CSS)


if __name__ == '__main__':
    main()
