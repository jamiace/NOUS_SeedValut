import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Stage, ktxLoader, SH_MAX, SH_COLS, SH_ROWS, SH_TILE } from './vault.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const charCache = new Map();
export const ANIM = { idle: 0, walk: 1, run: 2, press: 3, valve: 4, computer: 5, call: 6, startled: 7, cheer: 8 };
const ANIM_RX = [/idle/i, /walk/i, /run|jog/i, /press/i, /valve/i, /computer/i, /callout/i, /startled/i, /jump/i];
const CEIL = { S1: 30, S2: 4.6, S3: 5.6, S4: 9 }; // orbit camera stays under the ceiling
const TRIM = { S1: 1.1, S2: 1, S3: 1.45, S4: 1.4 }; // exposure trim ahead of the view transform
const QUAD_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

// Port of the project's PolarAir renderer feature: contact occlusion, floor reflection trace, in-scattering from powered service lights.
const AIR_FRAG = /* glsl */`
uniform sampler2D tColor, tDepth, tRefl; uniform mat4 uInvVP, uVP, uReflVP; uniform float uRefl; uniform vec3 uCam; uniform vec4 uPower; uniform vec4 uNVPos[4]; uniform vec3 uNVCol[4]; uniform int uNVCount;
uniform float uP11, uNear, uFar; uniform vec2 uRes; uniform vec4 uSsr; varying vec2 vUv;
vec3 scenePoint(vec2 uv, float raw) { vec4 h = uInvVP * vec4(uv * 2. - 1., raw * 2. - 1., 1.); return h.xyz / h.w; }
float eyeDepth(float raw) { return 2. * uNear * uFar / (uFar + uNear - (raw * 2. - 1.) * (uFar - uNear)); }
vec3 at(vec2 uv) { return scenePoint(uv, texture2D(tDepth, uv).r); }
/* a NaN or Inf in the scene buffer (a shader dividing by ~0, a half-float overflow) would be smeared over the whole frame by the bloom: this is the first pass that reads the
   buffer, so it zeroes NaN/Inf here by their bit pattern (compilers may fold isnan away) and caps the rest at the half-float range. texelFetch: a filtered read would mix an Inf into its neighbours */
vec3 finite(vec3 c) { bvec3 bad = equal(floatBitsToUint(c) & 0x7f800000u, uvec3(0x7f800000u)); return mix(min(c, vec3(6e4)), vec3(0.), bad); } /* the bvec mix selects per component, no arithmetic: NaN * 0 would still be NaN */
void main() {
  vec2 uv = vUv; vec4 src = texelFetch(tColor, ivec2(gl_FragCoord.xy), 0); src.rgb = finite(src.rgb); float raw = texture2D(tDepth, uv).r; vec3 pos = scenePoint(uv, raw);
  if (uPower.w > .5 && uPower.x < .5) { gl_FragColor = src; return; }
  vec3 ray = normalize(pos - uCam); float len = min(24., length(pos - uCam));
  vec3 n = vec3(0.);
  if (raw < 1.) { vec2 e = 1. / uRes; vec3 l = pos - at(uv - vec2(e.x, 0.)), r = at(uv + vec2(e.x, 0.)) - pos, d = pos - at(uv - vec2(0., e.y)), u = at(uv + vec2(0., e.y)) - pos;
    n = normalize(cross(dot(l, l) < dot(r, r) ? l : r, dot(d, d) < dot(u, u) ? d : u)); if (dot(n, ray) > 0.) n = -n; }
  float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00583))));
  if (len < 16. && dot(n, n) > .45) {
    float ao = 0.; float radius = clamp(.125 * uP11 / max(.5, len), .002, .05); vec2 dir = vec2(.938, .347);
    for (int a = 0; a < 8; a++) {
      dir = vec2(-.737 * dir.x - .676 * dir.y, .676 * dir.x - .737 * dir.y);
      vec2 duv = clamp(uv + dir * radius * (.16 + .11 * float(a)) * vec2(uRes.y / uRes.x, 1.), 0., 1.);
      vec3 delta = at(duv) - pos; float r2 = dot(delta, delta);
      ao += clamp((dot(delta, n) - .008) * inversesqrt(max(.0001, r2)) - .09, 0., 1.) * clamp(1. - r2 * 9., 0., 1.);
    }
    src.rgb *= 1. - min(.27, ao * .125) * (1. - smoothstep(9., 16., len));
  }
  if (abs(pos.y) < .031 && n.y > .79 && uRefl > .5) { // mirror image of the scene below the floor plane: fixtures and off-screen lights included
    vec4 h = uReflVP * vec4(pos.x, 0., pos.z, 1.); vec2 suv = h.xy / h.w * .5 + .5;
    float gloss = smoothstep(uSsr.x, uSsr.y, src.a), g = 1. - clamp(-ray.y, 0., 1.), blur = (1. - src.a) * uSsr.z * .3 / max(1., len * .25);
    vec3 refl = vec3(0.); for (int s = 0; s < 16; s++) { float an = (float(s) + jitter) * 2.39996, rr = sqrt((float(s) + .5) / 16.); refl += min(finite(texture2D(tRefl, clamp(suv + vec2(cos(an) * uRes.y / uRes.x, sin(an)) * blur * rr, 0., 1.)).rgb), vec3(8.)); }
    src.rgb = mix(src.rgb, refl / 16., uSsr.w * gloss * g * g * (1. - smoothstep(16., 22., len)));
  }
  float stepLength = len / 12.; vec3 sum = vec3(0.);
  for (int k = 0; k < 12; k++) { vec3 q = uCam + ray * ((float(k) + jitter) * stepLength);
    for (int j = 0; j < 4; j++) { if (j >= uNVCount) break; vec3 toLight = uNVPos[j].xyz - q; float dist2 = dot(toLight, toLight), att = clamp(1. - dist2 * uNVPos[j].w, 0., 1.), phase = .58 + .42 * clamp(dot(normalize(toLight), ray), 0., 1.);
      sum += uNVCol[j] * phase * att * att / (.29 + dist2); } }
  gl_FragColor = vec4(src.rgb + sum * .011 * stepLength, src.a);
}`;
// URP post stack as set in Settings/Grade*.asset: vignette -> post exposure -> contrast and saturation in ACEScc -> ACES tonemap -> sRGB
const GRADE_FRAG = /* glsl */`
precision highp sampler3D; uniform sampler3D tLut; uniform float uLut, uLo, uHi, uN, uTrim;
uniform sampler2D tColor; uniform float uExp, uContrast, uSat, uVigI, uVigS; varying vec2 vUv;
const mat3 TO_AP1 = mat3(.61319, .07021, .02062, .33951, .91634, .10957, .04737, .01345, .86961);
const mat3 FROM_AP1 = mat3(1.70505, -.13026, -.02400, -.62179, 1.14080, -.12897, -.08326, -.01055, 1.15297);
const mat3 ACES_IN = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
const mat3 ACES_OUT = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
float toCC(float x) { return x <= 0. ? -.3584474886 : x < .000030517578125 ? (log2(.0000152587890625 + x * .5) + 9.72) / 17.52 : (log2(x) + 9.72) / 17.52; }
float fromCC(float x) { return x < -.3013698630 ? (exp2(x * 17.52 - 9.72) - .0000152587890625) * 2. : exp2(x * 17.52 - 9.72); }
void main() {
  vec3 c = max(texture2D(tColor, vUv).rgb, vec3(0.));
  vec2 d = abs(vUv - .5) * uVigI * 3.; c *= pow(clamp(1. - dot(d, d), 0., 1.), uVigS * 5.);
  if (uLut > .5) { // the source scenes' own view transform (AgX look + exposure), exported from the .blend as a LUT
    vec3 t = clamp((log2(max(c * uTrim, vec3(1e-7))) - uLo) / (uHi - uLo), 0., 1.); c = texture(tLut, t * (uN - 1.) / uN + .5 / uN).rgb;
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.; gl_FragColor = vec4(c, 1.); return; }
  c *= uExp;
  vec3 a = TO_AP1 * c, cc = vec3(toCC(a.r), toCC(a.g), toCC(a.b)); cc = (cc - .4135884) * uContrast + .4135884; a = vec3(fromCC(cc.r), fromCC(cc.g), fromCC(cc.b));
  float l = dot(a, vec3(.272229, .674082, .0536895)); a = max(l + (a - l) * uSat, vec3(0.));
  c = ACES_IN * (FROM_AP1 * a); c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081); c = clamp(ACES_OUT * c, 0., 1.);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
  gl_FragColor = vec4(c, 1.);
}`;

