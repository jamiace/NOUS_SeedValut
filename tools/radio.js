// Radio channel rules against a running server: one speaker at a time, clip relayed only from the speaker, 10 s limit, 5 s cooldown.
const WebSocket = require('ws'), wait = ms => new Promise(r => setTimeout(r, ms));
const mk = (name, room) => new Promise(res => { const c = { name, log: [] }, ws = c.ws = new WebSocket('ws://localhost:8080/' + (room ? '?room=' + room : ''));
  c.send = m => ws.send(JSON.stringify(m)); ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'hello') { c.id = m.id; c.room = m.room; res(c); } if (m.t === 'talk' || m.t === 'voice') c.log.push(m); });
  ws.on('open', () => c.send({ t: 'join', name, room: room || '' })); });
const ok = (name, cond) => { console.log(cond ? 'PASS' : 'FAIL', name); if (!cond) process.exitCode = 1; };
(async () => {
  const a = await mk('A'), b = await mk('B', a.room); await wait(200); const last = c => c.log[c.log.length - 1], clr = () => { a.log.length = 0; b.log.length = 0; };
  a.send({ t: 'talk', on: true }); await wait(150); ok('A takes the channel, both are told', last(a)?.on === true && last(a).id === a.id && last(b)?.id === a.id && last(b).on === true);
  clr(); b.send({ t: 'talk', on: true }); await wait(150); ok('B is refused while A holds', last(b)?.deny === true && a.log.length === 0);
  clr(); b.send({ t: 'voice', mime: 'audio/webm', d: 'QUJD' }); await wait(150); ok('a clip from B (not the speaker) is not relayed', a.log.length === 0);
  clr(); a.send({ t: 'voice', mime: 'audio/webm', d: 'QUJD' }); a.send({ t: 'talk', on: false }); await wait(150);
  ok("A's clip reaches B on release", b.log.some(m => m.t === 'voice' && m.id === a.id)); ok('release is announced with a 5 s cooldown', b.log.some(m => m.t === 'talk' && m.on === false && m.cool === 5000));
  clr(); a.send({ t: 'talk', on: true }); await wait(150); ok('A is refused during cooldown', last(a)?.deny === true && last(a).cool > 4000);
  clr(); b.send({ t: 'talk', on: true }); await wait(150); ok('B can take the free channel', last(a)?.id === b.id && last(a).on === true);
  clr(); const t0 = Date.now(); while (!b.log.some(m => m.t === 'talk' && m.on === false) && Date.now() - t0 < 13000) await wait(100); const held = Date.now() - t0;
  ok(`B is cut off automatically after ~10 s (${(held / 1000).toFixed(1)} s)`, b.log.some(m => m.auto) && held > 9500 && held < 11500);
  clr(); await wait(300); a.send({ t: 'talk', on: true }); await wait(150); ok('A can talk again once its 5 s cooldown is over', last(b)?.id === a.id && last(b).on === true);
  a.ws.close(); await wait(900); clr(); b.send({ t: 'talk', on: true }); await wait(5400); b.send({ t: 'talk', on: true }); await wait(200); ok('channel is freed when the speaker disconnects', b.log.some(m => m.id === b.id && m.on === true));
  b.ws.close();
})();
