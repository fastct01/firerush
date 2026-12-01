import { GLSL_BILINEAR, GLSL_GRADE, createProgram, type Program } from '../engine/shader';
import { Terrain } from '../game/config';
import type { World } from '../game/world';
import { SnowTrails, TRAIL_CHUNK, TRAIL_RES } from '../game/snowTrails';
import type { GroundTextures } from './groundTextures';

const VS = `#version 300 es
layout(location = 0) in vec2 aLocal;
uniform vec4 uXform;
uniform vec2 uCenter;
out vec2 vWorld;
void main() {
  // The ground quad travels with the camera across the endless world.
  vec2 w = aLocal + uCenter;
  vec2 iso = vec2((w.x - w.y) * 32.0, (w.x + w.y) * 16.0);
  gl_Position = vec4(iso * uXform.xy + uXform.zw, 0.0, 1.0);
  vWorld = w;
}`;

/**
 * The ground is shaded from the simulated heat field itself: snow thaws into warm
 * earth where the field is above freezing, and the optional heat-map overlay shows
 * the raw temperatures with isotherms.
 */
const FS = `#version 300 es
precision highp float;
precision highp sampler2D;
precision mediump sampler2DArray;
uniform sampler2D uHeat;
uniform sampler2DArray uGround; // the asset pack's seamless textures (see groundTextures.ts)
uniform sampler2D uTerrain;
uniform sampler2D uTrail;
uniform vec2 uTrailTexel;
uniform vec4 uZone;     // settlement zone: origin (tiles), size
uniform vec4 uTerWin;   // terrain texture window: origin, size
uniform vec4 uTrailWin; // trail texture window: origin, size
uniform float uAirT;    // outside air temperature
uniform float uQ;
uniform float uOverlay;
uniform float uGrid;
uniform float uTime;
uniform float uNight;
uniform vec3 uAmbient;
uniform float uColdLine;
uniform vec4 uRect;
uniform vec4 uRectColor;
in vec2 vWorld;
out vec4 o;
${GLSL_BILINEAR}
${GLSL_GRADE}

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1) * 0.3 + noise(p * 4.3) * 0.15; }

// Ground texture layers.
const float T_SNOW = 0.0, T_TRODDEN = 1.0, T_DIRT = 2.0, T_FROSTY = 3.0, T_ICE = 4.0, T_WATER = 5.0,
  T_GRAVEL = 6.0, T_GRASS = 7.0, T_EMBER = 8.0, T_COBBLE = 9.0;
// A layer's average colour: its coarsest mip level (1x1).
vec3 flatTex(float layer) { return textureLod(uGround, vec3(0.5, 0.5, layer), 9.0).rgb; }
// A crisp, anti-aliased step of x at threshold t (vector-style edges at any zoom).
float cut(float x, float t) { float fw = fwidth(x) * 0.75 + 1e-4; return smoothstep(t - fw, t + fw, x); }

// Thawed ground: green grass, softly blotched, with a fine grain and the odd darker tuft; a pale,
// frosty sage (like the frozen grass) where it meets the snow. (Pre-grade colours: grade() boosts them.)
// Bare soil under the snow: dark charcoal grey, flat like the rest of the ground (the user, 2026-11-30: the map is
// covered with snow as before; "you can see the ground only when the snow is properly melted"). Pre-grade colours.
const vec3 SOIL = vec3(0.3, 0.29, 0.282);
const vec3 SOIL_DARK = vec3(0.245, 0.236, 0.228);
const vec3 SOIL_PALE = vec3(0.365, 0.354, 0.342);
vec3 soilColor(vec2 w) {
  // Two flat tones in big soft patches, and the odd crisp pebble, pale or dark (no grain: it read as camouflage).
  vec3 c = mix(SOIL, SOIL_DARK, cut(fbm(w * 0.075 + 3.0), 0.56) * 0.9);
  c = mix(c, SOIL_PALE, cut(fbm(w * 0.11 + 11.0), 0.68) * 0.7);
  vec2 pc = w * 2.4;
  vec2 pid = floor(pc);
  float pd = length(fract(pc) - 0.5 - (vec2(hash(pid + 5.3), hash(pid + 8.9)) - 0.5) * 0.5);
  float peb = (1.0 - cut(pd, 0.09)) * step(0.95, hash(pid + 23.0));
  return mix(c, mix(SOIL_PALE * 1.3, SOIL_DARK * 0.62, step(0.5, hash(pid + 41.0))), peb * 0.85);
}

const vec3 GRASS = vec3(0.485, 0.644, 0.412);
const vec3 GRASS_DARK = vec3(0.42, 0.569, 0.361);
const vec3 GRASS_PALE = vec3(0.614, 0.682, 0.574);
vec3 earthColor(vec2 w, float T) {
  float blotch = smoothstep(0.35, 0.75, fbm(w * 0.18 + 7.0)) * 0.65;
  vec3 c = mix(GRASS_DARK, GRASS * 1.03, blotch);
  c *= 0.95 + 0.1 * fbm(w * 0.8 + 21.0);
  // Fine grain: the pack's dirt texture, high-passed so its snow patches drop out and only the speckle stays.
  vec3 tx = texture(uGround, vec3(w * 0.125, T_DIRT)).rgb;
  c *= 1.0 + clamp(dot(tx - flatTex(T_DIRT), vec3(0.299, 0.587, 0.114)), -0.28, 0.06) * 0.55;
  // Sparse darker tufts.
  vec2 pc = w * 2.2;
  vec2 id = floor(pc);
  vec2 off = vec2(hash(id + 3.1), hash(id + 9.7)) - 0.5;
  float pd = length(fract(pc) - 0.5 - off * 0.5);
  c *= 1.0 - (1.0 - smoothstep(0.17, 0.23, pd)) * step(0.96, hash(id + 17.0)) * 0.24;
  // Pale, frosty grass towards the snow edge.
  return mix(c, GRASS_PALE, (1.0 - smoothstep(10.0, 38.0, T)) * 0.6);
}

vec3 heatColor(float t) {
  // -50 .. +40 degC: deep blue, cyan, white (0), yellow, orange, red.
  float x = clamp((t + 50.0) / 90.0, 0.0, 1.0);
  vec3 c = mix(vec3(0.10, 0.15, 0.55), vec3(0.15, 0.55, 0.95), smoothstep(0.0, 0.3, x));
  c = mix(c, vec3(0.55, 0.92, 1.0), smoothstep(0.3, 0.5, x));
  c = mix(c, vec3(1.0, 0.95, 0.55), smoothstep(0.5, 0.62, x));
  c = mix(c, vec3(1.0, 0.55, 0.15), smoothstep(0.62, 0.8, x));
  c = mix(c, vec3(0.85, 0.12, 0.08), smoothstep(0.8, 1.0, x));
  return c;
}

void main() {
  vec2 w = vWorld;
  vec2 tuv = (w - uTerWin.xy) / uTerWin.zw;
  vec4 ter = all(greaterThanEqual(tuv, vec2(0.0))) && all(lessThan(tuv, vec2(1.0))) ? texture(uTerrain, tuv) : vec4(0.0);
  // Heat is simulated inside the settlement zone; beyond it is the outside air (blended at the border).
  vec2 zl = w - uZone.xy;
  float zEdge = min(min(zl.x, zl.y), min(uZone.z - zl.x, uZone.w - zl.y));
  bool inZone = zEdge > 0.0;
  float Tz = sampleHeat(uHeat, clamp(zl, vec2(0.0), uZone.zw) * uQ);
  float T = mix(uAirT, Tz, smoothstep(-0.5, 2.0, zEdge));
  vec2 ruv = (w - uTrailWin.xy) / uTrailWin.zw;
  bool inTrail = all(greaterThanEqual(ruv, vec2(0.0))) && all(lessThan(ruv, vec2(1.0)));

  // Flat, vector-style ground: every surface is a flat fill in its texture's average colour
  // (the coarsest mip of the pack's texture), with crisp anti-aliased edges between shapes.
  float n = fbm(w * 0.35);
  vec3 snow = mix(flatTex(T_SNOW) * 1.05, vec3(1.0), 0.45);
  vec3 col = snow;
  // Big soft drifts in two flat tones.
  col = mix(col, snow * vec3(0.87, 0.93, 1.0), cut(fbm(w * 0.075 + 3.0), 0.56) * 0.9);
  col = mix(col, vec3(1.0), cut(fbm(w * 0.11 + 11.0), 0.68) * 0.7);
  // Wind-swept islands where frozen grass shows through.
  col = mix(col, flatTex(T_GRASS) * 1.1, cut(fbm(w * 0.05 + 17.0), 0.79) * (1.0 - ter.a));

  // Footprints and trails pressed into the snow: a flat bluish dent with a lit and a shadowed rim.
  float tr = inTrail ? texture(uTrail, ruv).r : 0.0;
  if (tr > 0.002) {
    vec2 e = uTrailTexel * 1.5;
    float gx = texture(uTrail, ruv + vec2(e.x, 0.0)).r - texture(uTrail, ruv - vec2(e.x, 0.0)).r;
    float gy = texture(uTrail, ruv + vec2(0.0, e.y)).r - texture(uTrail, ruv - vec2(0.0, e.y)).r;
    // Screen "up" is world (-1, -1): the wall facing it catches the light, the other is in shadow.
    float slope = -(gx + gy) * 2.2;
    vec3 trod = flatTex(T_TRODDEN) * vec3(0.8, 0.88, 1.0);
    col = mix(col, mix(snow, trod, 0.45), cut(tr, 0.07) * 0.8); // packed path
    col = mix(col, trod, cut(tr, 0.32));                      // boot prints
    col = mix(col, vec3(1.0), cut(slope, 0.35) * 0.6);
    col = mix(col, trod * 0.78, cut(-slope, 0.35) * 0.7);
  }

  // Built-up ground. Where a building is placed on unmelted snow, the snow round it is cleared and packed: a ragged
  // apron of trodden, bluish snow reaching about a third of a tile past the footprint (so it shows round the sprite's
  // base, not just under it), edged by a soft shadow where the untouched snow banks up; snowy cobbles under the
  // building itself. ter.a is 1 per occupied tile, bilinear between tile centres, so 0.5 is the footprint's edge and
  // lower thresholds reach further out. The thaw below still takes over once the snow there has melted.
  float wobA = (fbm(w * 1.7 + 13.0) - 0.5) * 0.14;
  float apron = cut(ter.a + wobA, 0.17);
  vec3 packedSnow = mix(snow, flatTex(T_TRODDEN) * vec3(0.8, 0.88, 1.0), 0.75);
  col = mix(col, packedSnow * 0.82, (cut(ter.a + wobA, 0.09) - apron) * 0.55); // shadowed bank at its outer edge
  col = mix(col, packedSnow, apron * 0.9);
  col = mix(col, flatTex(T_COBBLE) * 1.05, cut(ter.a, 0.5) * 0.75);

  // Heat: a soft, smooth thaw that follows the simulated field rather than a hard-edged blob.
  // Above freezing the snow turns damp and glossy with an amber warmth, then gives way to bare
  // earth (its edge breaking up a little, like melting patches), scorched only right next to
  // strong heat; a faint pale ring marks 0 °C.
  float melt = smoothstep(-1.0, 7.0, T);
  vec3 wet = mix(snow, vec3(0.80, 0.86, 0.94), 0.5);
  col = mix(col, wet, melt * 0.8);
  col = mix(col, col * vec3(1.16, 1.0, 0.84) + vec3(0.08, 0.04, 0.0), smoothstep(0.0, 40.0, T) * 0.45);
  float Tn = T + (fbm(w * 1.4 + 31.0) - 0.5) * 5.0;
  // Where the snow has properly melted the dark soil shows, with a crisp, broken edge; nearer the heat it greens.
  col = mix(col, soilColor(w), cut(Tn, 7.0));
  // No green grass under the snow any more (the user, 2026-11-30: the ground under melted snow is grey and black): the
  // bare soil just darkens a little, scorched, close to strong heat. (earthColor is kept for the frosty-grass helpers.)
  col = mix(col, soilColor(w) * vec3(0.72, 0.71, 0.7), smoothstep(22.0, 48.0, Tn) * 0.7);
  col = mix(col, flatTex(T_EMBER) * 1.2, smoothstep(52.0, 90.0, T) * 0.5);
  float fwT = fwidth(T) + 1e-4;
  col = mix(col, vec3(1.0, 0.97, 0.9), (1.0 - smoothstep(0.0, fwT * 1.8, abs(T))) * 0.5);

  // Coal seams, rocky mountain ground, ice (edges wobble a little so they are not tile-shaped).
  float wob = (noise(w * 0.8 + 3.0) - 0.5) * 0.35;
  vec3 gravel = flatTex(T_GRAVEL);
  vec3 coal = mix(gravel * vec3(0.5, 0.52, 0.6), gravel * vec3(0.32, 0.34, 0.42), cut(noise(w * 2.2), 0.62));
  col = mix(col, coal, cut(ter.b + wob, 0.5));
  vec3 rock = mix(gravel * vec3(0.95, 1.0, 1.1), vec3(0.95, 0.97, 1.0), cut(fbm(w * 0.5 + 5.0), 0.6));
  col = mix(col, rock, cut(ter.g + wob, 0.5));
  float ice = cut(ter.r + wob, 0.5);
  if (ice > 0.0) {
    vec3 ic = flatTex(T_ICE) * vec3(0.95, 1.0, 1.04);
    ic = mix(ic, ic * vec3(0.85, 0.93, 1.0), cut(fbm(w * 0.18 + 2.0), 0.55));
    // A few dark open leads of icy water deep in the lakes, crisp white cracks, snow drifts.
    float lead = cut(fbm(w * 0.09 + 41.0), 0.75) * cut(ter.r, 0.95);
    ic = mix(ic, flatTex(T_WATER), lead);
    float crack = 1.0 - cut(abs(noise(w * 1.3) - 0.5), 0.025);
    ic = mix(ic, vec3(0.97, 0.99, 1.0), crack * 0.8 * (1.0 - lead));
    ic = mix(ic, snow, cut(fbm(w * 0.8 + 9.0), 0.7) * (1.0 - lead));
    // White shoreline.
    float shore = cut(ter.r + wob, 0.5) - cut(ter.r + wob, 0.62);
    col = mix(col, ic, ice);
    col = mix(col, vec3(1.0), shore * 0.8);
  }

  // Lighting: night ambient, firelight emission from hot ground.
  col *= uAmbient;
  col += vec3(1.0, 0.55, 0.2) * smoothstep(5.0, 60.0, T) * (0.06 + 0.35 * uNight);
  col = grade(col);


  // Heat-map overlay with isotherms every 5 degC and a bold frostbite line.
  if (uOverlay > 0.0) {
    vec3 hc = heatColor(T);
    float iso = abs(fract(T / 5.0 + 0.5) - 0.5) * 5.0;
    float px = fwidth(T) + 1e-4;
    hc = mix(hc, hc * 0.55, (1.0 - smoothstep(0.0, px * 1.2, iso)) * 0.8);
    float cl = 1.0 - smoothstep(0.0, px * 2.0, abs(T - uColdLine));
    hc = mix(hc, vec3(1.0), cl);
    col = mix(col, hc, uOverlay * 0.82);
  }

  // Build grid and placement rectangle.
  // Settlement zone border (dashed) while building or viewing heat; outside is dimmed when building.
  float showZone = max(uGrid, uOverlay);
  if (showZone > 0.0) {
    float dash = step(0.5, fract((w.x + w.y) * 0.5));
    col = mix(col, vec3(1.0, 0.78, 0.3), (1.0 - smoothstep(0.04, 0.14, abs(zEdge))) * dash * 0.85 * showZone);
    if (!inZone) col *= 1.0 - 0.2 * uGrid;
  }
  if (uGrid > 0.0 && inZone) {
    vec2 g = abs(fract(w) - 0.5);
    float line = 1.0 - smoothstep(0.46, 0.5, max(g.x, g.y)) ;
    col = mix(col, col * 0.82, (1.0 - line) * uGrid);
  }
  if (uRectColor.a > 0.0 && w.x >= uRect.x && w.y >= uRect.y && w.x < uRect.z && w.y < uRect.w) {
    vec2 e = min(w - uRect.xy, uRect.zw - w);
    float border = 1.0 - smoothstep(0.04, 0.09, min(e.x, e.y));
    col = mix(col, uRectColor.rgb, uRectColor.a * (0.45 + 0.55 * border));
  }
  o = vec4(col, 1.0);
}`;

