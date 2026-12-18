// Phone landscape (844x390, touch) layout check in S1, plus a joystick drag.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const c = await b.newContext({ viewport: { width: +(process.env.VW || 844), height: +(process.env.VH || 390) }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); const p = await c.newPage(); p.setDefaultTimeout(300000);
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S1'); await p.screenshot({ path: 'build/shots/phone_join.png' });
  await p.fill('#in-name', 'T'); await p.tap('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])'); await p.screenshot({ path: 'build/shots/phone_lobby.png' });
  await p.tap('#btn-ready'); await p.tap('#btn-start'); await p.tap('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.evaluate(() => { const n = window.__nous; n.local.x = -4.6; n.local.z = 3.2; }); await p.waitForTimeout(5000);
  const before = await p.evaluate(() => [window.__nous.local.x, window.__nous.local.z]);
  const ev = (type, dy) => p.evaluate(([type, dy]) => { const sk = document.querySelector('#stick'), r = sk.getBoundingClientRect(); sk.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 + dy, pointerType: 'touch', bubbles: true })); }, [type, dy]);
  await p.evaluate(() => { const sk = document.querySelector('#stick'); sk.setPointerCapture = () => {}; });
  await ev('pointerdown', 0); await ev('pointermove', -40);
  await p.waitForTimeout(6000); await p.screenshot({ path: '' + (process.env.OUT || 'build/shots/phone_play.png') + '', timeout: 900000 });
  await ev('pointerup', 0);
  const after = await p.evaluate(() => [window.__nous.local.x, window.__nous.local.z]);
  console.log('rot', await p.evaluate(() => [document.documentElement.className, document.querySelector('#gl').width, document.querySelector('#gl').height].join(' ')), 'touch class', await p.evaluate(() => document.body.classList.contains('touch')), 'moved', Math.hypot(after[0] - before[0], after[1] - before[1]).toFixed(2), 'm');
  await b.close();
})();
