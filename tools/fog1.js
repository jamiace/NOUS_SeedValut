// S1 with half of the S3 white-out: spawn view and a second angle.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S1');
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.waitForTimeout(6000); await p.screenshot({ path: 'build/shots/fog1_a.png', timeout: 600000 });
  console.log(await p.evaluate(() => ({ pos: [window.__nous.local.x, window.__nous.local.z], yaw: window.__nous.world.cam.yaw, white: document.querySelector('#whiteout').style.opacity, n: window.__nous.world.dyn.children.length })));
  await p.evaluate(() => { const c = window.__nous.world.cam; c.yaw += 2.2; c.pitch = 0.12; }); await p.waitForTimeout(5000); await p.screenshot({ path: 'build/shots/fog1_b.png', timeout: 600000 });
  await b.close();
})();
