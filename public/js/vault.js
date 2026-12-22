// Loads a stage exported from the Unity project (tools/unity_import.py) and renders it the way the project's own shaders do:
// NOUS/Polar Vault (URP PBR + baked diffuse HDR on UV2 + box-projected reflection probes + realtime lights), Sky, Drift, GridSupply, ServiceLight.
// Geometry, textures, lightmaps and probes are used as shipped. World space is the Unity scene mirrored on X.
import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const BASE = 'assets/u/';
const lin = c => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace); // Unity stores colours in gamma space, shaders get linear
const px = (r, g, b, a = 255) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1); t.needsUpdate = true; return t; };
// Memory: textures ship as KTX2 (UASTC -> ASTC / BC7 on the GPU, a quarter of RGBA8), float maps are packed to RGB9E5 (half of RGBA16F),
// and CPU copies of geometry are released once they are on the GPU. `?raw` loads the source JPG / PNG and half-float maps instead.
const RAW = new URLSearchParams(location.search).has('raw');
let ktx = null;
/* character shadows: up to SH_MAX lights at once, each with a SH_TILE square tile of one atlas (SH_COLS x SH_ROWS tiles) */
export const SH_MAX = 12, SH_COLS = 4, SH_ROWS = 3, SH_TILE = 512;
export const ktxLoader = renderer => ktx ??= new KTX2Loader().setTranscoderPath('/vendor/three/examples/jsm/libs/basis/').setWorkerLimit(3).detectSupport(renderer);
const drop = function () { this.array = null; };
// RGBA half-float pixels -> shared-exponent RGB9E5 (GL_RGB9_E5), in place of a texture's image data
function toRGB9E5(tex) {
  const im = tex.image, src = im.data, n = im.width * im.height, c = src.length / n, out = new Uint32Array(n), half = src instanceof Uint16Array;
  let tab = null; if (half) { tab = toRGB9E5.tab ??= (() => { const t = new Float32Array(65536); for (let i = 0; i < 65536; i++) t[i] = THREE.DataUtils.fromHalfFloat(i); return t; })(); }
  const MAXV = 65408;
  for (let i = 0, j = 0; i < n; i++, j += c) {
    let r = half ? tab[src[j]] : src[j], g = half ? tab[src[j + 1]] : src[j + 1], b = half ? tab[src[j + 2]] : src[j + 2];
    r = r > 0 ? (r < MAXV ? r : MAXV) : 0; g = g > 0 ? (g < MAXV ? g : MAXV) : 0; b = b > 0 ? (b < MAXV ? b : MAXV) : 0;
    const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
    let e = m > 0 ? Math.floor(Math.log2(m)) + 1 + 15 : 0; if (e < 0) e = 0;
    let d = Math.pow(2, e - 24); if (Math.round(m / d) === 512) { e++; d *= 2; }
    out[i] = ((Math.round(r / d)) | (Math.round(g / d) << 9) | (Math.round(b / d) << 18) | (e << 27)) >>> 0;
  }
  im.data = out; tex.format = THREE.RGBFormat; tex.type = THREE.UnsignedInt5999Type; tex.internalFormat = 'RGB9_E5'; tex.needsUpdate = true; return tex;
}
const WHITE = px(255, 255, 255), FLAT = px(128, 128, 255), GRAY = px(128, 128, 128);

const VERT = /* glsl */`
attribute vec4 aTan; attribute vec2 aUv2;
uniform vec4 uST;
varying vec3 vW; varying vec3 vN; varying vec4 vT; varying vec4 vUv; varying float vZ;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; mat3 m = mat3(modelMatrix);
  vN = normalize(m * normal); vT = vec4(normalize(m * aTan.xyz), aTan.w); vUv = vec4(uv * uST.xy + uST.zw, aUv2);
  vec4 v = viewMatrix * w; vZ = -v.z; gl_Position = projectionMatrix * v;
}`;

