// usage: node tools/multi.js <stage> <view> <outPrefix> <setupJS> <js1> <js2> ...  -> outPrefix_0.png (after setup), _1.png ...
const { chromium } = require('playwright');
(async () => {
  const [stage, view, out, setup, ...js] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  p.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) console.log('[console]', m.text().slice(0, 300)); });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}`);
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  await p.evaluate(v => { const w = window.__nous.world; w.debugView = v; for (const a of w.avatars.values()) a.group.visible = false; }, +view);
  const shot = async (i, code) => { if (code) { const r = await p.evaluate(code); if (r !== undefined) console.log(i, JSON.stringify(r)); } await p.waitForTimeout(3500); await p.screenshot({ path: `${out}_${i}.png`, timeout: 600000 }); };
  await shot(0, setup); for (let i = 0; i < js.length; i++) await shot(i + 1, js[i]);
  await b.close();
})();
