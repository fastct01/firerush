"""
The furnace burns green (the user, 2026-11-30: "make sure the flames from the furnace are green, not yellow").

The flames themselves are recoloured as they are drawn (spriteBatch's toxic-fire mode, emissive 4..5, used by
scene.ts for the furnace). What the sprite has painted in is recoloured here, the same way: the glowing bowl at the
top of building_furnace_lit_nofire and the faint warm halo it casts on the ground. Its yellow hazard stripes are
solid paint, not light, and stay as they are.

    python3 tools/green_fire.py      patch the frame in public/assets/atlas*.png in place (atlas.json is unchanged)

pack_assets.py calls furnace_bowl() on the frame too, so a full re-pack keeps it green.
"""
import json
import os

import numpy as np
from PIL import Image

BOWL_ROWS = 70  # the bowl's rows at the top of the frame (pack 1x px; the tower's rim ends about here)


def toxic(rgb):
    """The shader's remap (spriteBatch.ts): orange -> lime, yellow -> pale lime, red -> deep green, white -> greenish."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return np.stack([0.25 * r + 0.6 * g, np.maximum(r, g), 0.8 * b + 0.1 * g], axis=-1)


def furnace_bowl(im):
    """building_furnace_lit_nofire with its fire light green: warm pixels in the bowl rows, and the semi-transparent
    warm halo anywhere (the solid yellow hazard stripes are left alone)."""
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    rgb, al = a[..., :3], a[..., 3]
    mx, mn = rgb.max(axis=2), rgb.min(axis=2)
    warm = (rgb[..., 0] > rgb[..., 1]) & (rgb[..., 1] >= rgb[..., 2]) & ((mx - mn) / (mx + 1e-6) > 0.25) & (al > 0.01)
    rows = np.arange(a.shape[0])[:, None] < BOWL_ROWS
    pick = warm & (rows | (al < 0.7))
    out = a.copy()
    out[..., :3][pick] = toxic(rgb)[pick]
    return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')


if __name__ == '__main__':
    dst = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'assets')
    frame = json.load(open(os.path.join(dst, 'atlas.json')))['frames']['building_furnace_lit_nofire']
    page, x, y, w, h = frame[:5]
    path = os.path.join(dst, f'atlas{page}.png')
    sheet = Image.open(path).convert('RGBA')
    sheet.paste(furnace_bowl(sheet.crop((x, y, x + w, y + h))), (x, y))
    sheet.save(path, optimize=True)
    print(f'building_furnace_lit_nofire recoloured in atlas{page}.png at {x},{y} ({w}x{h})')
