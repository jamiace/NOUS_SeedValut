const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 } }); p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8080/?solo=1&stage=S3'); await p.fill('#in-name', 'T'); await p.click('#join-form button');
  await p.waitForSelector('#scr-lobby:not([hidden])'); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip');
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 600000 });
  await p.evaluate(() => { const n = window.__nous; n.local.x = -5; n.local.z = -4.5; n.world.cam.yaw = 0; n.world.cam.pitch = 0.16; n.world.cam.dist = 4.2; });
  await p.addStyleTag({ content: '#hud{display:none!important}' });
  const shot = async (tag, js) => { await p.evaluate(js); await p.waitForTimeout(3500); await p.screenshot({ path: `build/shots/diag_${tag}.png` }); };
  console.log(JSON.stringify(await p.evaluate(() => window.__nous.world.dyn.children.filter(o => o.userData.noMirror).map(o => o.material.side))));
  await shot('c_asis', "1");
  await shot('d_nooverlay', "document.querySelector('#whiteout').style.display='none'");
  await b.close();
})();
