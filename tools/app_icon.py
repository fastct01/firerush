"""The iOS home-screen icon (the user, 2026-11-30: "make the neon biohazard hatch emblem the icon for the iOS game").

The icon IS the loading screen's emblem: its SVG is read out of index.html (the #boot .ld-emblem <svg>), so the two
never drift apart, and its biohazard is the game's one symbol (tools/biohazard.py). It is set on the loading
screen's dark violet backdrop, full-bleed and opaque (iOS fills transparency with black and rounds the corners
itself), and drawn still: the hazard ring unturned, the glow at full, no falling drop. Headless Chromium draws it
(the SVG uses masks, a pattern and a blur filter, which only a browser renders faithfully) at 1024 x 1024, and
Pillow scales it to public/apple-touch-icon.png (180 x 180, what iOS asks for; index.html links it).

    PYTHONDONTWRITEBYTECODE=1 /opt/homebrew/bin/python3 tools/app_icon.py

Needs Pillow and a Chromium headless shell: $CHROME, or the newest one in Playwright's cache.
"""
import glob
import os
import re
import subprocess
import sys
import tempfile

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZE = 1024
OUT = {'apple-touch-icon.png': 180}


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


def render(dst):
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
    for name, px in OUT.items():
        big.resize((px, px), Image.LANCZOS).save(os.path.join(dst, name), optimize=True)
        print(name, px)
    return big


if __name__ == '__main__':
    # With a folder argument (a preview), the icons go there along with the 1024 px picture they are scaled from.
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'public')
    big = render(out)
    if len(sys.argv) > 1:
        big.save(os.path.join(out, 'icon-1024.png'))
