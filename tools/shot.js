// usage: node tools/shot.js <stage> <outPrefix> [evalJS]
const { chromium } = require('playwright');
(async () => {
  const [stage, out, js] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.text().slice(0, 300)); });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}`);
  await p.fill('#in-name', '測試員'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.screenshot({ path: out + '_lobby.png' });
  await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 400000 });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: out + '_a.png' });
  if (js) { const r = await p.evaluate(js); if (r !== undefined) console.log('eval:', JSON.stringify(r)); await p.waitForTimeout(1500); await p.screenshot({ path: out + '_b.png' }); }
  await b.close();
})();
