"""The iOS home-screen icon.

Since 2026-12-02 it is the user's own picture ("I have an icon for mobile for iOS, the 3988 png"), kept as
tools/icon-source/app-icon.png: a rounded hazard-striped tile with a biohazard porthole, on a dark violet backdrop.
iOS wants a square, opaque, full-bleed picture and rounds the corners itself, so the tile is found (the backdrop is
the violet connected to the picture's corner), cut out square a little inside its own edge (INSET of its width, so
iOS's rounding falls on the stripes, not on the backdrop), and what is left of the backdrop in the corners is painted
the tile's own black outline. Then scaled to public/apple-touch-icon.png (180 x 180; index.html links it).

    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/app_icon.py            # from the user's picture
    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/app_icon.py --emblem   # the earlier icon, below

The earlier icon (the user, 2026-11-30: "make the neon biohazard hatch emblem the icon for the iOS game"), --emblem:
it IS the loading screen's emblem: its SVG is read out of index.html (the #boot .ld-emblem <svg>), so the two
never drift apart, and its biohazard is the game's one symbol (tools/biohazard.py). It is set on the loading
screen's dark violet backdrop, full-bleed and opaque (iOS fills transparency with black and rounds the corners
itself), and drawn still: the hazard ring unturned, the glow at full, no falling drop. Headless Chromium draws it
(the SVG uses masks, a pattern and a blur filter, which only a browser renders faithfully) at 1024 x 1024, and
Pillow scales it to public/apple-touch-icon.png (180 x 180, what iOS asks for; index.html links it).

Needs Pillow (and numpy); --emblem also a Chromium headless shell: $CHROME, or the newest one in Playwright's cache.
"""
import glob
import os
import re
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZE = 1024
OUT = {'apple-touch-icon.png': 180}
PICTURE = os.path.join(ROOT, 'tools', 'icon-source', 'app-icon.png')
# The native app's icon (the Capacitor project in ios/, when there is one): one 1024 x 1024 opaque picture.
APPICON = os.path.join(ROOT, 'ios', 'App', 'App', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-512@2x.png')
INSET = 0.022  # of the tile's width, cut off each side: iOS's corners then leave only a hairline of backdrop to paint


def from_picture(path=PICTURE):
    """The user's tile, cut out square and full-bleed (see the top of this file), at SIZE x SIZE."""
    src = Image.open(path).convert('RGB')
    a = np.asarray(src).astype(int)
    # The backdrop: violet (blue well over green, and dark), as far as it reaches from the picture's corner. The tile's
    # black stripes and outline are a neutral black, so the fill stops at them.
    violet = (a[..., 2] - a[..., 1] >= 12) & (a.max(2) < 80)
    fill = Image.new('L', src.size, 0)
    fill.putdata((violet.reshape(-1) * 255).astype(np.uint8).tolist())
    ImageDraw.floodfill(fill, (0, 0), 128)
    back = np.array(fill) == 128
    tile = ~back
    cols = np.where(tile.sum(0) > 15)[0]
    rows = np.where(tile.sum(1) > 15)[0]
    x0, x1, y0, y1 = cols.min(), cols.max(), rows.min(), rows.max()
    full = max(x1 - x0, y1 - y0) + 1
    side = full - 2 * round(INSET * full)
    left = round((x0 + x1 + 1) / 2 - side / 2)
    top = round((y0 + y1 + 1) / 2 - side / 2)
    # The outline's black: the dark pixels of the tile within a few pixels of the backdrop.
    near = np.array(Image.fromarray((back * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7))) > 0
    rim = a[near & tile]
    ink = np.median(rim[rim.sum(1) < 120], axis=0).round()
    out = a.copy()
    out[back] = ink
    cut = Image.fromarray(out.astype(np.uint8)).crop((left, top, left + side, top + side))
    return cut.resize((SIZE, SIZE), Image.LANCZOS)


def emblem_svg():
    html = open(os.path.join(ROOT, 'index.html')).read()
    m = re.search(r'<div class="ld-emblem">\s*(<svg\b.*?</svg>)', html, re.S)
    if not m:
        raise SystemExit('index.html: the loading emblem (<div class="ld-emblem"><svg ...>) was not found')
    svg = m.group(1)
    svg = re.sub(r'<g class="ld-drop".*?</g>', '', svg, flags=re.S)  # the falling drop is an animation, not part of the badge
    return re.sub(r' class="ld-(spin|pulse)"', '', svg)  # still: ring unturned, glow at full


def page(svg):
    # The emblem's viewBox is 400 x 424 (the ooze hangs below the ring). It fills 84% of the icon's width, its ring's
    # centre (200, 200) at 47% of the height so the drips fit below, and the ring stays inside iOS's rounded mask.
    w = round(SIZE * 0.84)
    h = round(w * 424 / 400)
    left = (SIZE - w) // 2
    top = round(SIZE * 0.47 - w / 2)
    return f"""<!doctype html><html><head><style>
html, body {{ margin: 0; width: {SIZE}px; height: {SIZE}px; overflow: hidden;
  background: radial-gradient(120% 120% at 50% 40%, #3a2466 0%, #1f1840 48%, #0c1022 100%); }}
svg {{ position: absolute; left: {left}px; top: {top}px; width: {w}px; height: {h}px; overflow: visible;
  filter: drop-shadow(0 22px 30px rgba(0, 0, 0, 0.55)); }}
</style></head><body>{svg}</body></html>"""


def chrome():
    exe = os.environ.get('CHROME') or (sorted(glob.glob(os.path.expanduser(
        '~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell'))) or [None])[-1]
    if not exe:
        raise SystemExit('no headless Chromium: set $CHROME')
    return exe


def render_emblem():
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, 'icon.html')
        shot = os.path.join(tmp, 'icon.png')
        open(src, 'w').write(page(emblem_svg()))
        subprocess.run([chrome(), '--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1',
                        f'--window-size={SIZE},{SIZE}', f'--screenshot={shot}', 'file://' + src],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
        big = Image.open(shot).convert('RGB')
    if big.size != (SIZE, SIZE):
        big = big.crop((0, 0, SIZE, SIZE))
    return big


def save(big, dst):
    for name, px in OUT.items():
        big.resize((px, px), Image.LANCZOS).save(os.path.join(dst, name), optimize=True)
        print(name, px)
    return big


if __name__ == '__main__':
    # With a folder argument (a preview), the icons go there along with the 1024 px picture they are scaled from.
    args = [a for a in sys.argv[1:] if a != '--emblem']
    out = args[0] if args else os.path.join(ROOT, 'public')
    big = save(render_emblem() if '--emblem' in sys.argv[1:] else from_picture(), out)
    if args:
        big.save(os.path.join(out, 'icon-1024.png'))
    elif os.path.isdir(os.path.dirname(APPICON)):
        big.save(APPICON, optimize=True)  # the app in the simulator or on a phone: the same icon as the home-screen one
        print(os.path.relpath(APPICON, ROOT), SIZE)
