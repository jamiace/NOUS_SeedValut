// One human (scripted) + the computer teammate play the whole run. MODE=B makes the human search the S2 rooms while the teammate works the panel.
const WebSocket = require('ws'); const S = require('../public/data/stages.json');
const wait = ms => new Promise(r => setTimeout(r, ms)), ok = m => console.log('  ✓', m), ROOM = 'BT' + Math.floor(Math.random() * 90 + 10);
const c = { st: null, stage: null }; let ps = [];
const until = async (f, ms, what) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout: ' + what); await wait(60); } };
(async () => {
  c.ws = new WebSocket((process.argv[2] || 'ws://localhost:8080') + '/ws?room=' + ROOM); await new Promise(r => c.ws.on('open', r));
  c.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'hello') c.id = m.id; if (m.t === 'lobby') c.lobby = m; if (m.t === 'stage') { c.stage = m.stage; c.st = m.st; } if (m.t === 'st') c.st = m.st; if (m.t === 'pp') ps = m.ps; if (m.t === 'invite') c.invite = m; if (m.t === 'end') c.end = m; });
  const send = m => c.ws.send(JSON.stringify(m)), act = (a, o = {}) => send({ t: 'act', a, ...o }), go = (stage, mark) => { const p = Array.isArray(mark) ? [mark[0], 0, mark[1]] : S[stage].marks[mark].p; send({ t: 'pos', x: p[0], z: p[2], r: 0, a: 0 }); return wait(160); };
  send({ t: 'join', name: '人', room: ROOM }); await until(() => c.lobby, 3000, 'lobby');
  send({ t: 'ready', v: true }); await wait(100); send({ t: 'start' }); await wait(200); if (c.stage || c.lobby.phase !== 'lobby') throw new Error('started alone');
  send({ t: 'bot', on: true }); await until(() => c.lobby.players.length === 2 && c.lobby.players[1].bot, 2000, 'bot joins'); ok('computer teammate joins the lobby, ready');
  send({ t: 'start' }); await wait(100); send({ t: 'skip' });
  await until(() => c.stage === 'S1', 6000, 'S1'); console.log('S1');
  await go('S1', 'heater'); act('pick', { item: 'heater' }); await go('S1', 'gate'); act('door'); await until(() => c.st.phase === 'melting', 2000, 'melting');
  await go('S1', 'shovel'); act('pick', { item: 'shovel' }); await until(() => c.st.phase === 'melted', 12000, 'melted');
  await go('S1', 'left'); act('side', { side: 'left' }); await until(() => c.st.phase === 'open', 15000, 'door open with the teammate'); ok('teammate took the other tool and the other side: door open');
  await go('S1', 'gate');
  await until(() => c.stage === 'S2', 12000, 'S2'); console.log('S2 mode', process.env.MODE || 'A');
  if (process.env.MODE === 'B') {
    for (const room of ['W', 'O']) { await go('S2', room); const t = Date.now(); while (Date.now() - t < 25000 && c.st.found < 3) { if (c.st.faceHas[room]) { act('take', { room }); await wait(300); } await wait(150); if (!c.st.faceHas[room] && c.st.hold[room] == null && Date.now() - t > 6000 && !c.st.slots[room === 'W' ? 4 : 5]) break; } }
    if (c.st.found !== 3) throw new Error('found ' + c.st.found); ok('human searched the rooms, teammate worked the panel: 3 fuses');
    await go('S2', [0, 30]); await until(() => c.st.done, 20000, 'teammate lights the four circuits'); ok('teammate lit the four required circuits');
  } else {
    await go('S2', 'panel'); act('slot', { i: 0 }); await wait(150);
    for (const room of ['W', 'O']) { const i = room === 'W' ? 4 : 5; if (!c.st.slots[i]) { act('slot', { i }); await wait(150); }
      for (const f of [1, 2, 3]) { act('hold', { room, face: f }); await wait(200); if (c.st.faceHas[room]) await until(() => !c.st.faceHas[room], 15000, 'teammate takes fuse in ' + room); }
      act('hold', { room, face: 0 }); await wait(120); if (c.st.slots[i]) { act('slot', { i }); await wait(120); } }
    if (c.st.found !== 3) throw new Error('found ' + c.st.found); ok('human worked the panel, teammate searched the rooms: 3 fuses');
    for (const i of [0, 1, 2, 3]) if (!c.st.slots[i]) { act('slot', { i }); await wait(100); }
    await until(() => c.st.done, 3000, 'S2 done');
  }
  await go('S2', 'lift');
  await until(() => c.stage === 'S3', 15000, 'S3'); console.log('S3');
  for (const r of 'ABCD') { await go('S3', 'in' + r); await until(() => c.st.target === r, 15000, 'teammate runs the fan for ' + r); act('door', { room: r }); await go('S3', 'card' + r); await until(() => c.st.clear === r, 9000, 'clear ' + r);
    act('search', { spot: 'card' + r }); await until(() => c.st.got['card' + r], 4000, 'card ' + r);
    if (r !== 'D') { await go('S3', 'key' + r); act('search', { spot: 'key' + r }); await until(() => c.st.got['key' + r], 4000, 'key ' + r); }
    await go('S3', 'in' + r); act('door', { room: r }); await wait(150); }
  ok('teammate ran the vent desk for each room: 4 cards'); await until(() => c.st.done, 3000, 'S3 done'); await go('S3', 'pass');
  await until(() => c.stage === 'S4', 15000, 'S4'); await until(() => c.st.deadline && Date.now() > c.st.startAt + 200, 9000, 'S4 start'); console.log('S4');
  const big = c.st.crates.find(k => k.type === 'L2'), small = c.st.crates.filter(k => k.type === 'S');
  await go('S4', big.mark); act('grab', { crate: big.id }); await until(() => c.st.crates.find(k => k.id === big.id).lifted, 20000, 'teammate joins the heavy crate'); ok('teammate joined the two-person crate');
  await go('S4', 'load_left'); act('load'); await until(() => c.st.loaded === 1, 3000, 'load'); 
  for (const k of small.slice(0, 5)) { await go('S4', k.mark); act('grab', { crate: k.id }); await wait(120); await go('S4', 'load_right'); act('load'); await wait(100); }
  console.log('  loaded', c.st.loaded, '— waiting for the deadline…');
  await until(() => c.invite || c.end, 240000, 'settle'); if (c.invite) { await wait(c.invite.openIn + 300); act('vote', { yes: false }); }
  await until(() => c.end, 25000, 'end'); console.log('END', c.end.ending, 'boxes', c.end.res.boxes, 'loaders', c.end.res.loaders); process.exit(0);
})().catch(e => { console.error('FAIL', e.message, JSON.stringify(c.st).slice(0, 300)); process.exit(1); });
