import { Color, MeshDepthMaterial, MeshLambertMaterial, RGBADepthPacking } from 'three';
import { AUTUMN_CROWNS, CLASSES } from './palette';
import { BANDS, CHURCH_FROM, DOM_AXIS, SPIRE_FROM } from './domLights';

/** 4x4 ordered dither threshold (0..1) of a pixel, for see-through without blending or sorting */
const BAYER = `float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }`;

/**
 * One shared material for every city tile. Geometry carries a uint8 vec4 `_attr`
 * (class, shade, idLo, idHi); colour comes from a palette uniform so season and
 * time of day recolour the whole city without touching geometry. Normals are
 * derived per pixel (flatShading), so tiles ship without a normal attribute.
 */
export function createCityMaterial() {
  const uniforms = {
    uPalette: { value: CLASSES.map(() => new Color()) },
    uNight: { value: 0 },
    uLit: { value: 0.58 },                               // windows lit at night: hash above this (December: more)
    uWinColor: { value: new Color(1.0, 0.78, 0.45) },    // their light (December: warmer)
    uDomFlood: { value: [new Color(), new Color(), new Color(), new Color(), new Color()] }, // floodlight on the Dom at night: the tower's bands (domLights BANDS), the church, the spire
    uPhotoRoof: { value: 0 }, // 1: roofs take their colour from the aerial photo (_roof), as is
    uNave: { value: 0 },      // 1: the Domkerk's nave is shown: the trees where it stood (classes 24-26) are not
    uBare: { value: 0 },      // share of a broadleaf crown left out (winter: bare twigs you see through), dithered
    uCrownSnow: { value: new Color() }, // snow on the upper half of broadleaf crowns ...
    uSnowTop: { value: 0 },             // ... when 1 (and on the Dom and the church)
    uAutumn: { value: 0 },              // 1: each broadleaf crown its own autumn colour (AUTUMN_CROWNS)
    uWinter: { value: 0 },              // 1: still, slate-grey water that mirrors the sky, with plates of thin ice
    uSky: { value: new Color() },       // the sky's colour, for that mirror (Scene shares the environment's)
    uAutumnCols: { value: AUTUMN_CROWNS },
  };
  const mat = new MeshLambertMaterial({ flatShading: true });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 _attr;
attribute vec4 _roof;
varying vec4 vRoof;
varying float vCls;
varying float vShade;
varying vec3 vWorld;`,
      )
      // tiles carry no normal attribute (lighting uses per-pixel flat normals); a missing
      // attribute reads as (0,0,0), whose normalize() is NaN and poisons the shadow lookup
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vCls = _attr.x;
vShade = _attr.y / 255.0;
vRoof = _roof / 255.0;
vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uPalette[${CLASSES.length}];
uniform float uNight;
uniform float uLit;
uniform vec3 uWinColor;
uniform vec3 uDomFlood[5];
uniform float uPhotoRoof;
uniform float uNave;
uniform float uBare;
uniform vec3 uCrownSnow;
uniform float uSnowTop;
uniform float uAutumn;
uniform float uWinter;
uniform vec3 uSky;
uniform vec3 uAutumnCols[${AUTUMN_CROWNS.length}];
varying vec4 vRoof;
varying float vCls;
varying float vShade;
varying vec3 vWorld;
float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
// smooth value noise 0..1 over the ground plane (k picks an independent pattern)
float vn(vec2 p, float k) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h13(vec3(i, k)), h13(vec3(i + vec2(1.0, 0.0), k)), f.x),
             mix(h13(vec3(i + vec2(0.0, 1.0), k)), h13(vec3(i + 1.0, k)), f.x), f.y);
}
// a jittered grid's nearest and second-nearest point: x is F2 - F1 (small near the straight edge between two
// cells), y a random number per cell. Plates of ice with straight, broken edges
vec2 plates(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y);
    float d = length(vec2(x, y) + vec2(h13(vec3(c, 21.0)), h13(vec3(c, 23.0))) - f);
    if (d < d1) { d2 = d1; d1 = d; id = h13(vec3(c, 29.0)); } else if (d < d2) d2 = d;
  }
  return vec2(d2 - d1, id);
}
${BAYER}`,
      )
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `int cls = int(vCls + 0.5);
if (cls >= 24 && cls <= 26) { if (uNave > 0.5) discard; cls -= 7; } // trees where the nave stood: crown, conifer, trunk
if (cls == 17 && bayer4(gl_FragCoord.xy) < uBare) discard; // bare broadleaf crowns: see-through
vec3 base = uPalette[cls];
if (cls == 9 && fract(vShade * 37.0) > 0.55) { cls = 15; base = uPalette[15]; }
if (cls == 17 && uSnowTop > 0.5 && normalize(cross(dFdx(vWorld), dFdy(vWorld))).y > 0.1) base = uCrownSnow; // snow lies on the faces that look up
// snow on the Dom, the Domkerk and its nave (their own classes, not in the snow palette): on the faces that look up,
// the roofs, ledges and balconies, and the steep spire too (its faces: 0.35-0.48); not on the walls
if (uSnowTop > 0.5 && (cls == 16 || (cls >= 20 && cls <= 22)) && normalize(cross(dFdx(vWorld), dFdy(vWorld))).y > 0.3) base = uCrownSnow;
if (cls == 17 && uAutumn > 0.5) base = uAutumnCols[int(fract(vShade * 29.0) * ${AUTUMN_CROWNS.length}.0)]; // per tree, apart from its brightness
if (cls == 8 && fract(vShade * 53.0) > 0.6) base = mix(base, vec3(0.22, 0.23, 0.25), 0.7);
// snow: the water is frozen. Frosted ice (the palette's water colour), lighter and darker over tens of metres, with
// patches of clear dark ice, thin white cracks, and snow lying on it in drifts
float iceSnow = 0.0;
if (cls == 4 && uSnowTop > 0.5) {
  vec2 q = vWorld.xz;
  base *= 0.9 + 0.2 * vn(q / 23.0, 3.0);
  base *= 1.0 - 0.28 * smoothstep(0.6, 0.66, vn(q / 9.0, 5.0));                                // clear ice
  float crack = 1.0 - smoothstep(0.0, 0.018, abs(vn(q / 6.0, 11.0) - 0.5));
  base = mix(base, uCrownSnow, 0.55 * crack);
  float drift = 0.55 * vn(q / 15.0, 7.0) + 0.3 * vn(q / 5.0, 13.0) + 0.15 * vn(q / 1.7, 17.0);
  iceSnow = smoothstep(0.5, 0.54, drift);
  base = mix(base, uCrownSnow, iceSnow);
}
// winter: still, slate-grey water that mirrors the (greyed) sky, the more the flatter you look at it; on it sheets
// of thin grey ice with straight, broken edges (plates that touch make one sheet), glassy, a little lighter and
// matter; some stretches open, some half covered
float thinIce = 0.0;
if (cls == 4 && uWinter > 0.5) {
  vec2 q = vWorld.xz;
  vec2 pl = plates(q / 6.0);
  float cover = 0.65 * smoothstep(0.3, 0.8, vn(q / 45.0, 31.0));
  thinIce = step(pl.y, cover);
  float up = clamp(normalize(cameraPosition - vWorld).y, 0.0, 1.0);
  vec3 sky = mix(vec3(dot(uSky, vec3(0.3, 0.59, 0.11))), uSky, 0.4) * 0.85;
  base = mix(base, sky, (1.0 - thinIce * 0.6) * (0.08 + 0.5 * pow(1.0 - up, 3.0)));
  base = mix(base, vec3(0.34, 0.39, 0.42) * (0.93 + 0.14 * vn(q / 3.0, 37.0)), 0.8 * thinIce);
}
base *= 0.88 + (vShade - 0.5) * 0.9;
if (uPhotoRoof > 0.5 && (cls == 8 || cls == 14) && vRoof.a > 0.5) base = pow(vRoof.rgb, vec3(2.2)); // sRGB -> linear
if (cls == 27 && vRoof.a > 0.5) base = pow(vRoof.rgb, vec3(2.2)) * (0.92 + (vShade - 0.5) * 0.4); // a parked car: its own colour
if (cls == 27 && uSnowTop > 0.5 && normalize(cross(dFdx(vWorld), dFdy(vWorld))).y > 0.5) base = uCrownSnow; // snow on its roof and bonnet
vec4 diffuseColor = vec4(base, opacity);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if ((cls == 9 || cls == 15) && uNight > 0.0 && vWorld.y > 1.2) {
  vec3 wn = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (abs(wn.y) < 0.3) {
    vec2 t = normalize(vec2(-wn.z, wn.x));
    float along = dot(vWorld.xz, t) / 2.6;
    float fy = fract(vWorld.y / 3.0);
    float fx = fract(along);
    float win = step(0.35, fy) * step(fy, 0.78) * step(0.28, fx) * step(fx, 0.72);
    float lit = step(uLit, h13(vec3(floor(along), floor(vWorld.y / 3.0), floor(vShade * 255.0))));
    totalEmissiveRadiance += uWinColor * win * lit * uNight * 1.1;
  }
}
// the Dom: floodlit from below, brightest low on the tower (its walls and the railings); a colour per stage
// of the tower, one for the church; the spire with its ball and cross only on King's Day (as if pale: it is dark grey)
float domR = length(vWorld.xz - vec2(${DOM_AXIS.map((v) => v.toFixed(2)).join(', ')}));
if (cls == 16 || cls == 21) {
  vec3 flood = domR > ${CHURCH_FROM.toFixed(1)} ? uDomFlood[3]
    : vWorld.y < ${BANDS[0].toFixed(1)} ? uDomFlood[0] : vWorld.y < ${BANDS[1].toFixed(1)} ? uDomFlood[1] : uDomFlood[2];
  totalEmissiveRadiance += base * flood * uNight * clamp(1.15 - vWorld.y / 200.0, 0.55, 1.0);
} else if ((cls == 22 || cls == 23) && vWorld.y > ${SPIRE_FROM.toFixed(1)} && domR < ${CHURCH_FROM.toFixed(1)}) {
  totalEmissiveRadiance += 0.45 * uDomFlood[4] * uNight * 0.6;
}
if (cls == 4) totalEmissiveRadiance += vec3(0.02, 0.05, 0.09) * (1.0 - uNight) * (1.0 - uSnowTop * (0.6 + 0.4 * iceSnow)) * (1.0 - uWinter); // ice: less of the water's blue, snow none; winter none (slate grey)`,
      );
    if (new URLSearchParams(location.search).get('debug') === 'albedo') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        '#include <dithering_fragment>\ngl_FragColor = linearToOutputTexel(vec4(diffuseColor.rgb, 1.0));',
      );
    }
  };
  mat.customProgramCacheKey = () => 'utrecht-city-v14';

  // the shadow pass: the trees hidden under the nave cast no shadow either (for the detailed tiles, which cast
  // them), and bare crowns are as see-through as on screen, so their shadow is lighter
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uNave = uniforms.uNave;
    shader.uniforms.uBare = uniforms.uBare;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _attr;\nvarying float vCls;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCls = _attr.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNave;\nuniform float uBare;\nvarying float vCls;\n${BAYER}`)
      .replace('void main() {', `void main() {
\tif (uNave > 0.5 && vCls > 23.5 && vCls < 26.5) discard;
\tint cls = int(vCls + 0.5);
\tif ((cls == 17 || cls == 24) && bayer4(gl_FragCoord.xy) < uBare) discard;`);
  };
  depth.customProgramCacheKey = () => 'utrecht-city-depth-v3';
  return { material: mat, depth, uniforms };
}
