/* S1 可拿取物品的模型：撬棍、鏟子（Poly Haven CC0 模型）、毛毯（程式產生的折疊毛毯 + Poly Haven CC0 布料）與加熱器（程式組出的機殼 + Poly Haven CC0 材質）。
   用法：GT_MODULES=<node_modules> node tools/props/build.mjs <素材資料夾> <輸出資料夾>
     素材資料夾裡要有 crowbar1k/crowbar_01_1k.gltf、spade/rusted_spade_01_1k.gltf、blanket/{diff,nor_gl,arm}.jpg、heater/{rusty_painted_metal,metal_plate}_{diff,nor_gl,arm}.jpg（下載方式見 README.md）
     GT_MODULES 要裝 @gltf-transform/core、@gltf-transform/extensions、@gltf-transform/functions、meshoptimizer
   座標：每個物品的原點在底部中心，和遊戲裡的物品群組一樣。 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { pathToFileURL } from 'url';
const req = createRequire(import.meta.url), from = [process.env.GT_MODULES, process.cwd()].filter(Boolean);
const load = async n => import(pathToFileURL(req.resolve(n, { paths: from })).href);
const { NodeIO, Document } = await load('@gltf-transform/core'), { ALL_EXTENSIONS, KHRMaterialsSheen } = await load('@gltf-transform/extensions');
const { transformPrimitive, weld, simplify, prune, dedup } = await load('@gltf-transform/functions'), { MeshoptSimplifier } = await load('meshoptimizer');
const [SRC, OUT] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/* 4x4 column-major helpers */
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1], S = s => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
const Rz = a => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
const bounds = doc => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const a = p.getAttribute('POSITION'); for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, []); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); } } } return { lo, hi }; };

