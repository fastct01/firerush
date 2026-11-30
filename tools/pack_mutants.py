#!/usr/bin/env python3
"""
Add the Firerush mutant pack (the animals and bosses of the campaign's attacks) to the game's
sprite atlas, after what tools/pack_assets.py wrote.

    python3 tools/pack_mutants.py [<the pack>] [--res 0.6] [--lean] [--only mutant_wolf,mutant_bear] [--list]

The pack is ~/Downloads/firerush-mutant-pack unless given. The script appends pages to the atlas
in public/assets: new atlasN.png files after the existing ones, and the new frames and sheets in
atlas.json. Nothing already in the atlas is moved or repacked. Run it again at any time: it first
removes what an earlier run added. pack_assets.py rebuilds public/assets from nothing and then
calls run() itself when the mutant pack is beside the asset pack; run tools/pack_hero.py (which
appends to the last page of the atlas) BEFORE this script, never after it.

Each frame is outlined and trimmed exactly as pack_assets.py does it (same ink colour, 3 px at the
pack's 1x size).

Texture memory is the cost: one 2048 px page is about 21 MB on the GPU with mipmaps. Two switches
trade sharpness and smoothness for pages:

  --res R    store sprites at R times the pack's 1x size (default 1, as sharp as the game's own
             villagers: on a 2x display at zoom 1 a stored pixel is a screen pixel; 0.6 kept every
             walk frame on 5 pages until 2026-11-26, when the animals were asked to be sharper).
             A creature the pack itself stores below 1x (none since 2026-11-26) stays at the pack's size.
  --lean     keep every other frame of walk and idle (4 and 2 instead of 8 and 4).

A frame stored below 1x carries an eighth number in atlas.json, the scale to draw it at, which
src/render/atlas.ts reads.

Needs Pillow (on this machine, /opt/homebrew/bin/python3).
"""
import argparse
import json
import os
import sys

from PIL import Image, ImageChops

INK_CATS = ('animals', 'props')   # what gets the ink outline; ground marks and shadows do not

PAGE = 2048
GAP = 3
INK = (22, 26, 38)
INK_R = 3  # pack px at 1x, as in tools/pack_assets.py
DEFAULT_PACK = os.path.expanduser('~/Downloads/firerush-mutant-pack')
DEFAULT_RES = 1.0


def ink(im, r):
    """Outline the solid parts of a sprite; the soft baked shadow stays unoutlined. Returns (image, pad)."""
    pad = int(r + 0.999) + 1
    w, h = im.width + 2 * pad, im.height + 2 * pad
    src = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    src.paste(im, (pad, pad))
    mask = src.getchannel('A').point(lambda a: max(0, min(255, (a - 120) * 4)))
    grown = Image.new('L', (w, h), 0)
    k = int(r + 0.999)
    for dy in range(-k, k + 1):
        for dx in range(-k, k + 1):
            if dx * dx + dy * dy <= (r + 0.4) ** 2:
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
        self.sky = [(0, 0, size)]  # (x, y, width), left to right

    def insert(self, w, h):
        best = None
        for i, (x, _, _) in enumerate(self.sky):
            if x + w > self.size:
                break
            y, rem, j = 0, w, i
            while rem > 0 and j < len(self.sky):
                y = max(y, self.sky[j][1])
                rem -= self.sky[j][2]
                j += 1
            if rem > 0 or y + h > self.size:
                continue
            if best is None or (y, x) < (best[0], best[1]):
                best = (y, x, i)
        if best is None:
            return None
        y, x, i = best
        end = x + w
        out = self.sky[:i] + [(x, y + h, w)]
        for sx, sy, sw in self.sky[i:]:
            if sx + sw <= end:
                continue
            out.append((end, sy, sx + sw - end) if sx < end else (sx, sy, sw))
        merged = [out[0]]
        for seg in out[1:]:
            px, py, pw = merged[-1]
            if seg[1] == py:
                merged[-1] = (px, py, pw + seg[2])
            else:
                merged.append(seg)
        self.sky = merged
        return x, y


def creatures_in(pack):
    manifest = json.load(open(os.path.join(pack, 'assets.json')))['assets']
    return manifest, sorted({k for k, v in manifest.items() if not v.get('sheet') and v['category'] == 'animals'})


