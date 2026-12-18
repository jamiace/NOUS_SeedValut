// S3 rooms A and B as a player sees them: from the corridor through the open door, and standing inside. HUD left on.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S3');
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  for (const [tag, x, z, yaw] of [['A_door', -15, 3.2, 0], ['A_in', -15, -4.5, 0], ['B_door', -5, 3.2, 0], ['B_in', -5, -4.5, 0]]) {
    await p.evaluate(([x, z, yaw]) => { const n = window.__nous; n.local.x = x; n.local.z = z; n.world.cam.yaw = yaw; n.world.cam.pitch = 0.16; n.world.cam.dist = 4.2; }, [x, z, yaw]);
    await p.waitForTimeout(6000); await p.screenshot({ path: `build/shots/snow_${tag}.png`, timeout: 600000 });
    console.log(tag, await p.evaluate(() => ({ white: document.querySelector('#whiteout').style.opacity, pos: [window.__nous.local.x, window.__nous.local.z] })));
  }
  await b.close();
})();
