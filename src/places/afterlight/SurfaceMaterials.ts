import * as THREE from 'three';

/**
 * World-space wetness for the courtyard's concrete.  The field deliberately
 * stays below a continuous water layer: the room starts damp after rain, with
 * only a few roughness-reducing films near the right-hand wall.
 */
export const afterlightSurfaceWetnessGLSL = /* glsl */ `
uniform float uAfterlightSurfaceRain;
varying vec3 vAfterlightSurfaceWorld;
varying vec3 vAfterlightSurfaceNormal;

float afterlightHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float afterlightNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(afterlightHash(i), afterlightHash(i + vec2(1., 0.)), f.x),
    mix(afterlightHash(i + vec2(0., 1.)), afterlightHash(i + vec2(1., 1.)), f.x), f.y);
}

float afterlightSurfaceWetness(vec3 p, vec3 n) {
  float floorFace = smoothstep(.68, .94, n.y);
  float wallFace = smoothstep(.72, .94, abs(n.x));
  // 0.5–2 m patches keep the base concrete subtly uneven without a new high
  // contrast texture; 5–30 cm variation is reserved for wetness only.
  vec2 surfacePlane = mix(p.xz, p.zy, wallFace);
  float macro = afterlightNoise(surfacePlane * .72) * .6 + afterlightNoise(surfacePlane * 1.7 + 19.);
  float meso = afterlightNoise(surfacePlane * 5.5 + 7.) * .55 + afterlightNoise(surfacePlane * 14. + 31.) * .45;
  float damp = .36 + .14 * macro + .28 * clamp(uAfterlightSurfaceRain, 0., 1.);

  // The right wall is x=1.71 m.  Its contact band spills a little onto the
  // floor, while an irregular 8–25 cm wall-foot boundary prevents a ruler-straight tide mark.
  float rightWall = wallFace * smoothstep(1.40, 1.69, p.x);
  float wallHeight = .08 + .17 * afterlightNoise(vec2(p.z * 5.2, p.z * 1.3 + 8.));
  float wallFoot = rightWall * (1. - smoothstep(.08, wallHeight, max(p.y, 0.)));
  float streak = rightWall * (1. - smoothstep(.035, .28, max(p.y, 0.)))
    * (.35 + .65 * afterlightNoise(vec2(p.z * 8.5, floor(p.y * 7.))));
  float contact = floorFace * (1. - smoothstep(.025, .46, abs(p.x - 1.71)));
  float films = floorFace * smoothstep(.57, .82, meso) * (.11 + .12 * macro);
  // One restrained local film gives the near plant/wall area a readable wet spot.
  vec2 spotDelta = p.xz - vec2(1.30, -.38);
  float wetSpot = floorFace * exp(-dot(spotDelta, spotDelta) / .105) * .20;
  return clamp(damp + films + contact * .24 + wallFoot * .34 + streak * .12 + wetSpot, 0., .88);
}

float afterlightMacroColor(vec3 p, vec3 n) {
  float wallFace = smoothstep(.72, .94, abs(n.x));
  vec2 surfacePlane = mix(p.xz, p.zy, wallFace);
  return (afterlightNoise(surfacePlane * .72 + 43.) - .5) * .018;
}
`;

export type AfterlightSurfaceMaterials = {
  /** `elapsed` is sampled directly, so repeated paused frames are bit-stable. */
  update(elapsed: number, rain: number): void;
  dispose(): void;
};

/**
 * Precomputes the exact 5x5 box average of the static baked indirect EXR once
 * at load time (separable 5-tap H + 5-tap V), avoiding 25 EXR texture fetches
 * per right-wall fragment every frame.
 */
