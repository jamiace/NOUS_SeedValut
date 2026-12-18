// usage: node tools/pack.js [S1 S2 ...] [--cell 16]
// Builds the shipped form of a stage from the exported one (public/assets/u/<S>.json + .bin), without touching what is drawn:
//  - static pieces that share a material are merged per spatial cell (far fewer draw calls); anything gameplay moves, toggles or re-tints stays its own node
//  - triangles / vertices reordered for the GPU vertex cache (meshoptimizer), 16-bit indices where they fit
//  - normals and tangents stored as normalized int16 (positions and both UV sets stay float32)
//  - the baked lightmap is converted once to RGB9E5 (what the runtime uploads), so the browser does not decode a 4096² EXR
//  - both files are gzip-compressed for transfer (the client inflates them with DecompressionStream)
// Output: <S>.p.json, <S>.p.bin.gz, lm/<S>.rgb9e5.gz
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const { MeshoptEncoder } = require('meshoptimizer');
const R = path.join(__dirname, '../public/assets/u/');
const args = process.argv.slice(2), ci = args.indexOf('--cell'), CELL = ci >= 0 ? +args.splice(ci, 2)[1] : 16;
const stages = args.length ? args : ['S1', 'S2', 'S3', 'S4'];
const MOVED = /^(Cargo|Carousel|Crowbar|Heater|Leaf|Slot|WinterSeal|rusted_spade)/; // world.pivot() prefixes in main.js