const frag = (NL, NP) => /* glsl */`
uniform sampler2D tBase, tBump, tORM, tHeight, tEmis, tIrr;
uniform vec3 uBase, uEmis; uniform float uBump, uRough, uMetal, uRelief, uGain, uSwitch, uKeep, uCap;
uniform vec4 uPower; uniform vec3 uFogColor; uniform float uFogDensity; uniform int uDebug;
${NL ? `uniform vec4 uLPos[${NL}]; uniform vec3 uLCol[${NL}]; uniform vec4 uLDir[${NL}]; uniform float uLAdd[${NL}];` : ''}
${NP ? `uniform vec3 uPPos[${NP}], uPMin[${NP}], uPMax[${NP}]; uniform float uPBlend[${NP}], uPInt[${NP}];` : ''}
${Array.from({ length: NP }, (_, i) => `uniform samplerCube tP${i};`).join(' ')}
uniform float uPLod, uBounce, uDark; uniform vec3 uEnv, uDarkC, uDarkH;
uniform sampler2D tSh; uniform vec4 uShP[${SH_MAX}], uShF[${SH_MAX}], uShR[${SH_MAX}], uShD[${SH_MAX}]; uniform int uShN; uniform float uShDark; /* per shadow: light position + k, map view forward + 1/tan(fov/2), view right + 1/range², spot direction × sharpness + offset */
${NL ? `uniform vec4 uLSh[${Math.ceil(NL / 4)}];` : ''}
varying vec3 vW; varying vec3 vN; varying vec4 vT; varying vec4 vUv; varying float vZ;

// character shadow from light j of the shadow list: its tile of the atlas holds the distance (m) from that light to the nearest character along each ray.
// Returns how much of pw is in the shadow, 0 to 1 (soft at the edges of the map's view)
float shadowCov(int j, vec3 pw, float dist) {
  if (uShP[j].w <= 0.) return 0.;
  vec3 d = pw - uShP[j].xyz, F = uShF[j].xyz, R = uShR[j].xyz; float z = dot(d, F); if (z <= 0.) return 0.;
  vec2 p = vec2(dot(d, R), dot(d, cross(R, F))) * (uShF[j].w / z) * .5 + .5, e = min(p, 1. - p); float edge = min(e.x, e.y); if (edge <= 0.) return 0.;
  vec2 tile = vec2(float(j - (j / ${SH_COLS}) * ${SH_COLS}), float(j / ${SH_COLS})), a = (tile + p) / vec2(${SH_COLS}., ${SH_ROWS}.);
  /* r: nearest character; g: nearest wall. A tap is in shadow when a character is nearer the light than this point and no wall is: past a wall the light does not reach, so a character cannot shadow it */
  float ref = dist - .07, wall = dist - .1 - dist * .015, s = 0.; const vec2 o = 1.2 / vec2(${SH_COLS * SH_TILE}., ${SH_ROWS * SH_TILE}.); vec2 t;
  t = texture2D(tSh, a + vec2(-o.x, -o.y * .4)).rg; s += (1. - step(ref, t.r)) * step(wall, t.g); t = texture2D(tSh, a + vec2(o.x * .4, -o.y)).rg; s += (1. - step(ref, t.r)) * step(wall, t.g);
  t = texture2D(tSh, a + vec2(o.x, o.y * .4)).rg; s += (1. - step(ref, t.r)) * step(wall, t.g); t = texture2D(tSh, a + vec2(-o.x * .4, o.y)).rg; s += (1. - step(ref, t.r)) * step(wall, t.g);
  return smoothstep(0., .05, edge) * s * .25;
}

vec2 relief(vec2 uv, vec3 eye) {
  if (uRelief < .00001) return uv;
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec2 slope = eye.xy / max(.35, eye.z) * uRelief; vec2 p = uv + .5 * slope; float last = 1.;
  for (int j = 0; j <= 10; j++) {
    float cur = 1. - textureGrad(tHeight, p, dx, dy).r - float(j) * .1;
    if (cur <= 0.) { p += slope * .1 * clamp(-cur / max(.00001, last - cur), 0., 1.); break; }
    last = cur; p -= .1 * slope;
  }
  return p;
}
// URP GlossyEnvironmentReflection, Forward+ probe blending with box projection
vec3 reflection(vec3 wp, vec3 r, float pr) {
  vec3 c = vec3(0.); float rem = 1.; float lod = uPLod * pr * (2. - pr); vec3 rs = r + vec3(1e-6);
${Array.from({ length: NP }, (_, i) => `  { vec3 wd = min(wp - uPMin[${i}], uPMax[${i}] - wp) / uPBlend[${i}]; float w = min(clamp(min(wd.x, min(wd.y, wd.z)), 0., 1.), rem);
    if (w > .01) { vec3 t = (mix(uPMin[${i}], uPMax[${i}], step(0., rs)) - wp) / rs; vec3 d = wp - uPPos[${i}] + rs * min(min(t.x, t.y), t.z); c += w * uPInt[${i}] * textureLod(tP${i}, d, lod).rgb; rem -= w; } }`).join('\n')}
  if (rem > .01) c += rem * uEnv;
  return c;
}
void main() {
  vec3 v = normalize(cameraPosition - vW);
  vec3 n = normalize(vN), t = normalize(vT.xyz), b = cross(n, t) * vT.w;
  vec2 uv = relief(vUv.xy, vec3(dot(t, v), dot(b, v), dot(n, v)));
  vec3 orm = texture2D(tORM, uv).rgb;
  vec3 albedo = texture2D(tBase, uv).rgb * uBase;
  vec3 nt = texture2D(tBump, uv).xyz * 2. - 1.; nt.xy *= uBump; nt.z = sqrt(1. - clamp(dot(nt.xy, nt.xy), 0., 1.));
  float occ = mix(.18, 1., orm.r), metal = clamp(orm.b * uMetal, 0., 1.), smoothness = clamp(1. - orm.g * uRough, 0., 1.);
  vec3 emission = texture2D(tEmis, uv).rgb * uEmis;
  { // art direction: only downward-facing ceiling fixtures and lamp bodies stay at full output; other light strips (door frames, floor and wall lines) are held below the glow threshold
    float keep = max(uKeep, smoothstep(.3, .7, -n.y)), pk = max(emission.r, max(emission.g, emission.b));
    emission *= mix(min(1., uCap / max(pk, 1e-4)), 1., keep); }
  vec3 N = normalize(t * nt.x + b * nt.y + n * nt.z);
  vec3 baked = textureLod(tIrr, vUv.zw, 0.).rgb * uGain;
  if (uDarkH.x > 0.) { // a dead zone: nothing inside the box glows, and the light its lamps left in the bake is held down around it
    float dz = length(max(abs(vW - uDarkC) - uDarkH, 0.)); emission *= step(.001, dz); float lm = max(baked.r, max(baked.g, baked.b));
    baked = mix(vec3(.74, .87, 1.) * min(lm, uDark), baked, smoothstep(0., 4., dz)); } // lamp light in the bake -> flat cold skylight
  // URP BRDFData
  float omr = .96 * (1. - metal); vec3 diff = albedo * omr, spec = mix(vec3(.04), albedo, metal);
  float pr = 1. - smoothness, rough = max(pr * pr, .0078125), rough2 = max(rough * rough, 6.1e-5);
  float grazing = clamp(smoothness + 1. - omr, 0., 1.), norm = rough * 4. + 2., r2m1 = rough2 - 1.;
  float NoV = clamp(dot(N, v), 0., 1.), fres = pow(1. - NoV, 4.);
  vec3 env = reflection(vW, reflect(-v, N), pr);
  vec3 col = (baked * diff + env * (1. / (rough2 + 1.)) * mix(spec, vec3(grazing), fres)) * occ;
  /* each character-shadow map is read once per pixel; the light loop and the darkening below share it */
  float shc[${SH_MAX}]; vec3 shL[${SH_MAX}];
  for (int j = 0; j < ${SH_MAX}; j++) { shc[j] = 0.; shL[j] = vec3(0.); if (j >= uShN) continue;
    vec3 L = uShP[j].xyz - vW; float d2 = max(dot(L, L), 6.1e-5), f = d2 * uShR[j].w; if (f >= 1.) continue;
    float sm = clamp(1. - f * f, 0., 1.), dl = sqrt(d2); L /= dl; float sa = clamp(dot(uShD[j].xyz, L) + uShD[j].w, 0., 1.);
    if (sm * sa <= 0.) continue; shc[j] = shadowCov(j, vW, dl); shL[j] = L; }
${NL ? `  for (int i = 0; i < ${NL}; i++) {
    vec3 L = uLPos[i].xyz - vW; float d2 = max(dot(L, L), 6.1e-5), f = d2 * uLPos[i].w; if (f >= 1.) continue;
    float sm = clamp(1. - f * f, 0., 1.), att = sm * sm / d2; L *= inversesqrt(d2);
    col += diff * occ * uLCol[i] * (uBounce * sm * sm / (d2 + 4.)); // light bounced around the room by this fixture (the bake holds the unpowered state only)
    float sa = clamp(dot(uLDir[i].xyz, L) * uLDir[i].w + uLAdd[i], 0., 1.); att *= sa * sa;
    float NoL = clamp(dot(N, L), 0., 1.); if (att * NoL <= 0.) continue;
    int j = int(uLSh[i / 4][i - (i / 4) * 4]); if (j >= 0) att *= 1. - shc[j] * smoothstep(.005, .05, uShP[j].w); /* this light's own light is all gone in its character shadow (eased in over k 0.5–5 %, from where its tile starts being drawn, so it cannot pop) */
    vec3 H = normalize(L + v); float NoH = clamp(dot(N, H), 0., 1.), LoH = clamp(dot(L, H), 0., 1.);
    float dd = NoH * NoH * r2m1 + 1.00001, st = min(rough2 / (dd * dd * max(.1, LoH * LoH) * norm), 100.); /* URP clamps the specular term at 100 the same way, so a near light on a mirror-smooth surface cannot overflow the half-float buffer */
    col += (diff + spec * st) * uLCol[i] * (att * NoL);
  }` : ''}
  /* baked lamps have no light of their own to take away: their character shadow darkens by the lamp's share of the light on the character it lights most; where two overlap they add up */
  float so = 0.;
  for (int j = 0; j < ${SH_MAX}; j++) { if (j >= uShN) break; /* shL = direction to the light (baked lamps have no range or cone falloff); a surface facing away from the light gets no shadow from it */
    if (uShR[j].w > 0.) continue; /* a realtime light's shadow is already its own light taken away (light loop above); darkening it again would count it twice */
    so += uShP[j].w * smoothstep(.005, .05, uShP[j].w) * shc[j] * clamp(dot(N, shL[j]) * 5., 0., 1.); } /* eased in from 0.5 %, where its tile starts being drawn */
  col *= 1. - uShDark * min(1., so);
  vec3 direct = col - (baked * diff + env * (1. / (rough2 + 1.)) * mix(spec, vec3(grazing), fres)) * occ;
  col += emission;
  col = mix(uFogColor, col, clamp(exp(-uFogDensity * vZ), 0., 1.));
  if (uSwitch > .5) { // S2 dark adaptation; Unity +X is -X here
    float room = smoothstep(.05, 1.05, -vW.z) * smoothstep(3.5, 4.5, abs(vW.x));
    float supply = mix(uPower.x, vW.x < 0. ? uPower.y : uPower.z, room);
    vec3 delta = vW - cameraPosition; delta.y -= clamp(delta.y, -1.85, .2);
    float reach = 1. - smoothstep(.86, 1.50, length(delta));
    vec3 close = albedo * vec3(.039, .062, .081) * occ, pin = min(emission * .0015, vec3(.006));
    col = mix(mix(pin, col * .19 + close, reach * reach), col, supply);
  }
  if (uDebug == 1) col = baked; else if (uDebug == 2) col = env; else if (uDebug == 3) col = albedo; else if (uDebug == 4) col = N * .5 + .5; else if (uDebug == 5) col = direct; else if (uDebug == 6) col = baked * diff * occ;
  gl_FragColor = vec4(col, smoothness); // alpha carries smoothness for the floor reflection trace
}`;

