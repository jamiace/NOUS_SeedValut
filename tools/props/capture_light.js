/* 擷取 S1 場景在每個物品擺放處的實際光照（場景自己的烘焙光照圖 + 反射探針，照遊戲畫面算出來的線性亮度），存成球諧（L2）光照探針；
   另外記下烘焙用燈（group 04）的位置與強度、每個探針和物品底下地板看不看得到它們，以及地板光照圖的值（bake_light.mjs 用來校正直射光的強度）。
   用法：node tools/preview.js 開著，node tools/props/capture_light.js build/props/light_S1.json
   每個物品取外框八個角（外擴 5 cm）各一個探針；擷取時物品、角色、雪花和其他動態物件都藏起來。 */
const { chromium } = require('playwright'); const fs = require('fs');
const out = process.argv[2] || 'build/props/light_S1.json', N = +(process.argv[3] || 64);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 480 } });
  p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (/cube|prop/.test(m.text())) console.log('C', m.text()); });
  await p.goto('http://localhost:8090/?solo=1&stage=S1'); await p.fill('input', 'bake'); await p.click('text=加入遠征隊');
  await p.waitForTimeout(3000); await p.click('#btn-ready').catch(() => {}); await p.waitForTimeout(1000); await p.click('#btn-start', { timeout: 5000 }).catch(() => {});
  for (let i = 0; i < 90; i++) { await p.waitForTimeout(2000); await p.keyboard.press('Escape').catch(() => {}); if (await p.evaluate(() => { const w = window.__nous?.world; let n = 0; w?.dyn.traverse(o => { if (o.userData.item && o.children.some(c => c.userData.prop)) n++; }); w?.stageRoot?.traverse(o => { if (o.userData.item && o.children.some(c => c.userData.prop)) n++; }); return window.__nous?.stage === 'S1' && n >= 4; })) break; }
  await p.waitForTimeout(3000);
  const res = await p.evaluate(async N => {
    const THREE = await import('three'), w = window.__nous.world, r = w.renderer, items = [];
    w.stageRoot.traverse(o => { if (o.userData.item) items.push(o); }); w.dyn.traverse(o => { if (o.userData.item && !items.includes(o)) items.push(o); });
    /* freeze the game loop's view of the world while capturing */
    const hidden = []; const hide = o => { if (o.visible) { hidden.push(o); o.visible = false; } };
    items.forEach(hide); for (const a of w.avatars.values()) hide(a.group || a.model?.parent || a.model); for (const c of w.dyn.children) if (!c.userData.item) hide(c);
    const rt = new THREE.WebGLCubeRenderTarget(N, { type: THREE.FloatType }), cc = new THREE.CubeCamera(0.02, 200, rt), buf = new Float32Array(N * N * 4);
    /* face directions as three's CubeCamera renders them (+x, -x, +y, -y, +z, -z), pixel (i, j) → world direction */
    const gl = (f, u, v) => [[1, -v, -u], [-1, -v, u], [u, 1, v], [u, -1, -v], [u, -v, 1], [-u, -v, -1]][f];
    /* real SH basis in the order (1, y, z, x, xy, yz, 3z²-1, xz, x²-y²) */
    const sh = (x, y, z) => [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
    let dirOf = gl;
    const project = (scene, at) => { cc.position.copy(at); cc.updateMatrixWorld(true); scene.add(cc); cc.update(r, scene); scene.remove(cc);
      const C = Array.from({ length: 9 }, () => [0, 0, 0]); let wsum = 0;
      for (let f = 0; f < 6; f++) { r.readRenderTargetPixels(rt, 0, 0, N, N, buf, f);
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const d = dirOf(f, 2 * (i + 0.5) / N - 1, 2 * (j + 0.5) / N - 1), l = Math.hypot(...d), dw = 1 / (l * l * l), q = (j * N + i) * 4, Y = sh(d[0] / l, d[1] / l, d[2] / l);
          for (let c = 0; c < 9; c++) for (let ch = 0; ch < 3; ch++) C[c][ch] += Math.min(buf[q + ch], 64) * Y[c] * dw; wsum += dw; } }
      for (const c of C) for (let ch = 0; ch < 3; ch++) c[ch] *= 4 * Math.PI / wsum; return C; };
    /* which way three lays out the faces: three coloured lamps off every axis must come back in their own directions */
    { const T = new THREE.Scene(), lamps = [[[1, 0.5, 0.3], 0xff0000], [[0.3, 1, 0.5], 0x00ff00], [[0.5, 0.3, 1], 0x0000ff]];
      for (const [d, c] of lamps) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 8), new THREE.MeshBasicMaterial({ color: c })); m.position.set(...d).normalize().multiplyScalar(3); T.add(m); }
      let best = null;
      for (const su of [1, -1]) for (const sv of [1, -1]) for (const mx of [1, -1]) { dirOf = (f, u, v) => { const d = gl(f, su * u, sv * v); d[0] *= mx; return d; };
        const C = project(T, new THREE.Vector3()), ok = [0, 1, 2].every(ch => C[3][ch] > 0 && C[1][ch] > 0 && C[2][ch] > 0) && C[3][0] > C[3][1] && C[1][1] > C[1][0] && C[2][2] > C[2][0];
        if (ok) best = [su, sv, mx]; }
      if (!best) throw new Error('cube face layout not identified');
      const [su, sv, mx] = best; dirOf = (f, u, v) => { const d = gl(f, su * u, sv * v); d[0] *= mx; return d; }; console.log('cube layout', best.join(',')); }
    /* the lamps the stage's bake was made with (group 04, not drawn in the game): their direct light is in the lightmaps but not in anything a cube capture can see */
    const lamps = w.stage.shadowOnly.map(l => ({ type: l.src.type, p: l.p.toArray(), d: l.d.toArray(), I: l.intensity, c: l.color.toArray(), spot: l.src.spot, inner: l.src.inner }));
    /* 1 where the lamp has a clear line to the point: a 3x3 render toward it with everything drawn white stops 0.35 m short of the lamp (its own fixture); the sun is looked for 60 m up its direction */
    const vrt = new THREE.WebGLRenderTarget(3, 3), vbuf = new Uint8Array(36), white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }), vc = new THREE.PerspectiveCamera(2, 1, 0.02, 10);
    const vis = P => { const sky = w.stage.sky, sv = sky?.visible, bg = w.scene.background; if (sky) sky.visible = false; w.scene.overrideMaterial = white; w.scene.background = new THREE.Color(0);
      const res = lamps.map(l => { const to = l.type === 'dir' ? new THREE.Vector3(...l.d).negate().multiplyScalar(60) : new THREE.Vector3(...l.p).sub(P), dist = to.length();
        vc.position.copy(P); vc.far = Math.max(0.05, dist - 0.35); vc.updateProjectionMatrix(); vc.lookAt(P.clone().add(to)); vc.updateMatrixWorld(true);
        r.setRenderTarget(vrt); r.setClearColor(0x000000, 1); r.clear(); r.render(w.scene, vc); r.readRenderTargetPixels(vrt, 0, 0, 3, 3, vbuf); return vbuf[16] > 127 ? 0 : 1; });
      r.setRenderTarget(null); w.scene.overrideMaterial = null; w.scene.background = bg; if (sky) sky.visible = sv; return res; };
    /* the real ground under a spot: step a 2 cm downward-looking slab camera down until it touches something */
    const groundY = (x, z, top) => { const sky = w.stage.sky, sv = sky?.visible, bg = w.scene.background; if (sky) sky.visible = false; w.scene.overrideMaterial = white; w.scene.background = new THREE.Color(0);
      const oc = new THREE.OrthographicCamera(-0.01, 0.01, 0.01, -0.01, 0, 0.005); let y = top;
      for (; y > -1; y -= 0.005) { oc.position.set(x, y, z); oc.lookAt(x, y - 1, z); oc.updateMatrixWorld(true); r.setRenderTarget(vrt); r.setClearColor(0x000000, 1); r.clear(); r.render(w.scene, oc); r.readRenderTargetPixels(vrt, 0, 0, 3, 3, vbuf); if (vbuf[16] > 127) break; }
      r.setRenderTarget(null); w.scene.overrideMaterial = null; w.scene.background = bg; if (sky) sky.visible = sv; return +(y - 0.0025).toFixed(3); };
    const frt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.FloatType }), fbuf = new Float32Array(16 * 16 * 4);
    const out = [];
    for (const o of items) {
      const k = o.userData.item, prop = o.children.find(c => c.userData.prop);
      /* bake it standing on the real ground there (the game drops items at a flat 0.02 m; shed floors are 0.095 m, snow piles higher) */
      const gy = groundY(o.position.x, o.position.z, o.position.y + 1); o.position.y = gy; o.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(prop, true); box.expandByScalar(0.05); box.min.y = Math.max(box.min.y, gy + 0.04);
      const probes = [];
      for (const cx of [box.min.x, box.max.x]) for (const cy of [box.min.y, box.max.y]) for (const cz of [box.min.z, box.max.z]) {
        const C = project(w.scene, new THREE.Vector3(cx, cy, cz));
        probes.push({ p: [cx, cy, cz], sh: C.map(c => c.map(v => +v.toFixed(5))) }); }
      /* the floor under the item: its own lightmap value (what the bake put there, direct light included) and which lamps it sees */
      const floor = new THREE.Vector3(o.position.x, gy, o.position.z);
      const S = w.stage.shared; S.uDebug.value = 1; const oc = new THREE.OrthographicCamera(-0.15, 0.15, 0.15, -0.15, 0.01, 0.6); oc.position.set(floor.x, floor.y + 0.5, floor.z); oc.lookAt(floor); oc.updateMatrixWorld(true);
      r.setRenderTarget(frt); r.clear(); r.render(w.scene, oc); r.setRenderTarget(null); S.uDebug.value = 0; r.readRenderTargetPixels(frt, 0, 0, 16, 16, fbuf);
      const B = [0, 1, 2].map(ch => { let t = 0; for (let q = 0; q < 256; q++) t += fbuf[q * 4 + ch]; return +(t / 256).toFixed(5); });
      for (const pr of probes) pr.vis = vis(new THREE.Vector3(...pr.p));
      out.push({ item: k, at: o.position.toArray().map(v => +v.toFixed(4)), yaw: +o.rotation.y.toFixed(4), min: box.min.toArray(), max: box.max.toArray(), probes, floor: { p: floor.toArray().map(v => +v.toFixed(4)), B, vis: vis(floor.clone().setY(floor.y + 0.1)) } });
    }
    /* realtime lights as the stage shader lights the floor with them (bollards, fixtures): their shadow of the prop goes into its ground shadow */
    const rtL = w.stage.lights.filter(l => l.on && l.intensity > 0 && !l.grid).map(l => ({ p: l.p.toArray(), c: [l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity], range: l.range, dir: l.dir.toArray(), add: l.add }));
    hidden.forEach(o => o.visible = true); return { items: out, lamps, realtime: rtL };
  }, N);
  fs.writeFileSync(out, JSON.stringify({ stage: 'S1', size: N, ...res }, null, 1));
  for (const it of res.items) console.log(it.item, it.at.join(','), 'floor B', it.floor.B.join('/'), 'lamps seen', it.floor.vis.reduce((a, b) => a + b), it.probes.map(q => q.vis.reduce((a, b) => a + b)).join(','), 'DC', it.probes.map(q => q.sh[0].map(v => (v * 0.282).toFixed(2)).join('/')).join('  '));
  await b.close();
})();
