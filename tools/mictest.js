// Lobby "hold to test microphone": the clip that is played back must contain sound (fake microphone = beeps), also right after joining when the live mic gate is closed.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const c = await b.newContext({ viewport: { width: 844, height: 390 }, permissions: ['microphone'], hasTouch: true, isMobile: true }), p = await c.newPage(); p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.addInitScript(() => { const d = AudioContext.prototype.decodeAudioData; window.__rms = []; AudioContext.prototype.decodeAudioData = function (buf, ok, no) { return d.call(this, buf, a => { const x = a.getChannelData(0); let s = 0; for (const v of x) s += v * v; window.__rms.push([Math.sqrt(s / x.length), a.duration]); ok && ok(a); }, no); }; });
  await p.goto('http://localhost:8080/'); await p.fill('#in-name', 'T'); await p.tap('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])'); await p.waitForTimeout(1500);
  const ev = t => p.evaluate(t => { const m = document.querySelector('#btn-mictest'); m.setPointerCapture = () => {}; m.dispatchEvent(new PointerEvent(t, { pointerId: 3, bubbles: true })); }, t);
  await ev('pointerdown'); await p.waitForTimeout(2500); console.log('while held:', await p.textContent('#mic-state')); await ev('pointerup'); await p.waitForTimeout(2500);
  const r = await p.evaluate(() => window.__rms); console.log('played back clips [rms, seconds]:', JSON.stringify(r.map(v => v.map(x => +x.toFixed(4)))));
  console.log(r.length && r[0][0] > 0.005 ? '  ✓ the recording has sound' : '  ✗ the recording is silent');
  await b.close();
})();
