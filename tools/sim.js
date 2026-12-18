// Two simulated players walk the whole run against a live server (rule check, no rendering).
const WebSocket = require('ws'); const S = require('../public/data/stages.json');
const url = process.argv[2] || 'ws://localhost:8080', wait = ms => new Promise(r => setTimeout(r, ms));
const mk = name => new Promise(res => { const c = { name, st: null, stage: null, log: [] }; c.ws = new WebSocket(url);
  c.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'hello') { c.id = m.id; c.room = m.room; res(c); } if (m.t === 'stage') { c.stage = m.stage; c.st = m.st; } if (m.t === 'st') c.st = m.st; if (m.t === 'end') c.end = m; if (m.t === 'invite') c.invite = m; if (['say', 'toast'].includes(m.t)) c.log.push((m.who ? m.who + ':' : '') + m.text); });
  c.send = m => c.ws.send(JSON.stringify(m)); c.act = (a, o = {}) => c.send({ t: 'act', a, ...o });
  c.go = (stage, mark, dx = 0, dz = 0) => { const p = Array.isArray(mark) ? [mark[0], 0, mark[1]] : S[stage].marks[mark].p; c.send({ t: 'pos', x: p[0] + dx, z: p[2] + dz, r: 0, a: 0 }); };
  c.ws.on('open', () => c.send({ t: 'join', name, room: process.env.ROOM || '' })); });
