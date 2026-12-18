const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const c = await b.newContext({ permissions: ['microphone'] }); const A = await c.newPage(), B = await c.newPage();
  for (const p of [A, B]) p.on('pageerror', e => console.log('[pageerror]', e.message));
  const join = async (p, name, room) => { await p.goto('http://localhost:8080/' + (room ? '?room=' + room : '')); await p.fill('#in-name', name); await p.click('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])'); return p.evaluate(() => document.querySelector('#room-code').textContent); };
  const room = await join(A, 'A'); await join(B, 'B', room);
  const live = p => p.evaluate(() => window.__nous.voice._live());
  await A.waitForTimeout(1500); console.log('after joining      mic open:', await live(A), await live(B));
  let got = 0; await B.exposeFunction('gotClip', n => { got = n; }); await B.evaluate(() => { const v = window.__nous.voice, o = v.onRx; v.onRx = c => { if (c) window.gotClip(c.blob.size); o(c); }; });
  await A.bringToFront(); await A.keyboard.down('Space'); await A.waitForTimeout(600); console.log('while key is held  mic open:', await live(A));
  await A.waitForTimeout(1900); await A.keyboard.up('Space'); await A.waitForTimeout(150); console.log('0.15 s after release (tail)   :', await live(A));
  await A.waitForTimeout(1500); console.log('1.6 s after release mic open:', await live(A), ' clip bytes received by B:', got);
  await b.close();
})();
