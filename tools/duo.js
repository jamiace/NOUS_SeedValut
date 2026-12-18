// Two real browser clients in one room: join by code, start, see each other move, push-to-talk clip reaches the other side.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const mk = async name => { const c = await b.newContext({ viewport: { width: 640, height: 360 }, permissions: ['microphone'] }); const p = await c.newPage(); p.on('pageerror', e => console.log(`[${name} pageerror]`, e.message)); return p; };
  const A = await mk('A'), B = await mk('B'), ok = (c, t) => console.log(c ? '  ✓' : '  ✗', t);
  await A.goto('http://localhost:8080/'); await A.fill('#in-name', 'Alpha'); await A.click('#join-form button'); await A.waitForSelector('#scr-lobby:not([hidden])');
  const code = (await A.textContent('#room-code')).trim(); ok(/^\w{4,6}$/.test(code), 'room created ' + code);
  await B.goto('http://localhost:8080/'); await B.fill('#in-name', 'Bravo'); await B.fill('#in-room', code); await B.click('#join-form button'); await B.waitForSelector('#scr-lobby:not([hidden])');
  await A.waitForFunction(() => document.querySelectorAll('#team li').length >= 2); ok(true, 'second player appears in the lobby: ' + (await A.textContent('#team-count')));
  ok(await A.isDisabled('#btn-start'), 'start locked until everyone is ready');
  await B.locator('#chars button, #chars [data-char]').nth(1).click().catch(() => {});
  await A.click('#btn-ready'); await B.click('#btn-ready'); await A.waitForFunction(() => !document.querySelector('#btn-start').disabled); await A.click('#btn-start');
  for (const p of [A, B]) { await p.waitForSelector('#cine:not([hidden])', { timeout: 20000 }).catch(() => {}); }
  await A.click('#cine-skip').catch(() => {}); await B.click('#cine-skip').catch(() => {});
  for (const p of [A, B]) await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden, null, { timeout: 900000 });
  // software rendering in a headless browser starves the main thread; drawing is not what this test checks
  for (const p of [A, B]) await p.evaluate(() => { const w = window.__nous.world, no = () => {}; w.renderer.render = no; w.air.render = no; w.bloom.render = no; w.grade.render = no; });
  ok(true, 'both clients loaded ' + await A.evaluate(() => window.__nous.stage));
  ok(await B.evaluate(() => window.__nous.world.avatars.size) === 2, 'each client has two avatars');
  const before = await B.evaluate(() => { const w = window.__nous.world; const o = [...w.avatars.values()].find(a => !a.local); return [o.tx, o.tz]; });
  await A.bringToFront(); await A.keyboard.down('KeyW'); await A.waitForTimeout(6000); await A.keyboard.up('KeyW'); await A.waitForTimeout(1500);
  const after = await B.evaluate(() => { const w = window.__nous.world; const o = [...w.avatars.values()].find(a => !a.local); return [o.tx, o.tz]; });
  ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 0.3, `B sees A walk ${Math.hypot(after[0] - before[0], after[1] - before[1]).toFixed(2)} m`);
  // live voice
  const live = p => p.evaluate(() => [...window.__nous.voice._peers.values()].map(q => q.pc.connectionState).join(','));
  await A.waitForFunction(() => [...window.__nous.voice._peers.values()].some(q => q.ok), null, { timeout: 30000 }).catch(() => {});
  ok(await live(A) === 'connected' && await live(B) === 'connected', `live voice link A:${await live(A)} B:${await live(B)}`);
  ok(/1\/1/.test(await A.textContent('#voice-link')), 'HUD shows the link: ' + await A.textContent('#voice-link'));
  const energy = () => B.evaluate(async () => { let e = 0; for (const q of window.__nous.voice._peers.values()) (await q.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') e += r.totalAudioEnergy || 0; }); return e; });
  const e0 = await energy(); await A.waitForTimeout(2500); const e1 = await energy();
  ok(e1 - e0 < 1e-4, `mic closed: B receives silence (energy +${(e1 - e0).toExponential(1)})`);
  await B.evaluate(() => { window.__clips = 0; const el = document.querySelector('#radio-rx'); new MutationObserver(() => { if (!el.hidden) window.__clips++; }).observe(el, { attributes: true }); });
  await A.bringToFront(); await A.keyboard.down('Space'); await A.waitForTimeout(800);
  ok(await A.evaluate(() => document.querySelector('#ptt').classList.contains('tx')), 'A: button shows transmitting while held');
  ok(await B.evaluate(() => [...document.querySelectorAll('#mates li')].some(li => li.classList.contains('talk'))), 'B: sees A is talking');
  await A.waitForTimeout(2500); const e2 = await energy();
  ok(e2 - e1 > 1e-3, `held: B hears A live, before release (energy +${(e2 - e1).toExponential(1)})`);
  await A.keyboard.up('Space'); await A.waitForTimeout(1200); const e3 = await energy(); await A.waitForTimeout(2500); const e4 = await energy();
  ok(e4 - e3 < 1e-4, `released: silence again (energy +${(e4 - e3).toExponential(1)})`);
  ok(await B.evaluate(() => window.__clips) === 0, 'no recorded clip was sent, because the live link is up');
  ok(await A.evaluate(() => !document.querySelector('#ptt').classList.contains('tx')), 'A: button returns to idle after release');
  // open mic
  await A.keyboard.press('KeyV'); await A.waitForTimeout(3500); const e5 = await energy();
  ok(e5 - e4 > 1e-3, `open mic (V): B hears A without holding a key (energy +${(e5 - e4).toExponential(1)})`);
  await A.keyboard.press('KeyV'); await A.waitForTimeout(1200); const e6 = await energy(); await A.waitForTimeout(2000); const e7 = await energy();
  ok(e7 - e6 < 1e-4, 'open mic off: silence again');
  await A.screenshot({ path: 'build/shots/duo_A.png', timeout: 600000 }); await B.screenshot({ path: 'build/shots/duo_B.png', timeout: 600000 });
  await b.close();
})().catch(e => { console.log('FAILED', e.message.slice(0, 400)); process.exit(1); });
