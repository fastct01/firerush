#!/usr/bin/env python3
"""
The valley's prey, infected: the deer and the hare you hunt for food, and the moose that walks
with the deer, modelled in the mutant pack's own kit (see the pack's source/mutants.py) so they
look like the rest of what the spill has got into:

  glow     eyes with no pupil, lit toxic green, under a slanted brow
  sores    blisters that glow the same green
  spurs    bone growing out through the hide
  growth   one raw lump, always off-centre
  extra    one thing too many: an overgrown antler, a split ear
  fangs    the mouth hanging open and showing them

They are rendered with the pack's renderer (source/anim.py: idle and walk sheets in eight facings,
no attack: prey never bites) and added to the pack (1x/animals and assets.json), so a full
tools/pack_mutants.py run packs them like any other creature. This script also appends them to
the game's atlas on pages of their own, after the mutant pages, without repacking those:

    /opt/homebrew/bin/python3 tools/infect_prey.py preview [<the pack>]   # a lineup PNG, nothing written to the pack or the game
    /opt/homebrew/bin/python3 tools/infect_prey.py install [<the pack>]   # render, add to the pack, append to public/assets

The pack is ~/Downloads/firerush-mutant-pack unless given. Needs numpy and Pillow (on this
machine, /opt/homebrew/bin/python3). About 10 s a creature.
"""
import json
import os
import shutil
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEFAULT_PACK = os.path.expanduser('~/Downloads/firerush-mutant-pack')
KEYS = ('mutant_deer', 'mutant_hare', 'mutant_moose')


def load(pack):
    """Import the pack's modelling kit and renderer from its source folder."""
    sys.path.insert(0, os.path.join(pack, 'source'))
    import anim
    import mutants
    from render3d import Model, rot
    return anim, mutants, Model, rot