const SKY_FRAG = /* glsl */`uniform sampler2D map; varying vec3 vDir;
void main() { vec3 r = normalize(vDir); // Unity ray = (-x, y, z)
  vec2 uv = vec2(.5 - atan(-r.z, r.x) * .159154943, .5 + asin(clamp(r.y, -1., 1.)) * .318309886);
  gl_FragColor = vec4(textureLod(map, uv, 0.).rgb * vec3(.1089, .1749, .3036), 1.); }`;
// probe captures are lat-long images in Unity's cubemap import layout
export const EQUI_FRAG = mode => /* glsl */`uniform sampler2D map; varying vec3 vDir;
void main() { vec3 r = normalize(vDir); vec3 u = vec3(-r.x, r.y, r.z); float lon = ${['atan(u.x, u.z)', 'atan(u.z, u.x)', 'atan(-u.x, -u.z)', 'atan(-u.z, -u.x)', 'atan(-u.x, u.z)', 'atan(-u.z, u.x)', 'atan(u.x, -u.z)', 'atan(u.z, -u.x)'][mode]};
  gl_FragColor = vec4(textureLod(map, vec2(.5 + lon * .159154943, .5 + asin(clamp(u.y, -1., 1.)) * .318309886), 0.).rgb, 1.); }`;
export const DIR_VERT = 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
export const PROBE_MODE = 5; // verified against the scene by tools/probe_test.js

