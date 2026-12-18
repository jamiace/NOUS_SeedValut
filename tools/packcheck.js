// usage: node tools/packcheck.js <stage> <out.png> — packed build sanity: gameplay pivots resolve, character textures are GPU-compressed, perf numbers, one frame with the avatar in view
const { chromium } = require('playwright');
(async () => {
  const [stage, out] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }); p.on('pageerror', e => console.log('[pageerror]', e.message));
  p.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) console.log('[err]', m.text().slice(0, 200)); });
  await p.goto(`http://localhost:8080/?solo=1&perf&stage=${stage}`); await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.world.stage?.shared?.tIrr?.value && document.querySelector('#loading').hidden, null, { timeout: 600000 }); await p.waitForTimeout(12000);
  console.log(JSON.stringify(await p.evaluate(() => { const w = window.__nous.world, o = { pivots: {}, av: [] };
    for (const k of ['LeafL', 'LeafR', 'WinterSeal', 'Heater', 'Crowbar', 'rusted_spade', 'CarouselO', 'CarouselW', 'Slot1', 'Slot6', 'Cargo01', 'Cargo35']) { const n = w.nodes(k).length + (w.pivots.get(k)?.children.length || 0); if (n) o.pivots[k] = n; }
    for (const a of w.avatars.values()) { const kinds = {}; a.model?.traverse(m => { for (const mat of [].concat(m.material || [])) for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap']) { const t = mat[k]; if (t) { const s = t.isCompressedTexture ? 'compressed' : 'rgba8'; kinds[s] = (kinds[s] || 0) + 1; } } }); o.av.push(kinds); }
    o.info = { calls: w.renderer.info.render.calls, tris: w.renderer.info.render.triangles, mem: w.renderer.info.memory }; o.perf = document.body.lastElementChild.textContent.split('\n').slice(2, 5); return o; })));
  await p.screenshot({ path: out, timeout: 600000 }); await b.close();
})();