(async () => {
  await MeshoptEncoder.ready;
  for (const S of stages) {
    const U = JSON.parse(fs.readFileSync(R + S + '.json')), bin = fs.readFileSync(R + S + '.bin'), ab = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
    const f32 = a => new Float32Array(ab, a[0], a[1]), u32 = a => new Uint32Array(ab, a[0], a[1]);
    const keep = new Set(); // node indices that stay as they are
    U.service.forEach(s => { if (s.lens != null) keep.add(s.lens); }); (U.grid?.surfaces || []).forEach(s => keep.add(s.node));
    U.nodes.forEach((n, i) => { if (n.local || !(n.active && n.enabled) || MOVED.test(n.name)) keep.add(i); });

    const chunks = []; let off = 0;
    const put = ta => { const b = Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength), pad = (4 - b.length % 4) % 4; chunks.push(b); if (pad) chunks.push(Buffer.alloc(pad)); const r = [off, ta.length]; off += b.length + pad; return r; };
    const q16 = (src, n, w) => { const o = new Int16Array(n * 4); for (let i = 0; i < n; i++) { for (let k = 0; k < w; k++) o[i * 4 + k] = Math.max(-32767, Math.min(32767, Math.round(src[i * w + k] * 32767))); } return o; };
    // geometry -> packed node record. V = { p, n, t, uv, uv2 } float arrays (n/t may be null for effect meshes), idx Uint32Array
    const emit = (base, V, idx, groups, reorder) => {
      let nv = V.p.length / 3;
      if (reorder) { const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, false); // idx is rewritten in place; remap[old] = new
        const mv = (a, w) => { if (!a) return a; const o = new Float32Array(unique * w); for (let i = 0; i < nv; i++) { const j = remap[i]; if (j === 0xffffffff) continue; for (let k = 0; k < w; k++) o[j * w + k] = a[i * w + k]; } return o; };
        V = { p: mv(V.p, 3), n: mv(V.n, 3), t: mv(V.t, 4), uv: mv(V.uv, 2), uv2: mv(V.uv2, 2) }; nv = unique; }
      const n = { ...base, p: put(V.p) };
      if (V.n) { n.n = put(q16(V.n, nv, 3)); n.t = put(q16(V.t, nv, 4)); }
      n.uv = put(V.uv); n.uv2 = put(V.uv2);
      n.i16 = nv <= 65535; n.i = put(n.i16 ? Uint16Array.from(idx) : idx); n.groups = groups; n.q = 1; return n;
    };
    const out = [], map = new Map(), buckets = new Map(); let draws0 = 0, tris = 0;
    U.nodes.forEach((n, i) => {
      draws0 += n.local ? 1 : n.groups.length; tris += n.i[1] / 3;
      if (keep.has(i)) { map.set(i, out.length); const { p, n: nn, t, uv, uv2, i: ii, groups, ...base } = n;
        out.push(emit(base, { p: f32(p).slice(), n: n.local ? null : f32(nn).slice(), t: n.local ? null : f32(t).slice(), uv: f32(uv).slice(), uv2: f32(uv2).slice() }, u32(ii).slice(), groups, !n.local && groups.length === 1)); return; }
      const cx = Math.floor((n.bmin[0] + n.bmax[0]) / 2 / CELL), cz = Math.floor((n.bmin[2] + n.bmax[2]) / 2 / CELL);
      n.groups.forEach(([a, c, m]) => { const k = m + '|' + cx + '|' + cz; if (!buckets.has(k)) buckets.set(k, { m, parts: [] }); buckets.get(k).parts.push({ n, a, c }); });
    });
    for (const [k, B] of buckets) {
      const P = [], N = [], T = [], UV = [], UV2 = [], I = []; let base = 0; const bmin = [1e9, 1e9, 1e9], bmax = [-1e9, -1e9, -1e9];
      for (const { n, a, c } of B.parts) {
        const idx = u32(n.i).subarray(a, a + c), p = f32(n.p), nn = f32(n.n), t = f32(n.t), uv = f32(n.uv), uv2 = f32(n.uv2), re = new Map();
        for (const v of idx) { let j = re.get(v); if (j === undefined) { j = base + re.size; re.set(v, j);
            P.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]); N.push(nn[v * 3], nn[v * 3 + 1], nn[v * 3 + 2]); T.push(t[v * 4], t[v * 4 + 1], t[v * 4 + 2], t[v * 4 + 3]); UV.push(uv[v * 2], uv[v * 2 + 1]); UV2.push(uv2[v * 2], uv2[v * 2 + 1]);
            for (let d = 0; d < 3; d++) { bmin[d] = Math.min(bmin[d], p[v * 3 + d]); bmax[d] = Math.max(bmax[d], p[v * 3 + d]); } }
          I.push(j); }
        base += re.size;
      }
      out.push(emit({ name: 'merged.' + U.materials[B.m].name + '.' + k, active: true, enabled: true, bmin, bmax },
        { p: Float32Array.from(P), n: Float32Array.from(N), t: Float32Array.from(T), uv: Float32Array.from(UV), uv2: Float32Array.from(UV2) }, Uint32Array.from(I), [[0, I.length, B.m]], true));
    }
    const draws1 = out.reduce((s, n) => s + (n.local ? 1 : n.groups.length), 0);
    const P = { ...U, nodes: out, packed: 1, bin: S + '.p.bin.gz', binSize: off,
      service: U.service.map(s => s.lens != null ? { ...s, lens: map.get(s.lens) } : s),
      grid: U.grid && { ...U.grid, surfaces: U.grid.surfaces.map(s => ({ ...s, node: map.get(s.node) })) } };
    // lightmap -> RGB9E5 raw (same packing as vault.js toRGB9E5), gzip
    const lm = execFileSync('python3', [path.join(__dirname, 'lm_rgb9e5.py'), R + U.lightmap, R + 'lm/' + S + '.rgb9e5.gz']).toString().trim().split(' ');
    P.lmraw = { file: 'lm/' + S + '.rgb9e5.gz', w: +lm[0], h: +lm[1] };
    const raw = Buffer.concat(chunks), gz = zlib.gzipSync(raw, { level: 9 });
    fs.writeFileSync(R + S + '.p.bin.gz', gz); fs.writeFileSync(R + S + '.p.json', JSON.stringify(P));
    console.log(S, `draw calls ${draws0} -> ${draws1}`, `nodes ${U.nodes.length} -> ${out.length} (kept ${keep.size})`, `tris ${(tris / 1e6).toFixed(2)}M`,
      `bin ${(bin.length / 1e6).toFixed(1)} MB -> ${(raw.length / 1e6).toFixed(1)} MB in memory, ${(gz.length / 1e6).toFixed(1)} MB download`,
      `lightmap ${(fs.statSync(R + U.lightmap).size / 1e6).toFixed(1)} -> ${(fs.statSync(R + P.lmraw.file).size / 1e6).toFixed(1)} MB download`);
  }
})();
