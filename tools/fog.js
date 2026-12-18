// S3 whole-stage white-out: corridor, room A before exhaust, room A door closed + exhaust (half), room A exhaust with door open.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S3');
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  const go = async (x, z, yaw, ms = 5000) => { await p.evaluate(([x, z, yaw]) => { const n = window.__nous; n.local.x = x; n.local.z = z; n.world.cam.yaw = yaw; n.world.cam.pitch = 0.16; n.world.cam.dist = 4.2; }, [x, z, yaw]); await p.waitForTimeout(ms); };
  const shot = async tag => { await p.screenshot({ path: `build/shots/fog_${tag}.png`, timeout: 600000 }); console.log(tag, await p.evaluate(() => { const s = window.__nous.st; return { white: document.querySelector('#whiteout').style.opacity, doors: s.doors.A, target: s.target, clearT: s.clearT, clear: s.clear }; })); };
  await go(-3, 6.5, Math.PI / 2); await shot('1_corridor');
  await go(0, 7.26, 0, 3000); await p.evaluate(() => { window.__nous.act('k0'); }); await p.waitForTimeout(1500); await p.evaluate(() => { window.__nous.act('fan', { room: 'A' }); });
  await go(-15, -1.42, 0, 3000); await go(-15, -4.5, 0, 8000); await shot('2_A_fan_door_open');
  await go(-15, -1.42, 0, 3000); await p.evaluate(() => { window.__nous.act('door', { room: 'A' }); }); await go(-15, -4.5, 0, 12000); await shot('3_A_fan_door_closed');
  await b.close();
})();
