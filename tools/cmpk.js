// usage: node tools/cmpk.js <stage> <outdir> [query] — fixed-time frames per scene camera, for before/after comparisons (?raw = uncompressed sources)
const { chromium } = require('playwright');
(async () => {
  const [stage, out, q = ''] = process.argv.slice(2), W = 1280, H = 720;
  require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message)); p.on('console', m => { if (/warn|error/.test(m.type())) console.log('[' + m.type() + ']', m.text().slice(0, 200)); });
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}${q && '&' + q}`);
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden && window.__nous.world.stage?.shared?.tIrr?.value, null, { timeout: 900000 }); await p.waitForTimeout(3000);
  await p.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  const info = await p.evaluate(() => { const w = window.__nous.world, st = w.stage; for (const a of w.avatars.values()) a.group.visible = false; w.dyn.visible = false; w._set = w.setCircuits.bind(w); w.setCircuits = () => {};
    const up = st.update.bind(st); st.update = () => up(0, 10); if (st.uTime) st.uTime.value = 10; st.time = 10; // freeze flicker / drift
    const kinds = {}; for (const u of st.textures.values()) { const t = u.value, k = t.isCompressedTexture ? 'compressed:' + t.format : 'rgba8'; kinds[k] = (kinds[k] || 0) + 1; }
    return { cams: st.U.cameras.map(c => c.name), kinds, irr: st.shared.tIrr.value.type, mem: w.renderer.info.memory }; });
  console.log(JSON.stringify(info));
  for (const [tag, on] of stage === 'S2' ? [['off', false], ['on', true]] : [['', true]]) for (let i = 0; i < info.cams.length; i++) {
    await p.evaluate(([i, on]) => { const w = window.__nous.world; w._set(() => on); w.debugView = i; }, [i, on]);
    await p.waitForTimeout(3000); const f = `${out}/${stage}_${i}${tag && '_' + tag}.png`; await p.screenshot({ path: f, timeout: 600000 }); console.log(f);
  }
  await b.close();
})();
