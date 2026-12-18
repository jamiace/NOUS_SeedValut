const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); p.setDefaultTimeout(900000);
  p.on('pageerror', e => console.log('[pageerror]', e.message)); p.on('console', m => { if (/error|warn/i.test(m.type()) && /shader|WebGL|THREE/i.test(m.text())) console.log('[console]', m.text().slice(0, 600)); });
  await p.goto('http://localhost:8080/?stage=S1' + (process.env.Q || '')); await p.evaluate(() => { localStorage.nousChar = 'stark'; }); await p.reload();
  await p.fill('#in-name', 'T'); await p.click('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])');
  await p.click('#btn-bot'); await p.waitForTimeout(800); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip').catch(() => {});
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden);
  await p.evaluate(() => { const n = window.__nous; n.local.x = 3.9; n.local.z = 3.4; n.world.cam.yaw = 0.5; n.world.cam.pitch = 0.6; n.world.cam.dist = 5; document.querySelector('#whiteout').style.display = 'none'; }); await p.waitForTimeout(5000);
  console.log(await p.evaluate(() => { const w = window.__nous.world, s = w.stage; return JSON.stringify({ pick: w.shPick.map(l => l && [l.p.x, l.p.y, l.p.z, +l.shK.toFixed(2)]), K: s.shared.uShK.value.toArray(), calls: w.renderer.info.render.calls }); }));
  await p.screenshot({ path: process.env.OUT || 'build/shots/shadow_s1.png' });
  await b.close();
})();