function createBlurredLightMap(source: THREE.DataTexture): THREE.DataTexture | null {
  const image = source.image as {data?: Float32Array | Uint16Array; width?: number; height?: number} | undefined;
  if (!image?.data || !image.width || !image.height) return null;
  const {width: w, height: h, data} = image;
  const isHalf = data instanceof Uint16Array;
  const src = new Float32Array(w * h * 4);
  if (isHalf) {
    for (let i = 0; i < data.length; i++) src[i] = THREE.DataUtils.fromHalfFloat(data[i]);
  } else {
    src.set(data);
  }
  const tmp = new Float32Array(w * h * 4);
  const outFloat = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let ox = -2; ox <= 2; ox++) {
        const sx = x + ox < 0 ? 0 : x + ox >= w ? w - 1 : x + ox;
        const k = (row + sx) * 4;
        r += src[k]; g += src[k + 1]; b += src[k + 2]; a += src[k + 3];
      }
      const d = (row + x) * 4;
      tmp[d] = r * .2; tmp[d + 1] = g * .2; tmp[d + 2] = b * .2; tmp[d + 3] = a * .2;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let oy = -2; oy <= 2; oy++) {
        const sy = y + oy < 0 ? 0 : y + oy >= h ? h - 1 : y + oy;
        const k = (sy * w + x) * 4;
        r += tmp[k]; g += tmp[k + 1]; b += tmp[k + 2]; a += tmp[k + 3];
      }
      const d = (row + x) * 4;
      outFloat[d] = r * .2; outFloat[d + 1] = g * .2; outFloat[d + 2] = b * .2; outFloat[d + 3] = a * .2;
    }
  }
  let outData: Float32Array | Uint16Array = outFloat;
  if (isHalf) {
    const half = new Uint16Array(outFloat.length);
    for (let i = 0; i < outFloat.length; i++) half[i] = THREE.DataUtils.toHalfFloat(outFloat[i]);
    outData = half;
  }
  const blurred = new THREE.DataTexture(outData, w, h, source.format as THREE.PixelFormat, source.type);
  blurred.flipY = source.flipY;
  blurred.channel = source.channel;
  blurred.repeat.copy(source.repeat);
  blurred.offset.copy(source.offset);
  blurred.colorSpace = source.colorSpace;
  blurred.minFilter = source.minFilter;
  blurred.magFilter = source.magFilter;
  blurred.wrapS = source.wrapS;
  blurred.wrapT = source.wrapT;
  blurred.generateMipmaps = source.generateMipmaps;
  blurred.needsUpdate = true;
  return blurred;
}

/**
 * Adds wetness after the scene's reflection-probe hook. It does not replace
 * authored maps: the shader only darkens albedo a few percent, reduces map
 * contrast in wet micro-detail, and keeps floor roughness at or above .30.
 */