export interface GroundUniforms {
  xform: [number, number, number, number];
  heatTex: WebGLTexture;
  q: number;
  overlay: number;
  grid: number;
  time: number;
  night: number;
  ambient: [number, number, number];
  coldLine: number;
  rect: [number, number, number, number];
  rectColor: [number, number, number, number];
  /** Camera centre (tiles): the quad and texture windows follow it. */
  center: [number, number];
  /** Outside air temperature (used beyond the settlement zone). */
  airT: number;
}

/** Ground quad half-size in tiles (enough for the widest zoom). */
const QUAD = 110;
/** Terrain mask window (tiles) and how far the camera may drift before it is rebuilt. */
const TER = 160;
const TER_SLACK = 32;
/** Snow-trail texture window in trail chunks (4 tiles each). */
const TRAIL_WIN_CHUNKS = 24;

export class GroundRenderer {
  private prog: Program;
  private vao: WebGLVertexArrayObject;
  private terrainTex: WebGLTexture;
  private terOrigin: [number, number] = [NaN, NaN];
  private terrainVersion = -1;
  private trailTex: WebGLTexture;
  private trailOrigin: [number, number] = [NaN, NaN]; // in trail chunks
  private zeros = new Uint8Array(TRAIL_CHUNK * TRAIL_CHUNK);

