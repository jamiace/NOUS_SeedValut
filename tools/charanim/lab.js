/* 動作實驗室：載入角色、依 items.js 解出每一格姿勢、拍預覽圖、輸出烘焙好的動畫資料。
   用法：node tools/preview.js，再用瀏覽器開 http://localhost:8090/lab/lab.html（見 tools/charanim/README.md） */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { Poser, ease } from './rig.js';
import { ITEMS, TUNE } from './items.js';

const W = 480, H = 480;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.setSize(W, H); renderer.outputColorSpace = THREE.SRGBColorSpace; document.body.appendChild(renderer.domElement);
const ktx = new KTX2Loader().setTranscoderPath('/vendor/three/examples/jsm/libs/basis/').detectSupport(renderer);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x8a9096);
scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 2.2)); const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(2, 4, 3); scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshStandardMaterial({ color: 0x5d6166 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
const grid = new THREE.GridHelper(6, 30, 0x333333, 0x777777); grid.position.y = 0.002; scene.add(grid);
const cam = new THREE.PerspectiveCamera(32, W / H, 0.05, 50);

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), lerp = (a, b, k) => a + (b - a) * k;
const lerpV = (a, b, k) => new THREE.Vector3().lerpVectors(a, b, k);

function proxy(kind) {
  const g = new THREE.Group(), m = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }), box = (w, h, d, x, y, z, c) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m(c)); b.position.set(x, y, z); g.add(b); return b; };
  const cyl = (r, y0, y1, c) => { const b = new THREE.Mesh(new THREE.CylinderGeometry(r, r, y1 - y0, 12), m(c)); b.position.y = (y0 + y1) / 2; g.add(b); return b; };
  if (kind === 'heater') { box(0.878, 0.68, 0.946, 0, 0.36, 0, 0xd8743a); box(0.02, 0.4, 0.6, 0.45, 0.3, 0, 0x333333); box(0.12, 0.09, 0.62, 0, 0.74, 0, 0x8a8f96); }
  if (kind === 'shovel') { cyl(0.018, 0.4, 1.62, 0xb9bcc0); box(0.02, 0.42, 0.22, 0, 0.21, 0, 0x9da2a8); box(0.16, 0.04, 0.04, 0, 1.66, 0, 0xb9bcc0); }
  if (kind === 'crowbar') { cyl(0.02, 0, 1.25, 0xa0675a); const h = cyl(0.022, 1.2, 1.4, 0xa0675a); h.rotation.x = 0.6; h.position.z = 0.06; }
  if (kind === 'blanket') box(0.6, 0.16, 0.42, 0, 0.08, 0, 0xb5562e);
  if (kind === 'battery') { box(0.26, 0.3, 0.18, 0, 0.15, 0, 0x2b2f33); box(0.266, 0.08, 0.186, 0, 0.2, 0, 0xe0a21a); } /* same as the pack main.js builds */
  return g;
}

const chars = {};
async function loadChar(c) { if (chars[c]) return chars[c]; const g = await loader.loadAsync(`/assets/chars/${c}.glb`); const P = new Poser(g, c); chars[c] = P; return P; }

/* resolved design for one character + item (hold item placement depends on the body) */
function plan(P, name) {
  const it = ITEMS[name], tune = (TUNE[P.char] || {})[name] || {}, hands = it.hands || ['R', 'L'];
  const merge = (a, b) => ({ ...a, ...b });
  const hold = merge(it.hold, tune.hold), reach = merge(it.reach, tune.reach);
  const holdBody = merge(it.hold.body, tune.hold?.body), reachBody = merge(it.reach.body, tune.reach?.body);
  const grip = (k, phase = 'grips') => ({ ...(it[phase] || it.grips)[k], ...(tune[phase]?.[k] || {}) });
  let holdP;
  if (hold.hand) { const g = grip('R'); holdP = v3(...hold.hand).sub(v3(...g.g).applyQuaternion(hold.q)); }
  else { P.apply({ ...holdBody }); const hw = it.size[0] / 2 + 0.05, front = P.bodyFront(hold.y + 0.05, hold.y + it.size[1], 0.3); holdP = v3(0, hold.y, front + (hold.gap || 0.02) + hold.back + (hold.dz || 0)); }
  const reachP = reach.pos ? v3(...reach.pos) : v3(0, reach.y, reach.z);
  return { it, hands, grip, hold, reach, holdBody, reachBody, holdP, reachP };
}