export function installSurfaceMaterials(materials: Iterable<THREE.MeshStandardMaterial>, indirect?: THREE.DataTexture): AfterlightSurfaceMaterials {
  const rain = {value: .46};
  const blurredLightMap = indirect ? createBlurredLightMap(indirect) : null;
  const lightMapBlurUniform = {value: blurredLightMap};
  const hasPrecomputedBlur = blurredLightMap !== null;
  let previousElapsed: number | undefined;
  const restores: Array<() => void> = [];
  const installed = new Set<THREE.MeshStandardMaterial>();

  for (const material of materials) {
    if (installed.has(material)) continue;
    installed.add(material);
    const previousCompile = material.onBeforeCompile;
    const previousCacheKey = material.customProgramCacheKey;
    const previousCacheKeyValue = previousCacheKey.call(material);
    material.onBeforeCompile = (shader, renderer) => {
      previousCompile.call(material, shader, renderer);
      shader.uniforms.uAfterlightSurfaceRain = rain;
      if (hasPrecomputedBlur) shader.uniforms.uAfterlightLightMapBlur = lightMapBlurUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAfterlightSurfaceWorld;\nvarying vec3 vAfterlightSurfaceNormal;')
        .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\nvAfterlightSurfaceNormal = inverseTransformDirection(transformedNormal, viewMatrix);')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAfterlightSurfaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${hasPrecomputedBlur ? 'uniform sampler2D uAfterlightLightMapBlur;\n' : ''}${afterlightSurfaceWetnessGLSL}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
// Existing concrete normal maps remain the source detail. Wet film softens,
// rather than adds, 1–10 mm normal contrast so the close floor stays quiet.
normal = normalize(mix(normal, normalize((viewMatrix * vec4(vAfterlightSurfaceNormal, 0.)).xyz), afterlightWet * .24));
// Q2-A6 candidate: the right wall is seen at 0.5–3 m, where the 2K room atlas
// normal reads as pixel noise. Keep 55 % of its relief there; floor and the
// other walls are unchanged.
normal = normalize(mix(normal, normalize((viewMatrix * vec4(vAfterlightSurfaceNormal, 0.)).xyz), afterlightRightWallSoft * .45));`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( USE_LIGHTMAP )
// Q2-A6 candidate: the baked indirect EXR is 512² for the whole room (≈2–3 cm
// per texel on this wall) and carries Cycles sample noise that reads as
// mottling at 0.5–3 m. On the right wall only, move 85 % toward a 5×5 box
// average (±2 texels). Energy is preserved; other surfaces are unchanged.
if (afterlightRightWallSoft > .001) {
${hasPrecomputedBlur
  ? `  vec3 afterlightLmBlur = texture2D(uAfterlightLightMapBlur, vLightMapUv).rgb;`
  : `  vec2 afterlightLmSize = vec2(textureSize(lightMap, 0)), afterlightLmTexel = 1. / afterlightLmSize;
  vec2 afterlightLmF = fract(vLightMapUv * afterlightLmSize - .5);
  vec2 afterlightLmBase = (floor(vLightMapUv * afterlightLmSize - .5) + .5) * afterlightLmTexel;
  vec2 afterlightLmW0 = 2. - afterlightLmF, afterlightLmW2 = 1. + afterlightLmF;
  vec2 afterlightLmO0 = -2. + 1. / afterlightLmW0, afterlightLmO2 = 2. + afterlightLmF / afterlightLmW2;
  vec3 afterlightLmBlur = vec3(0.);
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
    vec2 o = vec2(i == 0 ? afterlightLmO0.x : i == 1 ? .5 : afterlightLmO2.x, j == 0 ? afterlightLmO0.y : j == 1 ? .5 : afterlightLmO2.y);
    vec2 w = vec2(i == 0 ? afterlightLmW0.x : i == 1 ? 2. : afterlightLmW2.x, j == 0 ? afterlightLmW0.y : j == 1 ? 2. : afterlightLmW2.y);
    afterlightLmBlur += texture2D(lightMap, afterlightLmBase + o * afterlightLmTexel).rgb * (w.x * w.y);
  }
  afterlightLmBlur /= 25.;`}
  irradiance += (afterlightLmBlur - lightMapTexel.rgb) * lightMapIntensity * afterlightRightWallSoft * .85;
}
#endif`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
float afterlightFloor = smoothstep(.68, .94, normalize(vAfterlightSurfaceNormal).y);
roughnessFactor *= 1. - afterlightWet * (.16 + .12 * afterlightFloor);
roughnessFactor = max(roughnessFactor, mix(.0, .30, afterlightFloor));`)
        .replace('#include <map_fragment>', `#include <map_fragment>
float afterlightWet = afterlightSurfaceWetness(vAfterlightSurfaceWorld, normalize(vAfterlightSurfaceNormal));
// Q2-A6 candidate: right wall (x≈1.71 m, normal −x) only. 30 % of the albedo
// comes from a 2-mip-lower sample, which removes texel-scale speckle while the
// 5–50 cm stains in the bake stay. Mask is 0 everywhere else.
float afterlightRightWallSoft = smoothstep(.72, .94, -normalize(vAfterlightSurfaceNormal).x) * smoothstep(1.2, 1.5, vAfterlightSurfaceWorld.x);
#ifdef USE_MAP
if (afterlightRightWallSoft > .001) {
  vec3 afterlightSoftAlbedo = texture2D(map, vMapUv, 2.0).rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb / max(sampledDiffuseColor.rgb, vec3(.001)) * afterlightSoftAlbedo, afterlightRightWallSoft * .3);
}
#endif
// Moisture shifts the existing base hue down only slightly; it never paints
// directional sunlight or a black stain into the material.
diffuseColor.rgb *= 1. + afterlightMacroColor(vAfterlightSurfaceWorld, normalize(vAfterlightSurfaceNormal));
diffuseColor.rgb *= 1. - afterlightWet * .055;`);
    };
    material.customProgramCacheKey = () => `${previousCacheKeyValue}|afterlight-surface-wetness-v3-${hasPrecomputedBlur ? 'preblur' : 'tap'}`;
    material.needsUpdate = true;
    restores.push(() => {
      material.onBeforeCompile = previousCompile;
      material.customProgramCacheKey = previousCacheKey;
      material.needsUpdate = true;
    });
  }

  return {
    update(nextElapsed, nextRain) {
      const elapsed = Math.max(0, nextElapsed);
      const target = THREE.MathUtils.clamp(nextRain, 0, 1);
      if (previousElapsed !== undefined) {
        const delta = Math.max(0, elapsed - previousElapsed);
        // Rain wets over a short interval; a stopped shower takes 90 s to
        // approach dry, so identical paused elapsed values never drift.
        const response = target > rain.value ? 16 : 90;
        rain.value += (target - rain.value) * (1 - Math.exp(-delta / response));
      }
      previousElapsed = elapsed;
    },
    dispose() {
      blurredLightMap?.dispose();
      restores.splice(0).forEach(restore => restore());
    },
  };
}
