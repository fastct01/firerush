"""
The hero's armour (2026-11-30, the user: "add metallic elements to the character, something like that but without
the backpack", after a picture of the hero in steel kit): gunmetal plates drawn by the art pack's own character rig,
so every frame of the hero wears them (walk, idle, carry, work, thrust, the spin, the hammer and pick swings and the
Character panel portrait).

Pieces (gunmetal steel, low-poly plates with a bevelled rim, a few bolts on the bigger plates):
  goggles   a steel frame across the hood above the eyes, two blue lenses with a light top band and a lighter
            middle stripe, and a centre bridge. A brown leather strap slopes down round the back of the hood.
            Grazing quads at the hood's outline are culled so nothing sticks out from behind.
  cheek     the fur ear flaps become steel cheek/ear plates with a bolt each
  pauldrons a darker faceted lame under a mid-steel cap with a light top bevel and a bolt, high on the shoulder;
            drawn in the arm's own part and again in a part keyed at the shoulder (so the far one never drops
            behind the torso)
  chest     two pectoral plates with a blue seam, a dark gap line under the fur collar, a bolt on each; a back plate
  bracers   a faceted cuff on each forearm, short of the glove; shorter and darker with the arm raised
  knees     a bevelled plate on the front of each knee, skipped when the knee is turned away
  belt      a steel buckle (front views), a second pouch at the back, a dark steel canister with a yellow-green
            hazard dot (only when it faces the camera). No backpack.

patch(characters) replaces characters.human_frame with the armoured one (kind 'hero' only; every other kind draws
exactly as before). The patched source is registered in linecache, so inspect.getsource(characters.human_frame)
returns the armoured code and pack_hero.tool_sprites keeps the armour when it splices its tools in. patch() runs
once per loaded rig module (pack_hero._rig calls it; a second call is a no-op).

Designed by a three-way design workflow (faithful / bold / clean, two judges, a merge) in the session scratchpad;
the preview harness and the variants live there, not in the project.
"""
import inspect
import linecache
import math

HI, LT, MID, DK, DP = '#e6e9ee', '#c4c9d1', '#9aa1ad', '#666c78', '#454a55'
LENS, LENS_MID, LENS_HI = '#2a4fb4', '#3d68d0', '#6a94ea'
STRAP = '#3c2617'
POUCH = '#7a4a26'
HAZARD = '#d2f034'
STEEL_AMB = 0.34
SRC_NAME = '<hero_armour:human_frame>'


