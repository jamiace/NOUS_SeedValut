/* 角色姿勢解算：同一套動作參數，依各角色自己的骨架與身材用 IK 解出骨頭旋轉，再烘焙成動畫。
   座標：角色站在原點、面向 +z，+x 是角色的左手邊，身高縮放成 1.74 m（和遊戲裡的 Avatar 一樣）。 */
import * as THREE from 'three';

export const RIGS = {
  stark: { root: 'Motion', spine: ['Spine', 'Spine2', 'Chest'], neck: ['Neck'], head: 'Head', L: 'L', R: 'R',
    side: s => ({ clav: `${s}_Collar`, up: `${s}_Arm`, lo: `${s}_Forearm`, hand: `${s}_Hand`,
      fingers: ['Index', 'Middle', 'Ring', 'Pinky'].map(f => [`${s}_${f}`, `${s}_${f}Tip`, `${s}_${f}Distal`]), thumb: [`${s}_Thumb`, `${s}_ThumbMCP`, `${s}_ThumbIP`],
      thigh: `${s}_Thigh`, shin: `${s}_Shin`, foot: `${s}_Ankle` }) },
  stanlee: { root: 'a_body', spine: ['spine', 'spine_B', 'chest'], neck: ['neck'], head: 'head', L: 'LF', R: 'RT',
    side: s => ({ clav: `${s}_clavicle`, up: `${s}_uparm`, lo: `${s}_loarm`, hand: `${s}_wrist`,
      fingers: ['A', 'B', 'D'].map(f => [`${s}_finger_${f}_A`, `${s}_finger_${f}_B`]), thumb: [`${s}_thumb_A`, `${s}_thumb_B`],
      thigh: `${s}_upleg`, shin: `${s}_loleg`, foot: `${s}_foot` }) },
  gwen: { root: 'pelvis', spine: ['spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05'], neck: ['neck_01', 'neck_02'], head: 'head', L: 'l', R: 'r',
    side: s => ({ clav: `clavicle_${s}`, up: `upperarm_${s}`, lo: `lowerarm_${s}`, hand: `hand_${s}`,
      fingers: ['index', 'middle', 'ring', 'pinky'].map(f => [1, 2, 3].map(i => `${f}_0${i}_${s}`)), thumb: [1, 2, 3].map(i => `thumb_0${i}_${s}`),
      thigh: `thigh_${s}`, shin: `calf_${s}`, foot: `foot_${s}` }) },
};

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), X = v3(1, 0, 0);
/* slerp that keeps b's sign (no shortest-way flip) */
const slerpRaw = (a, b, t) => { const d = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)), th = Math.acos(d), s = Math.sin(th);
  const [ka, kb] = s < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * th) / s, Math.sin(t * th) / s]; return new THREE.Quaternion(a.x * ka + b.x * kb, a.y * ka + b.y * kb, a.z * ka + b.z * kb, a.w * ka + b.w * kb).normalize(); };
const wp = o => o.getWorldPosition(v3()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
export const ease = k => k * k * (3 - 2 * k);

function setWorldQuat(bone, q) { const pq = wq(bone.parent).invert(); bone.quaternion.copy(pq.multiply(q)); bone.updateMatrixWorld(true); }
function rotateWorld(bone, dq) { setWorldQuat(bone, dq.clone().multiply(wq(bone))); }
function aim(bone, from, to) { if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return; rotateWorld(bone, new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize())); }