const DRIFT_VERT = /* glsl */`attribute vec2 aStyle; uniform float uTime; varying vec2 vUv; varying vec4 vCol;
void main() {
  float mist = step(.5, aStyle.y), seed = aStyle.x; vec2 q = uv * 2. - 1.;
  vec3 p = position - vec3(q * .005, 0.);
  float phase = fract(p.z * .1 + uTime * (.19 + .34 * seed) * (1. - .53 * mist)), age = phase * 10., crosswind = sin(phase * 5.7 + seed * 21.);
  p.x = p.x + (phase - .5) * 1.50 + crosswind * .55; p.y += .44 - phase * 1.18 + cos(phase * 7. + seed * 26.) * .22; p.z = age;
  #ifdef USE_INSTANCING
  vec4 view = modelViewMatrix * instanceMatrix * vec4(p, 1.);
  #else
  vec4 view = modelViewMatrix * vec4(p, 1.);
  #endif
  float r = mix(.006 + .015 * seed, .64 + .65 * seed, mist);
  vec2 span = vec2(q.x * mix(3.5, 1.6, mist), q.y * mix(.75, .62, mist)) * r; span.y += span.x * (crosswind * .34 - .22);
  view.xy += vec2(-span.x, span.y); // mirrored world
  float weight = smoothstep(0., 1.3, age) * (1. - smoothstep(7.6, 10., age)) * smoothstep(0., .35, p.y) * smoothstep(.35, 1.3, -view.z);
  gl_Position = projectionMatrix * view; vUv = q; vCol = vec4(mix(vec3(1.35, 1.75, 2.1), vec3(.38, .62, .85), mist), weight * mix(.83, .082, mist));
}`;
const DRIFT_FRAG = 'varying vec2 vUv; varying vec4 vCol; void main(){ float a = clamp(1. - dot(vUv, vUv), 0., 1.); gl_FragColor = vec4(vCol.rgb, vCol.a * a * a); }';

// gzip-compressed binary (tools/pack.js) -> ArrayBuffer of `size` bytes, inflated while it streams in
async function fetchGz(url, size, onProgress) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const total = +r.headers.get('content-length') || 0; let got = 0;
  const count = new TransformStream({ transform(c, ctl) { got += c.byteLength; if (total) onProgress?.(got / total); ctl.enqueue(c); } });
  const rd = r.body.pipeThrough(count).pipeThrough(new DecompressionStream('gzip')).getReader(), out = new Uint8Array(size); let o = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, o); o += value.byteLength; }
  onProgress?.(1); return out.buffer;
}
async function fetchBin(url, onProgress) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const total = +r.headers.get('content-length') || 0; if (!r.body || !total) return r.arrayBuffer();
  const out = new Uint8Array(total), rd = r.body.getReader(); let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; onProgress?.(n / total); }
  return out.buffer;
}

export class Stage {
  constructor(renderer) { this.renderer = renderer; this.root = new THREE.Group(); this.textures = new Map(); this.disposables = []; this.time = 0; this.mask = 0; this.live = []; }

