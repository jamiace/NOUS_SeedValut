/* 把 S1 場景的光照烘進物品模型：每個頂點存「放在原位時收到的漫射光照度」和「自我遮蔽（AO）」。
   用法：GT_MODULES=<node_modules> node tools/props/bake_light.mjs <light_S1.json> <模型資料夾> <輸出資料夾>
     light_S1.json 由 capture_light.js 擷取（場景在物品四周的實際亮度，球諧 L2）
     GT_MODULES 另外要裝 three 和 three-mesh-bvh
   做法：
     1. 細分：寬度超過 MIN_HEIGHT 的三角形，邊長於 MAX_EDGE 就對半切（共用中點，不會裂開），讓大平面上也有足夠的頂點記錄陰影
     2. 每個頂點朝法線半球射 RAYS 條餘弦分佈的光線：打到物品自己、或打到物品底下那塊地面就算被擋，
        沒被擋的方向取探針的入射亮度，照度 E = π/N Σ L(方向)；探針在物品外框八個角，依頂點位置三線性內插
     3. 加上烘焙用燈的直射光：探針看得到的燈、而且沒被物品自己擋住的，依距離平方衰減；燈的強度用地板光照圖校正
        （地板的光照圖值 ×π，減掉探針看到的間接光，剩下的就是燈的直射光；所有物品一起用最小平方法解出一個比例）
     4. 寫成頂點屬性 _BAKED（vec4：rgb = 照度，a = 沒被擋的比例），場景 extras 記下烘焙時的位置
   遊戲裡（world.js 的 loadProp）物品在原位時用烘焙的照度，被拿起或移走後改用即時的環境光，再乘上 AO。 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { pathToFileURL } from 'url';
const req = createRequire(import.meta.url), from = [process.env.GT_MODULES, process.cwd()].filter(Boolean);
const load = async n => import(pathToFileURL(req.resolve(n, { paths: from })).href);
const { NodeIO } = await load('@gltf-transform/core'), { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const THREE = await import(pathToFileURL(req.resolve('three', { paths: from }).replace(/three\.cjs$/, 'three.module.js')).href), { MeshBVH } = await load('three-mesh-bvh');
const [LIGHT, SRC, OUT] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), light = JSON.parse(fs.readFileSync(LIGHT, 'utf8'));
const MAX_EDGE = 0.04, MIN_HEIGHT = 0.012, RAYS = 128, FAR = 1.5, BOUNCE = 0.12; /* a blocked ray still sees the prop's own lit surface: about this much of the light it hides */

/* split every edge longer than MAX_EDGE until none is; attributes are interpolated at the shared midpoints */
function tessellate(attrs, index) {
  const pos = attrs.POSITION, sem = Object.keys(attrs), cache = new Map();
  const len = (a, b) => Math.hypot(pos.a[a * 3] - pos.a[b * 3], pos.a[a * 3 + 1] - pos.a[b * 3 + 1], pos.a[a * 3 + 2] - pos.a[b * 3 + 2]);
  const mid = (a, b) => { const key = a < b ? a + ',' + b : b + ',' + a; let m = cache.get(key); if (m !== undefined) return m; m = pos.a.length / 3;
    for (const s of sem) { const A = attrs[s], n = A.n; for (let k = 0; k < n; k++) A.a.push((A.a[a * n + k] + A.a[b * n + k]) / 2);
      if (s === 'NORMAL') { const i = m * 3, l = Math.hypot(A.a[i], A.a[i + 1], A.a[i + 2]) || 1; A.a[i] /= l; A.a[i + 1] /= l; A.a[i + 2] /= l; } }
    cache.set(key, m); return m; };
  let tris = index, changed = true;
  while (changed) { changed = false; const next = [];
    for (let t = 0; t < tris.length; t += 3) { const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]], e = [len(a, b), len(b, c), len(c, a)], m = Math.max(...e);
      /* slivers (bars, rings, slats) are only a few mm across: their shading cannot vary across them, so they stay as they are */
      const ab = [0, 1, 2].map(k => pos.a[b * 3 + k] - pos.a[a * 3 + k]), ac = [0, 1, 2].map(k => pos.a[c * 3 + k] - pos.a[a * 3 + k]),
        area2 = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]);
      if (m <= MAX_EDGE || area2 / m < MIN_HEIGHT) { next.push(a, b, c); continue; } changed = true;
      /* split the longest edge only: keeps triangles from getting needle-thin */
      if (m === e[0]) { const x = mid(a, b); next.push(a, x, c, x, b, c); } else if (m === e[1]) { const x = mid(b, c); next.push(a, b, x, a, x, c); } else { const x = mid(c, a); next.push(a, b, x, x, b, c); } }
    tris = next; }
  return tris;
}