export function textSprite(text, { color = '#e8f1f3', bg = 'rgba(11,22,28,.82)', border = '#2b4450', size = 30, scale = 1 } = {}) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const font = `600 ${size}px "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif`;
  g.font = font; const w = Math.ceil(g.measureText(text).width) + 28, h = size + 22;
  c.width = w * 2; c.height = h * 2; g.scale(2, 2); g.font = font;
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = border; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
  g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(text, 14, h / 2 + 1);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(w / h * 0.3 * scale, 0.3 * scale, 1); s.renderOrder = 10; s.userData.text = text; return s;
}

// The app's own frame: on a phone held upright the page is turned a quarter by CSS (html.rot), so its width is the viewport's height and pointer deltas turn with it.
export const view = { rot: false, get w() { return this.rot ? innerHeight : innerWidth; }, get h() { return this.rot ? innerWidth : innerHeight; }, d(dx, dy) { return this.rot ? [dy, -dx] : [dx, dy]; } };
/* baked lamps (vault.js shadowOnly) are listed in Cycles-derived units: tools/props/bake_light.mjs found the stage lightmaps hold about 1.09 x intensity / d² of them
   (3.44 / π), the same scale the shader gives a realtime light (intensity × attenuation), so this puts both kinds on one footing when picking shadow casters */
