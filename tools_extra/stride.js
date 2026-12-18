const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] }); const p = await b.newPage();
  await p.goto('http://localhost:8080/tools_blank.html').catch(() => {}); await p.goto('http://localhost:8080/');
  const r = await p.evaluate(async () => {
    const THREE = await import('three'); const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'); const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
    const L = new GLTFLoader(); const rr = new THREE.WebGLRenderer(); L.setKTX2Loader(new KTX2Loader().setTranscoderPath('/vendor/three/examples/jsm/libs/basis/').detectSupport(rr));
    const out = {};
    for (const c of ['stark', 'stanlee', 'gwen']) {
      const g = await L.loadAsync(`assets/chars/${c}.glb`);
      const box = new THREE.Box3().setFromObject(g.scene), h = box.max.y - box.min.y, sc = 1.74 / h;
      const feet = []; g.scene.traverse(o => { if (/foot|ankle/i.test(o.name) && !/ik|end|toe/i.test(o.name)) feet.push(o); });
      out[c] = { h, feet: feet.map(f => f.name) };
      for (const clip of g.animations) { if (!/walk|run|jog/i.test(clip.name)) continue;
        for (const tr of clip.tracks) if (tr.name.endsWith('.position')) { const v = tr.values; for (let i = 3; i < v.length; i += 3) { v[i] = v[0]; v[i + 2] = v[2]; } }
        const mx = new THREE.AnimationMixer(g.scene), a = mx.clipAction(clip); a.play(); const N = 120, P = feet.map(() => []), v = new THREE.Vector3();
        for (let i = 0; i <= N; i++) { mx.setTime(clip.duration * i / N); g.scene.updateMatrixWorld(true); feet.forEach((f, k) => P[k].push(f.getWorldPosition(v).clone())); }
        let d = 0; for (let i = 0; i < N; i++) { let s = 0; for (let k = 1; k < feet.length; k++) if (P[k][i].y + P[k][i + 1].y < P[s][i].y + P[s][i + 1].y) s = k; d += Math.hypot(P[s][i + 1].x - P[s][i].x, P[s][i + 1].z - P[s][i].z); }
        const range = feet.map((f, k) => { const zs = P[k].map(q => q.z), xs = P[k].map(q => q.x); return +(Math.max(Math.max(...zs) - Math.min(...zs), Math.max(...xs) - Math.min(...xs)) * sc).toFixed(2); });
        out[c][clip.name] = { dur: +clip.duration.toFixed(3), speed: +(d * sc / clip.duration).toFixed(2), range }; mx.stopAllAction(); }
    }
    return out;
  });
  console.log(JSON.stringify(r, null, 1)); await b.close();
})();