const until = async (f, ms = 20000, what = '') => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout: ' + what); await wait(50); } };
(async () => {
  const a = await mk('甲'); process.env.ROOM = a.room; const b = await mk('乙'); const ok = m => console.log('  ✓', m);
  a.send({ t: 'start' }); await wait(200); a.send({ t: 'ready', v: true }); b.send({ t: 'ready', v: true }); await wait(100); a.send({ t: 'start' }); await wait(100); a.send({ t: 'skip' }); b.send({ t: 'skip' });
  // ---- S1 ----
  await until(() => a.stage === 'S1' && b.stage === 'S1', 5000, 'S1'); console.log('S1');
  a.go('S1', 'gate'); await wait(150); a.act('door'); a.go('S1', 'left'); b.go('S1', 'right'); await wait(150);
  a.act('side', { side: 'left' }); await wait(150); if (a.st.sides.left) throw new Error('side joined while frozen'); ok('frozen: cannot push, tools not needed yet');
  a.go('S1', 'shovel'); b.go('S1', 'crowbar'); await wait(150); a.act('pick', { item: 'shovel' }); b.act('pick', { item: 'crowbar' }); await wait(150);
  a.act('pick', { item: 'heater' }); await wait(100); if (a.st.items.heater.holder) throw new Error('two items in one hand'); ok('one hand slot per player');
  a.act('drop'); await wait(100); a.go('S1', 'heater'); await wait(150); a.act('pick', { item: 'heater' }); a.go('S1', 'gate'); await wait(150); a.act('door');
  await until(() => a.st.phase === 'melting', 2000, 'melting'); ok('heater placed -> melting');
  a.go('S1', 'shovel'); await wait(150); a.act('pick', { item: 'shovel' }); await until(() => a.st.phase === 'melted', 12000, 'melted'); ok('ice melted after ~8 s');
  a.go('S1', 'left'); await wait(150); a.act('side', { side: 'left' }); await wait(2600); if (a.st.phase !== 'melted') throw new Error('door opened with one player'); ok('one player cannot open the door');
  b.go('S1', 'right'); await wait(150); b.act('side', { side: 'right' }); await until(() => a.st.phase === 'open', 5000, 'open'); ok('two players with different tools open the door');
  a.go('S1', 'gate'); b.go('S1', 'gate');
  // ---- S2 ----
  await until(() => a.stage === 'S2' && b.stage === 'S2', 8000, 'S2'); console.log('S2 variant', a.st.variant);
  const tot = () => a.st.slots.filter(Boolean).length + a.st.tray + (3 - a.st.found);
  a.go('S2', 'panel'); await wait(150); a.act('slot', { i: 0 }); await wait(100); a.act('slot', { i: 4 }); await wait(100);
  for (const room of ['W', 'O']) { b.go('S2', room); await wait(150);
    if (!a.st.slots[room === 'W' ? 4 : 5]) { a.act('slot', { i: room === 'W' ? 4 : 5 }); await wait(100); }
    for (const f of [1, 2, 3]) { a.act('hold', { room, face: f }); await wait(120); if (a.st.faceHas[room]) { b.act('take', { room }); await wait(120); } if (tot() !== 4) throw new Error('fuse conservation broken'); }
    a.act('hold', { room, face: 0 }); await wait(100); if (!a.st.tray && room === 'W') { a.act('slot', { i: 4 }); await wait(100); } }
  if (a.st.found !== 3) throw new Error('found ' + a.st.found); ok('three fuses found via panel+room cooperation, always 4 in total');
  for (const i of [4, 5]) if (a.st.slots[i]) { a.act('slot', { i }); await wait(80); } for (const i of [0, 1, 2, 3]) if (!a.st.slots[i]) { a.act('slot', { i }); await wait(80); }
  await until(() => a.st.done, 2000, 'S2 done'); ok('four required circuits on'); a.go('S2', 'lift'); b.go('S2', 'lift');
  // ---- S3 ----
  await until(() => a.stage === 'S3' && b.stage === 'S3', 8000, 'S3'); console.log('S3');
  a.go('S3', 'vent'); await wait(150); a.act('k0'); await wait(100);
  for (const r of 'ABCD') { b.go('S3', 'card' + r); await wait(150);
    b.act('search', { spot: 'card' + r }); await wait(150); if (a.st.search) throw new Error('search allowed in whiteout'); 
    a.act('fan', { room: r }); await wait(150); b.go('S3', 'in' + r); await wait(150); b.act('door', { room: r }); b.go('S3', 'card' + r); await until(() => a.st.clear === r, 7000, 'clear ' + r);
    b.act('search', { spot: 'card' + r }); await until(() => a.st.got['card' + r], 4000, 'card ' + r);
    if (r !== 'D') { b.go('S3', 'key' + r); await wait(150); b.act('search', { spot: 'key' + r }); await until(() => a.st.got['key' + r], 4000, 'key ' + r); }
    b.go('S3', 'in' + r); await wait(150); b.act('door', { room: r }); await wait(100); }
  ok('whiteout blocks searching; 4 cards + 3 keys collected room by room'); await until(() => a.st.done, 2000, 'S3 done'); a.go('S3', 'pass'); b.go('S3', 'pass');
  // ---- S4 ----
  await until(() => a.stage === 'S4' && b.stage === 'S4', 8000, 'S4'); await until(() => a.st.deadline && Date.now() > a.st.startAt + 200, 9000, 'S4 start'); console.log('S4 variant', a.st.variant, 'crates', a.st.crates.length);
  const small = a.st.crates.filter(c => c.type === 'S'), big = a.st.crates.find(c => c.type === 'L2');
  b.go('S4', 'reader'); await wait(150); b.act('scanner'); b.go('S4', small[0].mark); await wait(150); b.act('scan', { crate: small[0].id }); await until(() => a.st.crates.find(c => c.id === small[0].id).known, 4000, 'scan'); ok('scanner reveals a crate to the whole team'); b.act('scanner'); await wait(100);
  a.go('S4', big.mark); await wait(150); a.act('grab', { crate: big.id }); await wait(200); if (a.st.crates.find(c => c.id === big.id).lifted) throw new Error('big crate lifted by one'); ok('L2 crate needs two players');
  b.go('S4', big.mark); await wait(150); b.act('grab', { crate: big.id }); await wait(200); if (!a.st.crates.find(c => c.id === big.id).lifted) throw new Error('not lifted');
  a.go('S4', 'load_left'); b.go('S4', 'load_left'); await wait(150); a.act('load'); await wait(150); a.act('load'); await wait(150); if (a.st.loaded !== 1) throw new Error('double load: ' + a.st.loaded); ok('crate loads exactly once');
  for (const c of small.slice(0, 16)) { const p = c === small[0] ? b : (small.indexOf(c) % 2 ? a : b); p.go('S4', c.mark); await wait(120); p.act('grab', { crate: c.id }); await wait(100); p.go('S4', 'load_right'); await wait(120); p.act('load'); await wait(80); }
  console.log('  loaded', a.st.loaded, 'loaders', a.st.loaders, '— waiting for the 210 s deadline…');
  await until(() => a.invite || a.end, 240000, 'settle');
  if (a.invite) { console.log('  invite from', a.invite.name); await wait(a.invite.openIn + 300); a.act('vote', { yes: process.env.YES === '1' }); b.act('vote', { yes: false }); }
  await until(() => a.end, 20000, 'end'); console.log('END', a.end.ending, JSON.stringify({ ...a.end.res, list: a.end.res.list.length, unknown: a.end.res.unknown.length }));
  console.log('dialogue heard:', [...new Set(a.log)].filter(l => l.includes(':')).length, 'lines'); process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
