// intro sound check: start a solo game without skipping; confirm the clip decodes and a buffer source starts on slide O04 and is faded on O05
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 800, height: 450 } }); p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.addInitScript(() => { window.__sfx = []; const S = AudioBufferSourceNode.prototype, st = S.start, sp = S.stop; S.start = function (...a) { window.__sfx.push(['start', +(performance.now() / 1000).toFixed(2), +this.buffer.duration.toFixed(2)]); return st.apply(this, a); }; S.stop = function (...a) { window.__sfx.push(['stop', +(performance.now() / 1000).toFixed(2)]); return sp.apply(this, a); }; });
  await p.goto('http://localhost:8080/?solo=1'); await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); const t0 = Date.now();
  let last = ''; while (Date.now() - t0 < 24000) { const tag = await p.textContent('#cine-tag'); if (tag !== last) { last = tag; console.log(((Date.now() - t0) / 1000).toFixed(1) + 's slide', tag); } await p.waitForTimeout(200); }
  console.log(JSON.stringify(await p.evaluate(() => window.__sfx))); await b.close();
})();