def models(mutants, Model, rot):
    from mutants import BONE, NOSE, WHITE, FLESH, MAW, leg, sore, spur, eye

    def antler(m, sd, big):
        """A deer's antler: a beam back and up with tines forward. The big one has kept growing, wrong."""
        k = 1.3 if big else 1.0
        b = np.array((0.34, sd * 0.035, 0.955))
        P = [b + np.array(v) * k for v in ((0, 0, 0), (-0.02, sd * 0.06, 0.09), (-0.07, sd * 0.11, 0.19), (-0.07, sd * 0.13, 0.29), (-0.02, sd * 0.12, 0.37))]
        m.tube(P, [0.019, 0.017, 0.015, 0.012, 0.004], BONE, n=7)
        for i, tip in ((1, (0.09, sd * 0.01, 0.06)), (2, (0.07, sd * 0.0, 0.11)), (3, (0.06, sd * -0.01, 0.09))):
            m.cone(P[i], P[i] + np.array(tip) * k, 0.012, BONE, n=6)
        if big:
            m.cone(P[2], P[2] + np.array((-0.1, sd * 0.1, 0.03)), 0.013, BONE, n=6)      # tines growing the wrong way
            m.cone(P[3], P[3] + np.array((-0.11, sd * 0.03, 0.07)), 0.012, BONE, n=6)
            m.cone(P[1], P[1] + np.array((-0.02, sd * 0.1, -0.05)), 0.011, BONE, n=6)
            sore(m, P[0] + np.array((0.0, sd * 0.012, 0.01)), 0.026)                     # where it breaks out of the skull

    def deer():
        m = Model(); c, d, lt, tail = '#9a6b48', '#6d4a33', '#dcc7a8', '#f3eee4'
        for x in (-0.22, 0.2):
            for y in (-0.075, 0.075):
                leg(m, x, y, 0.45, 0.033, d, '#3a2a20', pr=1.15)
        m.ellipsoid((-0.01, 0, 0.56), (0.31, 0.13, 0.14), c)
        m.ellipsoid((0.15, 0, 0.6), (0.17, 0.125, 0.155), c)                              # chest
        m.ellipsoid((0.02, 0, 0.49), (0.24, 0.1, 0.07), lt)                               # pale belly
        m.ellipsoid((-0.3, 0, 0.63), (0.05, 0.035, 0.065), tail, R=rot(pitch=-35))        # the white tail
        m.tube([(0.17, 0, 0.64), (0.27, 0, 0.78), (0.32, 0, 0.89)], [0.075, 0.062, 0.056], c, n=10)
        m.ellipsoid((0.35, 0, 0.915), (0.085, 0.07, 0.066), c)                            # head
        m.tube([(0.39, 0, 0.9), (0.52, 0, 0.855)], [0.05, 0.03], c, n=10)                 # muzzle
        m.ellipsoid((0.525, 0, 0.857), 0.022, NOSE, nu=8, nv=6)
        m.tube([(0.4, 0, 0.865), (0.5, 0, 0.815)], [0.03, 0.016], MAW, n=8)              # the jaw hangs open
        for s in (-1, 1):
            m.cone((0.47, s * 0.017, 0.84), (0.48, s * 0.02, 0.785), 0.009, WHITE, n=6)  # fangs where no deer has them
            m.cone((0.32, s * 0.05, 0.95), (0.29, s * 0.16, 1.0), 0.034, c, n=8, flat=0.55)   # ears out sideways
            eye(m, (0.405, s * 0.054, 0.935), s, 0.02, 0.7)
            antler(m, s, big=s > 0)                                                      # the near one has kept growing
        m.ellipsoid((-0.15, 0.09, 0.6), (0.11, 0.06, 0.085), FLESH)                       # growth on the near haunch
        sore(m, (-0.13, 0.13, 0.64), 0.03); sore(m, (-0.2, 0.1, 0.55), 0.02)
        sore(m, (0.06, 0.04, 0.69), 0.028); sore(m, (0.24, 0.05, 0.75), 0.022)            # back, and the neck
        for i, x in enumerate((-0.14, -0.03, 0.08)):
            spur(m, (x, 0, 0.67), (x - 0.06, 0, 0.8 - 0.015 * i), 0.026)                 # bone up through the spine
        m.shadow = (0.04, 0, 0.42, 0.18)
        return m

    def limb(m, x, y, top, joint, r, upper, lower, hoof, thick, back=0.0):
        """
        A long leg for a big animal (2026-11-29: the moose's legs were bare poles hanging under the body,
        their tops well below its belly): it starts up inside the body, where it swings from, a thick
        upper leg in the body's colour tapering to the knee (the hock, a little behind, on a hind leg),
        then a thin, paler shin down to a broad dark hoof.
        """
        m.begin(('leg', m.add_leg(x, y, top)))
        k = (x - back, y, joint)
        m.tube([(x, y, top), (x - back * 0.4, y, (top + joint) / 2), k], [r * thick, r * thick * 0.72, r * 1.2], upper, n=12)
        m.ellipsoid(k, (r * 1.25, r * 1.15, r * 1.45), upper, nu=10, nv=6)                # the joint
        m.tube([k, (x, y, 0.16), (x + r * 0.1, y, 0.07)], [r * 1.0, r * 0.82, r * 0.92], lower, n=10)
        m.ellipsoid((x + r * 0.3, y, 0.055), (r * 1.3, r * 1.15, 0.055), hoof, nu=12, nv=6)
        m.end()

    def moose():
        m = Model(); c, d, lt, legc = '#5e4536', '#46342a', '#7d6656', '#8a7766'
        for x, joint, thick, back in ((-0.34, 0.46, 2.7, 0.04), (0.3, 0.4, 2.3, 0.0)):   # hind legs, then the front
            for y in (-0.12, 0.12):
                limb(m, x, y, 0.82, joint, 0.04, c, legc, '#2c211c', thick, back)
        m.ellipsoid((-0.07, 0, 0.83), (0.46, 0.2, 0.21), c)
        m.ellipsoid((0.2, 0, 0.93), (0.27, 0.21, 0.26), d)                                # the shoulder hump
        m.tube([(0.34, 0, 0.98), (0.5, 0, 1.04)], [0.14, 0.11], d, n=12)
        m.ellipsoid((0.56, 0, 1.03), (0.12, 0.095, 0.1), c)                               # head
        m.tube([(0.6, 0, 1.01), (0.78, 0, 0.9)], [0.088, 0.075], lt, n=12)               # the long face
        m.ellipsoid((0.8, 0, 0.895), (0.085, 0.085, 0.075), lt)                           # and its heavy nose
        for s in (-1, 1):
            m.ellipsoid((0.865, s * 0.035, 0.9), (0.015, 0.018, 0.022), NOSE, nu=8, nv=6)
        m.tube([(0.62, 0, 0.93), (0.78, 0, 0.82)], [0.05, 0.03], MAW, n=8)               # the jaw hangs open
        for s in (-1, 1):
            m.cone((0.74, s * 0.035, 0.87), (0.75, s * 0.04, 0.79), 0.013, WHITE, n=6)
            m.cone((0.52, s * 0.08, 1.1), (0.47, s * 0.17, 1.17), 0.04, c, n=8, flat=0.55)
            eye(m, (0.63, s * 0.082, 1.065), s, 0.027, 0.95)
            big = s > 0
            k = 1.25 if big else 1.0
            # palmate antlers: a short beam out of the skull, then a broad palm, cupped up and out,
            # with tines along its outer rim
            m.tube([(0.53, s * 0.06, 1.1), (0.52, s * 0.17, 1.15)], [0.036, 0.032], BONE, n=8)
            R = rot(roll=s * 32)                                                         # the outer edge lifts
            pc = np.array((0.5, s * (0.16 + 0.12 * k), 1.19 + 0.02 * k))
            rx, ry = 0.11 * k, 0.14 * k
            m.ellipsoid(pc, (rx, ry, 0.024), BONE, R=R, nu=14, nv=6)
            n = 6 if big else 4
            for j, a in enumerate(np.linspace(0.35, np.pi - 0.35, n)):
                rim = pc + R @ np.array((rx * np.cos(a), s * ry * np.sin(a), 0.0))
                out = R @ np.array((0.45 * np.cos(a), s * 0.45 * np.sin(a), 0.9))
                m.cone(rim, rim + out * (0.075 + 0.02 * (j % 2)) * k, 0.019, BONE, n=6)
            if big:
                rim = pc + R @ np.array((-rx, 0.0, 0.0))
                m.cone(rim, rim + np.array((-0.16, s * 0.04, 0.08)), 0.02, BONE, n=6)      # a tine growing back over the hump
                sore(m, pc + R @ np.array((0.0, 0.0, 0.03)), 0.038)                      # the palm has cracked and glows
        # the bell under the throat has swollen into a glowing sac
        m.tube([(0.56, 0, 0.95), (0.56, 0.01, 0.8)], [0.04, 0.03], d, n=8)
        sore(m, (0.56, 0.015, 0.77), 0.045)
        m.ellipsoid((-0.18, 0.15, 0.86), (0.17, 0.08, 0.12), FLESH)                       # growth on the near flank
        sore(m, (-0.14, 0.21, 0.9), 0.04); sore(m, (-0.26, 0.19, 0.8), 0.028)
        sore(m, (0.16, 0.06, 1.18), 0.05); sore(m, (0.0, -0.04, 1.03), 0.036)
        for i, x in enumerate((0.26, 0.13, 0.0, -0.13)):
            spur(m, (x, 0, 1.12 - 0.03 * i), (x - 0.07, 0, 1.3 - 0.04 * i), 0.042)       # the hump has gone to bone
        m.ellipsoid((-0.53, 0, 0.9), (0.04, 0.035, 0.05), c)                               # stub of a tail
        m.shadow = (0.04, 0, 0.72, 0.3)
        return m

    def hare():
        m = Model(); c, d, pink = '#eef2f8', '#8d9bbd', '#d0949a'
        for x, y, top, r in ((-0.1, -0.06, 0.12, 0.034), (-0.1, 0.06, 0.12, 0.034), (0.07, -0.035, 0.1, 0.024), (0.07, 0.035, 0.1, 0.024)):
            leg(m, x, y, top, r, c, c, pr=1.4)
        m.ellipsoid((-0.03, 0, 0.17), (0.14, 0.09, 0.095), c)
        m.ellipsoid((-0.1, 0, 0.16), (0.09, 0.1, 0.09), c)                                # the haunch
        m.ellipsoid((-0.19, 0, 0.2), 0.038, '#ffffff')                                    # tail
        m.ellipsoid((0.1, 0, 0.25), (0.075, 0.065, 0.066), c)                             # head
        m.tube([(0.14, 0, 0.24), (0.19, 0, 0.222)], [0.04, 0.025], c, n=10)
        m.ellipsoid((0.195, 0, 0.224), 0.012, pink, nu=8, nv=6)
        m.tube([(0.15, 0, 0.215), (0.185, 0, 0.2)], [0.02, 0.01], MAW, n=6)
        for s in (-1, 1):
            m.cone((0.18, s * 0.008, 0.205), (0.185, s * 0.01, 0.165), 0.008, WHITE, n=6)   # the front teeth, grown long
            eye(m, (0.15, s * 0.045, 0.27), s, 0.017, 0.55)
        # ears: the far one long and dark-tipped; the near one has split into two
        Re = rot(pitch=-14, roll=12); ec = np.array((0.05, -0.035, 0.38))
        m.ellipsoid(ec, (0.024, 0.03, 0.115), c, R=Re)
        m.ellipsoid(ec + Re @ np.array((0, 0, 0.085)), (0.019, 0.024, 0.032), d, R=Re)
        for yaw, roll in ((-8, -10), (10, -26)):
            m.ellipsoid((0.05, 0.04, 0.37), (0.022, 0.026, 0.105), c, R=rot(yaw=yaw, pitch=-12, roll=roll))
        sore(m, (0.06, 0.05, 0.31), 0.018)                                                # where it split
        m.ellipsoid((-0.07, 0.075, 0.17), (0.05, 0.03, 0.045), FLESH)
        sore(m, (-0.06, 0.1, 0.19), 0.018); sore(m, (-0.02, -0.02, 0.265), 0.02)
        spur(m, (-0.08, 0, 0.25), (-0.12, 0, 0.32), 0.015); spur(m, (-0.01, 0, 0.26), (-0.04, 0, 0.32), 0.013)
        m.shadow = (-0.02, 0, 0.2, 0.12)
        return m

    return {'mutant_deer': deer, 'mutant_hare': hare, 'mutant_moose': moose}


