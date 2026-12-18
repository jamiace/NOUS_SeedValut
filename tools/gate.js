// S1 gate close-up and spawn view (white-out sheet left on, as in play).
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S1');
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.waitForTimeout(6000); await p.screenshot({ path: 'build/shots/gate_a.png', timeout: 600000 });
  await p.evaluate(() => { const n = window.__nous; n.local.x = 0; n.local.z = -1; n.world.cam.pitch = -0.12; n.world.cam.dist = 5; }); await p.waitForTimeout(5000); await p.screenshot({ path: 'build/shots/gate_b.png', timeout: 600000 });
  await p.evaluate(() => { const n = window.__nous; n.local.x = -3.6; n.local.z = 4.2; n.world.cam.yaw = 0.9; n.world.cam.pitch = 0.3; n.world.cam.dist = 4.5; }); await p.waitForTimeout(5000); await p.screenshot({ path: 'build/shots/gate_c.png', timeout: 600000 });
  await b.close();
})();