def run(pack, assets, res=DEFAULT_RES, lean=False, only=''):
    """Append the pack's sprites to the atlas in `assets`. Returns the number of pages added."""
    manifest, creatures = creatures_in(pack)
    if not 0.25 <= res <= 1:
        sys.exit('--res must be between 0.25 and 1')
    wanted = [s for s in only.split(',') if s]
    for s in wanted:
        if s not in creatures:
            sys.exit(f'{s} is not in the pack. Try --list.')
    want = lambda key: not wanted or manifest[key]['category'] != 'animals' or any(key == c or key.startswith(c + '_') for c in wanted)

    path = os.path.join(assets, 'atlas.json')
    atlas = json.load(open(path))
    if atlas.get('page') != PAGE:
        sys.exit(f'The atlas uses {atlas.get("page")} px pages; this script packs {PAGE} px ones.')

    # Take out what an earlier run added.
    old = atlas.get('addons', {}).get('mutants')
    if old:
        first = old['firstPage']
        atlas['frames'] = {k: v for k, v in atlas['frames'].items() if v[0] < first}
        for k in old['sheets']:
            atlas['sheets'].pop(k, None)
        for i in range(first, atlas['pages']):
            f = os.path.join(assets, f'atlas{i}.png')
            if os.path.exists(f):
                os.remove(f)
        atlas['pages'] = first
    first = atlas['pages']

    sprites = []   # (name, image, (ox, oy), scale)
    sheets = {}
    area = {}

    def add(name, who, fr, ox, oy, stored, cat, drawn=1):
        """Shrink to the wanted size, outline, trim, and queue for packing."""
        r = min(stored, res) if cat in INK_CATS else stored
        if r != stored:
            k = r / stored
            fr = fr.resize((max(1, round(fr.width * k)), max(1, round(fr.height * k))), Image.LANCZOS)
            ox, oy = ox * k, oy * k
        pad = 0
        if cat in INK_CATS:
            fr, pad = ink(fr, INK_R * r / drawn)   # a boss is drawn larger, so its outline is stored thinner
        fr, off = trim(fr)
        sprites.append((name, fr, (round(ox + pad - off[0], 2), round(oy + pad - off[1], 2)), round(1 / r, 4)))
        area[who] = area.get(who, 0) + (fr.width + GAP) * (fr.height + GAP)

    for key, e in manifest.items():
        if not want(key):
            continue
        im = Image.open(os.path.join(pack, '1x', e['file'])).convert('RGBA')
        stored = e.get('res', 1)
        ox, oy = e['origin']
        cat = e['category']
        drawn = e.get('draw_scale', 1)
        if e.get('sheet'):
            who = key.rsplit('_', 1)[0]
            fw, fh, cols, rows = e['frameWidth'], e['frameHeight'], e['cols'], e['rows']
            step = 2 if lean and key.rsplit('_', 1)[1] in ('walk', 'idle') else 1
            keep = list(range(0, cols, step))
            sheets[key] = {'cols': len(keep), 'rows': rows, 'fps': e.get('fps', 10) / step, 'loop': e.get('loop', True), 'dirs': bool(e.get('rows_are_directions'))}
            for r in range(rows):
                for i, c in enumerate(keep):
                    add(f'{key}:{r * len(keep) + i}', who, im.crop((c * fw, r * fh, c * fw + fw, r * fh + fh)), ox, oy, stored, cat, drawn)
        else:
            add(key, key, im, ox, oy, stored, cat, drawn)

    sprites.sort(key=lambda s: (-s[1].height, -s[1].width))
    pages = []
    for name, im, (ox, oy), scale in sprites:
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
        entry = [first + pi, x + 1, y + 1, im.width, im.height, ox, oy]
        if scale != 1:
            entry.append(scale)
        atlas['frames'][name] = entry

    for i, (_, img) in enumerate(pages):
        img.save(os.path.join(assets, f'atlas{first + i}.png'), optimize=True)
    atlas['sheets'].update(sheets)
    atlas['pages'] = first + len(pages)
    atlas.setdefault('addons', {})['mutants'] = {'firstPage': first, 'pages': len(pages), 'sheets': sorted(sheets), 'res': res, 'lean': lean}
    json.dump(atlas, open(path, 'w'), separators=(',', ':'))

    for who in sorted(area, key=lambda k: -area[k]):
        print(f'  {who:<20} {area[who] / 1e6:5.2f} MP')
    total = sum(area.values()) / 1e6
    print(f'{len(sprites)} frames, {total:.1f} MP, on {len(pages)} new pages (atlas{first}.png to atlas{first + len(pages) - 1}.png); '
          f'the atlas now has {atlas["pages"]} pages, about {atlas["pages"] * 21} MB of texture memory with mipmaps')
    return len(pages)


def main():
    ap = argparse.ArgumentParser(description='Append the mutant pack to public/assets/atlas*.png and atlas.json')
    ap.add_argument('pack', nargs='?', default=DEFAULT_PACK, help='the folder holding assets.json and 1x/ (default: ~/Downloads/firerush-mutant-pack)')
    ap.add_argument('--assets', default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets'), help='the game\'s public/assets folder')
    ap.add_argument('--only', default='', help='comma-separated creature keys to include (default: all)')
    ap.add_argument('--res', type=float, default=DEFAULT_RES, help=f'store at this fraction of the pack\'s 1x size (default {DEFAULT_RES})')
    ap.add_argument('--lean', action='store_true', help='every other frame of walk and idle')
    ap.add_argument('--list', action='store_true', help='print the creatures in the pack and stop')
    a = ap.parse_args()
    if a.list:
        print('\n'.join(creatures_in(a.pack)[1]))
        return
    run(a.pack, a.assets, a.res, a.lean, a.only)


if __name__ == '__main__':
    main()