export class Poser {
  constructor(gltf, char) {
    this.char = char; this.rig = RIGS[char]; this.gltf = gltf;
    const model = this.model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model), h = box.max.y - box.min.y; this.scale = 1.74 / h;
    model.scale.setScalar(this.scale); model.position.y = -box.min.y * this.scale; model.updateMatrixWorld(true);
    const all = []; model.traverse(o => { if (o.isBone || o.type === 'Object3D' || o.isObject3D) all.push(o); });
    const match = (o, n) => o.name === n || new RegExp(`^${n}_\\d+$`).test(o.name);
    const count = o => { let n = 0; o.traverse(() => n++); return n; };
    const has = (r, n) => { let f = false; r.traverse(o => { if (match(o, n)) f = true; }); return f; };
    const roots = all.filter(o => match(o, this.rig.root)); this.root = roots.find(r => has(r, this.rig.spine[0])) || roots[0];
    /* Stan Lee: the face is skinned to a second armature (chest/neck/head) that has to follow the body's */
    this.follow = []; for (const r of roots) if (r !== this.root) for (const n of [this.rig.spine[this.rig.spine.length - 1], ...this.rig.neck, this.rig.head]) { let o = null; r.traverse(x => { if (!o && match(x, n)) o = x; }); if (o) this.follow.push([n, o]); }
    if (!this.root) throw new Error(char + ': no root ' + this.rig.root);
    const under = []; this.root.traverse(o => under.push(o));
    const find = n => { const o = under.find(o => match(o, n)); if (!o) throw new Error(`${char}: no bone ${n}`); return o; };
    this.spine = this.rig.spine.map(find); this.neck = this.rig.neck.map(find); this.head = find(this.rig.head);
    const side = s => { const d = this.rig.side(s); return { clav: find(d.clav), up: find(d.up), lo: find(d.lo), hand: find(d.hand), fingers: d.fingers.map(f => f.map(find)), thumb: d.thumb.map(find), thigh: find(d.thigh), shin: find(d.shin), foot: find(d.foot) }; };
    this.S = { L: side(this.rig.L), R: side(this.rig.R) };
    /* the base pose is the idle clip at t = 0 */
    this.idle = gltf.animations.find(a => /idle/i.test(a.name));
    this.mixer = new THREE.AnimationMixer(model); this.mixer.clipAction(this.idle).play(); this.mixer.setTime(0); model.updateMatrixWorld(true);
    if (wp(this.S.L.hand).x < wp(this.S.R.hand).x) { const t = this.S.L; this.S.L = this.S.R; this.S.R = t; this.swapped = true; } /* L must be the character's left (+x) */
    this.follow = this.follow.map(([n, o]) => { const b = find(n); return { b, o, d: b.matrixWorld.clone().invert().multiply(o.matrixWorld) }; });
    this.bones = []; model.traverse(o => { if (o.isBone) this.bones.push(o); });
    this.base = new Map(this.bones.map(b => [b, { q: b.quaternion.clone(), p: b.position.clone(), s: b.scale.clone() }]));
    this.baseAnkle = {}; this.baseFootQ = {}; this.baseKnee = {};
    for (const k of ['L', 'R']) { const s = this.S[k]; this.baseAnkle[k] = wp(s.foot); this.baseFootQ[k] = wq(s.foot); this.baseKnee[k] = wp(s.shin);
      s.armLen = wp(s.up).distanceTo(wp(s.lo)) + wp(s.lo).distanceTo(wp(s.hand)); s.handLen = wp(s.hand).distanceTo(wp(s.fingers[1][0]));
      s.armSet = new Set(); s.clav.traverse(o => s.armSet.add(o)); }
    this.armBones = k => [...this.S[k].armSet].filter(o => o.isBone);
    /* which way each finger and the thumb curl (towards the palm), found by trying */
    for (const k of ['L', 'R']) { const s = this.S[k], fr = this.handFrame(k);
      const sign = (chain, axis) => { if (chain.length < 2) return 1; const tip = chain[chain.length - 1], a = wp(tip), q0 = chain[0].quaternion.clone();
        rotateWorld(chain[0], new THREE.Quaternion().setFromAxisAngle(axis, 0.2)); const d = wp(tip).sub(a).dot(fr.palm); chain[0].quaternion.copy(q0); chain[0].updateMatrixWorld(true); return d >= 0 ? 1 : -1; };
      s.curlSign = s.fingers.map(f => sign(f, fr.side)); s.thumbSign = sign(s.thumb, fr.f); }
  }
  handFrame(k) { const s = this.S[k], h = wp(s.hand), f = wp(s.fingers[1][0]).sub(h).normalize(), side = wp(s.fingers[0][0]).sub(wp(s.fingers[s.fingers.length - 1][0])).normalize();
    side.sub(f.clone().multiplyScalar(side.dot(f))).normalize(); const palm = v3().crossVectors(f, side).multiplyScalar(k === 'L' ? 1 : -1).normalize(); return { f, side, palm }; }
  /* forget the last frame's arm blend (start of a clip, or a pose not in a sequence) */
  resetBlend() { this.blendPrev = new Map(); }
  reset() { for (const [b, s] of this.base) { b.quaternion.copy(s.q); b.position.copy(s.p); b.scale.copy(s.s); } this.model.updateMatrixWorld(true); }
  /* p: { drop, back, bend, lean, head, twist, hands: { L|R: { w, wrist, f, palm, pole, curl } } } — all in model space */
  apply(p) {
    this.reset();
    const root = this.root, rp = wp(root).add(v3(0, -(p.drop || 0), -(p.back || 0))); root.position.copy(root.parent.worldToLocal(rp)); root.updateMatrixWorld(true);
    for (const k of ['L', 'R']) { const s = this.S[k], t = this.baseAnkle[k], knee = this.baseKnee[k].clone().add(v3(k === 'L' ? 0.12 : -0.12, 0, 0.6));
      this.ik(s.thigh, s.shin, s.foot, t, knee); setWorldQuat(s.foot, this.baseFootQ[k]); }
    const n = this.spine.length; for (const b of this.spine) rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(X, (p.bend || 0) / n));
    if (p.twist) for (const b of this.spine) rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), p.twist / n));
    if (p.head) { const hb = [...this.neck, this.head]; for (const b of hb) rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(X, p.head / hb.length)); }
    /* rest: a free hand (one-hand items) lays on its own knee while the body is bent, instead of swinging back with the torso */
    const hands = { ...p.hands };
    for (const k in p.rest || {}) { const w = p.rest[k]; if (hands[k] || !(w > 0)) continue; const sg = k === 'L' ? 1 : -1, knee = wp(this.S[k].shin);
      /* a knee that comes up next to the shoulder (Stark crouching) would fold the arm flat and flip the elbow: keep the hand at least 0.6 arm from the shoulder, pushed out forward-down, smoothly */
      const sh = wp(this.S[k].up), minD = this.S[k].armLen * 0.6; let want = knee.clone().add(v3(sg * 0.02, 0.075, -0.03)); const r = sh.distanceTo(want);
      if (r < minD) want = sh.clone().add(want.clone().sub(sh).add(v3(sg * 0.04, -0.12, 0.1).multiplyScalar(1 - r / minD)).normalize().multiplyScalar(minD));
      hands[k] = { w, wrist: want, f: v3(sg * 0.15, -0.35, 1).normalize(), palm: v3(0, -1, 0.15).normalize(), pole: v3(sg, -0.2, -0.6), curl: 0.25, thumb: 0.15 }; }
    this.blendPrev ??= new Map();
    for (const k of ['L', 'R']) { const h = hands[k]; if (!h || !(h.w > 0)) { for (const b of this.armBones(k)) this.blendPrev.delete(b); continue; } const s = this.S[k];
      const before = this.armBones(k).map(b => [b, b.quaternion.clone()]);
      const sh = wp(s.up), want = h.wrist, reach = sh.distanceTo(want);
      if (reach > s.armLen * 0.93) { const c = wp(s.clav), a = sh.clone().sub(c), b = want.clone().sub(c); const q = new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize()); const full = q.clone(); q.slerp(new THREE.Quaternion(), 1 - Math.min(1, (reach / s.armLen - 0.93) * 2.5) * 0.35); rotateWorld(s.clav, q); }
      this.ik(s.up, s.lo, s.hand, want, wp(s.up).add(h.pole));
      if (h.f && h.palm) this.orientHand(k, h.f, h.palm);
      this.curl(k, h.curl || 0, h.thumb ?? h.curl ?? 0);
      /* part-way blend from the unposed arm: the shorter way round, unless that moves more than 5 degrees from last frame's pose and the other way stays nearer (bake runs small steps in order):
         when the two poses pass 180 degrees apart the shorter way switches sides and a hand would turn over in one frame */
      if (h.w < 1) for (const [b, q0] of before) { const q = b.quaternion.clone(), qn = q.clone().set(-q.x, -q.y, -q.z, -q.w), short = slerpRaw(q0, q0.dot(q) >= 0 ? q : qn, h.w), other = slerpRaw(q0, q0.dot(q) >= 0 ? qn : q, h.w), pv = this.blendPrev.get(b);
        const ang = x => 2 * Math.acos(Math.min(1, Math.abs(x.dot(pv)))), pick = pv && ang(short) > 0.09 && ang(other) < ang(short) ? other : short; b.quaternion.copy(pick); this.blendPrev.set(b, pick.clone()); }
      else for (const [b] of before) this.blendPrev.set(b, b.quaternion.clone());
      this.model.updateMatrixWorld(true); }
    for (const { b, o, d } of this.follow) { const m = b.matrixWorld.clone().multiply(d), pm = o.parent.matrixWorld.clone().invert().multiply(m); pm.decompose(o.position, o.quaternion, o.scale); o.updateMatrixWorld(true); }
  }
  ik(a, b, c, t, pole) {
    const A = wp(a), B = wp(b), C = wp(c), la = A.distanceTo(B), lb = B.distanceTo(C);
    const d = Math.min(la + lb - 1e-4, Math.max(Math.abs(la - lb) + 1e-4, A.distanceTo(t))), dir = t.clone().sub(A).normalize();
    const pv = pole.clone().sub(A); pv.sub(dir.clone().multiplyScalar(pv.dot(dir))).normalize();
    const cosA = Math.min(1, Math.max(-1, (la * la + d * d - lb * lb) / (2 * la * d))), elbow = A.clone().add(dir.clone().multiplyScalar(la * cosA)).add(pv.multiplyScalar(la * Math.sqrt(1 - cosA * cosA)));
    aim(a, B.clone().sub(A), elbow.clone().sub(A));
    const B2 = wp(b), C2 = wp(c); aim(b, C2.clone().sub(B2), t.clone().sub(B2));
  }
  orientHand(k, f, palm) {
    const s = this.S[k], cur = this.handFrame(k), mk = (f, p) => { const z = f.clone().normalize(), y = p.clone().sub(z.clone().multiplyScalar(p.dot(z))).normalize(), x = v3().crossVectors(y, z); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
    rotateWorld(s.hand, mk(f, palm).multiply(mk(cur.f, cur.palm).invert()));
  }
  curl(k, c, ct) {
    const s = this.S[k], fr = this.handFrame(k), deg = Math.PI / 180;
    const A = s.fingers[0].length === 3 ? [50, 80, 55] : [75, 85];
    s.fingers.forEach((ch, i) => ch.forEach((b, j) => rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(fr.side, s.curlSign[i] * A[j] * deg * c))));
    const T = s.thumb.length === 3 ? [20, 30, 35] : [30, 40];
    s.thumb.forEach((b, j) => rotateWorld(b, new THREE.Quaternion().setFromAxisAngle(fr.f, s.thumbSign * T[j] * deg * ct)));
  }
  /* where the wrist goes so that the middle of the closed hand is at grip point g */
  wristFor(k, g, f, palm, open = 0) { const s = this.S[k]; return g.clone().sub(f.clone().normalize().multiplyScalar(s.handLen * (0.72 + 0.25 * open))).sub(palm.clone().normalize().multiplyScalar(0.035)); }
  /* the front of the body (largest z of torso skin, arms left out) between heights y0..y1 and |x| < hw */
  bodyFront(y0, y1, hw) {
    const arms = new Set([...this.S.L.armSet, ...this.S.R.armSet]); let best = -1, v = v3();
    this.model.traverse(m => { if (!m.isSkinnedMesh) return; const bones = m.skeleton.bones, sw = m.geometry.attributes.skinWeight, si = m.geometry.attributes.skinIndex, n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i += 2) { let wmax = 0, bi = 0; for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > wmax) { wmax = w; bi = si.getComponent(i, j); } } if (arms.has(bones[bi])) continue;
        m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); if (v.y > y0 && v.y < y1 && Math.abs(v.x) < hw && v.z > best) best = v.z; } });
    return best;
  }
}