def install(ch):
    norm, cross, sub, add, mul, dot, lerp = ch.norm, ch.cross, ch.sub, ch.add, ch.mul, ch.dot, ch.lerp
    shade, depth, VIEW, LIGHT, rod, ellipsoid = ch.shade, ch.depth, ch.VIEW, ch.LIGHT, ch.rod, ch.ellipsoid
    TINTS = ch.TINTS
    # Steel keeps a neutral grey in shadow (the pack's shadows lean blue, which turns grey steel into blue paint).
    for c in (HI, LT, MID, DK, DP, '#7d8491'):
        TINTS[c] = (0.66, 0.69, 0.76)

    def plate(sv, P, ctr, ph0, ph1, th0, th1, nph, nth, lift, col, bev=(1, 1, 1, 1), amb=STEEL_AMB, rim=True,
              colfn=None, cull=1e-6, fade=None):
        """A bevelled plate on an ellipsoid-like surface. P(ph, th, s) -> world point (s = radial scale);
        rows/cols on the edges named by bev (ph0, ph1, th0, th1) slope down to the surface (s = 1), the rest
        stands out at s = 1 + lift. Faces are culled (the surface underneath must face the camera by more than
        cull) and sorted; shading is from each face's own normal. fade=(f0, f1): the lift shrinks to nothing
        where the surface turns from the camera (facing f0 + f1 down to f0), so the plate can't stick out past
        the outline of the shape it sits on."""
        def s_at(i, j):
            e = []
            if bev[0]: e.append(i)
            if bev[1]: e.append(nph - i)
            if bev[2]: e.append(j)
            if bev[3]: e.append(nth - j)
            return 1 + lift * (1.0 if not e or min(e) >= 1 else 0.0)
        g, g0 = {}, {}
        for i in range(nph + 1):
            for j in range(nth + 1):
                ph = ph0 + (ph1 - ph0) * i / nph
                th = th0 + (th1 - th0) * j / nth
                g0[i, j] = P(ph, th, 1.0)
                sc = s_at(i, j)
                if fade:
                    f = dot(norm(sub(P(ph, th, 1.05), g0[i, j])), VIEW)
                    sc = 1 + (sc - 1) * max(0.0, min(1.0, (f - fade[0]) / fade[1]))
                g[i, j] = P(ph, th, sc)
        quads = []
        for i in range(nph):
            for j in range(nth):
                q = [g[i, j], g[i, j + 1], g[i + 1, j + 1], g[i + 1, j]]
                n = cross(sub(q[2], q[0]), sub(q[3], q[1]))
                if sum(abs(c) for c in n) < 1e-12:
                    n = sub(lerp(q[0], q[2], .5), ctr)
                m = lerp(q[0], q[2], .5)
                if dot(n, sub(m, ctr)) < 0: n = mul(n, -1)
                n = norm(n)
                b = [g0[i, j], g0[i, j + 1], g0[i + 1, j + 1], g0[i + 1, j]]
                n0 = cross(sub(b[2], b[0]), sub(b[3], b[1]))
                if sum(abs(c) for c in n0) < 1e-12:
                    n0 = sub(lerp(b[0], b[2], .5), ctr)
                if dot(n0, sub(lerp(b[0], b[2], .5), ctr)) < 0: n0 = mul(n0, -1)
                if dot(norm(n0), VIEW) <= cull or dot(n, VIEW) <= 1e-6: continue
                edge = (bev[0] and i == 0) or (bev[1] and i == nph - 1) or (bev[2] and j == 0) or (bev[3] and j == nth - 1)
                quads.append((depth(m), q, n, edge, i, j))
        quads.sort(key=lambda t: t[0])
        for _, q, n, edge, i, j in quads:
            c = colfn(i, j, edge) if colfn else col
            if rim and edge and c in (LT, MID):
                k = dot(n, LIGHT)
                c = HI if k > 0.72 else (LT if k > 0.3 else DK)
            sv.poly3(q, shade(c, n, amb=amb))

    def bolt(sv, p, n, r=1.25):
        """A round bolt head at world point p on a surface with world normal n (skipped when it faces away)."""
        f = dot(norm(n), VIEW)
        if f < 0.3: return
        x, y = sv.P(p)
        sv.ellipse(x, y, r * max(0.55, f), r, DP)
        sv.ellipse(x - r * 0.3, y - r * 0.35, r * 0.45, r * 0.45, HI)

    def ell(w, c, rx, ry, rz):
        """P(ph, th, s) on a heading-aligned ellipsoid at local centre c (w = rig.w)."""
        return lambda ph, th, s: w((c[0] + rx * s * math.cos(ph) * math.cos(th), c[1] + ry * s * math.cos(ph) * math.sin(th),
                                    c[2] + rz * s * math.sin(ph)))

    def framed(w, c, ex, ey, ez, rx, ry, rz):
        """P on an ellipsoid at local c with local unit axes ex, ey, ez."""
        def P(ph, th, s):
            a, b, z = rx * s * math.cos(ph) * math.cos(th), ry * s * math.cos(ph) * math.sin(th), rz * s * math.sin(ph)
            return w(tuple(c[k] + a * ex[k] + b * ey[k] + z * ez[k] for k in range(3)))
        return P

    def wn(rig, v):
        return norm(rig.w(v))

    # ---------------------------------------------------------------- body: chest plates and a back plate
    def armour_body(sv, rig, w, bc):
        rx, ry, rz = 0.155, 0.175, 0.185
        P = ell(w, bc, rx, ry, rz)
        ctr = w(bc)
        NP = 6

        def pec(i, j, e):
            if i == NP - 1: return DK      # gap line under the fur collar
            if i == 0: return DK           # lower rim
            if i == NP - 2: return LT      # light top bevel
            return MID
        for sg in (1, -1):
            a0, a1 = (0.2, 0.92) if sg > 0 else (-0.92, -0.2)
            plate(sv, P, ctr, 0.06, 0.88, a0, a1, NP, 6, 0.085, MID, colfn=pec)
        for sg in (1, -1):   # a bolt on each pec, low and outboard
            ph, th = 0.36, sg * 0.64
            d = (math.cos(ph) * math.cos(th), math.cos(ph) * math.sin(th), math.sin(ph))
            p = (bc[0] + rx * 1.085 * d[0], ry * 1.085 * d[1], bc[2] + rz * 1.085 * d[2])
            bolt(sv, w(p), wn(rig, (d[0] / rx, d[1] / ry, d[2] / rz)), r=1.15)
        plate(sv, P, ctr, 0.04, 0.86, math.pi - 0.92, math.pi + 0.92, NP, 8, 0.075, MID, colfn=pec)

    # ---------------------------------------------------------------- arms: pauldron, bracer
    def pauldron(sv, rig, w, sh, side):
        up = norm((0, side * 0.15, 1))
        ex = (1.0, 0.0, 0.0)
        ey = norm(cross(up, ex))
        c = (sh[0] - 0.005, sh[1] + side * 0.02, sh[2] + 0.022)
        # lower lame: a faceted (lon 8) skirt round the top of the arm, dark
        Pl = framed(w, c, ex, ey, up, 0.096, 0.088, 0.066)
        plate(sv, Pl, w(c), -0.45, 0.45, math.pi / 8, 2 * math.pi + math.pi / 8, 2, 8, 0.07, DK, bev=(1, 0, 0, 0),
              colfn=lambda i, j, e: DP if i == 0 else DK)
        # cap on top: oblong front-to-back, mid steel with a light top bevel
        c2 = add(c, mul(up, 0.03))
        Pd = framed(w, c2, ex, ey, up, 0.086, 0.076, 0.056)
        plate(sv, Pd, w(c2), 0.05, math.pi / 2, math.pi / 8, 2 * math.pi + math.pi / 8, 3, 8, 0.07, MID,
              bev=(1, 0, 0, 0), colfn=lambda i, j, e: DK if i == 0 else (LT if i == 2 else MID))
        a = 0.55
        tip = tuple(c2[k] + 0.076 * 1.07 * math.cos(a) * ey[k] * side + 0.056 * 1.07 * math.sin(a) * up[k] for k in range(3))
        bolt(sv, w(tip), wn(rig, add(mul(ey, side * math.cos(a)), mul(up, math.sin(a)))), r=1.1)

    def armour_arm(sv, rig, w, sh, hd, side):
        v = sub(hd, sh)
        L = math.sqrt(dot(v, v))
        raised = max(0.0, min(1.0, (hd[2] - sh[2]) / 0.3))
        # bracer on the forearm: ends short of the glove; shorter and darker when the arm is up by the head
        # hands together in front (spin grip, the pick's two-handed hold): the cuff stops further up the arm
        # and is slimmer, so it can't cover the other hand's mitten
        inward = side * hd[1] < 0.1
        e = max(0.0, L - (0.125 if inward else 0.068)) / L
        s0 = max(0.38 + 0.2 * raised, e - (0.095 - 0.035 * raised) / L)
        if e - s0 > 0.04:
            col = MID if raised < 0.5 else '#7d8491'
            rod(sv, w(lerp(sh, hd, s0)), w(lerp(sh, hd, e)), 0.054 if inward else 0.058, col, segs=8, rings=False, end=LT)
        pauldron(sv, rig, w, sh, side)

    # ---------------------------------------------------------------- legs: knee plate
    def armour_leg(sv, rig, w, foot, hip):
        ax = norm(sub(hip, foot))
        fx = norm(sub((1.0, 0.0, 0.0), mul(ax, ax[0])))
        fy = cross(ax, fx)
        k = lerp(foot, hip, 0.4)
        if dot(wn(rig, fx), VIEW) < 0.12: return True   # knee turned away: the plate's rim would show as a sliver
        P = framed(w, k, fx, fy, ax, 0.06, 0.062, 0.052)
        plate(sv, P, w(k), -1.0, 1.0, -0.95, 0.95, 6, 6, 0.14, MID)
        return True

    # ---------------------------------------------------------------- belt: buckle, back pouch, canister
    def armour_belt(rig, w, bc, bz, h, C):
        kk = math.sqrt(max(0.0, 1 - ((bz - bc[2]) / 0.185) ** 2))
        bk = (bc[0] + 0.155 * kk + 0.012, 0, bz)
        def buckle(sv):
            if dot(wn(rig, (1, 0, 0)), VIEW) < -0.05: return   # front turned away: no buckle over the back
            ellipsoid(sv, w(bk), 0.018, 0.032, 0.028, MID, rot=h, lat=3, lon=6, amb=STEEL_AMB)
        rig.part(bk, buckle, bias=0.06)   # low bias: hands held in front (spin) must cover it
        bp = (bc[0] - 0.135, -0.075, bz - 0.04)
        rig.part(bp, lambda sv: ellipsoid(sv, w(bp), 0.04, 0.055, 0.058, ch.dark(POUCH, 0.05), rot=h, lat=4, lon=8), bias=0.16)
        # dark steel canister on the front of the belt beside the buckle (the pouch is on the other side),
        # clear of both hanging hands
        a = math.radians(-27)
        rr = 0.155 * kk + 0.012
        cc = (bc[0] + rr * math.cos(a) - 0.004, 0.175 * kk * math.sin(a) - 0.008, bz - 0.04)
        def can(sv):
            lo, hi = (cc[0], cc[1], cc[2] - 0.05), (cc[0], cc[1], cc[2] + 0.038)
            rod(sv, w(lo), w(hi), 0.034, DK, segs=8, rings=False, end=MID)
            top = (cc[0], cc[1], cc[2] + 0.056)
            rod(sv, w(hi), w(top), 0.021, DP, segs=6, rings=False, end=DK)
            d = (math.cos(a), math.sin(a), 0)
            p = (cc[0] + 0.036 * d[0], cc[1] + 0.036 * d[1], cc[2] - 0.006)
            f = dot(wn(rig, d), VIEW)
            if f > 0.35:
                x, y = sv.P(w(p))
                sv.ellipse(x, y, 1.6 * max(0.65, f), 1.6, '#23272e')
                sv.ellipse(x, y, 1.15 * max(0.65, f), 1.15, HAZARD)
        rig.part(cc, can, bias=0.08)

    # ---------------------------------------------------------------- head: goggles and strap
    def armour_head(sv, rig, w, hc, hr):
        P = ell(w, hc, *hr)
        ctr = w(hc)
        # leather strap: slopes from the goggles' ends down round the back of the hood (not a level hat band)
        T0 = 0.86
        def Ps(u, th, s):
            d = abs(math.pi - th) / (math.pi - T0)   # 0 at the back, 1 at the goggles
            return P(-0.06 + 0.5 * d ** 0.8 + u, th, s)
        plate(sv, Ps, ctr, -0.12, 0.12, T0, 2 * math.pi - T0, 2, 14, 0.045, STRAP, bev=(1, 1, 0, 0), amb=0.3,
              rim=False, colfn=lambda i, j, e: ch.dark(STRAP, 0.25) if i == 0 else STRAP, cull=0.08, fade=(0.08, 0.3))
        # steel frame across the brow; the side columns are dark and grazing quads are culled
        NT = 8
        def frame_col(i, j, e):
            if j == 0 or j == NT - 1: return DK
            if i == 0: return DK
            return MID
        plate(sv, P, ctr, 0.2, 0.68, -0.95, 0.95, 6, NT, 0.12, MID, colfn=frame_col, cull=0.12, fade=(0.1, 0.3))
        # two blue lenses set into the frame: a light top band and a lighter middle stripe
        def lens(i, j, e):
            if i == 2: return LENS_HI
            if j == 1: return LENS_MID
            return LENS
        for a0, a1 in ((0.1, 0.78), (-0.78, -0.1)):
            plate(sv, P, ctr, 0.28, 0.6, a0, a1, 3, 3, 0.122, LENS, bev=(0, 0, 0, 0), amb=0.45, rim=False,
                  colfn=lens, cull=0.12, fade=(0.1, 0.3))

    # ---------------------------------------------------------------- the ear flaps become steel cheek plates
    def armour_ear(sv, rig, w, hc, sg, h):
        c = (hc[0] - 0.005, sg * 0.162, hc[2] - 0.06)
        ellipsoid(sv, w(c), 0.058, 0.036, 0.075, MID, rot=h, lat=4, lon=8, amb=STEEL_AMB,
                  colfn=lambda ph, th, nn: DK if abs(ph) > 1.0 else MID)
        p = (c[0], c[1] + sg * 0.036, c[2])
        bolt(sv, w(p), wn(rig, (0, sg, 0)), r=1.15)

    for name, fn in (('_armour_body', armour_body), ('_armour_arm', armour_arm), ('_armour_leg', armour_leg),
                     ('_armour_belt', armour_belt), ('_armour_head', armour_head), ('_armour_ear', armour_ear),
                     ('_armour_pauldron', pauldron)):
        ch.__dict__[name] = fn


