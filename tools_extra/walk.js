const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 426, height: 240 } })).newPage(); p.setDefaultTimeout(600000);
  p.on('pageerror', e => console.log('[pageerror]', e.message)); p.on('console', m => { if (m.type() === 'warning' && /gait|char/.test(m.text())) console.log(m.text()); });
  await p.goto('http://localhost:8080/?stage=S1'); await p.evaluate(c => { localStorage.nousChar = c; }, process.env.CHAR || 'stark'); await p.reload();
  await p.fill('#in-name', 'T'); await p.click('#join-form button'); await p.waitForSelector('#scr-lobby:not([hidden])');
  await p.click('#btn-bot'); await p.waitForTimeout(800); await p.click('#btn-ready'); await p.click('#btn-start'); await p.click('#cine-skip').catch(() => {});
  await p.waitForFunction(() => window.__nous.stage && document.querySelector('#loading').hidden);
  await p.waitForTimeout(3000); const P = async () => { const r = await p.evaluate(() => { const a = [...window.__nous.world.avatars.values()].find(a => a.local), f = []; a.model.traverse(o => { if (/foot|ankle/i.test(o.name) && !/ik|end|toe/i.test(o.name)) f.push(o.getWorldPosition(new window.__nous.world.scene.position.constructor()).y); }); return f; }); console.log('foot heights idle', r.map(x => x.toFixed(3)).join(' ')); }; await P();
  const info = await p.evaluate(() => [...window.__nous.world.avatars.values()].map(a => ({ n: a.name, local: a.local, gait: a.gait })));
  console.log(JSON.stringify(info));
  const probe = () => p.evaluate(() => new Promise(res => { const W = window.__nous.world, out = { me: [], bot: [] }, v = new W.scene.position.constructor(); let n = 0;
    const feetOf = a => { const f = []; a.model.traverse(o => { if (/foot|ankle/i.test(o.name) && !/ik|end|toe/i.test(o.name)) f.push(o); }); return f; };
    const As = [...W.avatars.values()], me = As.find(a => a.local), bot = As.find(a => !a.local), F = feetOf(me), FB = bot ? feetOf(bot) : [];
    const step = () => { W.scene.updateMatrixWorld(true); out.me.push([me.x, me.z, ...F.flatMap(f => { f.getWorldPosition(v); return [v.x, v.y, v.z]; }), me.anim, me.v]); if (bot) out.bot.push([bot.x, bot.z, ...FB.flatMap(f => { f.getWorldPosition(v); return [v.x, v.y, v.z]; }), bot.anim, bot.v]); if (++n < 45) requestAnimationFrame(step); else res(out); }; requestAnimationFrame(step); }));
  const slip = rows => { let body = 0, foot = 0, planted = 0; if (!rows.length) return null; for (let i = 1; i < rows.length; i++) { const a = rows[i - 1], c = rows[i]; body += Math.hypot(c[0] - a[0], c[1] - a[1]); const s = a[3] + c[3] < a[6] + c[6] ? 2 : 5; if (Math.min(a[3] + c[3], a[6] + c[6]) / 2 > 0.14) continue; planted += Math.hypot(c[0] - a[0], c[1] - a[1]); foot += Math.hypot(c[s] - a[s], c[s + 2] - a[s + 2]); }
    const steps = rows.slice(1).map((c, i) => Math.hypot(c[0] - rows[i][0], c[1] - rows[i][1])); const m = steps.reduce((x, y) => x + y, 0) / steps.length;
    return { body: +body.toFixed(2), stanceFootSlide: +foot.toFixed(2), plantedBody: +planted.toFixed(2), ratio: +(foot / planted).toFixed(2), clip: rows.at(-1).at(-2), v: +rows.at(-1).at(-1).toFixed(2), stepMin: +Math.min(...steps).toFixed(4), stepMean: +m.toFixed(4), stepMax: +Math.max(...steps).toFixed(4) }; };
  await p.keyboard.down('KeyS'); await p.waitForTimeout(4000); let r = await probe(); console.log('walk  me ', JSON.stringify(slip(r.me))); console.log('walk  bot', JSON.stringify(slip(r.bot)));
  await p.keyboard.down('ShiftLeft'); await p.waitForTimeout(4000); r = await probe(); console.log('run   me ', JSON.stringify(slip(r.me))); console.log('run   bot', JSON.stringify(slip(r.bot)));
  await p.keyboard.up('ShiftLeft'); await p.keyboard.up('KeyS'); await p.waitForTimeout(3000);
  await p.screenshot({ path: process.env.OUT || 'build/shots/s1_snow_top.png', timeout: 900000 });
  await b.close();
})();