/* the hand's turn from the reach grip to the hold grip, as a rotation: mixing the two finger directions straight across
   goes through zero when they point opposite ways (crowbar, flat spade) and the hand would spin round in one frame */
const frameQ = (f, p) => { const z = v3(...f).normalize(), y = v3(...p).sub(z.clone().multiplyScalar(v3(...p).dot(z))).normalize(), x = v3().crossVectors(y, z); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
function turnHand(g0, g1, k) { const q = frameQ(g0.f, g0.palm).slerp(frameQ(g1.f, g1.palm), k), m = new THREE.Matrix4().makeRotationFromQuaternion(q), e = m.elements;
  return { f: [e[8], e[9], e[10]], palm: [e[4], e[5], e[6]] }; }

/* pose parameters at time t */
function at(P, pl, t) {
  const { it, hands, grip, hold, reach, holdBody, reachBody, holdP, reachP } = pl;
  const tR = it.grab - 0.14, tG = it.grab, tL = it.dur - 0.28;
  let bodyK, itemK, w, open, curl;
  if (t <= tR) { const k = ease(t / tR); bodyK = -k; itemK = 0; w = k; open = 1; curl = 0; }
  else if (t <= tG) { const k = ease((t - tR) / (tG - tR)); bodyK = -1; itemK = 0; w = 1; open = 1 - k; curl = k * hold.curl; }
  else if (t <= tL) { const k = ease((t - tG) / (tL - tG)); bodyK = k; itemK = k; w = 1; open = 0; curl = hold.curl; }
  else { bodyK = 1; itemK = 1; w = 1; open = 0; curl = hold.curl; }
  /* bodyK: -1 = reach pose, 0 = base, +1 = hold pose; from reach to hold it goes straight across */
  const keys = ['drop', 'back', 'bend', 'head', 'twist'], body = {};
  for (const k of keys) { const r = reachBody[k] || 0, h = holdBody[k] || 0; body[k] = bodyK <= 0 && t <= tG ? r * -bodyK : lerp(r, h, Math.max(0, bodyK)); }
  const itemP = lerpV(reachP, holdP, itemK), itemQ = reach.q.clone().slerp(hold.q, itemK);
  const hp = {};
  for (const k of hands) { const g0 = grip(k, 'reachGrips'), g1 = grip(k), mixA = (a, b) => a.map((x, i) => lerp(x, b[i], itemK)), g = { g: mixA(g0.g, g1.g), ...turnHand(g0, g1, itemK) }, G = v3(...g.g).applyQuaternion(itemQ).add(itemP), F = v3(...g.f).applyQuaternion(itemQ).normalize(), Pa = v3(...g.palm).applyQuaternion(itemQ).normalize();
    const pole = lerpV(v3(...reach.pole[k]), v3(...hold.pole[k]), itemK);
    hp[k] = { w, wrist: P.wristFor(k, G, F, Pa, open), f: F, palm: Pa, pole, curl, thumb: curl }; }
  /* the free hand rests on its knee in proportion to how far the body bends over */
  const rest = {}, bendMax = Math.max(reachBody.bend || 0, holdBody.bend || 0);
  if (bendMax > 0.3) for (const k of ['L', 'R']) if (!hands.includes(k)) rest[k] = Math.min(1, Math.max(0, body.bend / bendMax));
  return { ...body, hands: hp, rest, itemP, itemQ };
}

const view = (name) => { const V = { front: [1.9, 1.35, 2.6], side: [-3.0, 1.2, 0.35], back: [-1.4, 1.9, -2.8], top: [0.01, 3.6, 0.6] }[name] || [1.9, 1.35, 2.6]; cam.position.set(...V); cam.lookAt(0, 0.85, 0.25); };

window.lab = {
  async render(char, item, t, vw = 'front') {
    const P = await loadChar(char); if (!P.model.parent) scene.add(P.model); for (const c in chars) chars[c].model.visible = c === char;
    const pl = plan(P, item), p = at(P, pl, t); P.resetBlend(); P.apply(p);
    if (!this.props) this.props = {}; for (const k in this.props) this.props[k].visible = false;
    /* the real prop (tools/props → /assets/props/<item>.glb); the box proxy only if it is missing */
    const pr = this.props[item] ??= await loader.loadAsync(`/assets/props/${ITEMS[item].proxy}.glb`) /* shovel_flat is the shovel */.then(g => g.scene, () => proxy(ITEMS[item].proxy)); if (!pr.parent) scene.add(pr); pr.visible = true; pr.position.copy(p.itemP); pr.quaternion.copy(p.itemQ);
    view(vw); renderer.render(scene, cam); return renderer.domElement.toDataURL('image/png');
  },
  /* how far each hand ends up from where the design wants its wrist (m), over the pick */
  async miss(char, item, ts) { const P = await loadChar(char), pl = plan(P, item); return ts.map(t => { const p = at(P, pl, t); P.resetBlend(); P.apply(p); return [t, ...Object.entries(p.hands).map(([k, h]) => k + ' ' + P.S[k].hand.getWorldPosition(v3()).distanceTo(h.wrist).toFixed(3) + ' w' + h.wrist.toArray().map(v => v.toFixed(2)))]; }); },
  /* heights of the knees (shin heads) and the body root in the pose that was last applied (m, feet at 0) */
  async joints(char) { const P = await loadChar(char), y = o => +o.getWorldPosition(v3()).y.toFixed(3); return { kneeL: y(P.S.L.shin), kneeR: y(P.S.R.shin), root: y(P.root) }; },
  /* largest elbow move between two frames over a pick (m), per arm: catches an IK elbow flipping over */
  async elbows(char, item, fps = 60) { const P = await loadChar(char), pl = plan(P, item), it = ITEMS[item], prev = {}, max = { L: [0, 0], R: [0, 0] }; P.resetBlend();
    for (let i = 0; i <= Math.round(it.dur * fps); i++) { const t = Math.min(it.dur, i / fps); P.apply(at(P, pl, t)); for (const k of ['L', 'R']) { const e = P.S[k].lo.getWorldPosition(v3()); if (prev[k]) { const d = e.distanceTo(prev[k]); if (d > max[k][0]) max[k] = [+d.toFixed(3), +t.toFixed(3)]; } prev[k] = e; } } return max; },
  /* per-step rotation of each arm bone (deg) between t0 and t1: finds a bone that turns over in one step */
  async turns(char, item, t0, t1, n = 20) { const P = await loadChar(char), pl = plan(P, item), bones = [...P.armBones('L'), ...P.armBones('R')].filter(b => !/Thumb|Index|Middle|Ring|Pinky|finger/i.test(b.name)); let prev = null; const out = []; P.resetBlend();
    for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; P.apply(at(P, pl, t)); const q = bones.map(b => b.quaternion.clone()); if (prev) { let m = 0, nm = ''; q.forEach((x, j) => { const a = 2 * Math.acos(Math.min(1, Math.abs(x.dot(prev[j])))) * 57.3; if (a > m) { m = a; nm = bones[j].name; } }); out.push([+t.toFixed(3), +m.toFixed(1), nm]); } prev = q; } return out; },
  async info(char) { const P = await loadChar(char); const o = {}; for (const k of ['L', 'R']) { const s = P.S[k], f = P.handFrame(k); o[k] = { arm: s.armLen.toFixed(3), hand: s.handLen.toFixed(3), x: s.hand.getWorldPosition(v3()).x.toFixed(2), palm: f.palm.toArray().map(v => v.toFixed(2)), f: f.f.toArray().map(v => v.toFixed(2)), curl: s.curlSign, thumb: s.thumbSign }; } return { swapped: !!P.swapped, scale: P.scale, root: P.root.name, ...o }; },
  /* baked clips for one character: Pick_<item> (whole body) and Hold_<item> (arms only) */
  async bake(char, items = Object.keys(ITEMS), fps = 30) {
    const P = await loadChar(char), nodeOf = o => P.gltf.parser.associations.get(o)?.nodes;
    const idleT = P.idle.tracks.map(tr => { const i = tr.name.lastIndexOf('.'), o = P.model.getObjectByName(tr.name.slice(0, i)); return o && { o, prop: tr.name.slice(i + 1), node: nodeOf(o), idle: true }; }).filter(x => x && x.node != null && ['quaternion', 'position', 'scale'].includes(x.prop));
    /* plus every bone the pose solver turns (fingers are not in every idle clip) and the body root's position */
    const key = x => x.node + x.prop, seen = new Set(idleT.map(key)), extra = [...P.bones.map(o => ({ o, prop: 'quaternion' })), { o: P.root, prop: 'position' }].map(x => ({ ...x, node: nodeOf(x.o) })).filter(x => x.node != null && !seen.has(key(x)));
    const tracks = [...idleT, ...extra];
    const out = [];
    for (const name of items) {
      const pl = plan(P, name), it = ITEMS[name], n = Math.round(it.dur * fps) + 1, times = [], vals = tracks.map(() => []), item = []; P.resetBlend();
      for (let i = 0; i < n; i++) { const t = Math.min(it.dur, i / fps); if (i) for (let s = 7; s >= 1; s--) P.apply(at(P, pl, t - s / (8 * fps))); /* small steps between frames keep the arm blend on one side */ const p = at(P, pl, t); P.apply(p); times.push(+t.toFixed(4));
        tracks.forEach((tr, j) => vals[j].push(...tr.o[tr.prop].toArray().map(v => +v.toFixed(6))));
        item.push([...p.itemP.toArray(), ...p.itemQ.toArray()].map(v => +v.toFixed(5))); }
      /* the item's place relative to the right hand at the end: it rides on that hand from then on */
      const last = at(P, pl, it.dur); P.resetBlend(); P.apply(last); const hb = P.S.R.hand, hp = hb.getWorldPosition(v3()), hq = hb.getWorldQuaternion(new THREE.Quaternion()), hqi = hq.clone().invert();
      const offP = last.itemP.clone().sub(hp).applyQuaternion(hqi), offQ = hqi.clone().multiply(last.itemQ);
      const armNodes = pl.hands.flatMap(k => P.armBones(k)).map(o => ({ o, node: nodeOf(o) })).filter(x => x.node != null);
      /* a track that never changes is stored as two keys */
      const packed = tracks.map((tr, j) => { const st = tr.prop === 'quaternion' ? 4 : 3, v = vals[j], same = v.every((x, i) => Math.abs(x - v[i % st]) < 1e-5);
        return same ? (tr.idle ? { node: tr.node, prop: tr.prop, times: [0, times[times.length - 1]], values: [...v.slice(0, st), ...v.slice(0, st)] } : null) : { node: tr.node, prop: tr.prop, values: v }; }).filter(Boolean);
      out.push({ name: `Pick_${name}`, times, tracks: packed,
        extras: { item: name, grab: it.grab, fps, frames: item, hand: P.S.R.hand.name, offset: [...offP.toArray(), ...offQ.toArray()].map(v => +v.toFixed(5)) } });
      out.push({ name: `Hold_${name}`, times: [0, 1], tracks: armNodes.map(({ o, node }) => ({ node, prop: 'quaternion', values: [...o.quaternion.toArray(), ...o.quaternion.toArray()].map(v => +v.toFixed(6)) })), extras: { item: name, hands: pl.hands } });
    }
    return out;
  },
};
window.labReady = true;