  tex(file, srgb, def) { // -> shared uniform holder; its value is swapped in when the texture arrives
    const key = file + (srgb ? '|s' : ''); if (this.textures.has(key)) return this.textures.get(key);
    const u = { value: def }, set = t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t; };
    const jpg = () => { u.value = set(new THREE.TextureLoader().load(BASE + 'tex/' + encodeURIComponent(file), () => this.pending.done(), undefined, () => { console.warn('texture', file); this.pending.done(); })); this.disposables.push(u.value); };
    this.pending.n++;
    if (RAW) jpg(); else {
      ktxLoader(this.renderer).load(BASE + 'ktx/' + encodeURIComponent(file.replace(/\.[^.]+$/, '') + (srgb ? '.s' : '') + '.ktx2'), t => { u.value = set(t); t.needsUpdate = true; this.disposables.push(t); this.pending.done(); }, undefined, () => { console.warn('ktx2', file); jpg(); });
    }
    this.textures.set(key, u); return u;
  }

  async load(name, onProgress) {
    this.name = name;
    let U = null; if (!RAW && self.DecompressionStream) { const r = await fetch(`${BASE}${name}.p.json`); if (r.ok) U = await r.json(); } // packed build (tools/pack.js)
    this.U = U ??= await (async () => { const r = await fetch(`${BASE}${name}.json`); if (!r.ok) throw new Error(`${name}.json ${r.status}`); return r.json(); })();
    let td = 0; const prog = { bin: 0 }, report = () => onProgress?.(prog.bin * 0.6 + (this.pending.n ? td / this.pending.n : 1) * 0.3);
    this.pending = { n: 0, done: () => { td++; tLast = performance.now(); report(); } }; let tLast = performance.now();
    const binP = U.packed ? fetchGz(BASE + U.bin, U.binSize, f => { prog.bin = f; report(); }) : fetchBin(`${BASE}${name}.bin`, f => { prog.bin = f; report(); });
    const exr = new EXRLoader().setDataType(THREE.HalfFloatType);
    const irrP = U.lmraw ? fetchGz(BASE + U.lmraw.file, U.lmraw.w * U.lmraw.h * 4).then(b => { const t = new THREE.DataTexture(new Uint32Array(b), U.lmraw.w, U.lmraw.h, THREE.RGBFormat, THREE.UnsignedInt5999Type); t.internalFormat = 'RGB9_E5'; t.packed = true; return t; })
      : exr.loadAsync(BASE + U.lightmap);
    const probeP = Promise.all(U.probes.map(p => exr.loadAsync(BASE + 'refl/' + p.tex)));

    // ---- shared uniforms ----
    const realtime = U.lights.map((l, i) => ({ ...l, i })).filter(l => l.group.startsWith('05') && (l.type === 'point' || l.type === 'spot'));
    const NL = this.NL = Math.min(24, realtime.length + (name === 'S1' ? 8 : 0)), /* S1: room for the six bollard lights and two beacons added in code, so every one is lit at any distance */ probes = this.probes = U.probes.map((p, i) => ({ ...p, i })).sort((a, b) => b.importance - a.importance || a.size[0] * a.size[1] * a.size[2] - b.size[0] * b.size[1] * b.size[2]), NP = probes.length;
    const R = U.render, S = this.shared = {
      tSh: { value: null }, ...Object.fromEntries(['uShP', 'uShF', 'uShR', 'uShD'].map(k => [k, { value: Array.from({ length: SH_MAX }, () => new THREE.Vector4()) }])), uShN: { value: 0 }, uLSh: { value: Array.from({ length: Math.max(1, Math.ceil(NL / 4)) }, () => new THREE.Vector4(-1, -1, -1, -1)) }, uShDark: { value: 0.7 },
      tIrr: { value: null }, uPower: { value: new THREE.Vector4(0, 0, 0, 0) }, uDebug: { value: 0 },
      uFogColor: { value: lin(R.fogColor) }, uFogDensity: { value: R.fog ? R.fogDensity : 0 },
      uLPos: { value: Array.from({ length: NL }, () => new THREE.Vector4(0, 0, 0, 1e6)) }, uLCol: { value: Array.from({ length: NL }, () => new THREE.Vector3()) },
      uLDir: { value: Array.from({ length: NL }, () => new THREE.Vector4()) }, uLAdd: { value: new Array(NL).fill(1) },
      uPPos: { value: probes.map(p => new THREE.Vector3(...p.p)) }, uPBlend: { value: probes.map(p => Math.max(p.blend, 1e-3)) }, uPInt: { value: probes.map(p => p.intensity) },
      uPMin: { value: probes.map(p => new THREE.Vector3(p.p[0] + p.offset[0] - p.size[0] / 2, p.p[1] + p.offset[1] - p.size[1] / 2, p.p[2] + p.offset[2] - p.size[2] / 2)) },
      uPMax: { value: probes.map(p => new THREE.Vector3(p.p[0] + p.offset[0] + p.size[0] / 2, p.p[1] + p.offset[1] + p.size[1] / 2, p.p[2] + p.offset[2] + p.size[2] / 2)) },
      uPLod: { value: 0 }, uBounce: { value: name === 'S2' ? 0.38 : 0 }, uCap: { value: name === 'S1' ? 1e9 : 0.2 }, uDark: { value: 1 }, uDarkC: { value: new THREE.Vector3() }, uDarkH: { value: new THREE.Vector3() }, uEnv: { value: new THREE.Vector3() },
    };
    probes.forEach((_, i) => S['tP' + i] = { value: null });
    const fragment = frag(NL, NP);

    // ---- materials ----
    const mk = (m, emis) => {
      const f = m.f, t = m.t, st = m.st?.BaseMap || [1, 1, 0, 0], u = { ...S,
        tBase: t.BaseMap ? this.tex(t.BaseMap, true, WHITE) : { value: WHITE }, tBump: t.BumpMap ? this.tex(t.BumpMap, false, FLAT) : { value: FLAT }, tORM: t.ORM ? this.tex(t.ORM, false, WHITE) : { value: WHITE },
        tHeight: t.Height ? this.tex(t.Height, false, GRAY) : { value: GRAY }, tEmis: t.EmissionMap ? this.tex(t.EmissionMap, true, WHITE) : { value: WHITE },
        uBase: { value: new THREE.Vector3(...(m.c.BaseColor || [1, 1, 1])) }, uEmis: { value: emis || new THREE.Vector3(...(m.c.EmissionColor || [0, 0, 0])) },
        uBump: { value: f.BumpScale ?? 1 }, uRough: { value: f.Rough ?? 1 }, uMetal: { value: f.Metal ?? 0 }, uRelief: { value: t.Height ? (f.Relief ?? 0) : 0 }, uGain: { value: f.Gain ?? 1 },
        uSwitch: { value: f.SwitchHall ?? 0 }, uKeep: { value: /^(S\d_C\d_\d+_\d+_)?source_|^Lens/.test(m.name) ? 1 : 0 }, uST: { value: new THREE.Vector4(...st) } };
      const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: fragment, side: (f.Cull ?? 2) === 0 ? THREE.DoubleSide : THREE.FrontSide });
      mat.name = m.name; this.disposables.push(mat); return mat;
    };
    const mats = U.materials.map(m => m.shader === 'Vault.shader' ? mk(m) : null);
    const own = new Map(), ownMat = (node, slot) => { // per-renderer emission (MaterialPropertyBlock)
      const k = node + ':' + slot; if (!own.has(k)) { const mesh = this.meshes[node], g = U.nodes[node].groups[slot]; if (!mesh || !g) return null; const m = mk(U.materials[g[2]], new THREE.Vector3()); m.uniforms.uEmis.value.copy(mats[g[2]].uniforms.uEmis.value); mesh.material[slot] = m; own.set(k, m); }
      return own.get(k); };
    this.ownMat = ownMat;

    // ---- geometry ----
    const bin = await binP, F = (a, n) => { const b = new THREE.BufferAttribute(new Float32Array(bin, a[0], a[1]), n); return RAW ? b : b.onUpload(drop); }, Q = (a, norm) => new THREE.BufferAttribute(new Int16Array(bin, a[0], a[1]), 4, true).onUpload(drop);
    this.meshes = U.nodes.map(n => {
      const g = new THREE.BufferGeometry(); this.disposables.push(g);
      g.setAttribute('position', F(n.p, 3)); g.setIndex(new THREE.BufferAttribute(n.i16 ? new Uint16Array(bin, n.i[0], n.i[1]) : new Uint32Array(bin, n.i[0], n.i[1]), 1)); if (!RAW) g.index.onUpload(drop);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(...n.bmin), new THREE.Vector3(...n.bmax)); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
      let mesh;
      if (n.local) { // effect mesh kept in object space (Drift)
        g.setAttribute('uv', F(n.uv, 2)); g.setAttribute('aStyle', F(n.uv2, 2));
        const m = new THREE.ShaderMaterial({ uniforms: { uTime: this.uTime ??= { value: 0 } }, vertexShader: DRIFT_VERT, fragmentShader: DRIFT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }); this.disposables.push(m);
        mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 4; const M = n.M, T = n.T;
        mesh.matrixAutoUpdate = false; mesh.matrix.set(-M[0][0], -M[0][1], -M[0][2], -T[0], M[1][0], M[1][1], M[1][2], T[1], M[2][0], M[2][1], M[2][2], T[2], 0, 0, 0, 1);
      } else {
        g.setAttribute('normal', n.q ? Q(n.n) : F(n.n, 3)); g.setAttribute('aTan', n.q ? Q(n.t) : F(n.t, 4)); g.setAttribute('uv', F(n.uv, 2)); g.setAttribute('aUv2', F(n.uv2, 2));
        n.groups.forEach(([a, c], k) => g.addGroup(a, c, k));
        mesh = new THREE.Mesh(g, n.groups.map(x => mats[x[2]] || mats.find(Boolean)));
      }
      mesh.name = n.name; mesh.visible = n.active && n.enabled; this.root.add(mesh); return mesh;
    });

    // ---- lights: ServiceLight + GridSupply drive intensity and emission ----
    this.lights = realtime.map(l => { const sp = l.type === 'spot', co = Math.cos(l.spot * Math.PI / 360), ci = Math.cos(l.inner * Math.PI / 360), inv = 1 / Math.max(ci - co, .001);
      return { src: l, on: l.active && l.enabled, intensity: l.intensity, color: lin(l.color), p: new THREE.Vector3(...l.p), dir: sp ? new THREE.Vector4(-l.dir[0], -l.dir[1], -l.dir[2], inv) : new THREE.Vector4(0, 0, 0, 0), add: sp ? -co * inv : 1, range: l.range, spot: sp, service: false }; });
    /* the lights the bake was made with (group 04, off in the game) light nothing here: they only throw the character shadow where no realtime light reaches, so it falls the way the baked light does. Cycles has no range cutoff, so they are picked by inverse-square up to 30 m */
    this.shadowOnly = U.lights.filter(l => l.group.startsWith('04') && ['point', 'spot', 'area', 'dir'].includes(l.type)).map(l => { const d = new THREE.Vector3(...(l.dir || [0, -1, 0])); if (d.lengthSq() < 1e-6) d.set(0, -1, 0); d.normalize(); const sp = l.type === 'spot', ar = l.type === 'area', co = Math.cos((l.spot || 0) * Math.PI / 360), ci = Math.cos((l.inner || 0) * Math.PI / 360), inv = 1 / Math.max(ci - co, .001);
      return { src: l, shadowOnly: true, sun: l.type === 'dir', on: true, intensity: l.intensity, color: lin(l.color), p: new THREE.Vector3(...l.p), d, dir: sp || ar ? new THREE.Vector4(-d.x, -d.y, -d.z, sp ? inv : 1) : new THREE.Vector4(0, 0, 0, 0), add: sp ? -co * inv : ar ? 0 : 1, range: 30 }; });
    const byIndex = new Map(this.lights.map(l => [l.src.i, l]));
    this.service = U.service.map(s => { const light = byIndex.get(s.light), lens = s.lens != null && this.meshes[s.lens] ? U.nodes[s.lens].groups.map((_, k) => ownMat(s.lens, k)).filter(Boolean) : []; if (light) light.service = true; return { ...s, light, lens }; });
    const G = U.grid; this.grid = G && { ...G, lights: G.lights.map(f => ({ ...f, l: byIndex.get(f.light) })), surfaces: G.surfaces.map(s => ({ ...s, mat: ownMat(s.node, s.slot), mesh: this.meshes[s.node] })) };
    this.reach = 2.5; this.grid?.lights.forEach(f => { if (f.l) f.l.grid = true; }); // authored ranges end the hall luminaires before their light reaches the floor
    this.hasGrid = !!G; if (G) S.uPower.value.set(0, 0, 0, 1);

    // ---- sky / background ----
    const cam0 = U.cameras[0]; this.background = lin(cam0?.bg || [0, 0, 0]);
    const skyM = R.skybox;
    if (skyM?.t?.Sky) { const tex = await new HDRLoader().loadAsync(BASE + 'tex/' + encodeURIComponent(skyM.t.Sky)); tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.wrapS = THREE.RepeatWrapping; tex.generateMipmaps = false; if (!RAW) toRGB9E5(tex); this.disposables.push(tex);
      const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { map: { value: tex } }, vertexShader: DIR_VERT, fragmentShader: SKY_FRAG }); this.disposables.push(m);
      const sky = this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m); sky.renderOrder = -10; sky.frustumCulled = false; sky.onBeforeRender = (r, s, cam) => { sky.position.setFromMatrixPosition(cam.matrixWorld); sky.scale.setScalar(cam.far * 0.9); sky.updateMatrixWorld(); }; this.root.add(sky); }
    const amb = R.ambient.map(lin); this.ambient = amb; if (skyM) S.uEnv.value.set(amb[1].r, amb[1].g, amb[1].b).multiplyScalar(R.reflectionIntensity);

    // ---- baked lighting ----
    const irr = await irrP; if (!RAW && !irr.packed) toRGB9E5(irr); if (!RAW) irr.onUpdate = () => { irr.image.data = null; irr.onUpdate = null; }; /* the GPU has it now */ irr.generateMipmaps = false; irr.minFilter = irr.magFilter = THREE.LinearFilter; irr.needsUpdate = true; S.tIrr.value = irr; this.disposables.push(irr);
    const equi = await probeP; this.equi = equi; this.buildProbes(PROBE_MODE);
    /* a texture whose loader never calls back (e.g. a KTX2 transcoder worker the OS killed for memory) fails the load after 90 s without any texture finishing (a slow 3G link can take a while over one large KTX2), so the player sees an error and a retry instead of a bar stuck at 90 % */
    tLast = Math.max(tLast, performance.now() - 30000); /* the clock counts from when the stage data is in, so a slow bin download never eats into it */
    while (td < this.pending.n) { if (performance.now() - tLast > 90000) throw new Error(`貼圖載入逾時（${td}/${this.pending.n}）`); await new Promise(r => setTimeout(r, 50)); }
    this.setMask(0); onProgress?.(1); return this;
  }

  // lat-long capture -> cube -> GGX-prefiltered mips (Unity: cubemap import with specular convolution)
  buildProbes(mode) {
    const r = this.renderer, pm = new THREE.PMREMGenerator(r), sc = new THREE.Scene(), geo = new THREE.SphereGeometry(5, 64, 32);
    this.pmrem?.forEach(t => t.dispose()); this.pmrem = [];
    this.probes.forEach((p, k) => { const src = this.equi[p.i]; if (!p.sky) { // mean radiance of the upper and lower half of the capture: ambient for characters, which have no lightmap
        const d = src.image.data, w = src.image.width, h = src.image.height, n = d.length / (w * h), f = d instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : x => x, acc = [[0, 0, 0, 0], [0, 0, 0, 0]];
        for (let y = 0; y < h; y += 2) { const cw = Math.cos((y + .5) / h * Math.PI - Math.PI / 2), a = acc[y < h / 2 ? 1 : 0]; for (let x = 0; x < w; x += 2) { const i = (y * w + x) * n; a[0] += Math.min(f(d[i]), 4) * cw; a[1] += Math.min(f(d[i + 1]), 4) * cw; a[2] += Math.min(f(d[i + 2]), 4) * cw; a[3] += cw; } }
        const top = acc[0][3] && acc[0], bot = acc[1]; p.sky = new THREE.Color(top[0] / top[3], top[1] / top[3], top[2] / top[3]); p.ground = new THREE.Color(bot[0] / bot[3], bot[1] / bot[3], bot[2] / bot[3]); } src.minFilter = src.magFilter = THREE.LinearFilter; src.wrapS = THREE.RepeatWrapping; src.generateMipmaps = false; src.needsUpdate = true;
      const m = new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { map: { value: src } }, vertexShader: DIR_VERT, fragmentShader: EQUI_FRAG(mode) }), mesh = new THREE.Mesh(geo, m); sc.add(mesh);
      const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }), cc = new THREE.CubeCamera(0.1, 10, rt); cc.update(r, sc); sc.remove(mesh); m.dispose();
      const out = pm.fromCubemap(rt.texture); rt.dispose(); this.pmrem.push(out); p.env = out.texture; this.shared['tP' + k].value = out.texture; this.shared.uPLod.value = out.texture.mipmaps.length - 1; });
    geo.dispose(); pm.dispose();
  }
  probeAt(x, y, z) { const S = this.shared; for (let k = 0; k < this.probes.length; k++) { const a = S.uPMin.value[k], b = S.uPMax.value[k]; if (x >= a.x && x <= b.x && y >= a.y && y <= b.y && z >= a.z && z <= b.z) return this.probes[k]; } return this.probes[0] || null; }

  // GridSupply.SetMask: bit i = circuit i + 1
  setMask(mask) { this.mask = mask; this.dirty = true; }
  voltage(t) { const K = this.grid.voltage; if (!K.length) return 1; if (t <= K[0][0]) return K[0][1]; let i = this.vi || 0; if (i >= K.length - 1 || K[i][0] > t) i = 0; while (i < K.length - 2 && K[i + 1][0] <= t) i++; this.vi = i;
    const a = K[i], b = K[i + 1]; if (t >= b[0]) return b[1]; const dt = b[0] - a[0], s = (t - a[0]) / dt, s2 = s * s, s3 = s2 * s; if (!isFinite(a[3]) || !isFinite(b[2])) return a[1];
    return (2 * s3 - 3 * s2 + 1) * a[1] + (s3 - 2 * s2 + s) * dt * a[3] + (-2 * s3 + 3 * s2) * b[1] + (s3 - s2) * dt * b[2]; }
  update(dt, clock) {
    this.time += dt; if (this.uTime) this.uTime.value = this.time; const t = clock ?? this.time;
    for (const s of this.service) { const wave = s.ripple ? s.ripple * (2 * noise(3.2 * t + s.light?.src.i) - 1) : 0, gain = s.powered ? 1 + wave : 0;
      if (s.light) { s.light.on = gain > 0 && s.light.src.active; s.light.intensity = s.rated * gain; } for (const m of s.lens) m.uniforms.uEmis.value.set(s.lit[0] * gain, s.lit[1] * gain, s.lit[2] * gain); }
    const G = this.grid; if (G) { const gain = G.flicker && G.voltage.length ? 1 + (Math.min(1, Math.max(0, this.voltage(t % 104))) - 1) * G.depth : 1, live = c => (this.mask & (1 << (c - 1))) !== 0;
      if (this.dirty || gain !== this.lastGain) { this.dirty = false; this.lastGain = gain; this.shared.uPower.value.set(live(1) ? 1 : 0, live(5) ? 1 : 0, live(6) ? 1 : 0, 1);
        for (const f of G.lights) if (f.l) { const on = live(f.circuit); f.l.on = on; f.l.intensity = on ? f.nominal * gain : 0; }
        for (const s of G.surfaces) { const on = live(s.circuit); if (s.fuse && s.mesh) s.mesh.visible = on; if (s.mat) { const k = s.standby + (s.nominal - s.standby) * (on ? gain : 0); s.mat.uniforms.uEmis.value.set(s.tint[0] * k, s.tint[1] * k, s.tint[2] * k); } } } }
  }
  // nearest powered lights fill the fixed shader slots (Forward+ lights every pixel with every light in range)
  assign(focus) {
    const on = this.lights.filter(l => l.on && l.intensity > 0), S = this.shared;
    if (on.length > this.NL) { on.forEach(l => l.score = Math.max(0, l.p.distanceTo(focus) - l.range)); on.sort((a, b) => a.score - b.score); on.length = this.NL; }
    /* the character shadows: each light's place in the shadow list (its atlas tile), how far it reaches and which way it points (world.js picks them and draws the tiles) */
    { const sh = this.shLights || []; S.uShN.value = sh.length; sh.forEach((l, j) => { const rg = l.shadowOnly ? 0 : l.range * (l.grid ? this.reach : 1);
        S.uShP.value[j].set(l.p.x, l.p.y, l.p.z, l.shD || 0); S.uShR.value[j].w = rg ? 1 / (rg * rg) : 0; if (l.shadowOnly) S.uShD.value[j].set(0, 0, 0, 1); else S.uShD.value[j].set(l.dir.x * l.dir.w, l.dir.y * l.dir.w, l.dir.z * l.dir.w, l.add); });
      const want = sh.filter(l => !l.shadowOnly && l.on && l.intensity > 0); /* a light that has just gone out keeps its shadow fading, but has no light to take away and gets no slot */ for (const l of want) if (!on.includes(l)) { /* a shadow-casting realtime light always gets a light slot, in place of the farthest one without a shadow */ for (let i = on.length - 1; i >= 0; i--) if (!want.includes(on[i])) { on[i] = l; break; } } }
    this.live = on;
    for (let i = 0; i < this.NL; i++) { const l = on[i]; if (!l) { S.uLPos.value[i].set(0, 0, 0, 1e6); S.uLCol.value[i].set(0, 0, 0); S.uLSh.value[i >> 2].setComponent(i & 3, -1); continue; }
      S.uLSh.value[i >> 2].setComponent(i & 3, this.shLights?.indexOf(l) ?? -1);
      const rg = l.range * (l.grid ? this.reach : 1); S.uLPos.value[i].set(l.p.x, l.p.y, l.p.z, 1 / (rg * rg)); S.uLCol.value[i].set(l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity); S.uLDir.value[i].copy(l.dir); S.uLAdd.value[i] = l.add; }
  }
  dispose() { this.disposables.forEach(d => d.dispose()); this.pmrem?.forEach(t => t.dispose()); this.equi?.forEach(t => t.dispose()); }
}
// smooth value noise in [0,1], stands in for Mathf.PerlinNoise along one axis
function noise(x) { const i = Math.floor(x), f = x - i, h = n => { const s = Math.sin(n * 127.1 + 19.2 * 311.7) * 43758.5453; return s - Math.floor(s); }, u = f * f * (3 - 2 * f); return h(i) * (1 - u) + h(i + 1) * u; }

