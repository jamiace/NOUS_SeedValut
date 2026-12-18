const { firefox } = require('playwright');
(async () => { const b = await firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true, 'webgl.disabled': false, 'gfx.webrender.software': true, 'layers.acceleration.force-enabled': true, 'webgl.enable-webgl2': true, 'security.sandbox.content.level': 0 } }); const p = await b.newPage({ ignoreHTTPSErrors: true });
  p.on('pageerror', e => console.log('[pageerror]', e.message, (e.stack || '').split('\n')[1])); p.on('console', m => { if (m.type() === 'error') console.log('[err]', m.text().slice(0, 300)); });
  p.on('requestfailed', r => console.log('[failed]', r.url().slice(0, 120), r.failure()?.errorText)); p.on('response', r => { if (r.status() >= 400) console.log(r.status(), r.url().slice(0, 120)); });
  p.on('websocket', w => { console.log('[ws]', w.url()); w.on('close', () => console.log('[ws closed]')); w.on('socketerror', e => console.log('[ws error]', e)); w.on('framereceived', f => console.log('[ws rx]', String(f.payload).slice(0, 80))); });
  await p.goto(process.argv[2]); await p.waitForTimeout(3000); await p.fill('#in-name', 'T'); await p.click('#join-form button'); await p.waitForTimeout(6000);
  console.log(await p.evaluate(() => JSON.stringify({ join: document.querySelector('#scr-join').hidden, lobby: document.querySelector('#scr-lobby').hidden, err: document.querySelector('#join-err').textContent })));
  await b.close(); })();
