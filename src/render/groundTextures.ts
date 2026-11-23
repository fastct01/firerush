import { ASSET_BASE } from './atlas';

/**
 * The asset pack's seamless ground textures as one texture array (one layer each),
 * sampled in world space by the ground shader. Layer order = GROUND_LAYERS.
 */
export const GROUND_LAYERS = [
  'snow', 'snow_trodden', 'dirt', 'dirt_frosty', 'ice', 'water_icy', 'gravel', 'grass_frozen', 'ember_bed', 'cobblestone_snowy',
] as const;

/** Textures used by the HUD rather than the ground (building materials). */
export const MATERIAL_TEXTURES = ['brick', 'roof_shingles', 'metal_plate', 'canvas', 'fur_white', 'wood_planks'] as const;

export interface GroundTextures { texture: WebGLTexture; size: number }

export async function loadGroundTextures(gl: WebGL2RenderingContext): Promise<GroundTextures> {
  const images = await Promise.all(GROUND_LAYERS.map((n) => new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(`Could not load texture ${n}`));
    im.src = `${ASSET_BASE}tex/tex_${n}.jpg`;
  })));
  const size = images[0].width;
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(size)) + 1, gl.RGBA8, size, size, images.length);
  images.forEach((im, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, im));
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  return { texture, size };
}