def rigs(anim, built):
    Q = anim.QUAD
    return {
        'mutant_deer': dict(Q, model=built['mutant_deer'], neck=(0.2, 0.62), tail=(-0.28, 0.6), swing=24, lift=0.06, bob=0.014, sway=10, neckw=0.1, tailw=0.06, zref=0.45),
        'mutant_moose': dict(Q, model=built['mutant_moose'], neck=(0.36, 0.95), tail=(-0.5, 0.88), gait='amble', swing=18, lift=0.07, bob=0.016, sway=6, neckw=0.14, tailw=0.05, zref=0.62),
        'mutant_hare': dict(Q, model=built['mutant_hare'], neck=(0.05, 0.22), tail=(-0.17, 0.2), swing=30, lift=0.04, bob=0.012, sway=8, neckw=0.06, tailw=0.04, zref=0.12),
    }


def setup(pack):
    anim, mutants, Model, rot = load(pack)
    anim.RIG.update(rigs(anim, models(mutants, Model, rot)))
    return anim


def body_size(im):
    """Width and height of the solid part of a frame (the baked shadow is faint and left out)."""
    a = np.asarray(im)[..., 3] > 140
    ys, xs = np.nonzero(a)
    return (int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)) if len(xs) else (0, 0)


def preview(pack, out):
    """Stills of each creature (and the old deer and hare beside them) on the HUD's navy."""
    anim = setup(pack)
    base = os.path.expanduser('~/Downloads/firerush_asset_pack/1x/animals')
    cells = []
    for old, key in (('deer/animal_deer.png', 'mutant_deer'), ('hare/animal_hare.png', 'mutant_hare'), (None, 'mutant_moose')):
        if old and os.path.exists(os.path.join(base, old)):
            cells.append(Image.open(os.path.join(base, old)).convert('RGBA'))
        R = anim.Rigged(key); U = 64.0; view = R.measure(U)
        for an, f, row in (('idle', 0, 7), ('walk', 2, 7), ('idle', 0, 2), ('walk', 5, 4)):
            P, hide = R.pose(an, f / anim.ANIMS[an])
            cells.append(anim.raster(R, R.facing(P, row), hide, row, U, view))
        print(key, 'body (no shadow) w x h:', body_size(cells[-4]))
    if os.path.exists(os.path.join(base, 'deer/animal_deer.png')):
        print('old deer', body_size(Image.open(os.path.join(base, 'deer/animal_deer.png')).convert('RGBA')),
              'old hare', body_size(Image.open(os.path.join(base, 'hare/animal_hare.png')).convert('RGBA')))
    h = max(c.height for c in cells); w = sum(c.width + 12 for c in cells)
    sheet = Image.new('RGBA', (w, h), (40, 52, 70, 255)); x = 0
    for c in cells:
        sheet.alpha_composite(c, (x, h - c.height)); x += c.width + 12
    sheet = sheet.resize((sheet.width * 2, sheet.height * 2), Image.LANCZOS)
    sheet.save(out)
    print(out, sheet.size)


