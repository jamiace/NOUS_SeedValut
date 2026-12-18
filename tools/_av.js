const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } }); p.on('pageerror', e => console.log('[pageerror]', e.message)); p.on('console', m => { if (m.type() !== 'log') console.log('[c]', m.text().slice(0, 200)); });
  await p.goto('http://localhost:8080/?solo=1&stage=S3'); await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 }); await p.waitForTimeout(3000);
  await p.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  await p.evaluate(() => { const n = window.__nous; n.world.cam.dist = 2.6; n.world.cam.pitch = 0.1; n.world.cam.yaw = Math.PI; });
  await p.waitForTimeout(2500); await p.screenshot({ path: 'build/shots/av0.png' });
  console.log(JSON.stringify(await p.evaluate(() => { const w = window.__nous.world; return [w.hemi.color.toArray(), w.hemi.groundColor.toArray(), w.hemi.intensity]; })));
  console.log(JSON.stringify(await p.evaluate(() => { const w = window.__nous.world, a = [...w.avatars.values()][0], out = []; a.model.traverse(o => { if (o.isMesh) out.push([o.type, o.material.name, o.material.transparent, o.material.opacity, o.material.side, o.material.vertexColors, !!o.geometry.attributes.normal, !!o.geometry.attributes.color]); }); return out.slice(0, 6); })));
  await b.close();
})();
