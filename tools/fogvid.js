// S3 walk-through recorded frame by frame at a fixed 20 fps game clock. node tools/fogvid.js <3d|sheet>
const { chromium } = require('playwright'); const fs = require('fs');
const mode = process.argv[2] || '3d', dir = `build/vid_${mode}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window), now = performance.now.bind(performance); let q = [], fake = null;
    window.requestAnimationFrame = cb => fake == null ? raf(cb) : (q.push(cb), 0); performance.now = () => fake ?? now();
    window.__manual = () => { fake = now(); }; window.__step = () => { fake += 50; const c = q; q = []; c.forEach(f => f(fake)); }; });
  await p.goto('http://localhost:8080/?solo=1&stage=S3');
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  const set = (x, z) => p.evaluate(([x, z]) => { const n = window.__nous; n.local.x = x; n.local.z = z; n.world.cam.yaw = 0; n.world.cam.pitch = 0.16; n.world.cam.dist = 4.2; }, [x, z]);
  await set(0, 7.26); await p.waitForTimeout(4000); await p.evaluate(() => window.__nous.act('k0')); await p.waitForTimeout(1500); await p.evaluate(() => window.__nous.act('fan', { room: 'A' }));
  await set(-5, 3.2); await p.waitForTimeout(4000);
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => { window.__manual(); r(); })));
  await p.addStyleTag({ content: '#whiteout{transition:none!important}' });
  let f = 0; const frame = async (x, z) => { await set(x, z); await p.evaluate(m => { if (m === 'sheet') window.__nous.world.dyn.children.forEach(o => { if (o.userData.noMirror) o.visible = false; }); window.__step(); }, mode);
    await p.screenshot({ path: `${dir}/${String(f++).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 92, timeout: 600000 }); };
  const ease = t => t * t * (3 - 2 * t);
  for (let i = 0; i < 20; i++) await frame(-5, 3.2);                                  // at door B
  for (let i = 0; i <= 70; i++) await frame(-5 - 10 * ease(i / 70), 3.2);             // along the corridor to door A
  for (let i = 0; i < 15; i++) await frame(-15, 3.2);
  for (let i = 0; i <= 60; i++) await frame(-15, 3.2 - 7 * ease(i / 60));             // walk in through the open door
  for (let i = 0; i < 25; i++) await frame(-15, -3.8);                                // exhaust is on, door open: nothing happens
  await p.evaluate(() => window.__nous.act('door', { room: 'A' })); await p.waitForTimeout(6000);
  for (let i = 0; i < 70; i++) await frame(-15, -3.8);                                // door closed: fog drops to half
  console.log(mode, f, await p.evaluate(() => { const s = window.__nous.st; return { door: s.doors.A, clear: s.clear, white: document.querySelector('#whiteout').style.opacity }; }));
  await b.close();
})();