/* real SH basis, same order as capture_light.js */
const Y = (x, y, z) => [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];

/* irradiance from radiance SH (Ramamoorthi & Hanrahan): E(n) = Σ Â_l L_lm Y_lm(n) */
const A = [Math.PI, 2 * Math.PI / 3, 2 * Math.PI / 3, 2 * Math.PI / 3, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4];
const irr = (C, n) => { const b = Y(...n), E = [0, 0, 0]; for (let c = 0; c < 9; c++) for (let ch = 0; ch < 3; ch++) E[ch] += A[c] * C[c][ch] * b[c]; return E.map(v => Math.max(0, v)); };
const trilerp = (it, p, f) => { const t = [0, 1, 2].map(k => Math.min(1, Math.max(0, (p[k] - it.min[k]) / (it.max[k] - it.min[k])))); let q = 0, acc = null;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++, q++) { const w = (i ? t[0] : 1 - t[0]) * (j ? t[1] : 1 - t[1]) * (k ? t[2] : 1 - t[2]); acc = f(it.probes[q], w, acc); } return acc; };
const shAtIt = (it, p) => trilerp(it, p, (pr, w, C) => { C ??= Array.from({ length: 9 }, () => [0, 0, 0]); if (w) for (let c = 0; c < 9; c++) for (let ch = 0; ch < 3; ch++) C[c][ch] += w * pr.sh[c][ch]; return C; });
const visAtIt = (it, p) => trilerp(it, p, (pr, w, V) => { V ??= new Array(light.lamps.length).fill(0); if (w) pr.vis.forEach((v, i) => V[i] += w * v); return V; });
/* direct light of one baked lamp at point p (world) with normal n, before the scale k: [rgb, sun?, direction to the lamp] */
const lampAt = (l, p, n) => { if (l.type === 'dir') { const L = l.d.map(v => -v), c = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]); return { E: l.c.map(v => v * l.I * c), sun: true, L }; }
  const to = [0, 1, 2].map(k => l.p[k] - p[k]), d2 = Math.max(0.04, to[0] ** 2 + to[1] ** 2 + to[2] ** 2), d = Math.sqrt(d2), L = to.map(v => v / d), c = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
  const face = l.type === 'area' ? Math.max(0, -(L[0] * l.d[0] + L[1] * l.d[1] + L[2] * l.d[2])) : 1; return { E: l.c.map(v => v * l.I * c * face / d2), sun: false, L, d }; };
/* how strong the lamps were in the stage's bake: the floor under every item has a lightmap value B (diffuse = albedo·B, so irradiance π·B);
   what the probes saw explains part of it, the lamps the rest. Least squares over every item and channel for one lamp scale and one sun scale. */
