/** Shader compilation helpers. */

export function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    const numbered = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
    gl.deleteShader(sh);
    throw new Error(`Shader compile error:\n${log}\n${numbered}`);
  }
  return sh;
}

export interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
  use(): void;
}

export function createProgram(
  gl: WebGL2RenderingContext,
  vs: string,
  fs: string,
  opts: { attribs?: Record<string, number>; feedback?: string[] } = {},
): Program {
  const program = gl.createProgram()!;
  const v = compileShader(gl, gl.VERTEX_SHADER, vs);
  const f = compileShader(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  if (opts.attribs) for (const [name, loc] of Object.entries(opts.attribs)) gl.bindAttribLocation(program, loc, name);
  if (opts.feedback) gl.transformFeedbackVaryings(program, opts.feedback, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(program)}`);
  }
  gl.deleteShader(v);
  gl.deleteShader(f);
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(program, i)!;
    const name = info.name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms, use: () => gl.useProgram(program) };
}

/** Vertex shader for a full-screen triangle generated from gl_VertexID (no attributes). */
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * Shared colour grade for the world (ground and sprites): a vibrant, high-key look.
 * Boosts saturation (more on muted colours than already vivid ones), adds a little
 * contrast and lifts the mid-tones. Input and output are straight (not premultiplied) RGB.
 */
export const GLSL_GRADE = `
vec3 grade(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = mix(vec3(l), c, 1.45 - 0.35 * sat);
  c = (c - 0.5) * 1.1 + 0.5;
  c = pow(max(c, vec3(0.0)), vec3(0.92));
  return clamp(c, 0.0, 1.0);
}`;

/** GLSL helpers for bilinear sampling of an unfilterable float texture via texelFetch. */
export const GLSL_BILINEAR = `
float sampleHeat(sampler2D tex, vec2 cell) {
  ivec2 sz = textureSize(tex, 0);
  vec2 f = clamp(cell - 0.5, vec2(0.0), vec2(sz - 1));
  ivec2 i0 = ivec2(floor(f));
  ivec2 i1 = min(i0 + 1, sz - 1);
  vec2 t = f - vec2(i0);
  float a = mix(texelFetch(tex, i0, 0).r, texelFetch(tex, ivec2(i1.x, i0.y), 0).r, t.x);
  float b = mix(texelFetch(tex, ivec2(i0.x, i1.y), 0).r, texelFetch(tex, i1, 0).r, t.x);
  return mix(a, b, t.y);
}`;