SPLICES = [
    # knee plates: drawn in the leg's own part, after the trouser rod
    ("                 rod(sv, w((fx, y, 0.07 + lift)), w((0, y * 0.9, 0.3 + bob)), 0.055, C['pants'], segs=10, rings=False))\n",
     "                 (rod(sv, w((fx, y, 0.07 + lift)), w((0, y * 0.9, 0.3 + bob)), 0.055, C['pants'], segs=10, rings=False),\n"
     "                  kind == 'hero' and _armour_leg(sv, rig, w, (fx, y, 0.07 + lift), (0, y * 0.9, 0.3 + bob))))\n"),
    # chest and back plates: drawn in the body's own part
    ("    rig.part(bc, body)\n",
     "    if kind == 'hero':\n"
     "        _body0 = body\n"
     "        def body(sv):\n"
     "            _body0(sv); _armour_body(sv, rig, w, bc)\n"
     "    rig.part(bc, body)\n"),
    # belt extras
    ("        rig.part(pc, lambda sv: ellipsoid(sv, w(pc), 0.055, 0.04, 0.06, dark(C['belt'], 0.05), rot=h, lat=4, lon=8), bias=0.16)\n",
     "        rig.part(pc, lambda sv: ellipsoid(sv, w(pc), 0.055, 0.04, 0.06, dark(C['belt'], 0.05), rot=h, lat=4, lon=8), bias=0.16)\n"
     "        if kind == 'hero': _armour_belt(rig, w, bc, bz, h, C)\n"),
    # bracer + pauldron: in the arm's own part, after the sleeve and before the glove
    ("            rod(sv, w(sh), w(hd), 0.05, C['jacket'], segs=10, rings=False)\n",
     "            rod(sv, w(sh), w(hd), 0.05, C['jacket'], segs=10, rings=False)\n"
     "            if kind == 'hero': _armour_arm(sv, rig, w, sh, hd, side)\n"),
    # ... and the pauldron again as its own part keyed at the shoulder, so it sorts against the torso by itself
    ("        rig.part(mid, arm, bias=side * 0.02)\n",
     "        rig.part(mid, arm, bias=side * 0.02)\n"
     "        if kind == 'hero': rig.part(sh, lambda sv, sh=sh, side=side: _armour_pauldron(sv, rig, w, sh, side))\n"),
    # goggles on the hood
    ("        ellipsoid(sv, w(hc), *hr, C['skin'], rot=h, lat=12, lon=20, colfn=cf, amb=0.36)\n",
     "        ellipsoid(sv, w(hc), *hr, C['skin'], rot=h, lat=12, lon=20, colfn=cf, amb=0.36)\n"
     "        if kind == 'hero': _armour_head(sv, rig, w, hc, hr)\n"),
    # steel cheek plates in place of the fur ear flaps
    ("            rig.part((hc[0], sg * 0.17, hc[2] - 0.06), lambda sv, sg=sg: ellipsoid(sv, w((hc[0] - 0.02, sg * 0.165, hc[2] - 0.07)), 0.06, 0.035, 0.09, C.get('trim') or light(C['hat'], .12), rot=h, lat=4, lon=8), bias=0.06)\n",
     "            if kind == 'hero': rig.part((hc[0], sg * 0.17, hc[2] - 0.06), lambda sv, sg=sg: _armour_ear(sv, rig, w, hc, sg, h), bias=0.06); continue\n"
     "            rig.part((hc[0], sg * 0.17, hc[2] - 0.06), lambda sv, sg=sg: ellipsoid(sv, w((hc[0] - 0.02, sg * 0.165, hc[2] - 0.07)), 0.06, 0.035, 0.09, C.get('trim') or light(C['hat'], .12), rot=h, lat=4, lon=8), bias=0.06)\n"),
    # no pink blush on the hero's cheeks (seen from the front one reads as a pink nose); the beard stays
    # (the user, 2026-11-30: "doesn't have pink cheeks or nose but leave the beard line")
    ("            spot(sv, rig, hc, hr, sg * 0.72, -0.3, 3.2, 2.2, '#f08a8a', op=0.55)\n",
     "            if kind != 'hero': spot(sv, rig, hc, hr, sg * 0.72, -0.3, 3.2, 2.2, '#f08a8a', op=0.55)\n"),
    # nor the round dark moustache dot under the eyes, which reads as a brown nose; the beard band round the
    # chin (cf() in head) stays (the user, 2026-11-30, with a picture of the hero without it)
    ("        if C['beard']: spot(sv, rig, hc, hr, 0, -0.42, 5, 2.4, dark(C['beard'], .1))\n",
     "        if C['beard'] and kind != 'hero': spot(sv, rig, hc, hr, 0, -0.42, 5, 2.4, dark(C['beard'], .1))\n"),
]


def patch_source(code):
    for old, new in SPLICES:
        if code.count(old) != 1:
            raise SystemExit(f'armour anchor not found once in human_frame: {old[:60]!r}')
        code = code.replace(old, new)
    return code


def patch(characters):
    """Swap in the armoured human_frame. Its source is registered in linecache under SRC_NAME, so a later
    inspect.getsource(characters.human_frame) (pack_hero.tool_sprites) sees and keeps the armour."""
    if getattr(characters, '_hero_armour', False):
        return
    install(characters)
    code = patch_source(inspect.getsource(characters.human_frame))
    linecache.cache[SRC_NAME] = (len(code), None, code.splitlines(True), SRC_NAME)
    exec(compile(code, SRC_NAME, 'exec'), characters.__dict__)
    characters._hero_armour = True