  constructor(private gl: WebGL2RenderingContext, private world: World, private textures: GroundTextures) {
    this.prog = createProgram(gl, VS, FS);
    this.vao = gl.createVertexArray()!;
    const verts = new Float32Array([-QUAD, -QUAD, QUAD, -QUAD, QUAD, QUAD, -QUAD, QUAD]);
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const tex = (fmt: number, w: number, h: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.terrainTex = tex(gl.RGBA8, TER, TER);
    const tw = TRAIL_WIN_CHUNKS * TRAIL_CHUNK;
    this.trailTex = tex(gl.R8, tw, tw);
  }

  /** Terrain masks around the camera: R ice, G rock, B coal, A built-up ground. */
  private uploadTerrain(cx: number, cy: number): void {
    const w = this.world;
    const x0 = Math.floor((cx - TER / 2) / 16) * 16;
    const y0 = Math.floor((cy - TER / 2) / 16) * 16;
    const data = new Uint8Array(TER * TER * 4);
    for (let y = 0; y < TER; y++)
      for (let x = 0; x < TER; x++) {
        const i = (y * TER + x) * 4;
        const t = w.terrainAt(x0 + x, y0 + y);
        data[i] = t === Terrain.Ice ? 255 : 0;
        data[i + 1] = t === Terrain.Rock ? 255 : 0;
        data[i + 2] = t === Terrain.Coal ? 255 : 0;
        data[i + 3] = w.occAt(x0 + x, y0 + y) ? 255 : 0;
      }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TER, TER, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.terOrigin = [x0, y0];
    this.terrainVersion = w.version;
  }

  /** Upload snow-trail chunks into the window around the camera (all of them when it moves). */
  syncTrails(trails: SnowTrails, cx: number, cy: number): void {
    const gl = this.gl;
    const chunkTiles = TRAIL_CHUNK / TRAIL_RES;
    const ox = Math.floor(cx / chunkTiles) - TRAIL_WIN_CHUNKS / 2;
    const oy = Math.floor(cy / chunkTiles) - TRAIL_WIN_CHUNKS / 2;
    const [px, py] = this.trailOrigin;
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const put = (kx: number, ky: number, data: Uint8Array) => {
      const lx = kx - this.trailOrigin[0];
      const ly = ky - this.trailOrigin[1];
      if (lx < 0 || ly < 0 || lx >= TRAIL_WIN_CHUNKS || ly >= TRAIL_WIN_CHUNKS) return;
      gl.texSubImage2D(gl.TEXTURE_2D, 0, lx * TRAIL_CHUNK, ly * TRAIL_CHUNK, TRAIL_CHUNK, TRAIL_CHUNK, gl.RED, gl.UNSIGNED_BYTE, data);
    };
    if (isNaN(px) || Math.abs(ox - px) > TRAIL_WIN_CHUNKS / 4 || Math.abs(oy - py) > TRAIL_WIN_CHUNKS / 4) {
      // Re-centre: clear the window and upload every trail chunk that falls inside it.
      this.trailOrigin = [ox, oy];
      for (let y = 0; y < TRAIL_WIN_CHUNKS; y++)
        for (let x = 0; x < TRAIL_WIN_CHUNKS; x++) {
          const key = SnowTrails.key(ox + x, oy + y);
          put(ox + x, oy + y, trails.chunkData(key) ?? this.zeros);
        }
      trails.dirty.clear();
      return;
    }
    for (const key of trails.dirty) put(SnowTrails.keyX(key), SnowTrails.keyY(key), trails.chunkData(key) ?? this.zeros);
    trails.dirty.clear();
  }

  draw(u: GroundUniforms): void {
    const gl = this.gl;
    const [cx, cy] = u.center;
    const [tx, ty] = this.terOrigin;
    if (this.terrainVersion !== this.world.version || isNaN(tx) || Math.abs(cx - (tx + TER / 2)) > TER_SLACK || Math.abs(cy - (ty + TER / 2)) > TER_SLACK) {
      this.uploadTerrain(cx, cy);
    }
    const p = this.prog;
    p.use();
    gl.disable(gl.BLEND);
    gl.uniform4fv(p.uniforms.uXform, u.xform);
    gl.uniform2f(p.uniforms.uCenter, Math.round(cx), Math.round(cy));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, u.heatTex);
    gl.uniform1i(p.uniforms.uHeat, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
    gl.uniform1i(p.uniforms.uTerrain, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.uniform1i(p.uniforms.uTrail, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.texture);
    gl.uniform1i(p.uniforms.uGround, 3);
    const tw = TRAIL_WIN_CHUNKS * TRAIL_CHUNK;
    gl.uniform2f(p.uniforms.uTrailTexel, 1 / tw, 1 / tw);
    const chunkTiles = TRAIL_CHUNK / TRAIL_RES;
    gl.uniform4f(p.uniforms.uTrailWin, this.trailOrigin[0] * chunkTiles, this.trailOrigin[1] * chunkTiles, TRAIL_WIN_CHUNKS * chunkTiles, TRAIL_WIN_CHUNKS * chunkTiles);
    gl.uniform4f(p.uniforms.uTerWin, this.terOrigin[0], this.terOrigin[1], TER, TER);
    gl.uniform4f(p.uniforms.uZone, this.world.zoneX0, this.world.zoneY0, this.world.w, this.world.h);
    gl.uniform1f(p.uniforms.uAirT, u.airT);
    gl.uniform1f(p.uniforms.uQ, u.q);
    gl.uniform1f(p.uniforms.uOverlay, u.overlay);
    gl.uniform1f(p.uniforms.uGrid, u.grid);
    gl.uniform1f(p.uniforms.uTime, u.time);
    gl.uniform1f(p.uniforms.uNight, u.night);
    gl.uniform3fv(p.uniforms.uAmbient, u.ambient);
    gl.uniform1f(p.uniforms.uColdLine, u.coldLine);
    gl.uniform4fv(p.uniforms.uRect, u.rect);
    gl.uniform4fv(p.uniforms.uRectColor, u.rectColor);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }
}
