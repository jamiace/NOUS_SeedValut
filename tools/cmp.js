// usage: node tools/cmp.js <stage> <viewIndex> <out.png> [evalJS]  — game frame from the source camera, no HUD, 1920x1080
const { chromium } = require('playwright');
(async () => {
  const [stage, view, out, js] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +(process.env.W||1920), height: +(process.env.H||1080) }, deviceScaleFactor: 1 });
  p.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto(`http://localhost:8080/?solo=1&stage=${stage}`);
  await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  await p.evaluate(v => { const w = window.__nous.world; w.debugView = v; for (const a of w.avatars.values()) a.group.visible = false; }, +view);
  if (js) { const r = await p.evaluate(js); if (r !== undefined) console.log('eval:', JSON.stringify(r)); }
  await p.waitForTimeout(4000); await p.screenshot({ path: out, timeout: 600000 }); await b.close();
})();