/* a Poly Haven model, turned and scaled, with its bottom centre at the origin (or `sink` below it) */
async function polyhaven(file, M, out, sink = 0) {
  const doc = await io.read(file), root = doc.getRoot();
  for (const n of root.listNodes()) { n.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]); }
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) transformPrimitive(p, M);
  const b = bounds(doc), C = T(-(b.lo[0] + b.hi[0]) / 2, -b.lo[1] - sink, -(b.lo[2] + b.hi[2]) / 2);
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) transformPrimitive(p, C);
  for (const mat of root.listMaterials()) { const arm = mat.getMetallicRoughnessTexture(); if (arm) mat.setOcclusionTexture(arm); }
  root.listBuffers().slice(1).forEach(b => b.dispose()); for (const a of root.listAccessors()) a.setBuffer(root.listBuffers()[0]);
  await doc.transform(dedup(), prune()); await io.write(out, doc); const bb = bounds(doc);
  console.log(path.basename(out), 'size', bb.hi.map((h, i) => (h - bb.lo[i]).toFixed(3)).join(' x '), (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
}

/* ---------- folded blanket ---------- */
function blanket() {
  const W = 0.58, D = 0.42, L = 4, t = 0.027, s = 0.038, H = (L - 1) * s + t;
  /* centre line of the folded cloth in x-y: layers alternate direction, joined by half-round folds */
  const pts = []; const push = (x, y) => pts.push([x, y]);
  const xr = W / 2 - s / 2, xl = -W / 2 + s / 2;
  push(-W / 2 + 0.035, t / 2);
  for (let i = 0; i < L; i++) { const y = t / 2 + i * s, dir = i % 2 ? -1 : 1, xEnd = i === L - 1 ? -W / 2 + 0.075 : dir > 0 ? xr : xl; /* the top layer stops short of the left fold */
    const x0 = pts[pts.length - 1][0]; for (let k = 1; k <= 24; k++) push(x0 + (xEnd - x0) * k / 24, y);
    if (i === L - 1) break;
    for (let k = 1; k <= 14; k++) { const a = -Math.PI / 2 + Math.PI * k / 14; push(xEnd + dir * Math.cos(a) * s / 2, y + s / 2 + Math.sin(a) * s / 2); } }
  /* ... and its free edge droops a little onto it */
  const top = t / 2 + (L - 1) * s;
  const line = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-4);
  const end = line[line.length - 1]; for (let k = 1; k <= 6; k++) line.push([end[0] - 0.008 * k, top - 0.0016 * k * k / 6]);
  const acc = [0]; for (let i = 1; i < line.length; i++) acc.push(acc[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const lift = (x, y, z) => { const e = Math.pow(Math.min(1, Math.abs(z) / (D / 2)), 6); return { e, y: y - 0.006 * Math.sin(Math.PI * (x / W + 0.5)) * (y / H) * (1 - e) + 0.0035 * (y / H) * e * 3 }; };
  const nz = (x, y, z) => Math.sin(x * 37 + z * 11) * Math.sin(z * 29 - y * 13) * Math.sin(x * 17 - z * 41 + 1.3);
  const sdf = (x, y, z) => { const { e, y: yq } = lift(x, y, z); let best = 1e9, bs = 0, bo = 0;
    for (let i = 1; i < line.length; i++) { const [ax, ay] = line[i - 1], [bx, by] = line[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, u = Math.max(0, Math.min(1, ((x - ax) * dx + (yq - ay) * dy) / l2)), px = ax + dx * u - x, py = ay + dy * u - yq, d = px * px + py * py; if (d < best) { best = d; bs = acc[i - 1] + (acc[i] - acc[i - 1]) * u; bo = (dx * -py - dy * -px) / Math.sqrt(l2); } }
    const h = t / 2 * (1 - 0.3 * e), band = Math.sqrt(best) - h, side = Math.abs(z) - D / 2 + 0.004, k = 0.012;
    const hh = Math.max(band, side), m = Math.max(k - Math.abs(band - side), 0); return { d: hh + m * m * 0.25 / k + 0.0012 * nz(x, y, z), s: bs, o: bo }; };
  /* naive surface nets on a 5 mm grid */
  const g = 0.005, lo = [-W / 2 - 0.03, -0.01, -D / 2 - 0.02], n = [Math.ceil((W + 0.06) / g), Math.ceil((H + 0.03) / g), Math.ceil((D + 0.04) / g)];
  const idx = (i, j, k) => (k * (n[1] + 1) + j) * (n[0] + 1) + i, F = new Float32Array((n[0] + 1) * (n[1] + 1) * (n[2] + 1));
  for (let k = 0; k <= n[2]; k++) for (let j = 0; j <= n[1]; j++) for (let i = 0; i <= n[0]; i++) F[idx(i, j, k)] = sdf(lo[0] + i * g, lo[1] + j * g, lo[2] + k * g).d;
  const cell = new Int32Array(n[0] * n[1] * n[2]).fill(-1), P = [], cid = (i, j, k) => (k * n[1] + j) * n[0] + i;
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], O = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const v = O.map(o => F[idx(i + o[0], j + o[1], k + o[2])]); let c = [0, 0, 0], cnt = 0;
    for (const [a, b] of E) if ((v[a] < 0) !== (v[b] < 0)) { const u = v[a] / (v[a] - v[b]); for (let q = 0; q < 3; q++) c[q] += O[a][q] + (O[b][q] - O[a][q]) * u; cnt++; }
    if (!cnt) continue; cell[cid(i, j, k)] = P.length; P.push([lo[0] + (i + c[0] / cnt) * g, lo[1] + (j + c[1] / cnt) * g, lo[2] + (k + c[2] / cnt) * g]); }
  const tri = [], quad = (a, b, c, d, flip) => { if ([a, b, c, d].some(x => x < 0)) return; flip ? tri.push(a, c, b, a, d, c) : tri.push(a, b, c, a, c, d); };
  for (let k = 1; k < n[2]; k++) for (let j = 1; j < n[1]; j++) for (let i = 1; i < n[0]; i++) {
    const f0 = F[idx(i, j, k)] < 0;
    if (i < n[0] && (F[idx(i + 1, j, k)] < 0) !== f0) quad(cell[cid(i, j - 1, k - 1)], cell[cid(i, j, k - 1)], cell[cid(i, j, k)], cell[cid(i, j - 1, k)], !f0);
    if (j < n[1] && (F[idx(i, j + 1, k)] < 0) !== f0) quad(cell[cid(i - 1, j, k - 1)], cell[cid(i - 1, j, k)], cell[cid(i, j, k)], cell[cid(i, j, k - 1)], !f0);
    if (k < n[2] && (F[idx(i, j, k + 1)] < 0) !== f0) quad(cell[cid(i - 1, j - 1, k)], cell[cid(i, j - 1, k)], cell[cid(i, j, k)], cell[cid(i - 1, j, k)], !f0);
  }
  /* uv: along the cloth (arc length of the folded centre line) and across it (z); 0.45 m of cloth per texture tile */
  const pos = new Float32Array(P.length * 3), uv = new Float32Array(P.length * 2), nor = new Float32Array(P.length * 3), TILE = 0.45;
  P.forEach((p, i) => { pos.set(p, i * 3); const q = sdf(p[0], p[1], p[2]); uv[i * 2] = (q.s + q.o * 2.5) / TILE; /* the offset across the cloth keeps the cut edges from smearing */ uv[i * 2 + 1] = (p[2] + D / 2) / TILE;
    const h = 0.0015, gx = sdf(p[0] + h, p[1], p[2]).d - sdf(p[0] - h, p[1], p[2]).d, gy = sdf(p[0], p[1] + h, p[2]).d - sdf(p[0], p[1] - h, p[2]).d, gz = sdf(p[0], p[1], p[2] + h).d - sdf(p[0], p[1], p[2] - h).d, l = Math.hypot(gx, gy, gz) || 1;
    nor.set([gx / l, gy / l, gz / l], i * 3); });
  let ymin = Infinity; for (let i = 1; i < pos.length; i += 3) ymin = Math.min(ymin, pos[i]); for (let i = 1; i < pos.length; i += 3) pos[i] -= ymin;
  return { pos, nor, uv, index: new Uint32Array(tri), size: [W, H, D] };
}

async function blanketGLB(out) {
  const b = blanket(), doc = new Document(), buf = doc.createBuffer(), root = doc.getRoot();
  const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
  const img = f => doc.createTexture(path.basename(f)).setImage(fs.readFileSync(f)).setMimeType('image/jpeg');
  const sheen = doc.createExtension(KHRMaterialsSheen).createSheen().setSheenColorFactor([0.55, 0.62, 0.6]).setSheenRoughnessFactor(0.75);
  const arm = img(path.join(SRC, 'blanket/arm.jpg'));
  const mat = doc.createMaterial('blanket').setBaseColorTexture(img(path.join(SRC, 'blanket/diff.jpg'))).setNormalTexture(img(path.join(SRC, 'blanket/nor_gl.jpg'))).setNormalScale(1.2)
    .setMetallicRoughnessTexture(arm).setOcclusionTexture(arm).setMetallicFactor(1).setRoughnessFactor(1).setExtension('KHR_materials_sheen', sheen);
  const prim = doc.createPrimitive().setAttribute('POSITION', acc(b.pos, 'VEC3')).setAttribute('NORMAL', acc(b.nor, 'VEC3')).setAttribute('TEXCOORD_0', acc(b.uv, 'VEC2')).setIndices(acc(b.index, 'SCALAR')).setMaterial(mat);
  const mesh = doc.createMesh('blanket').addPrimitive(prim); doc.createScene().addChild(doc.createNode('blanket').setMesh(mesh));
  const before = b.index.length / 3; await MeshoptSimplifier.ready;
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.04, error: 0.0008 }), prune());
  const after = prim.getIndices().getCount() / 3; await io.write(out, doc);
  console.log(path.basename(out), 'size', b.size.map(v => v.toFixed(3)).join(' x '), 'triangles', before, '->', after, (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
}

/* ---------- portable heater ----------
   same outline as the S1 heater (0.88 x 0.79 x 0.95 m, outlet on +x, carry handle along z on top), built from parts */
async function heaterGLB(out) {
  const THREE = await import('three'), { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js'), { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
  const parts = {}, add = (mat, geo, pos = [0, 0, 0], rot = [0, 0, 0]) => { const m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)); geo.applyMatrix4(m); (parts[mat] ??= []).push(geo.index ? geo.toNonIndexed() : geo); };
  const box = (w, h, d, r = 0) => r ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d), cyl = (r, l, n = 20) => new THREE.CylinderGeometry(r, r, l, n), PI = Math.PI;
  /* body */
  add('paint', box(0.76, 0.56, 0.86, 0.035), [0, 0.38, 0]);
  add('plate', box(0.7, 0.012, 0.8, 0.005), [0, 0.666, 0]);
  for (const x of [-0.3, 0.3]) add('steel', box(0.07, 0.1, 0.946, 0.015), [x, 0.05, 0]);
  for (const z of [-0.36, 0.36]) add('steel', box(0.66, 0.035, 0.05, 0.01), [0, 0.085, z]);
  /* outlet: dark cavity, three glowing elements, angled slats, a border with bolts */
  add('cavity', box(0.006, 0.36, 0.6), [0.383, 0.38, 0]);
  for (const y of [0.27, 0.38, 0.49]) add('glow', cyl(0.011, 0.56, 12), [0.391, y, 0], [PI / 2, 0, 0]);
  for (let i = 0; i < 8; i++) add('steel', box(0.006, 0.03, 0.6), [0.402, 0.215 + i * 0.047, 0], [0, 0, -0.55]);
  for (const [h, w, y, z] of [[0.03, 0.66, 0.575, 0], [0.03, 0.66, 0.185, 0], [0.36, 0.03, 0.38, 0.315], [0.36, 0.03, 0.38, -0.315]]) add('steel', box(0.03, h, w, 0.006), [0.397, y, z]);
  for (const y of [0.185, 0.575]) for (const z of [-0.315, 0.315]) add('steel', cyl(0.009, 0.012, 10), [0.414, y, z], [0, 0, PI / 2]);
  /* fan guard at the back */
  add('cavity', cyl(0.215, 0.008, 40), [-0.383, 0.38, 0], [0, 0, PI / 2]);
  for (const R of [0.06, 0.105, 0.15, 0.195]) add('steel', new THREE.TorusGeometry(R, 0.0035, 6, 48), [-0.394, 0.38, 0], [0, PI / 2, 0]);
  for (let i = 0; i < 6; i++) add('steel', cyl(0.0035, 0.4, 6), [-0.395, 0.38, 0], [i * PI / 6, 0, 0]);
  add('steel', cyl(0.035, 0.02, 20), [-0.392, 0.38, 0], [0, 0, PI / 2]);
  /* carry handle: two posts and a bar with a rubber grip */
  for (const z of [-0.31, 0.31]) { add('steel', cyl(0.016, 0.11, 14), [0, 0.715, z]); add('steel', new THREE.SphereGeometry(0.016, 14, 10), [0, 0.77, z]); }
  add('steel', cyl(0.016, 0.62, 14), [0, 0.77, 0], [PI / 2, 0, 0]);
  add('rubber', cyl(0.021, 0.36, 18), [0, 0.77, 0], [PI / 2, 0, 0]);
  for (const z of [-0.18, 0.18]) add('rubber', cyl(0.024, 0.012, 18), [0, 0.77, z], [PI / 2, 0, 0]);
  /* controls on the +z side, a label, a cable gland on the -z side */
  add('cavity', box(0.2, 0.12, 0.008, 0.004), [0.17, 0.53, 0.432]);
  add('rubber', cyl(0.026, 0.028, 20), [0.12, 0.53, 0.448], [PI / 2, 0, 0]); add('label', box(0.004, 0.018, 0.004), [0.12, 0.545, 0.463]);
  add('red', box(0.022, 0.036, 0.018, 0.004), [0.22, 0.53, 0.444]);
  add('label', box(0.18, 0.06, 0.003), [0.17, 0.42, 0.4315]);
  add('rubber', cyl(0.014, 0.035, 14), [-0.2, 0.2, -0.442], [PI / 2, 0, 0]);
  for (const x of [-0.33, 0.33]) for (const y of [0.15, 0.61]) for (const z of [-0.432, 0.432]) add('steel', cyl(0.008, 0.006, 10), [x, y, z], [PI / 2, 0, 0]);

  const doc = new Document(), buf = doc.createBuffer(), sc = doc.createScene(), node = doc.createNode('heater'), mesh = doc.createMesh('heater'); node.setMesh(mesh); sc.addChild(node);
  const img = f => doc.createTexture(path.basename(f)).setImage(fs.readFileSync(path.join(SRC, 'heater', f))).setMimeType('image/jpeg');
  const pbr = (name, t) => { const arm = img(`${t}_arm.jpg`); return doc.createMaterial(name).setBaseColorTexture(img(`${t}_diff.jpg`)).setNormalTexture(img(`${t}_nor_gl.jpg`)).setMetallicRoughnessTexture(arm).setOcclusionTexture(arm).setMetallicFactor(1).setRoughnessFactor(1); };
  const plain = (name, c, metal, rough) => doc.createMaterial(name).setBaseColorFactor([...c, 1]).setMetallicFactor(metal).setRoughnessFactor(rough);
  const strength = doc.createExtension((await load('@gltf-transform/extensions')).KHRMaterialsEmissiveStrength).createEmissiveStrength().setEmissiveStrength(2.2);
  const M = { paint: pbr('paint', 'rusty_painted_metal'), plate: pbr('plate', 'metal_plate'), steel: plain('steel', [0.2, 0.21, 0.22], 0.85, 0.42), cavity: plain('cavity', [0.02, 0.02, 0.02], 0, 0.95),
    glow: plain('element', [0.3, 0.06, 0.01], 0, 0.6).setEmissiveFactor([1, 0.22, 0.03]).setExtension('KHR_materials_emissive_strength', strength), rubber: plain('rubber', [0.025, 0.025, 0.025], 0, 0.85),
    red: plain('switch', [0.55, 0.04, 0.03], 0, 0.45), label: plain('label', [0.62, 0.48, 0.1], 0, 0.6) };
  let tris = 0;
  for (const [k, list] of Object.entries(parts)) { const g = mergeGeometries(list.map(x => { for (const n of Object.keys(x.attributes)) if (!['position', 'normal', 'uv'].includes(n)) x.deleteAttribute(n); return x; }), false), a = g.attributes;
    g.setIndex([...Array(a.position.count).keys()]);
    const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
    mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION', acc(new Float32Array(a.position.array), 'VEC3')).setAttribute('NORMAL', acc(new Float32Array(a.normal.array), 'VEC3')).setAttribute('TEXCOORD_0', acc(new Float32Array(a.uv.array), 'VEC2')).setIndices(acc(new Uint32Array(g.index.array), 'SCALAR')).setMaterial(M[k]));
    tris += g.index.count / 3; }
  await doc.transform(weld(), prune()); await io.write(out, doc); const bb = bounds(doc);
  console.log(path.basename(out), 'size', bb.hi.map((h, i) => (h - bb.lo[i]).toFixed(3)).join(' x '), 'triangles', tris, (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
}

await polyhaven(path.join(SRC, 'crowbar1k/crowbar_01_1k.gltf'), mul(S(1.3), Rz(-Math.PI / 2)), path.join(OUT, 'crowbar.glb'));
await polyhaven(path.join(SRC, 'spade/rusted_spade_01_1k.gltf'), S(1), path.join(OUT, 'shovel.glb'), 0.08);
await blanketGLB(path.join(OUT, 'blanket.glb'));
await heaterGLB(path.join(OUT, 'heater.glb'));
