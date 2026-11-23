"""
Render labelled contact sheets of every asset the game loads (what tools/pack_assets.py wrote
to public/assets), so you can see them all at a glance:

    python3 tools/preview_assets.py            # writes asset-previews/*.png

Sheets: buildings, nature & props, items & zones, ground tiles, fire & smoke, characters,
animals, the eight facing directions, UI kit, textures. Needs Pillow.
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, 'public', 'assets')
OUT = os.path.join(ROOT, 'asset-previews')
BG = (226, 235, 247, 255)
INK = (28, 43, 71, 255)
DIM = (82, 100, 138, 255)


def font(size, bold=True):
    for path in ['/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
                 '/Library/Fonts/Arial.ttf', 'DejaVuSans-Bold.ttf']:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


TITLE = font(30)
LABEL = font(13)
SMALL = font(11, False)


class Atlas:
    def __init__(self):
        self.j = json.load(open(os.path.join(ASSETS, 'atlas.json')))
        self.pages = [Image.open(os.path.join(ASSETS, f'atlas{i}.png')).convert('RGBA') for i in range(self.j['pages'])]

    def names(self):
        return sorted({k.split(':')[0] for k in self.j['frames']})

    def get(self, name, i=None):
        key = name if i is None else f'{name}:{i}'
        f = self.j['frames'].get(key)
        if not f:
            return None
        p, x, y, w, h = f[:5]
        return self.pages[p].crop((x, y, x + w, y + h))

    def dir_frame(self, sheet, row, col):
        s = self.j['sheets'][sheet]
        return self.get(sheet, row * s['cols'] + col)


def fit(im, w, h):
    k = min(w / im.width, h / im.height, 1.0)
    return im if k >= 1 else im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)


def grid(title, items, cell=(200, 190), cols=6, note=''):
    """items: list of (label, image). Draws a labelled grid with a title."""
    cw, ch = cell
    rows = (len(items) + cols - 1) // cols
    top = 70 if not note else 92
    sheet = Image.new('RGBA', (cols * cw + 40, top + rows * ch + 20), BG)
    d = ImageDraw.Draw(sheet)
    d.text((20, 18), title, font=TITLE, fill=INK)
    if note:
        d.text((22, 58), note, font=SMALL, fill=DIM)
    for k, (label, im) in enumerate(items):
        cx = 20 + (k % cols) * cw
        cy = top + (k // cols) * ch
        d.rounded_rectangle((cx + 4, cy + 4, cx + cw - 4, cy + ch - 4), radius=12, fill=(244, 248, 253, 255), outline=(255, 255, 255, 255), width=2)
        if im is not None:
            t = fit(im, cw - 24, ch - 46)
            sheet.alpha_composite(t, (cx + (cw - t.width) // 2, cy + 10 + (ch - 46 - t.height) // 2))
        text = label if len(label) <= 30 else label[:29] + '…'
        tw = d.textlength(text, font=LABEL)
        d.text((cx + (cw - tw) / 2, cy + ch - 30), text, font=LABEL, fill=INK)
    return sheet


def strip(title, rows, frame=(110, 110), note=''):
    """rows: list of (label, [images]). One labelled row of frames per animation."""
    fw, fh = frame
    lw = 230
    n = max(len(r[1]) for r in rows)
    top = 70 if not note else 92
    sheet = Image.new('RGBA', (lw + n * fw + 40, top + len(rows) * (fh + 8) + 20), BG)
    d = ImageDraw.Draw(sheet)
    d.text((20, 18), title, font=TITLE, fill=INK)
    if note:
        d.text((22, 58), note, font=SMALL, fill=DIM)
    for r, (label, ims) in enumerate(rows):
        y = top + r * (fh + 8)
        d.rounded_rectangle((16, y, lw + len(ims) * fw + 24, y + fh), radius=10, fill=(244, 248, 253, 255))
        d.text((28, y + fh / 2 - 8), label, font=LABEL, fill=INK)
        for c, im in enumerate(ims):
            if im is None:
                continue
            t = fit(im, fw - 8, fh - 8)
            sheet.alpha_composite(t, (lw + 20 + c * fw + (fw - t.width) // 2, y + (fh - t.height) // 2))
    return sheet


def main():
    os.makedirs(OUT, exist_ok=True)
    a = Atlas()
    names = a.names()
    sheets_meta = a.j['sheets']
    still = lambda n: a.get(n, 0) if n in sheets_meta else a.get(n)
    out = {}

    out['01_buildings'] = grid('Buildings', [(n, still(n)) for n in names if n.startswith('building_')], cell=(260, 240), cols=5)

    nat = [n for n in names if n.startswith(('tree_', 'rock_', 'log_', 'bush_', 'snow_pile', 'ice_crystal', 'prop_', 'fence_', 'gate_', 'ruin_'))]
    out['02_nature_props_fences'] = grid('Nature, props, palisades and gates', [(n, still(n)) for n in nat], cols=7)

    items = [n for n in names if n.startswith(('item_', 'zone_')) or n == 'tool_axe']
    out['03_items_zones'] = grid('Items, drop zones and rings', [(n, still(n)) for n in items], cols=7,
                                 note='*_plain = drop-zone platforms without the painted symbol (the stored goods are drawn on them). tool_axe = the big felling axe.')

    out['04_ground_tiles'] = grid('Ground tiles', [(n, a.get(n)) for n in names if n.startswith('tile_')], cell=(170, 120), cols=8)

    fx_rows = []
    for n in sorted(k for k in sheets_meta if k.startswith('fx_') or k == 'building_furnace_lit_sheet'):
        fx_rows.append((n, [a.get(n, i) for i in range(12)]))
    fx_rows.append(('fx_campfire_cold', [a.get('fx_campfire_cold')]))
    out['05_fire_smoke'] = strip('Fire and smoke (all 12 frames)', fx_rows, frame=(110, 130))

    char_rows = []
    for n in sorted(k for k in sheets_meta if k.startswith('char_')):
        s = sheets_meta[n]
        char_rows.append((n, [a.dir_frame(n, 7, c) for c in range(s['cols'])]))
    out['06_characters'] = strip('Characters (facing SE, every frame)', char_rows, frame=(96, 96),
                                 note='Every sheet has 8 rows, one per direction: S, SW, W, NW, N, NE, E, SE.')

    ani_rows = []
    for n in sorted(k for k in sheets_meta if k.startswith('animal_')):
        s = sheets_meta[n]
        ani_rows.append((n, [a.dir_frame(n, 7, c) for c in range(s['cols'])]))
    out['07_animals'] = strip('Animals (facing SE, every frame)', ani_rows, frame=(120, 100))

    dirs = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE']
    dir_rows = []
    for n in ['char_hero_walk', 'char_lumberjack_carry', 'char_hunter_thrust', 'animal_wolf_walk', 'animal_deer_walk']:
        if n in sheets_meta:
            dir_rows.append((n, [a.dir_frame(n, r, 0) for r in range(8)]))
    sheet = strip('The eight facing directions', dir_rows, frame=(110, 110), note='Columns: ' + ', '.join(dirs))
    out['08_directions'] = sheet

    ui_dir = os.path.join(ASSETS, 'ui')
    ui = sorted(os.listdir(ui_dir))
    icons = [f for f in ui if f.startswith('icon_')]
    kit = [f for f in ui if not f.startswith('icon_')]
    load = lambda f: Image.open(os.path.join(ui_dir, f)).convert('RGBA')
    out['09_ui_icons'] = grid('UI icons', [(f[:-4], load(f)) for f in icons], cell=(150, 140), cols=8,
                              note='icon_bed, icon_stamina, icon_meat_stack, icon_bell, icon_build_hammer (a small 3D model) and the four icon_dock_* were made for the game in the pack\'s icon style.')
    out['10_ui_kit'] = grid('UI kit: buttons, panels, bars, HUD pieces', [(f[:-4], load(f)) for f in kit], cell=(210, 150), cols=6)

    tex_dir = os.path.join(ASSETS, 'tex')
    out['11_textures'] = grid('Seamless textures', [(f[:-4], Image.open(os.path.join(tex_dir, f)).convert('RGBA')) for f in sorted(os.listdir(tex_dir))],
                              cell=(200, 210), cols=8)

    for name, im in out.items():
        im.convert('RGB').save(os.path.join(OUT, name + '.png'), optimize=True)
        print(f'{name}.png  {im.width}x{im.height}')


if __name__ == '__main__':
    main()