const K = (() => { const rows = [];
  for (const it of light.items) { const f = it.floor, up = [0, 1, 0], Ecap = irr(shAtIt(it, [f.p[0], f.p[1] + 0.04, f.p[2]]), up), loc = [0, 0, 0], sun = [0, 0, 0];
    light.lamps.forEach((l, i) => { if (!f.vis[i]) return; const r = lampAt(l, [f.p[0], f.p[1] + 0.01, f.p[2]], up); for (let ch = 0; ch < 3; ch++) (r.sun ? sun : loc)[ch] += r.E[ch]; });
    for (let ch = 0; ch < 3; ch++) rows.push({ it: it.item, ch, t: Math.PI * f.B[ch] - Ecap[ch], a: loc[ch], b: sun[ch] }); }
  let saa = 0, sab = 0, sbb = 0, sat = 0, sbt = 0; for (const r of rows) { saa += r.a * r.a; sab += r.a * r.b; sbb += r.b * r.b; sat += r.a * r.t; sbt += r.b * r.t; }
  const det = saa * sbb - sab * sab; let kl = (sat * sbb - sbt * sab) / det, ks = (saa * sbt - sab * sat) / det;
  if (ks < 0 || !isFinite(ks)) { ks = 0; kl = sat / saa; } if (kl < 0) { kl = 0; ks = sbt / sbb; }
  for (const r of rows) if (r.ch === 1) console.log('  floor', r.it.padEnd(8), 'needed', r.t.toFixed(3), 'lamps give', (kl * r.a + ks * r.b).toFixed(3));
  console.log('lamp scale', kl.toFixed(4), 'sun scale', ks.toFixed(4)); return { loc: kl, sun: ks }; })();

