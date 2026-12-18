const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); p.setDefaultTimeout(900000);
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?stage=S1'); await p.evaluate(() => { localStorage.nousChar = 'stanlee'; }); await p.reload();
  await p.fill('#in-name', 'T'); await p.click('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])');
  await p.click('#btn-bot'); await p.waitForTimeout(800); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip').catch(() => {});
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden);
  await p.evaluate(() => { const n = window.__nous; n.local.x = 0; n.local.z = 12; }); await p.waitForTimeout(1000);
  console.log('lights', await p.evaluate(() => { const s = window.__nous.world.stage; return [s.NL, s.lights.filter(l => l.on && l.intensity > 0).length].join('/'); }));
  await p.evaluate(() => { const n = window.__nous, g = n.st.items.heater; n.local.x = g.at[0]; n.local.z = g.at[1] + 0.5; }); await p.evaluate(() => { const n = window.__nous; n.send({ t: 'pos', x: n.local.x, z: n.local.z, r: 0, a: 0 }); }); await p.waitForTimeout(800);
  await p.evaluate(() => window.__nous.act('pick', { item: 'heater' })); await p.waitForTimeout(1500);
  await p.evaluate(() => { const n = window.__nous; const g = n.world.stage.U.marks?.gate; n.local.x = 0; n.local.z = -5.6; }); await p.evaluate(() => { const n = window.__nous; n.send({ t: 'pos', x: n.local.x, z: n.local.z, r: 0, a: 0 }); }); await p.waitForTimeout(800); console.log('hand', await p.evaluate(() => window.__nous.local.hand));
  await p.evaluate(() => { const n = window.__nous; n.act('door'); n.local.z += 2.5; });
  for (let i = 0; i < 2; i++) { await p.screenshot({ path: `build/shots/s1_steam${i}.png` }); console.log(i, await p.evaluate(() => window.__nous.st.phase + ' ' + window.__nous.st.melt.toFixed(2))); }
  await b.close();
})();
