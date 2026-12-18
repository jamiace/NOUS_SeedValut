// finds which lat-long orientation makes each probe capture line up with the real scene seen from the probe position
const { chromium } = require('playwright');
(async () => {
  const stage = process.argv[2] || 'S2';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}`);
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  const r = await p.evaluate(async () => {
    const THREE = await import('three'), V = await import('/js/vault.js'), w = window.__nous.world, st = w.stage, R = w.renderer, N = 32;
    for (const a of w.avatars.values()) a.group.visible = false; w.dyn.visible = false;
    const read = (scene, pos) => { const rt = new THREE.WebGLCubeRenderTarget(N, { type: THREE.UnsignedByteType }), cc = new THREE.CubeCamera(0.05, 400, rt); cc.position.copy(pos); cc.update(R, scene); const out = [];
      for (let f = 0; f < 6; f++) { const buf = new Uint8Array(N * N * 4); R.readRenderTargetPixels(rt, 0, 0, N, N, buf, f); for (let i = 0; i < buf.length; i += 4) out.push(buf[i] + buf[i + 1] + buf[i + 2]); } rt.dispose(); return out; };
    const corr = (a, b) => { const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let sab = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; } return sab / Math.sqrt(sa * sb + 1e-9); };
    const res = [];
    for (const pr of st.probes) { const pos = new THREE.Vector3(...pr.p); const real = read(w.scene, pos).map(v => Math.sqrt(v)); const row = [];
      for (let mode = 0; mode < 8; mode++) { const sc = new THREE.Scene(), m = new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { map: { value: st.equi[pr.i] } }, vertexShader: V.DIR_VERT, fragmentShader: V.EQUI_FRAG(mode).replace('gl_FragColor = vec4(', 'gl_FragColor = vec4(1.6 * ') });
        sc.add(new THREE.Mesh(new THREE.SphereGeometry(5, 64, 32), m)); row.push(+corr(real, read(sc, new THREE.Vector3()).map(v => Math.sqrt(v))).toFixed(3)); }
      res.push([pr.name, row]); }
    return res;
  });
  console.log(JSON.stringify(r)); await b.close();
})();
