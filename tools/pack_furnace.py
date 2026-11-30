"""
The furnace sprites, adjusted for the game (called from pack_assets.py):

  strip_logs  the pack bakes a stack of firewood onto the furnace's platform; it is taken off
              (the platform and the tower behind it are drawn again where the logs were).
  open_door   the glowing firebox behind the grate is cut out of the lit sprites (the bars stay),
              so the game can draw the fire, the logs and the meat inside it (scene.ts pushFirebox).
  hazard_bands  black/yellow hazard stripes painted on the plinth's two angled faces (2026-11-30).

Both re-rasterise the pack's own SVG for those pixels. The furnace SVGs only need straight-line
paths, ellipses and radial gradients there, which this does with numpy at 4x supersampling.
"""
import functools
import os
import re

import numpy as np
from PIL import Image, ImageDraw

SS = 4
LOG_BARK = '#483527'  # the log stack starts with this bark colour and runs to the end of each frame
ARCH = '#3f4962'      # the dark arch round the firebox; the glowing firebox path comes right after it
STRIP = ('building_furnace_lit', 'building_furnace_lit_nofire', 'building_furnace_cold', 'building_furnace_lit_sheet')
OPEN = ('building_furnace_lit_nofire', 'building_furnace_lit_sheet')


# ---- SVG ------------------------------------------------------------------------------------------