// the authored spindrift (S3 room A) as a stand-alone mesh for stages that have none; spans x -17.9..-12.1, z -10..0
export async function loadDrift(stage) {
  const [n, bin] = await Promise.all([fetch('/assets/u/drift.json').then(r => r.json()), fetch('/assets/u/drift.bin').then(r => r.arrayBuffer())]);
  const F = (a, k) => new THREE.BufferAttribute(new Float32Array(bin, a[0], a[1]), k), g = new THREE.BufferGeometry();
  g.setAttribute('position', F(n.p, 3)); g.setAttribute('uv', F(n.uv, 2)); g.setAttribute('aStyle', F(n.uv2, 2)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, n.i[0], n.i[1]), 1));
  const m = new THREE.ShaderMaterial({ uniforms: { uTime: stage.uTime ??= { value: 0 } }, vertexShader: DRIFT_VERT, fragmentShader: DRIFT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  stage.disposables.push(g, m); const M = n.M, T = n.T, base = new THREE.Matrix4().set(-M[0][0], -M[0][1], -M[0][2], -T[0], M[1][0], M[1][1], M[1][2], T[1], M[2][0], M[2][1], M[2][2], T[2], 0, 0, 0, 1);
  const mk = (cx, cz) => { const d = new THREE.Mesh(g, m); d.frustumCulled = false; d.renderOrder = 4; d.matrixAutoUpdate = false; d.matrix.copy(base); d.matrix.elements[12] += cx + 15; d.matrix.elements[14] += cz + 5; return d; };
  /* many copies of the volume in one draw call; each entry is [x, z, height above the floor] */
  mk.field = list => { const d = new THREE.InstancedMesh(g, m, list.length), t = new THREE.Matrix4(); d.frustumCulled = false; d.renderOrder = 4;
    list.forEach(([cx, cz, y], i) => { t.copy(base); t.elements[12] += cx + 15; t.elements[13] += y; t.elements[14] += cz + 5; d.setMatrixAt(i, t); }); stage.disposables.push(d); return d; };
  return mk;
}