def install(pack, assets):
    anim = setup(pack)
    path = os.path.join(pack, 'assets.json')
    data = json.load(open(path))
    backup = path + '.before-prey'
    if not os.path.exists(backup):
        shutil.copy(path, backup)
    with tempfile.TemporaryDirectory() as tmp:
        for key in KEYS:
            entries = anim.build(key, tmp, only=('idle', 'walk'))
            for k, e in entries.items():
                shutil.copy(os.path.join(tmp, '1x', e['file']), os.path.join(pack, '1x', e['file']))
                data['assets'][k] = e
            w = entries[key + '_walk']
            print(f'{key}: cell {w["frameWidth"]}x{w["frameHeight"]}, origin {w["origin"]}', flush=True)
    json.dump(data, open(path, 'w'), indent=1)
    append(pack, assets)


def append(pack, assets):
    """
    Put the creatures on new atlas pages after the mutant pages, outlined and trimmed exactly as
    tools/pack_mutants.py does, and record them under addons.mutants so that a full
    pack_mutants.py run removes these pages and packs the creatures with the rest.
    """
    sys.path.insert(0, HERE)
    import pack_mutants as pm
    manifest = json.load(open(os.path.join(pack, 'assets.json')))['assets']
    apath = os.path.join(assets, 'atlas.json')
    atlas = json.load(open(apath))
    mut = atlas.get('addons', {}).get('mutants')
    if not mut:
        sys.exit('The mutant pack is not in the atlas yet: run tools/pack_mutants.py, which packs these too.')
    mine = lambda k: any(k == c or k.startswith(c + '_') for c in KEYS)
    prey = mut.get('prey')
    if prey:   # an earlier append: take it out
        first = prey['firstPage']
        atlas['frames'] = {k: v for k, v in atlas['frames'].items() if v[0] < first}
        for i in range(first, atlas['pages']):
            f = os.path.join(assets, f'atlas{i}.png')
            if os.path.exists(f):
                os.remove(f)
        mut['pages'] -= atlas['pages'] - first
        atlas['pages'] = first
    elif any(mine(k.split(':')[0]) for k in atlas['frames']):
        print('These creatures are already on the mutant pages (packed by pack_mutants.py); nothing to append.')
        return
    first = atlas['pages']
    sprites, sheets = [], {}
    for key, e in manifest.items():
        if not mine(key):
            continue
        im = Image.open(os.path.join(pack, '1x', e['file'])).convert('RGBA')
        ox, oy = e['origin']

        def add(name, fr):
            fr, pad = pm.ink(fr, pm.INK_R)
            fr, off = pm.trim(fr)
            sprites.append((name, fr, (round(ox + pad - off[0], 2), round(oy + pad - off[1], 2))))

        if e.get('sheet'):
            fw, fh, cols, rows = e['frameWidth'], e['frameHeight'], e['cols'], e['rows']
            sheets[key] = {'cols': cols, 'rows': rows, 'fps': e.get('fps', 10), 'loop': e.get('loop', True), 'dirs': bool(e.get('rows_are_directions'))}
            for r in range(rows):
                for c in range(cols):
                    add(f'{key}:{r * cols + c}', im.crop((c * fw, r * fh, c * fw + fw, r * fh + fh)))
        else:
            add(key, im)
    sprites.sort(key=lambda s: (-s[1].height, -s[1].width))
    pages = []
    for name, im, (ox, oy) in sprites:
        w, h = im.width + pm.GAP, im.height + pm.GAP
        spot = None
        for pi, (packer, _) in enumerate(pages):
            p = packer.insert(w, h)
            if p:
                spot = (pi, p)
                break
        if not spot:
            packer = pm.Skyline(pm.PAGE)
            pages.append((packer, Image.new('RGBA', (pm.PAGE, pm.PAGE), (0, 0, 0, 0))))
            spot = (len(pages) - 1, packer.insert(w, h))
        pi, (x, y) = spot
        pages[pi][1].paste(im, (x + 1, y + 1))
        atlas['frames'][name] = [first + pi, x + 1, y + 1, im.width, im.height, ox, oy]
    for i, (_, img) in enumerate(pages):
        img.save(os.path.join(assets, f'atlas{first + i}.png'), optimize=True)
    atlas['sheets'].update(sheets)
    atlas['pages'] = first + len(pages)
    mut['pages'] += len(pages)
    mut['sheets'] = sorted(set(mut['sheets']) | set(sheets))
    mut['prey'] = {'firstPage': first, 'pages': len(pages), 'creatures': list(KEYS)}
    json.dump(atlas, open(apath, 'w'), separators=(',', ':'))
    print(f'{len(sprites)} frames on {len(pages)} new pages (atlas{first}.png to atlas{first + len(pages) - 1}.png); the atlas now has {atlas["pages"]} pages')


def main():
    args = sys.argv[1:]
    if not args or args[0] not in ('preview', 'install'):
        sys.exit(__doc__)
    pack = args[1] if len(args) > 1 else DEFAULT_PACK
    if args[0] == 'preview':
        preview(pack, os.path.join(tempfile.gettempdir(), 'firerush-prey-preview.png') if len(args) < 3 else args[2])
    else:
        install(pack, os.path.join(ROOT, 'public', 'assets'))


if __name__ == '__main__':
    main()