for (const it of light.items) {
  const file = path.join(SRC, it.item + '.glb'); if (!fs.existsSync(file)) { console.log('skip', it.item); continue; }
  const doc = await io.read(file), prims = doc.getRoot().listMeshes().flatMap(m => m.listPrimitives());
  const [ax, ay, az] = it.at, cy = Math.cos(it.yaw), sy = Math.sin(it.yaw);
  const toWorldDir = (x, y, z) => [cy * x + sy * z, y, -sy * x + cy * z], toLocalDir = (x, y, z) => [cy * x - sy * z, y, sy * x + cy * z], toWorld = (x, y, z) => { const d = toWorldDir(x, y, z); return [d[0] + ax, d[1] + ay, d[2] + az]; };
  /* 1. tessellate every primitive (in place) */
  const geos = [];
  for (const p of prims) {
    const attrs = {}; for (const s of p.listSemantics()) { const A = p.getAttribute(s); if (s.startsWith('_')) continue; attrs[s] = { a: Array.from(A.getArray()), n: A.getElementSize(), acc: A }; }
    const idx = tessellate(attrs, Array.from(p.getIndices().getArray()));
    for (const s in attrs) attrs[s].acc.setArray(new Float32Array(attrs[s].a));
    p.getIndices().setArray(new Uint32Array(idx)); geos.push({ p, pos: attrs.POSITION.a, nor: attrs.NORMAL.a, idx });
  }
  /* 2. one BVH over the whole prop, in its own frame */
  const allP = [], allI = []; for (const g of geos) { const o = allP.length / 3; for (const x of g.pos) allP.push(x); for (const i of g.idx) allI.push(i + o); }
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(allP), 3)); bg.setIndex(allI);
  const bvh = new MeshBVH(bg), ray = new THREE.Ray(), lo = [1e9, 1e9], hi = [-1e9, -1e9];
  for (let i = 0; i < allP.length; i += 3) { lo[0] = Math.min(lo[0], allP[i]); hi[0] = Math.max(hi[0], allP[i]); lo[1] = Math.min(lo[1], allP[i + 2]); hi[1] = Math.max(hi[1], allP[i + 2]); }
  const pad = 0.12, under = (x, z) => x > lo[0] - pad && x < hi[0] + pad && z > lo[1] - pad && z < hi[1] + pad;
  /* probes: corners of the capture box, x-major order as written by capture_light.js */
  const shAt = (x, y, z) => shAtIt(it, [x, y, z]);
  const radiance = (C, d) => { const b = Y(...d), L = [0, 0, 0]; for (let c = 0; c < 9; c++) for (let ch = 0; ch < 3; ch++) L[ch] += C[c][ch] * b[c]; return L.map(v => Math.max(0, v)); };
  /* fixed set of cosine-weighted directions around +z, turned onto each normal */
  const dirs = []; for (let i = 0; i < RAYS; i++) { const u = (i + 0.5) / RAYS, phi = i * 2.399963, r = Math.sqrt(u); dirs.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - u)]); }
  let vtx = 0, aoSum = 0;
  for (const g of geos) {
    const n = g.pos.length / 3, out = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      const px = g.pos[v * 3], py = g.pos[v * 3 + 1], pz = g.pos[v * 3 + 2]; let nx = g.nor[v * 3], ny = g.nor[v * 3 + 1], nz = g.nor[v * 3 + 2];
      const tx = Math.abs(nx) < 0.9 ? [0, nz, -ny] : [-nz, 0, nx], tl = Math.hypot(...tx), T = tx.map(c => c / tl), B = [ny * T[2] - nz * T[1], nz * T[0] - nx * T[2], nx * T[1] - ny * T[0]];
      const W = toWorld(px, py, pz), C = shAt(...W); let E = [0, 0, 0], open = 0;
      ray.origin.set(px + nx * 0.003, py + ny * 0.003, pz + nz * 0.003);
      for (const [a, b, c] of dirs) { const dx = a * T[0] + b * B[0] + c * nx, dy = a * T[1] + b * B[1] + c * ny, dz = a * T[2] + b * B[2] + c * nz;
        ray.direction.set(dx, dy, dz); const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, FAR);
        /* the floor right under the prop is in its shadow; the floor further out is lit and already part of the probes */
        let blocked = !!hit; if (!blocked && dy < 0) { const s = -(py + 0.003) / dy, fx = px + dx * s, fz = pz + dz * s; blocked = s < FAR && under(fx, fz); }
        const L = radiance(C, toWorldDir(dx, dy, dz));
        if (blocked) { for (let k = 0; k < 3; k++) E[k] += L[k] * BOUNCE; } else { open++; for (let k = 0; k < 3; k++) E[k] += L[k]; } }
      for (let k = 0; k < 3; k++) E[k] *= Math.PI / RAYS;
      /* direct light of the baked lamps the probes there could see, shadowed by the prop itself */
      const V = visAtIt(it, W), Nw = toWorldDir(nx, ny, nz);
      light.lamps.forEach((l, i) => { if (V[i] < 0.01) return; const r = lampAt(l, W, Nw), s = (r.sun ? K.sun : K.loc) * V[i]; if (!s || !(r.E[0] + r.E[1] + r.E[2] > 0)) return;
        const Ld = toLocalDir(...r.L); ray.direction.set(...Ld); if (bvh.raycastFirst(ray, THREE.DoubleSide, 0, r.sun ? FAR : Math.max(0, r.d - 0.05))) return;
        for (let k = 0; k < 3; k++) E[k] += s * r.E[k]; });
      for (let k = 0; k < 3; k++) out[v * 4 + k] = E[k]; out[v * 4 + 3] = open / RAYS; aoSum += open / RAYS;
    }
    vtx += n; g.p.setAttribute('_BAKED', doc.createAccessor().setArray(out).setType('VEC4').setBuffer(doc.getRoot().listBuffers()[0]));
  }
  doc.getRoot().listScenes()[0].setExtras({ ...doc.getRoot().listScenes()[0].getExtras(), baked: { stage: light.stage, at: it.at, yaw: it.yaw } });
  await io.write(path.join(OUT, it.item + '.glb'), doc);
  console.log(it.item, 'vertices', vtx, 'triangles', allI.length / 3, 'mean AO', (aoSum / vtx).toFixed(2), (fs.statSync(path.join(OUT, it.item + '.glb')).size / 1e6).toFixed(2), 'MB');
}