const BAKED_LAMP = 1.09;
/* the same fit gave the bake's directional light a scale of 0 (it adds next to nothing to the lightmaps where it was measured), so the sky throws no character shadow; only the lamps do */
const BAKED_SUN = 0;
/* three's own materials (characters, props) write half-float colour too: cap them below the half-float maximum so a hot specular highlight stays a highlight and never becomes Inf */
THREE.ShaderChunk.opaque_fragment = 'outgoingLight = min(outgoingLight, vec3(6e4));\n' + THREE.ShaderChunk.opaque_fragment;
export class World {
  constructor(canvas) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    loader.setKTX2Loader(ktxLoader(r)); // character textures are KTX2 as well
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5)); r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.NoToneMapping;
    try { this.perf = perfMeter(r, new URLSearchParams(location.search).has('perf')); } catch (e) { console.warn('perf', e); } // frame rate is always shown; ?perf adds the detail
    this.noMirrorAll = new URLSearchParams(location.search).has('nomirror'); // test switch
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x000000);
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 300);
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4) });
    this.rtB = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.air = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: AIR_FRAG, depthTest: false, depthWrite: false, uniforms: { tColor: { value: this.rt.texture }, tDepth: { value: this.rt.depthTexture }, uInvVP: { value: new THREE.Matrix4() }, uVP: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() },
      uPower: { value: new THREE.Vector4() }, uNVPos: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uNVCol: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) }, uNVCount: { value: 0 }, uP11: { value: 1 }, uNear: { value: 0.1 }, uFar: { value: 300 }, uRes: { value: new THREE.Vector2(4, 4) }, uSsr: { value: new THREE.Vector4(0.45, 0.72, 0.3, 0.34) }, tRefl: { value: null }, uReflVP: { value: new THREE.Matrix4() }, uRefl: { value: 0 } } }));
    /* character shadows: for the two realtime lights that matter most to the characters, the distance from the light to the nearest character (characters only, layer 1) */
    /* one tile per shadow-casting light. r = distance to the nearest character, g = distance to the nearest wall (the stage's own walls, layer 2): a character only shadows what the light can reach past the walls.
       Both are kept with MIN blending (no depth buffer), so the walls do not hide a character from r and the characters do not hide a wall from g */
    this.shRT = new THREE.WebGLRenderTarget(SH_COLS * SH_TILE, SH_ROWS * SH_TILE, { type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.shCam = new THREE.PerspectiveCamera(); this.shCam.layers.set(1); this.shPick = []; this.noShadow = new URLSearchParams(location.search).has('noshadow');
    const minBlend = { blending: THREE.CustomBlending, blendEquation: THREE.MinEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false };
    this.shMat = new THREE.ShaderMaterial({ uniforms: { uLp: { value: new THREE.Vector3() } }, side: THREE.DoubleSide, ...minBlend,
      vertexShader: '#include <common>\n#include <skinning_pars_vertex>\nvarying vec3 vWp;\nvoid main(){\n#include <skinbase_vertex>\n#include <begin_vertex>\n#include <skinning_vertex>\nvec4 w = modelMatrix * vec4(transformed, 1.); vWp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec3 uLp; varying vec3 vWp; void main(){ gl_FragColor = vec4(length(vWp - uLp), 1e4, 1e4, 1.); }' });
    /* the walls change only when something in them moves (a door, a prop), so each light keeps its wall map in its own slot of a second atlas and redraws it only when its view or the walls change;
       every frame it is copied into the g channel of the light's tile */
    this.shWallMat = new THREE.ShaderMaterial({ uniforms: this.shMat.uniforms, side: THREE.DoubleSide, ...minBlend,
      vertexShader: 'varying vec3 vWp;\nvoid main(){ vec4 w = modelMatrix * vec4(position, 1.); vWp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec3 uLp; varying vec3 vWp; void main(){ gl_FragColor = vec4(length(vWp - uLp), 0., 0., 1.); }' });
    this.shWRT = new THREE.WebGLRenderTarget(SH_COLS * SH_TILE, SH_ROWS * SH_TILE, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.shBlit = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, ...minBlend, uniforms: { tW: { value: this.shWRT.texture }, uSlot: { value: new THREE.Vector4() } },
      fragmentShader: 'uniform sampler2D tW; uniform vec4 uSlot; varying vec2 vUv; void main(){ gl_FragColor = vec4(1e4, texture2D(tW, uSlot.xy + vUv * uSlot.zw).r, 1e4, 1.); }' }));
    this.shSlot = new Map(); this.shSlotBy = []; this.shWalls = []; /* shSlotBy[k]: the light whose walls slot k holds now */
    this.rtR = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }); this.vcam = new THREE.PerspectiveCamera(); this.air.material.uniforms.tRefl.value = this.rtR.texture;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.24, 0, 1.0);
    this.grade = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: GRADE_FRAG, depthTest: false, depthWrite: false, uniforms: { tColor: { value: this.rtB.texture }, uExp: { value: 1 }, uContrast: { value: 1 }, uSat: { value: 1 }, uVigI: { value: 0 }, uVigS: { value: 0.5 }, tLut: { value: null }, uLut: { value: 0 }, uLo: { value: -13 }, uHi: { value: 7 }, uN: { value: 48 }, uTrim: { value: 1 } } }));
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0); this.scene.add(this.hemi); // dynamic objects only; the environment uses its bake
    this.pool = Array.from({ length: 6 }, () => { const p = new THREE.PointLight(0xffffff, 0, 10, 2); this.scene.add(p); return p; });
    this.spots = Array.from({ length: 3 }, () => { const s = new THREE.SpotLight(0xffffff, 0, 10, 1, 0.5, 2); this.scene.add(s, s.target); return s; });
    this.cam = { yaw: 0, pitch: 0.42, dist: 5, cur: 5 }; /* orbit camera: 5 m by default, 0.7–8 m, pitch 5°–45° */
    this.colliders = []; this.avatars = new Map(); this.stage = null; this.stageRoot = null; this.dyn = new THREE.Group(); this.scene.add(this.dyn);
    this.lampGate = () => true; this.lampT = 0; this.lm = true; this.markers = []; this.tweens = []; this.pivots = new Map();
    this.resize(); addEventListener('resize', () => this.resize());
    this.bindCamera(canvas);
  }
  resize() { const w = view.w, h = view.h, r = this.renderer; r.setSize(w, h, false); const s = r.getDrawingBufferSize(new THREE.Vector2());
    this.rt.setSize(s.x, s.y); this.rtB.setSize(s.x, s.y); this.rtR.setSize(Math.ceil(s.x * 0.75), Math.ceil(s.y * 0.75)); this.bloom.setSize(s.x, s.y); this.air.material.uniforms.uRes.value.copy(s); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  bindCamera(el) {
    let drag = null;
    el.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => { if (!drag) return; const [dx, dy] = view.d(e.clientX - drag[0], e.clientY - drag[1]); this.cam.yaw -= dx * 0.005; this.cam.pitch = Math.min(0.7854, Math.max(0.0873, this.cam.pitch + dy * 0.004)); drag = [e.clientX, e.clientY]; });
    const up = () => drag = null; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => { this.cam.dist = Math.min(8, Math.max(0.7, this.cam.dist + Math.sign(e.deltaY) * 0.5)); e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---------- stage ----------
  async loadStage(name, data, onProgress) {
    this.clearStage(); this.name = name; this.data = data;
    const st = new Stage(this.renderer); try { await st.load(name, onProgress); } catch (e) { try { st.dispose(); } catch (_) { /* half-built: dispose what it holds */ } throw e; } /* a failed load frees what it built, so a retry on a phone short of memory does not stack a second copy */ this.stage = st; const U = st.U;
    this.noMirror = this.noMirrorAll || name === 'S1'; // S1 is snow: no floor reflection pass (art direction)
    this.stageRoot = st.root; this.scene.add(st.root); this.scene.background = st.background;
    /* what stops a lamp's light, for character shadows (layer 2): the buildings, the snow banks and the props standing in them. Not the decks (flat floors, they only receive), not ice, glass, decals, signs or light strips
       (light passes, or they sit on the lamp), not the cliffs and rocks round the edge, not the lamps' own fittings, and not what players carry (it moves with them) */
    this.shWalls = []; this.shSlot = new Map(); this.shSlotBy = []; const skipCls = /^(deck|ice|glass|stripe|shine)$/, carried = /^(Heater|Crowbar|rusted_spade|Battery|Cargo\d+|Slot\d+|Scanner)/i, edge = /^(rock_face|coastal_cliff|sconce|bus)_/;
    st.root.traverse(o => { if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || !o.name || o.layers.isEnabled(1)) return; const mt = Array.isArray(o.material) ? o.material[0] : o.material; if (mt && (mt.transparent || mt.depthWrite === false)) return;
      const n = o.name, mg = /^merged\.(.*)$/.exec(n); let ok;
      if (mg) ok = mg[1].startsWith('source_') ? !edge.test(mg[1].slice(7)) : !skipCls.test(mg[1].split('_')[0]) && !/sign/i.test(mg[1]);
      else { const part = /^([^.]+)\.([A-Za-z]+)$/.exec(n); ok = part ? !skipCls.test(part[2]) && part[2] !== 'sign' && !carried.test(part[1]) : /__\d+$/.test(n) && !edge.test(n) && !carried.test(n); }
      if (ok) { o.layers.enable(2); this.shWalls.push(o); } });
    const g = U.grade, ca = g.ColorAdjustments || {}, u = this.grade.material.uniforms;
    u.uExp.value = 2 ** (ca.postExposure || 0); u.uContrast.value = 1 + (ca.contrast || 0) / 100; u.uSat.value = 1 + (ca.saturation || 0) / 100; u.uVigI.value = g.Vignette?.intensity || 0; u.uVigS.value = g.Vignette?.smoothness || 0.5;
    const b = g.Bloom || { intensity: 0, threshold: 1, scatter: 0.7 }; this.bloom.strength = b.intensity; this.bloom.threshold = b.threshold; this.bloom.radius = 0; const k = [1, .8, .6, .4, .2].map((w, i) => w * b.scatter ** i), sum = k.reduce((a, c) => a + c, 0);
    this.bloom.compositeMaterial.uniforms.bloomFactors.value = k.map(w => w / sum); // energy-preserving pyramid like URP's, spread set by scatter
    await this.loadLut(name);
    this.hemi.color.copy(st.ambient[0]); this.hemi.groundColor.copy(st.ambient[2]); this.hemi.intensity = Math.PI;
    this.colliders = data.colliders.map(c => this.mkCollider(c.n, c.p[0], c.p[2], c.d[0], c.d[2], c.yaw, c.p[1] - c.d[1] / 2, c.p[1] + c.d[1] / 2));
    /* the floors one can stand on (shed floors, 0.094 m): they are in the scene's own collider list, not in stages.json, which keeps only what blocks walking */
    this.floors = (st.U?.colliders || []).filter(c => c.active !== false && !c.trigger && /^CabinFloor/.test(c.n) && c.p[1] + c.d[1] / 2 <= 0.3) /* by name: S4's fork tines (0.231 m) are low boxes too, and not a floor */.map(c => this.mkCollider(c.n, c.p[0], c.p[2], c.d[0], c.d[2], c.yaw, c.p[1] - c.d[1] / 2, c.p[1] + c.d[1] / 2));
    this.lampT = 0;
  }
  async loadLut(name) { // 3D LUT strip: column = B*n + R, row = G (top row = brightest)
    const u = this.grade.material.uniforms; u.uLut.value = 0;
    try { const info = this.lutInfo ??= await (await fetch('assets/lut/lut.json')).json(), N = info.n; if (!info[name]) return;
      const img = await new THREE.ImageLoader().loadAsync(`assets/lut/${name}_lut.png`), c = document.createElement('canvas'); c.width = N * N; c.height = N;
      const g = c.getContext('2d', { colorSpace: 'srgb' }); g.drawImage(img, 0, 0); const px = g.getImageData(0, 0, N * N, N).data, d = new Uint8Array(N * N * N * 4);
      for (let b = 0; b < N; b++) for (let gi = 0; gi < N; gi++) for (let r = 0; r < N; r++) { const si = ((N - 1 - gi) * N * N + b * N + r) * 4, di = (b * N * N + gi * N + r) * 4; d[di] = px[si]; d[di + 1] = px[si + 1]; d[di + 2] = px[si + 2]; d[di + 3] = 255; }
      const t = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
      u.tLut.value?.dispose(); u.tLut.value = t; u.uLo.value = info.lo; u.uHi.value = info.hi; u.uN.value = N; u.uLut.value = 1; u.uTrim.value = TRIM[name] ?? 1; } catch (e) { console.warn('lut', e); }
  }
  setCircuits(on) { if (!this.stage) return; let m = 0; for (let c = 1; c <= 6; c++) if (on(c)) m |= 1 << (c - 1); this.stage.setMask(m); this.lampT = 0; }
  clearStage() {
    if (this.stage) { this.scene.remove(this.stage.root); this.stage.dispose(); }
    this.stage = null; this.stageRoot = null; this.shWalls = []; this.shSlot = new Map(); this.shSlotBy = []; this.dyn.clear(); this.pivots = new Map(); this.colliders = []; this.floors = []; this.tweens = []; this.markers = []; this.lampGate = () => true;
    this.pool?.forEach(p => p.intensity = 0); this.spots?.forEach(p => p.intensity = 0); this.scene.environment = null;
  }
  mkCollider(n, x, z, w, d, yaw = 0, y0 = 0, y1 = 3) { const a = yaw * Math.PI / 180; return { n, x, z, hw: w / 2, hd: d / 2, c: Math.cos(a), s: Math.sin(a), y0, y1 }; }
  addCollider(...a) { this.removeCollider(a[0]); this.colliders.push(this.mkCollider(...a)); }
  removeCollider(n) { this.colliders = this.colliders.filter(c => c.n !== n); }
  nodes(prefix) { const out = []; for (const c of this.stageRoot.children) if (c.name.startsWith(prefix)) out.push(c); return out; }
  // group all nodes sharing a prefix under a pivot placed at their combined centre (cached)
  pivot(prefix) {
    if (this.pivots.has(prefix)) return this.pivots.get(prefix);
    const ns = this.nodes(prefix); if (!ns.length) return null;
    const box = new THREE.Box3(); ns.forEach(n => box.expandByObject(n));
    const g = new THREE.Group(); box.getCenter(g.position); g.position.y = box.min.y; g.userData.home = g.position.clone(); g.userData.size = box.getSize(new THREE.Vector3());
    this.stageRoot.add(g); ns.forEach(n => g.attach(n)); this.pivots.set(prefix, g); return g;
  }
  tween(obj, prop, to, sec) { const from = {}; for (const k in to) from[k] = obj[prop][k]; this.tweens = this.tweens.filter(t => !(t.obj === obj && t.prop === prop)); this.tweens.push({ obj, prop, from, to, t: 0, sec }); }
  setMarkers(list) { // [{x,y,z,color}]
    while (this.markers.length < list.length) { const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), new THREE.MeshBasicMaterial({ color: 0xf5b041, depthTest: false, transparent: true, opacity: 0.9 })); m.renderOrder = 9; this.dyn.add(m); this.markers.push(m); }
    this.markers.forEach((m, i) => { const d = list[i]; m.visible = !!d; if (d) { m.position.set(d.x, d.y ?? 1.5, d.z); m.material.color.set(d.color || 0xf5b041); m.userData.base = d.y ?? 1.5; } });
  }

  // ---------- collision ----------
  moveCircle(x, z, r) {
    for (let it = 0; it < 2; it++) for (const b of this.colliders) {
      if (b.y0 > 1.7 || b.y1 < 0.25) continue;
      const dx = x - b.x, dz = z - b.z; const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      const cx = Math.max(-b.hw, Math.min(b.hw, lx)), cz = Math.max(-b.hd, Math.min(b.hd, lz));
      let ox = lx - cx, oz = lz - cz; const d2 = ox * ox + oz * oz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) { const d = Math.sqrt(d2), k = (r - d) / d; ox *= k; oz *= k; }
      else { const px = b.hw - Math.abs(lx), pz = b.hd - Math.abs(lz); if (px < pz) { ox = (lx < 0 ? -1 : 1) * (px + r); oz = 0; } else { oz = (lz < 0 ? -1 : 1) * (pz + r); ox = 0; } }
      x += ox * b.c + oz * b.s; z += -ox * b.s + oz * b.c;
    }
    return [x, z];
  }
  /* top of the floor boxes under x, z (the shed floors stand 0.094 m proud of the snow); 0 on open ground */
  groundAt(x, z) { let g = 0; for (const b of this.floors || []) { const dx = x - b.x, dz = z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c; if (Math.abs(lx) <= b.hw && Math.abs(lz) <= b.hd) g = Math.max(g, b.y1); } return g; }
  blocked(x, y, z) { for (const b of this.colliders) { if (y < b.y0 || y > b.y1) continue; const dx = x - b.x, dz = z - b.z; const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c; if (Math.abs(lx) < b.hw + 0.2 && Math.abs(lz) < b.hd + 0.2) return true; } return false; }

  // ---------- frame ----------
  update(dt, focus) {
    const t = performance.now() / 1000, st = this.stage, cam = this.camera;
    for (const a of this.avatars.values()) a.update(dt);
    this.afterAvatars?.(dt); /* things that follow a hand (held items) are placed here, once this frame's pose is in */
    this.tweens = this.tweens.filter(w => { w.t = Math.min(1, w.t + dt / w.sec); const e = w.t * w.t * (3 - 2 * w.t); for (const k in w.to) w.obj[w.prop][k] = w.from[k] + (w.to[k] - w.from[k]) * e; return w.t < 1; });
    for (const m of this.markers) if (m.visible) { m.position.y = m.userData.base + Math.sin(t * 2.4 + m.position.x) * 0.07; m.rotation.y = t * 1.5; }
    if (focus) {
      const c = this.cam, tx = focus.x, ty = 1.45, tz = focus.z;
      const dir = new THREE.Vector3(Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), Math.cos(c.yaw) * Math.cos(c.pitch));
      let d = c.dist; const maxY = (CEIL[this.name] ?? 30) - 0.3;
      if (dir.y * d + ty > maxY) d = (maxY - ty) / dir.y;
      for (let s = 0.6; s <= d; s += 0.3) if (this.blocked(tx + dir.x * s, ty + dir.y * s, tz + dir.z * s)) { d = Math.max(0.7, s - 0.35); break; }
      c.cur += (d - c.cur) * Math.min(1, dt * (d < c.cur ? 18 : 5));
      cam.position.set(tx + dir.x * c.cur, ty + dir.y * c.cur, tz + dir.z * c.cur); cam.up.set(0, 1, 0); cam.lookAt(tx, ty, tz);
    }
    if (st && this.debugView != null) { const v = st.U.cameras[this.debugView]; if (v) { cam.position.set(...v.p); cam.up.set(...v.up); cam.lookAt(v.p[0] + v.dir[0], v.p[1] + v.dir[1], v.p[2] + v.dir[2]); if (Math.abs(cam.fov - v.fov) > 0.01) { cam.fov = v.fov; cam.updateProjectionMatrix(); } } }
    if (!st) return;
    st.update(dt, t);
    const eye = focus && this.debugView == null ? new THREE.Vector3(focus.x, 1.2, focus.z) : cam.position;
    this.pickShadowLights(dt); st.assign(eye); this.mirrorLights(eye);
    const r = this.renderer, A = this.air.material.uniforms; cam.updateMatrixWorld(); if (this.perf) this.perf.begin(r);

    this.renderShadows();
    this.renderMirror(cam);
    r.setRenderTarget(this.rt); r.render(this.scene, cam);
    A.uVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); A.uInvVP.value.copy(A.uVP.value).invert(); A.uCam.value.copy(cam.position); A.uPower.value.copy(st.shared.uPower.value);
    A.uP11.value = cam.projectionMatrix.elements[5]; A.uNear.value = cam.near; A.uFar.value = cam.far;
    let n = 0; for (const s of st.service) { const l = s.light; if (n >= 4 || !l || !l.on || l.spot || !s.powered) continue; A.uNVPos.value[n].set(l.p.x, l.p.y, l.p.z, 1 / Math.max(.01, l.range * l.range)); A.uNVCol.value[n].set(l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity); n++; } A.uNVCount.value = this.noAir ? 0 : n;
    r.setRenderTarget(this.rtB); this.air.render(r);
    if (this.bloom.strength > 0 && !this.noBloom) this.bloom.render(r, null, this.rtB, dt, false);
    r.setRenderTarget(null); this.grade.render(r); if (this.perf) this.perf.end(r);
  }
  /* which lights throw the character shadows, and how dark: every light that lights a character throws one (realtime or baked alike, counting only the part of the body
     it can see past the stage's collision boxes: a lamp behind a wall or the sky under a roof throws nothing). Each shadow is as dark as that light's share of all the light
     on the character it lights the most, k = s / Σs: one lamp alone gives the full shadow, two equal lamps half each. That depends only on where everyone stands now
     (not on the way they walked there) and changes smoothly as they move: the darkness eases toward its value both ways, so a light that steps behind a wall corner
     or drops out fades away over a fraction of a second instead of snapping off. A light giving under 1 % is left out, faded to nothing over 1–3 %; more than SH_MAX: the weakest go */
  pickShadowLights(dt) { const st = this.stage, As = [...this.avatars.values()].filter(a => a.group.visible && a.model), v = new THREE.Vector3(); st.shLights = []; if (this.noShadow || !As.length) { this.shPick = []; this.shJobs = null; return; }
    const mid = new THREE.Vector3(); for (const a of As) mid.add(v.set(a.x, 0.95, a.z)); mid.multiplyScalar(1 / As.length);
    const S = st.shared, dkH = S.uDarkH?.value, dkC = S.uDarkC?.value, inDark = p => dkH && dkH.x > 0 && Math.abs(p.x - dkC.x) < dkH.x + 0.5 && Math.abs(p.y - dkC.y) < dkH.y + 0.5 && Math.abs(p.z - dkC.z) < dkH.z + 0.5;
    /* per light: the light it puts on each character (its falloff and spot cone, times the share of the body it sees), and near = the characters close enough to get its shadow drawn;
       a directional light sits 40 m up its beam */
    const score = l => { if (l.sun) l.p.copy(mid).addScaledVector(l.d, -40); const rg = l.sun ? 60 : l.range * (l.grid ? st.reach : 1), gain = l.intensity * (l.shadowOnly ? (l.sun ? BAKED_SUN : BAKED_LAMP) : 1) * (0.2126 * l.color.r + 0.7152 * l.color.g + 0.0722 * l.color.b), on = new Map(), near = [];
      for (const a of As) { v.set(l.p.x - a.x, l.p.y - 0.9, l.p.z - a.z); const d2 = v.lengthSq(), f = d2 / (rg * rg); if (f >= 1.2) continue; near.push(a); if (f >= 1) continue; const sm = (1 - f * f) ** 2; v.multiplyScalar(1 / Math.sqrt(d2));
        const sa = Math.min(1, Math.max(0, (l.dir.x * v.x + l.dir.y * v.y + l.dir.z * v.z) * l.dir.w + l.add)), sc = gain * (l.sun ? 1 : sm * sa * sa / Math.max(d2, 0.3)); if (sc > 0) { const seen = this.lightSees(l, a); if (seen > 0) on.set(a, sc * seen); } }
      return { l, on, near, rg }; };
    const cand = [], rt = (st.lights || []).filter(l => l.on && l.intensity > 0);
    for (const l of st.lights) { if (!l.on || !(l.intensity > 0) || l.p.y <= 0.3) continue; const t = score(l); if (t.on.size) cand.push(t); }
    /* baked lamps: not the ones in a dead zone (their lamps are out), not one that sits on a realtime light (the bollards are both, and would throw the same shadow twice) */
    for (const l of st.shadowOnly || []) { if ((!l.sun && l.p.y <= 0.3) || inDark(l.p) || (!l.sun && rt.some(r => (r.p.x - l.p.x) ** 2 + (r.p.z - l.p.z) ** 2 < 0.25))) continue; const t = score(l); if (t.on.size) cand.push(t); }
    /* k = the light's share on the character it lights most, then the 1–3 % fade-in */
    const tot = new Map(); for (const t of cand) for (const [a, sc] of t.on) tot.set(a, (tot.get(a) || 0) + sc);
    for (const t of cand) { let k = 0; for (const [a, sc] of t.on) k = Math.max(k, sc / tot.get(a)); t.w = k * Math.min(1, Math.max(0, (k - 0.01) / 0.02)); }
    /* lights still fading out stay in the list (their tile is still drawn) until they are gone */
    const byL = new Map(cand.map(t => [t.l, t])); for (const l of this.shPick) if (!byL.has(l) && (l.shK || 0) > 0.002) { const t = { l, on: new Map(), near: [], rg: l.sun ? 60 : l.range * (l.grid ? st.reach : 1), w: 0 }; for (const a of As) { const d2 = (l.p.x - a.x) ** 2 + (l.p.z - a.z) ** 2; if (l.sun || d2 < (t.rg * 1.2) ** 2) t.near.push(a); } cand.push(t); byL.set(l, t); }
    const ease = 1 - Math.exp(-dt * 8), list = [];
    for (const t of cand) { const was = this.shPick.includes(t.l) ? (t.l.shK || 0) : 0; t.k = was + (t.w - was) * ease; }
    /* places go by max(target, current): a new light ranks by where it is heading, one leaving keeps its place while it fades; at rest this is the target alone, so the same spot ends with the same lights whichever way you came.
       The atlas holds SH_MAX: every shadow is drawn that much lighter than the first light left out (cut), so the one that loses its place is already drawn at nothing when it does (no shadow vanishes in one frame) */
    const rank = t => Math.max(t.w, t.k), cut = cand.map(rank).sort((a, b) => b - a)[SH_MAX] || 0;
    cand.sort((a, b) => rank(b) - rank(a)); for (const t of cand) { if (list.length >= SH_MAX || !(t.k > 0.002 || t.w > 0)) break; t.d = Math.max(0, t.k - cut); list.push(t); }
    const keep = new Set(list.map(t => t.l)); for (const t of list) { t.l.shK = t.k; t.l.shD = t.d; } for (const l of [...(st.lights || []), ...(st.shadowOnly || [])]) if (!keep.has(l)) l.shK = l.shD = 0;
    this.shJobs = list.map(t => [t.d, t.l, t.near, t.rg]); this.shPick = list.map(t => t.l); st.shLights = this.shPick; }

  /* share of character a's body that sees light l past the collision boxes: nine points (knee, chest and head height, each at the middle and 0.2 m either side across the light),
     each a segment to the light (slab test against each box, turned about y; the last 0.3 m at the lamp is skipped, lamps sit in their own fixture's box) */
  lightSees(l, a) { let seen = 0, n = 0; let hx = l.sun ? -l.d.x : l.p.x - a.x, hz = l.sun ? -l.d.z : l.p.z - a.z; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
    for (const y of [0.45, 1.05, 1.6]) for (const o of [-0.2, 0, 0.2]) { n++; const x0 = a.x - hz * o, z0 = a.z + hx * o; let dx, dy, dz; if (l.sun) { dx = -l.d.x * 40; dy = -l.d.y * 40; dz = -l.d.z * 40; } else { dx = l.p.x - x0; dy = l.p.y - y; dz = l.p.z - z0; }
      const L = Math.hypot(dx, dy, dz), t1 = l.sun ? 1 : Math.max(0, 1 - 0.3 / L); if (this.segFree(x0, y, z0, dx, dy, dz, t1)) seen++; }
    return seen / n; }
  segFree(x0, y0, z0, dx, dy, dz, t1) { for (const b of this.colliders) { let lo = 0.0001, hi = t1;
      const sl = (o, d, mn, mx) => { if (Math.abs(d) < 1e-9) return o > mn && o < mx; let ta = (mn - o) / d, tb = (mx - o) / d; if (ta > tb) [ta, tb] = [tb, ta]; if (ta > lo) lo = ta; if (tb < hi) hi = tb; return lo < hi; };
      if (!sl(y0, dy, b.y0, b.y1)) continue; const px = x0 - b.x, pz = z0 - b.z, lx = px * b.c - pz * b.s, lz = px * b.s + pz * b.c, ldx = dx * b.c - dz * b.s, ldz = dx * b.s + dz * b.c;
      if (sl(lx, ldx, -b.hw, b.hw) && sl(lz, ldz, -b.hd, b.hd)) return false; } return true; }
  renderShadows() { const st = this.stage, r = this.renderer, S = st.shared, cam = this.shCam, c = new THREE.Vector3(), v = new THREE.Vector3(); S.tSh.value = this.shRT.texture; if (!this.shJobs?.length) return;
    const bg = this.scene.background, col = r.getClearColor(new THREE.Color()), al = r.getClearAlpha(); let drew = false;
    /* the map's view has to take in every character it shadows: the corners of each one's box (0.7 x 1.85 m), seen from the light.
       Characters on opposite sides of a lamp do not fit in one view (it would need over 150 degrees and cut their shadows off in a straight line),
       so the local player goes in first and the others only while they still fit; one left out casts nothing from this light rather than half a shadow */
    const MAXF = 150 * Math.PI / 180, corners = a => [-0.35, 0.35].flatMap(dx => [-0.35, 0.35].flatMap(dz => [0, 1.85].map(y => new THREE.Vector3(a.x + dx - l0.x, y - l0.y, a.z + dz - l0.z).normalize()))); let l0;
    const cone = set => { const m = new THREE.Vector3(), ds = set.flatMap(corners); for (const d of ds) m.add(d); if (m.lengthSq() < 1e-6) return [m, Math.PI]; m.normalize(); let ang = 0; for (const d of ds) ang = Math.max(ang, Math.acos(Math.min(1, Math.max(-1, d.dot(m))))); return [m, ang]; };
    /* all the tiles share one target: clear it once, then draw each tile into its own viewport without the renderer clearing the whole target again */
    const ac = r.autoClear; r.autoClear = false; r.setRenderTarget(this.shRT); r.setClearColor(new THREE.Color(1e4, 1e4, 1e4), 1); r.clear();
    /* the walls' state: where each is and whether it is shown (a door swinging or melting, a prop pushed); any change redraws every wall map */
    let wver = 0; this.shWalls.forEach((o, k) => { let vis = o.visible; for (let q = o.parent; vis && q; q = q.parent) vis = q.visible; const e = o.matrixWorld.elements; wver += (k + 1) * ((vis ? 1 : 0) + e[0] * 3.1 + e[2] * 5.3 + e[12] * 7.7 + e[13] * 11.3 + e[14] * 13.9); });
    const owner = new Array(SH_MAX).fill(null), used = new Set(this.shJobs.map(t => t && this.shSlot.get(t[1])?.slot).filter(k => k != null));
    this.shJobs.forEach((t, i) => { if (!t || !t[2].length || t[0] < 0.005) return; /* a light fading in or out below 0.5 % would darken by at most 0.35 %: its tile stays clear (no shadow) and is not drawn */ const [, l, near, rg] = t; l0 = l.p;
      const order = [...near].sort((a, b) => (b.local ? 1 : 0) - (a.local ? 1 : 0) || ((a.x - l.p.x) ** 2 + (a.z - l.p.z) ** 2) - ((b.x - l.p.x) ** 2 + (b.z - l.p.z) ** 2)), inc = [];
      for (const a of order) { const [, ang] = cone([...inc, a]); if (!inc.length || ang * 2 + 0.1 <= MAXF) inc.push(a); }
      const [dir, ang] = cone(inc), want = Math.min(150, Math.max(24, ang * 2 * 180 / Math.PI + 6));
      /* keep last frame's view while every character still fits in it (1 degree inside its edge) and it is not more than 1.6 times as wide as needed; a new view gets 14 degrees to spare, so walking does not redraw it every frame */
      let rec = this.shSlot.get(l); const fits = rec && rec.ver === wver && rec.far === rg * 1.3 && owner[rec.slot] == null && this.shSlotBy[rec.slot] === l && rec.fov <= want * 1.6 + 1e-6 && inc.flatMap(corners).every(d => d.angleTo(rec.dir) <= (rec.fov / 2 - 1) * Math.PI / 180);
      if (!fits) { const slot = rec && owner[rec.slot] == null ? rec.slot : [...Array(SH_MAX).keys()].find(k => owner[k] == null && !used.has(k)) ?? [...Array(SH_MAX).keys()].find(k => owner[k] == null);
        rec = { slot, dir: dir.clone(), fov: Math.min(150, want + 14), far: rg * 1.3, ver: wver, q: null }; this.shSlot.set(l, rec); }
      owner[rec.slot] = l; cam.position.copy(l.p);
      if (rec.q) cam.quaternion.copy(rec.q); else { v.copy(rec.dir); c.copy(l.p).add(rec.dir); cam.up.set(0, Math.abs(v.y) > 0.95 ? 0 : 1, Math.abs(v.y) > 0.95 ? 1 : 0); cam.lookAt(c); }
      cam.fov = rec.fov; cam.aspect = 1; cam.near = 0.05; cam.far = rec.far; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
      /* the map's view for the shader: forward and 1/tan(fov/2), right (its w is the light's 1/range², set in vault.js assign) */
      const e = cam.matrixWorld.elements; S.uShF.value[i].set(-e[8], -e[9], -e[10], cam.projectionMatrix.elements[5]); S.uShR.value[i].x = e[0]; S.uShR.value[i].y = e[1]; S.uShR.value[i].z = e[2]; this.shMat.uniforms.uLp.value.copy(l.p);
      if (!drew) { drew = true; this.scene.background = null; this.scene.overrideMaterial = this.shMat; r.setClearColor(new THREE.Color(1e4, 1e4, 1e4), 1); }
      const out = [...this.avatars.values()].filter(a => a.group.visible && !inc.includes(a)); for (const a of out) a.group.visible = false;
      this.shRT.viewport.set((i % SH_COLS) * SH_TILE, Math.floor(i / SH_COLS) * SH_TILE, SH_TILE, SH_TILE); r.setRenderTarget(this.shRT); r.render(this.scene, cam); for (const a of out) a.group.visible = true;
      /* the walls, as seen from this light, drawn into its slot only when the view is new; nothing within 0.3 m of the light counts (its own fitting) */
      const sx = (rec.slot % SH_COLS) * SH_TILE, sy = Math.floor(rec.slot / SH_COLS) * SH_TILE;
      if (!rec.q) { rec.q = cam.quaternion.clone(); cam.near = 0.3; cam.updateProjectionMatrix(); cam.layers.set(2); this.scene.overrideMaterial = this.shWallMat;
        this.shWRT.viewport.set(sx, sy, SH_TILE, SH_TILE); this.shWRT.scissor.set(sx, sy, SH_TILE, SH_TILE); this.shWRT.scissorTest = true; r.setRenderTarget(this.shWRT); r.clear(); r.render(this.scene, cam);
        this.shWRT.scissorTest = false; this.scene.overrideMaterial = this.shMat; cam.layers.set(1); this.shSlotBy[rec.slot] = l; this.shWDraws = (this.shWDraws || 0) + 1; }
      this.shBlit.material.uniforms.uSlot.value.set(sx / this.shWRT.width, sy / this.shWRT.height, SH_TILE / this.shWRT.width, SH_TILE / this.shWRT.height); r.setRenderTarget(this.shRT); this.shBlit.render(r); });
    this.shRT.viewport.set(0, 0, SH_COLS * SH_TILE, SH_ROWS * SH_TILE);
    if (drew) { this.scene.overrideMaterial = null; this.scene.background = bg; } r.setClearColor(col, al); r.autoClear = ac; }
  // floor plane y = 0 seen from its mirror camera, clipped at the floor (oblique near plane)
  renderMirror(cam) { const A = this.air.material.uniforms, P = this.stage.shared.uPower.value; if ((P.w > .5 && P.x < .5) || this.noMirror) { A.uRefl.value = 0; return; }
    const v = this.vcam, p = cam.position, e = cam.matrixWorld.elements; v.fov = cam.fov; v.aspect = cam.aspect; v.near = cam.near; v.far = cam.far; v.updateProjectionMatrix();
    v.position.set(p.x, -p.y, p.z); v.up.set(e[4], -e[5], e[6]); v.lookAt(p.x - e[8], -(p.y - e[9]), p.z - e[10]); v.updateMatrixWorld();
    const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02).applyMatrix4(v.matrixWorldInverse), c = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant), m = v.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + m[8]) / m[0], (Math.sign(c.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]); c.multiplyScalar(2 / c.dot(q)); m[2] = c.x; m[6] = c.y; m[10] = c.z + 1; m[14] = c.w;
    A.uReflVP.value.multiplyMatrices(v.projectionMatrix, v.matrixWorldInverse); A.uRefl.value = 1;
    const r = this.renderer, tags = []; for (const a of this.avatars.values()) if (a.tag?.visible) { tags.push(a.tag); a.tag.visible = false; } for (const o of this.dyn.children) if (o.userData.noMirror && o.visible) { tags.push(o); o.visible = false; }
    r.setRenderTarget(this.rtR); r.render(this.scene, v); tags.forEach(t => t.visible = true); }
  // characters and gameplay props use three's standard materials: give them the same lights (URP intensity x pi), ambient and the local reflection probe
  mirrorLights(eye) { const st = this.stage, near = st.live.map(l => [l, l.p.distanceToSquared(eye)]).sort((a, b) => a[1] - b[1]).map(a => a[0]), pts = near.filter(l => !l.spot), sps = near.filter(l => l.spot);
    this.pool.forEach((p, i) => { const l = pts[i]; if (!l) { p.intensity = 0; return; } p.position.copy(l.p); p.color.copy(l.color); p.intensity = l.intensity * Math.PI; p.distance = l.range; });
    this.spots.forEach((s, i) => { const l = sps[i]; if (!l) { s.intensity = 0; return; } s.position.copy(l.p); s.target.position.set(l.p.x - l.dir.x, l.p.y - l.dir.y, l.p.z - l.dir.z); s.color.copy(l.color); s.intensity = l.intensity * Math.PI; s.distance = l.range; s.angle = l.src.spot * Math.PI / 360; s.penumbra = 1 - l.src.inner / l.src.spot; });
    const p = st.probeAt(eye.x, eye.y, eye.z); if (p?.env) { this.scene.environment = p.env; this.scene.environmentIntensity = p.intensity; } if (p?.sky) { this.hemi.color.copy(p.sky); this.hemi.groundColor.copy(p.ground); this.hemi.intensity = Math.PI * (st.hasGrid ? 0.25 + 0.75 * st.shared.uPower.value.x : 1); } }
}