def _hex(c):
    c = c.lstrip('#')
    return np.array([int(c[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def _attrs(s):
    return dict(re.findall(r'([\w-]+)="([^"]*)"', s))


def _gradients(svg):
    out = {}
    for m in re.finditer(r'<(radialGradient|linearGradient)\b([^>]*)>(.*?)</\1>', svg, re.S):
        a = _attrs(m.group(2))
        stops = []
        for st in re.findall(r'<stop\b([^>]*)/?>', m.group(3)):
            sa = _attrs(st)
            stops.append((float(sa['offset']), _hex(sa['stop-color']), float(sa.get('stop-opacity', 1))))
        a['kind'] = m.group(1)
        a['stops'] = stops
        out[a['id']] = a
    return out


@functools.lru_cache(maxsize=None)
def _svg(src, key):
    """
    [(origin_x, origin_y, elements, local_x, local_y)] per frame of the sprite (one, or one per sheet
    frame) and the gradients. The origin is in the whole image; local is within the frame's own cell.
    """
    text = open(os.path.join(src, 'svg', 'buildings', key + '.svg')).read()
    grads = _gradients(text)
    nested = list(re.finditer(r'<svg x="([-\d.]+)" y="([-\d.]+)"[^>]*viewBox="([-\d.]+) ([-\d.]+) [^"]*"[^>]*>', text))
    if nested:
        parts = [(float(m.group(1)), float(m.group(2)), -float(m.group(3)), -float(m.group(4)),
                  text[m.end():nested[i + 1].start() if i + 1 < len(nested) else len(text)]) for i, m in enumerate(nested)]
    else:
        vb = re.search(r'viewBox="([-\d.]+) ([-\d.]+) ', text)
        parts = [(0.0, 0.0, -float(vb.group(1)), -float(vb.group(2)), text[text.index('</defs>'):])]
    frames = []
    for fx, fy, lx, ly, body in parts:
        els = [(tag, _attrs(a)) for tag, a in re.findall(r'<(path|ellipse)\b([^>]*?)/?>', body)]
        frames.append((fx + lx, fy + ly, els, lx, ly))
    return frames, grads


def _subpaths(d):
    """Straight-line subpaths of a path: [(points, closed)]. Curves are not needed by the furnace."""
    out, cur = [], None
    for cmd, args in re.findall(r'([A-Za-z])([^A-Za-z]*)', d):
        nums = [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e-?\d+)?', args)]
        if cmd == 'M':
            cur = [(nums[0], nums[1])]
            out.append([cur, False])
            nums = nums[2:]
            cmd = 'L'
        if cmd == 'L':
            cur.extend(zip(nums[0::2], nums[1::2]))
        elif cmd in 'Zz':
            out[-1][1] = True
        else:
            raise ValueError(f'path command {cmd} not supported')
    return out


def _bbox(tag, a):
    """Geometry bounds (without the stroke) in SVG units."""
    if tag == 'ellipse':
        cx, cy, rx, ry = (float(a[k]) for k in ('cx', 'cy', 'rx', 'ry'))
        return cx - rx, cy - ry, cx + rx, cy + ry
    pts = [(float(x), float(y)) for x, y in re.findall(r'(-?\d*\.?\d+),(-?\d*\.?\d+)', a['d'])]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


# ---- raster -------------------------------------------------------------------------------------

class _Box:
    """A pixel rectangle of the sprite image, sampled SS x SS per pixel."""

    def __init__(self, x0, y0, x1, y1, ox, oy):
        self.x0, self.y0, self.x1, self.y1, self.ox, self.oy = x0, y0, x1, y1, ox, oy
        self.w, self.h = (x1 - x0) * SS, (y1 - y0) * SS
        jx = (np.arange(self.w) + 0.5) / SS + x0 - ox
        jy = (np.arange(self.h) + 0.5) / SS + y0 - oy
        self.sx, self.sy = np.meshgrid(jx, jy)

    def pt(self, x, y):
        # No half-pixel shift: this matches the pack's own PNGs best (checked against them).
        return ((x + self.ox - self.x0) * SS, (y + self.oy - self.y0) * SS)

    def hits(self, tag, a):
        sw = float(a.get('stroke-width', 0)) if a.get('stroke', 'none') != 'none' else 0
        bx0, by0, bx1, by1 = _bbox(tag, a)
        return not (bx1 + sw < self.x0 - self.ox or bx0 - sw > self.x1 - self.ox
                    or by1 + sw < self.y0 - self.oy or by0 - sw > self.y1 - self.oy)


def _coverage(box, tag, a, part):
    im = Image.new('L', (box.w, box.h), 0)
    dr = ImageDraw.Draw(im)
    if tag == 'ellipse':
        if part == 'stroke':
            return None
        cx, cy, rx, ry = (float(a[k]) for k in ('cx', 'cy', 'rx', 'ry'))
        (x0, y0), (x1, y1) = box.pt(cx - rx, cy - ry), box.pt(cx + rx, cy + ry)
        dr.ellipse((x0, y0, x1, y1), fill=255)
    else:
        subs = _subpaths(a['d'])
        if part == 'fill':
            for pts, _ in subs:
                if len(pts) > 2:
                    dr.polygon([box.pt(*p) for p in pts], fill=255)
        else:
            w = max(1, round(float(a.get('stroke-width', 1)) * SS))
            for pts, closed in subs:
                p = [box.pt(*q) for q in pts] + ([box.pt(*pts[0])] if closed else [])
                dr.line(p, fill=255, width=w, joint='curve')
                if a.get('stroke-linecap') == 'round' and not closed:
                    r = w / 2
                    for x, y in (p[0], p[-1]):
                        dr.ellipse((x - r, y - r, x + r, y + r), fill=255)
    return np.asarray(im, dtype=np.float64) / 255


def _paint(box, tag, a, paint, grads):
    """Colour (h, w, 3) and alpha (h, w) of a fill or stroke paint."""
    m = re.match(r'url\(#([^)]+)\)', paint)
    if not m:
        return _hex(paint)[None, None, :], np.ones((box.h, box.w))
    g = grads[m.group(1)]
    if g['kind'] != 'radialGradient':
        raise ValueError('linear gradient not supported here')
    bx0, by0, bx1, by1 = _bbox(tag, a)
    u = (box.sx - bx0) / (bx1 - bx0)
    v = (box.sy - by0) / (by1 - by0)
    cx, cy, r = float(g.get('cx', 0.5)), float(g.get('cy', 0.5)), float(g.get('r', 0.5))
    if float(g.get('fx', cx)) != cx or float(g.get('fy', cy)) != cy:
        raise ValueError('focal radial gradient not supported here')
    t = np.clip(np.hypot(u - cx, v - cy) / r, 0, 1)
    offs = [s[0] for s in g['stops']]
    col = np.stack([np.interp(t, offs, [s[1][i] for s in g['stops']]) for i in range(3)], axis=-1)
    alpha = np.interp(t, offs, [s[2] for s in g['stops']])
    return col, alpha


def _render(box, els, grads):
    """Premultiplied colour and alpha of the elements over the box, at SS resolution."""
    C = np.zeros((box.h, box.w, 3))
    A = np.zeros((box.h, box.w))
    for tag, a in els:
        if not box.hits(tag, a):
            continue
        lc = np.zeros_like(C)
        la = np.zeros_like(A)
        for part in ('fill', 'stroke'):
            paint = a.get(part, 'black' if part == 'fill' else 'none')
            if paint == 'none':
                continue
            cov = _coverage(box, tag, a, part)
            if cov is None:
                continue
            col, al = _paint(box, tag, a, paint, grads)
            k = cov * al
            lc = col * k[..., None] + lc * (1 - k[..., None])
            la = k + la * (1 - k)
        op = float(a.get('opacity', 1))
        C = lc * op + C * (1 - la[..., None] * op)
        A = la * op + A * (1 - la * op)
    return C, A


def _down(x):
    h, w = x.shape[0] // SS, x.shape[1] // SS
    return x.reshape(h, SS, w, SS, *x.shape[2:]).mean(axis=(1, 3))


def _box_of(els, ox, oy, size, margin):
    xs0, ys0, xs1, ys1 = zip(*(_bbox(t, a) for t, a in els))
    x0 = max(0, int(np.floor(min(xs0) + ox)) - margin)
    y0 = max(0, int(np.floor(min(ys0) + oy)) - margin)
    x1 = min(size[0], int(np.ceil(max(xs1) + ox)) + margin)
    y1 = min(size[1], int(np.ceil(max(ys1) + oy)) + margin)
    return _Box(x0, y0, x1, y1, ox, oy)


# ---- the two fixes --------------------------------------------------------------------------------

def _logs_at(els):
    return next(i for i, (_, a) in enumerate(els) if a.get('fill') == LOG_BARK)


def strip_logs(key, im, src):
    """The sprite (or whole sheet) `im` without the firewood on the platform."""
    if key not in STRIP:
        return im
    frames, grads = _svg(src, key)
    px = np.array(im.convert('RGBA'), dtype=np.float64) / 255
    for ox, oy, els, _, _ in frames:
        k = _logs_at(els)
        box = _box_of(els[k:], ox, oy, im.size, 3)
        _, logs = _render(box, els[k:], grads)
        C, A = _render(box, els[:k], grads)
        C, A = _down(C), _down(A)
        hit = _down(logs) > 0.002
        # One pixel more, so no fringe of the logs' outline is left.
        hit = np.pad(hit, 1)
        hit = hit[1:-1, 1:-1] | hit[:-2, 1:-1] | hit[2:, 1:-1] | hit[1:-1, :-2] | hit[1:-1, 2:]
        rgb = np.where(A[..., None] > 0, C / np.maximum(A[..., None], 1e-9), 0)
        sub = px[box.y0:box.y1, box.x0:box.x1]
        sub[hit, :3] = rgb[hit]
        sub[hit, 3] = A[hit]
    return Image.fromarray(np.round(px * 255).astype(np.uint8), 'RGBA')


def _door_parts(els):
    i = next(i for i, (_, a) in enumerate(els) if a.get('fill') == ARCH) + 1
    j = i + 1
    while j < len(els) and els[j][1].get('fill') == 'none':
        j += 1
    return els[i], els[i + 1:j]


def door_box(src, key):
    """The firebox opening's bounds [x0, y0, x1, y1], pack px from the sprite origin."""
    frames, _ = _svg(src, key)
    tag, a = _door_parts(frames[0][2])[0]
    return [round(v, 2) for v in _bbox(tag, a)]


def open_door(key, fr, pad, src, index=0):
    """Cut the firebox out of an (outlined, untrimmed) frame: transparent behind the grate bars."""
    if key not in OPEN:
        return fr
    frames, grads = _svg(src, key)
    _, _, els, ox, oy = frames[index]
    door, bars = _door_parts(els)
    box = _box_of([door] + bars, ox + pad, oy + pad, fr.size, 2)
    _, hole = _render(box, [door], grads)
    _, grate = _render(box, bars, grads)
    hole = _down(hole) * (1 - _down(grate))
    px = np.array(fr, dtype=np.float64)
    px[box.y0:box.y1, box.x0:box.x1, 3] *= 1 - hole
    return Image.fromarray(np.round(px).astype(np.uint8), 'RGBA')


def log_sprite(src):
    """One of the logs taken off the platform, on its own (origin at its middle): the firewood inside the firebox."""
    frames, grads = _svg(src, 'building_furnace_lit_nofire')
    els = frames[0][2]
    k = _logs_at(els)
    end = next(i for i in range(k, len(els)) if els[i][0] == 'ellipse')  # each log ends with its pith dot
    log = els[k:end + 1]
    xs0, ys0, xs1, ys1 = zip(*(_bbox(t, a) for t, a in log))
    x0, y0 = int(np.floor(min(xs0))) - 2, int(np.floor(min(ys0))) - 2
    x1, y1 = int(np.ceil(max(xs1))) + 2, int(np.ceil(max(ys1))) + 2
    box = _Box(0, 0, x1 - x0, y1 - y0, -x0, -y0)
    C, A = _render(box, log, grads)
    C, A = _down(C), _down(A)
    rgb = np.where(A[..., None] > 0, C / np.maximum(A[..., None], 1e-9), 0)
    px = np.concatenate([rgb, A[..., None]], axis=-1)
    im = Image.fromarray(np.round(px * 255).astype(np.uint8), 'RGBA')
    return im, ((min(xs0) + max(xs1)) / 2 - x0, (min(ys0) + max(ys1)) / 2 - y0)


# Hazard stripes on the plinth (the user, 2026-11-30, from a mock-up: yellow/black stripes on the furnace's base, no
# green). The plinth's bottom step is an 8 px band above a 3 px outline, in three flat faces: front-left, front and
# front-right. The two angled faces get black/yellow stripes, keeping each pixel's shading (anti-aliased edges stay
# soft); the front face and both ends of each angled face stay steel.
HAZARD_FACES = {(114, 129, 159): (1.0, 1), (84, 103, 145): (0.8, -1)}  # face colour -> (light, stripe slant)
HAZARD_YELLOW, HAZARD_BLACK = (246, 198, 38), (30, 29, 36)
HAZARD_PERIOD, HAZARD_END = 12, 6  # stripe period (px) and the steel left at each end of a face


def hazard_bands(key, fr):
    """Paint the hazard stripes on a furnace frame (any furnace sprite; others are returned as they are)."""
    if not key.startswith('building_furnace'):
        return fr
    px = np.asarray(fr.convert('RGBA')).astype(np.int32)
    h, w = px.shape[:2]
    out = px.copy()
    luma = px[..., :3] @ np.array([299, 587, 114]) // 1000
    runs = {}  # face colour -> [(x, y_top, y_bottom)]
    for x in range(w):
        col = px[:, x]
        for face in HAZARD_FACES:
            hit = (np.abs(col[:, :3] - face).max(axis=1) <= 5) & (col[:, 3] >= 250)
            ys = np.nonzero(hit)[0]
            if not len(ys):
                continue
            yb = ys[-1]
            # only the band directly on the outline (not the inner step's faces higher up)
            if not any(yb + d < h and col[yb + d, 3] > 200 and luma[yb + d, x] < 80 for d in (1, 2, 3)):
                continue
            yt = yb
            while yt - 1 >= 0 and hit[yt - 1]:
                yt -= 1
            if yb - yt >= 4:
                runs.setdefault(face, []).append((x, yt, yb))
    for face, cols in runs.items():
        light, slant = HAZARD_FACES[face]
        x0, x1 = cols[0][0] + HAZARD_END, cols[-1][0] - HAZARD_END
        ref = sum(face) / 3
        for x, yt, yb in cols:
            if not x0 <= x <= x1:
                continue
            for y in range(yt, yb + 1):
                v = yb - y
                stripe = HAZARD_YELLOW if ((x + slant * v) // (HAZARD_PERIOD // 2)) % 2 == 0 else HAZARD_BLACK
                k = light * (px[y, x, :3].sum() / 3) / ref
                out[y, x, :3] = np.clip(np.array(stripe) * k, 0, 255)
    return Image.fromarray(out.astype(np.uint8), 'RGBA')
