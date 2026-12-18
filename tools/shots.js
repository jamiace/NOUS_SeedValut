// usage: node tools/shots.js <stage> [w h] — one frame per camera of the Unity scene, no HUD
const { chromium } = require('playwright');
(async () => {
  const [stage, W = 1280, H = 720] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +W, height: +H }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}`);
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  const cams = await p.evaluate(() => { const w = window.__nous.world; for (const a of w.avatars.values()) a.group.visible = false; w.dyn.visible = false; w._set = w.setCircuits.bind(w); w.setCircuits = () => {}; return w.stage.U.cameras.map(c => c.name); });
  for (const [tag, on] of stage === 'S2' ? [['off', false], ['on', true]] : [['', true]]) for (let i = 0; i < cams.length; i++) {
    await p.evaluate(([i, on]) => { const w = window.__nous.world; w._set(() => on); w.debugView = i; }, [i, on]);
    await p.waitForTimeout(2500); const f = `build/shots/${stage}_${i}${tag && '_' + tag}.png`; await p.screenshot({ path: f, timeout: 600000 }); console.log(f, cams[i]);
  }
  await b.close();
})();