// ---------- avatars ----------
async function loadChar(char) {
  if (!charCache.has(char)) charCache.set(char, new Promise((res, rej) => loader.load(`assets/chars/${char}.glb?v=${ASSET_V}`, g => {
    /* clips are played exactly as authored: none of them travels, and bones such as the chest carry their bob in position tracks */
    g.userData.gait = gaitSpeeds(g);
    g.scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; if (o.material.transparent && !o.material.alphaTest) o.material.depthWrite = true; o.material.envMapIntensity = 1; } });
    res(g);
  }, undefined, rej)));
  return charCache.get(char);
}
// Ground speed (m/s at the 1.74 m avatar height) each in-place walk / run clip is animated for: the foot that is on the ground travels backwards at exactly that speed.
function gaitSpeeds(g) {
  const out = {}; try {
    const keep = []; g.scene.traverse(o => keep.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
    const feet = []; g.scene.traverse(o => { if (/foot|ankle/i.test(o.name) && !/ik|end|toe/i.test(o.name)) feet.push(o); }); if (feet.length < 2) return out;
    const box = new THREE.Box3().setFromObject(g.scene), sc = 1.74 / (box.max.y - box.min.y), v = new THREE.Vector3(), N = 96;
    for (const code of [ANIM.walk, ANIM.run]) { const clip = g.animations.find(a => ANIM_RX[code].test(a.name)); if (!clip) continue;
      const mx = new THREE.AnimationMixer(g.scene), P = feet.map(() => []); mx.clipAction(clip).play();
      for (let i = 0; i <= N; i++) { mx.setTime(clip.duration * i / N); g.scene.updateMatrixWorld(true); feet.forEach((f, k) => P[k].push(f.getWorldPosition(v).clone())); }
      /* per foot: median speed along its line of travel over the samples where it is planted (lowest 12% of its lift) and moving against the walk */
      let sum = 0, cnt = 0; for (const Q of P) { const ys = Q.map(q => q.y), y0 = Math.min(...ys), lift = Math.max(...ys) - y0, ax = Math.max(...Q.map(q => q.x)) - Math.min(...Q.map(q => q.x)) > Math.max(...Q.map(q => q.z)) - Math.min(...Q.map(q => q.z)) ? 'x' : 'z';
        const vs = []; for (let i = 0; i < N; i++) if ((Q[i].y + Q[i + 1].y) / 2 < y0 + lift * 0.12) vs.push((Q[i + 1][ax] - Q[i][ax]) * N / clip.duration);
        const back = vs.filter(x => x < 0).length * 2 > vs.length ? -1 : 1, on = vs.filter(x => x * back > 0).map(Math.abs).sort((p, q) => p - q); if (on.length) { sum += on[on.length >> 1]; cnt++; } }
      const d = cnt ? sum / cnt * clip.duration : 0;
      mx.stopAllAction(); mx.uncacheRoot(g.scene); if (d > 0) out[code] = d * sc / clip.duration; }
    keep.forEach(([o, p, q, c]) => { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(c); }); g.scene.updateMatrixWorld(true); /* back to the pose the file came with */
  } catch (e) { console.warn('gait', e); }
  return out;
}
let _radial = null;
// white disc fading to transparent; steeper near the centre (used for contact shadows and light halos)
export function radialTex() { if (_radial) return _radial; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.62)'); r.addColorStop(0.6, 'rgba(255,255,255,.16)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  _radial = new THREE.CanvasTexture(c); return _radial; }
const _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3(), _q = new THREE.Quaternion();
/* a detailed stand-in for a stage object: the GLB's root sits at its bottom centre, lit like the characters, and casts their shadow */
const propCache = new Map();
/* character and prop GLBs are cached a day (Cache-Control max-age=86400): bump this whenever one is re-uploaded, or players keep the old animations */
export const ASSET_V = '20261220';
export function loadProp(name) {
  if (!propCache.has(name)) propCache.set(name, loader.loadAsync(`assets/props/${name}.glb?v=${ASSET_V}`).then(g => g.scene, e => { propCache.delete(name); throw e; }));
  return propCache.get(name).then(s => { const o = s.clone(); o.userData.prop = name; o.traverse(m => m.layers.enable(1));
    /* baked props (tools/props/bake_light.mjs) carry the stage's light where they were placed: _baked.rgb = irradiance there, .a = how open each point is.
       In place they use that; once picked up or moved (uMoved → 1) they take the live ambient light like the characters, darkened by the same occlusion */
    if (s.userData.baked) { const U = { uMoved: { value: 0 } }; o.userData.light = U.uMoved; o.userData.bakedAt = new THREE.Vector3(...s.userData.baked.at); o.userData.bakedYaw = s.userData.baked.yaw ?? 0;
      o.traverse(m => { if (m.isMesh && m.geometry.attributes._baked) { m.material = m.material.clone(); bakedLight(m.material, U); } }); }
    return o; });
}
function bakedLight(mat, U) {
  mat.customProgramCacheKey = () => 'bakedLight';
  mat.onBeforeCompile = sh => { sh.uniforms.uMoved = U.uMoved;
    sh.vertexShader = 'attribute vec4 _baked;\nvarying vec4 vBaked;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked = _baked;');
    sh.fragmentShader = 'varying vec4 vBaked;\nuniform float uMoved;\n' + sh.fragmentShader.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
      irradiance = mix(vBaked.rgb, (irradiance + iblIrradiance) * vBaked.a, uMoved); iblIrradiance = vec3(0.);
      radiance *= mix(1., vBaked.a, .7);`); };
}
export class Avatar {
  constructor(world, { id, name, char, local }) {
    this.world = world; this.id = id; this.name = name; this.local = local; this.x = 0; this.z = 0; this.r = 0; this.tx = 0; this.tz = 0; this.tr = 0; this.anim = -1; this.want = 0; this.hand = null; this.buf = []; this.px = 0; this.pz = 0; this.v = 0;
    this.group = new THREE.Group(); world.scene.add(this.group);
    this.tag = textSprite(name, { color: local ? '#f5b041' : '#5fe3d4', size: 28 }); this.tag.position.y = 2.12; this.group.add(this.tag);
    this.ready = loadChar(char).then(g => {
      this.model = SkeletonUtils.clone(g.scene); this.group.add(this.model);
      const box = new THREE.Box3().setFromObject(this.model), h = box.max.y - box.min.y; if (h > 0.5) this.model.scale.setScalar(1.74 / h); this.model.position.y = -box.min.y * (1.74 / h); this.gait = g.userData.gait || {}; this.model.traverse(o => o.layers.enable(1)); /* layer 1 = casts a character shadow */
      this.mixer = new THREE.AnimationMixer(this.model);
      this.actions = ANIM_RX.map(rx => { const c = g.animations.find(a => /^(Pick|Hold)_/.test(a.name) ? false : rx.test(a.name)); return c ? this.mixer.clipAction(c) : null; });
      /* picking up S1 items: Pick_<item> is a whole-body one-shot, Hold_<item> the arm pose kept while carrying (tools/charanim) */
      this.carry = {}; for (const c of g.animations) { const m = /^(Pick|Hold)_(\w+)$/.exec(c.name); if (!m) continue; const e = this.carry[m[2]] ??= {};
        if (m[1] === 'Pick') { e.pick = this.mixer.clipAction(c); e.pick.setLoop(THREE.LoopOnce, 1); e.pick.clampWhenFinished = true; e.dur = c.duration; e.ex = c.userData || {}; e.hand = this.model.getObjectByName(e.ex.hand); }
        else e.hold = c.tracks.map(t => { const i = t.name.lastIndexOf('.'), b = this.model.getObjectByName(t.name.slice(0, i)); return b && t.name.slice(i + 1) === 'quaternion' ? [b, new THREE.Quaternion().fromArray(t.values, 0)] : null; }).filter(Boolean); }
      this.setAnim(this.want);
    }).catch(e => console.warn('char', e));
  }
  place(x, z, r = 0) { this.y = null; /* lands on the floor there, no ease */ this.x = this.tx = this.px = x; this.z = this.tz = this.pz = z; this.r = this.tr = r; this.buf.length = 0; }
  /* a position from the server (10 per second): kept with its arrival time and played back a moment later at constant speed */
  net(x, z) { this.tx = x; this.tz = z; const b = this.buf; b.push({ t: performance.now(), x, z }); if (b.length > 8) b.shift(); }
  setAnim(code) { this.want = code; if (code !== ANIM.walk && code !== ANIM.run) this.play(code); }
  /* this avatar picked up item k: the pick clip plays (walking cuts it short), then the arms keep the hold pose */
  pickUp(k) { const e = this.carry?.[k]; this.holding = k; this.holdW = 0; this.letGo = null; if (!e?.pick) return; this.picking = { k, e, t: 0 };
    const prev = this.actions?.[this.anim]; e.pick.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).fadeIn(0.2).play(); if (prev) prev.fadeOut(0.2); this.anim = -1; }
  /* handed over by a teammate: straight into the hold pose, no stoop to the floor */
  take(k) { this.endPick(); this.holding = k; this.holdW = 0; this.letGo = null; }
  /* let go: the arms ease out of the hold pose over 0.2 s instead of snapping back to the clip */
  drop() { const k = this.holding, w = this.picking ? 0 : this.holdW || 0; this.holding = null; this.endPick(); this.letGo = k && w > 0 ? { k, w } : null; }
  endPick() { const P = this.picking; if (!P) return; this.picking = null; if (P.t >= P.e.dur) this.holdW = 1; /* the clip ends in the hold pose */ P.e.pick.fadeOut(0.25); this.anim = -1; this.play(this.want); }
  /* where the carried item is (world position + rotation), or null while it still lies where it was */
  itemPose(k, out) {
    const e = this.carry?.[k], P = this.picking; if (!e?.ex?.frames || !e.hand) return false;
    if (P && P.k === k) { const ex = e.ex, f = ex.frames, t = P.t; if (t < ex.grab) return null;
      const i = Math.min(f.length - 1, t * ex.fps), a = f[Math.floor(i)], b = f[Math.min(f.length - 1, Math.floor(i) + 1)], u = i - Math.floor(i), ry = new THREE.Quaternion().setFromAxisAngle(_up, this.r);
      out.p.set(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u).applyQuaternion(ry).add(this.group.position);
      out.q.set(a[3], a[4], a[5], a[6]).slerp(_q.set(b[3], b[4], b[5], b[6]), u).premultiply(ry); return true; }
    const o = e.ex.offset; e.hand.getWorldPosition(out.p); e.hand.getWorldQuaternion(out.q); out.p.add(_v.set(o[0], o[1], o[2]).applyQuaternion(out.q)); out.q.multiply(_q.set(o[3], o[4], o[5], o[6])); return true; }
  play(code) {
    if (this.picking) { if (code !== ANIM.walk && code !== ANIM.run) { this.want = code; return; } this.endPick(); if (code === this.anim) return; }
    if (!this.actions || code === this.anim) return;
    const next = this.actions[code] || this.actions[0]; if (!next) return;
    const prev = this.actions[this.anim]; next.reset().setEffectiveWeight(1).fadeIn(0.18).play(); if (prev && prev !== next) prev.fadeOut(0.18); this.anim = code;
  }
  update(dt) {
    if (!this.local) { const b = this.buf, t = performance.now() - 150; let i = b.length - 1; while (i > 0 && b[i].t > t) i--;
      if (b.length) { const p = b[i], q = b[i + 1], k = q ? Math.min(1, Math.max(0, (t - p.t) / (q.t - p.t))) : 0; this.x = q ? p.x + (q.x - p.x) * k : p.x; this.z = q ? p.z + (q.z - p.z) * k : p.z; } }
    /* feet follow the ground: walking plays the walk clip and running the run clip, each at the speed the avatar really moves */
    if (dt > 0) { const v = Math.hypot(this.x - this.px, this.z - this.pz) / dt; this.v += (Math.min(v, 8) - this.v) * Math.min(1, dt * 10); this.px = this.x; this.pz = this.z; }
    if (this.actions && (this.want === ANIM.walk || this.want === ANIM.run)) { const G = this.gait; let code = this.want, rate = 1;
      if (G[code]) rate = Math.min(3, Math.max(0.35, this.v / G[code]));
      this.play(code); this.actions[this.anim]?.setEffectiveTimeScale(rate); }
    let d = this.tr - this.r; d = Math.atan2(Math.sin(d), Math.cos(d)); this.r += d * Math.min(1, dt * 12);
    /* stand on the shed floors (0.094 m above the snow), not inside them: ease the step so crossing a threshold is not a pop */
    const gy = this.world.groundAt(this.x, this.z); this.y = this.y == null || dt <= 0 ? gy : this.y + (gy - this.y) * Math.min(1, dt * 18);
    this.group.position.set(this.x, this.y, this.z); if (this.model) this.model.rotation.y = this.r;
    if (this.picking && (this.picking.t += dt) >= this.picking.e.dur) this.endPick();
    this.mixer?.update(dt);
    /* carrying: the arms stay in the hold pose over whatever the body plays */
    const h = this.holding && !this.picking && this.carry?.[this.holding]?.hold; if (h) { this.holdW = Math.min(1, (this.holdW || 0) + dt / 0.2); for (const [b, q] of h) b.quaternion.slerp(q, this.holdW); }
    else if (this.letGo) { const L = this.letGo, h2 = this.carry?.[L.k]?.hold; L.w -= dt / 0.2; if (!h2 || L.w <= 0) this.letGo = null; else for (const [b, q] of h2) b.quaternion.slerp(q, L.w); }
  }
  dispose() { this.world.scene.remove(this.group); }
}

// ?perf — on-screen numbers from the device itself: frame rate, CPU time of one render, draw calls, triangles, GPU, resolution, GPU objects
export function perfMeter(renderer, full) {
  const el = document.createElement('div'); el.id = 'fps'; if (full) el.className = 'full';
  document.body.appendChild(el); renderer.info.autoReset = false;
  const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info'), gpu = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '').replace(/ANGLE \(|\)$/g, '').slice(0, 46);
  const fmt = ['astc', 's3tc', 'bptc', 'etc'].filter(e => gl.getExtension('WEBGL_compressed_texture_' + e) || gl.getExtension('EXT_texture_compression_' + e)).join(' ') || 'none';
  let t0 = 0, n = 0, cpu = 0, last = performance.now(), worst = 0, prev = last;
  return { begin(r) { r.info.reset(); t0 = performance.now(); },
    end(r) { const now = performance.now(); cpu += now - t0; worst = Math.max(worst, now - prev); prev = now; n++;
      if (now - last < 1000) return; const s = r.getDrawingBufferSize(new THREE.Vector2()), I = r.info;
      if (!full) { el.textContent = `${(n * 1000 / (now - last)).toFixed(0)} fps`; n = 0; cpu = 0; worst = 0; last = now; return; }
      el.textContent = `${(n * 1000 / (now - last)).toFixed(0).padStart(3)} fps   worst frame ${worst.toFixed(0)} ms\nrender CPU ${(cpu / n).toFixed(1)} ms\ndraw calls ${I.render.calls}   triangles ${(I.render.triangles / 1e6).toFixed(2)} M\n${s.x}x${s.y}  dpr ${devicePixelRatio}\ntextures ${I.memory.textures}  geometries ${I.memory.geometries}\ncompressed: ${fmt}\n${gpu}${performance.memory ? '\nJS heap ' + (performance.memory.usedJSHeapSize / 1048576).toFixed(0) + ' MB' : ''}`;
      n = 0; cpu = 0; worst = 0; last = now; } };
}
