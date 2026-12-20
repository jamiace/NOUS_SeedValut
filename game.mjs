// NOUS 末日種子庫 — room rules, shared by the Node server (server.js) and the Cloudflare Worker (cloud/worker.mjs).
// createGame() knows nothing about HTTP: it is handed sockets (anything with send() and readyState) and told when to tick.
export function createGame({ STAGES, CROPS, ICE, memo }) {
/* memo: where the last variant of each stage is kept per room code, so a replay never repeats it — the Durable Object's storage in the cloud
   (outlives the room being reclaimed and redeploys), a file for server.js; without one, this process's memory */
if (!memo) { const m = new Map(); memo = { get: k => m.get(k), set: (k, v) => { m.set(k, v); if (m.size > 500) m.delete(m.keys().next().value); } }; }
const RECIPE = ['glutinous_rice', 'red_bean', 'peanut', 'mung_bean', 'lotus_seed', 'black_rice', 'jujube', 'longan'];
const CHARS = ['stark', 'stanlee', 'gwen'];
const P = { // prototype parameters (design doc v0.5)
  meltSec: 8, pushSec: 2, clearSec: 4, searchSec: 1.2, scanSec: 1.5, pcSec: 1.0,
  s4Sec: 210, inviteSec: 12, maxPlayers: 6, voiceMaxBytes: 900000, talkMaxMs: 10000, talkCoolMs: 5000,
};

// ---------- helpers ----------
const rooms = new Map();
let nextId = 1;
const now = () => Date.now();
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/* S1 spots that are no stage mark: behind the expedition van (its hull collider Hull_036 ends at 7.61, 5.69; 0.95 m out, clear of the bumper), the rest shed's floor,
   the snow at the tool room's open front (3.45 m out, clear of its floor and walls), and the borrow log on the work shed bench (notebook__01) */
const S1_SPOT = { vanRear: [6.85, 5.15], toolRoomSnow: [9.75, -1.6], restSupply: [-11.5, 9.9], blanket: [-12, 9], log: [-14.06, -4.04] };
const S1_ZH = { heater: 'Heater 加熱器', shovel: 'Shovel 鏟子', crowbar: 'Crowbar 撬棍', blanket: 'Blanket 毛毯', battery: 'Battery 電池' };
const mark = (s, n) => { const p = STAGES[s].marks[n].p; return [p[0], p[2]]; };
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const shuffle = (arr, r) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

class Room {
  constructor(code) { this.code = code; this.players = new Map(); this.phase = 'lobby'; this.stage = null; this.st = null; this.priv = null; this.solo = false; this.seed = (Math.random() * 2 ** 31) | 0; this.said = new Set(); this.lastVariant = {}; }
  list() { return [...this.players.values()]; }
  bc(m, except) { const s = JSON.stringify(m); for (const p of this.players.values()) if (p !== except && p.ws.readyState === 1) p.ws.send(s); }
  lobbyMsg() { return { t: 'lobby', phase: this.phase, solo: this.solo, players: this.list().map(p => ({ id: p.id, name: p.name, char: p.char, bot: !!p.bot, ready: p.ready })) }; }
  sync() { this.bc({ t: 'st', stage: this.stage, st: this.st }); }
  say(key, who, text, once = true) { if (once) { if (this.said.has(key)) return; this.said.add(key); } this.bc({ t: 'say', who, text, key }); }
  toast(text, to) { const m = { t: 'toast', text }; to ? send(to.ws, m) : this.bc(m); }
  pname(id) { return this.players.get(id)?.name || '隊員'; }
  near(p, pt, d) { return dist([p.x, p.z], pt) <= d; }
  need() { return this.solo ? 1 : 2; }

  // ----- flow -----
  start() {
    this.said.clear(); this.seed = (Math.random() * 2 ** 31) | 0; this.phase = 'intro';
    this.bc({ t: 'intro' }); this.introUntil = now() + 26000; this.skips = new Set();
  }
  enter(stage) {
    this.phase = 'play'; this.stage = stage; this.stageStart = now(); this.gatherT = 0;
    const r = rng(this.seed + stage.charCodeAt(1) * 977);
    const n = this.players.size;
    for (const p of this.players.values()) { p.hand = null; p.busy = null; }
    if (stage === 'S1') {
      /* three replays (design doc v0.5): A tools scattered, B heater lent out to the van (the borrow log says so), C heater has a flat battery slot */
      const v = this.pickVariant('S1', r);
      const [atVan, atRoom] = r() < 0.5 ? ['shovel', 'crowbar'] : ['crowbar', 'shovel']; // one tool by the van, the other in the tool room
      const home = { heater: v === 'B' ? S1_SPOT.vanRear : mark('S1', 'heater'), [atVan]: mark('S1', 'shovel'), [atRoom]: atRoom === 'shovel' ? S1_SPOT.toolRoomSnow : mark('S1', 'crowbar'), blanket: S1_SPOT.blanket };
      /* the spade's tool-room spot is pushed into the snow at the tool room's open front: lying on the dark steel floor inside, the rusty spade could hardly be seen */
      const items = {}; for (const k in home) items[k] = { at: [...home[k]], home: [...home[k]], holder: null, placed: false };
      items.heater.power = v !== 'C';
      if (v === 'C') { const h = r() < 0.5 ? S1_SPOT.vanRear : S1_SPOT.restSupply; items.battery = { at: [...h], home: [...h], holder: null, placed: false }; }
      this.st = { variant: v, phase: 'frozen', melt: 0, push: 0, sides: { left: null, right: null }, items };
    } else if (stage === 'S2') {
      const v = this.pickVariant('S2', r);
      const f = shuffle([1, 2, 3], r), g = shuffle([1, 2, 3], r);
      this.priv = { fuse: v === 'B' ? { W: [f[0]], O: [g[0], g[1]] } : { W: [f[0], f[1]], O: [g[0]] } };
      this.st = { variant: v, slots: [true, false, false, false, false, false], tray: 0, found: 0, faces: { W: 0, O: 0 }, hold: { W: null, O: null }, faceHas: { W: false, O: false }, done: false };
    } else if (stage === 'S3') {
      this.st = { doors: { A: false, B: false, C: false, D: false }, unlocked: [], target: null, op: null, clearT: 0, clear: null, got: {}, cards: 0, search: null, done: false };
    } else if (stage === 'S4') {
      this.buildS4(r, n);
    }
    const names = Object.keys(STAGES[stage].marks).filter(k => k.startsWith('Spawn')).sort();
    let i = 0;
    for (const p of this.players.values()) { const m = mark(stage, names[i++ % names.length]); p.x = m[0]; p.z = m[1]; send(p.ws, { t: 'stage', stage, st: this.st, spawn: m, solo: this.solo }); }
    if (stage === 'S4') setTimeout(() => { if (this.stage === 'S4' && this.phase === 'play' && !this.st.deadline) { this.say('D41', '總部', '風暴快到了。能帶回幾種，就帶回幾種。'); this.st.deadline = now() + 4500 + P.s4Sec * 1000; this.st.startAt = now() + 4500; this.sync(); } }, 1500);
  }
  /* A, B or C, never the one this room code played last (kept in memo, so also across the room being re-created or the server restarting) */
  pickVariant(stage, r) { const key = this.code + ':' + stage; let last = this.lastVariant[stage]; if (last == null) try { last = memo.get(key); } catch (e) { console.error('memo', e); }
    /* plus what each player's browser played last (join 'last'), in a new room too; never all three ruled out */
    const avoid = new Set([last, ...this.list().map(p => p.last?.[stage])].filter(x => 'ABC'.includes(x) && x)); if (avoid.size > 2) avoid.clear(), avoid.add(last);
    let v; do { v = 'ABC'[Math.floor(r() * 3)]; } while (avoid.has(v));
    /* everyone in the room has now played v: their join hint is spent, or one version would stay ruled out for as long as they stay */
    for (const p of this.list()) if (p.last) p.last[stage] = v;
    this.lastVariant[stage] = v; try { memo.set(key, v); } catch (e) { console.error('memo', e); } return v; }
  buildS4(r, n) {
    const big = n >= 3;
    const types = big ? [...Array(24).fill('S'), ...Array(8).fill('L2'), ...Array(4).fill('L3')] : [...Array(18).fill('S'), ...Array(6).fill('L2')];
    const variant = 'ABC'[Math.floor(r() * 3)], uniq = { A: 20, B: 18, C: 14 }[variant];
    const marks = shuffle(Object.keys(STAGES.S4.marks).filter(k => k.startsWith('box_')).sort(), r).slice(0, types.length);
    shuffle(types, r);
    const size = { S: 1, L2: 3, L3: 5 };
    const slots = types.reduce((a, t) => a + size[t], 0);
    const others = shuffle(CROPS.map(c => c.id).filter(id => !RECIPE.includes(id)), r).slice(0, uniq - 8);
    const kinds = [...RECIPE, ...others];
    const pool = [...kinds]; while (pool.length < slots) pool.push(kinds[Math.floor(r() * kinds.length)]);
    shuffle(pool, r);
    const contents = {}; let k = 0;
    const crates = types.map((t, i) => { const id = String(i + 1).padStart(2, '0'); contents[id] = pool.slice(k, k += size[t]); return { id, type: t, mark: marks[i], state: 'shelf', pos: null, carriers: [], lifted: false, known: null }; });
    this.priv = { contents, loadedBy: new Set(), loadedAt: {}, jobs: [] };
    this.st = { variant, crates, loaded: 0, deadline: 0, startAt: 0, frozen: false, scanners: Array.from({ length: Math.max(1, Math.ceil(n / 2)) }, (_, i) => ({ id: 'sc' + i, holder: null, at: [mark('S4', 'reader')[0] + i * 0.5 - 0.3, mark('S4', 'reader')[1] - 0.2] })), knownKinds: 0, loaders: 0 };
  }
  nextStage() { const o = ['S1', 'S2', 'S3', 'S4']; const i = o.indexOf(this.stage); this.bc({ t: 'fade' }); setTimeout(() => { if (this.players.size) this.enter(o[i + 1]); }, 900); this.phase = 'trans'; }
  toLobby(msg) { this.phase = 'lobby'; this.stage = null; this.st = null; for (const p of this.players.values()) p.ready = false; this.bc(this.lobbyMsg()); if (msg) this.toast(msg); }
  gather(pt, d, dt) { // all connected players near a point
    const all = this.list().every(p => this.near(p, pt, d));
    this.gatherT = all ? this.gatherT + dt : 0; return this.gatherT > 0.8;
  }

  // ----- tick (10 Hz) -----
  talkEnd(id, auto) { if (this.talker !== id) return; this.talker = null; const p = this.players.get(id), t = now();
    if (p) { p.coolUntil = t + P.talkCoolMs; p.clipUntil = t + 4000; } this.bc({ t: 'talk', id, on: false, auto: !!auto, cool: P.talkCoolMs }); }
  tick(dt) {
    if (this.talker && (now() > this.talkUntil + 400 || !this.players.has(this.talker))) this.talkEnd(this.talker, true);
    for (const q of this.players.values()) if (q.bot) { try { botTick(this, q, dt); } catch (e) { console.error('bot', e); } }
    if (this.phase === 'intro' && (now() > this.introUntil || this.skips.size >= this.players.size)) return this.enter(this.debugStage || 'S1');
    if (this.phase === 'invite') { if (now() > this.invite.until) this.finish('good'); return; }
    if (this.phase !== 'play') return;
    const st = this.st, S = this.stage;
    if (S === 'S1') {
      let ch = false;
      if (st.phase === 'melting') { st.melt = Math.min(1, st.melt + dt / P.meltSec); if (st.melt >= 1) { st.phase = 'melted'; this.toast('Melt 融化 — 冰退了，大門露出來了。'); } ch = true; }
      for (const side of ['left', 'right']) { const id = st.sides[side]; if (id == null) continue; const p = this.players.get(id); if (!p || !this.near(p, mark('S1', side), 2.2) || !['shovel', 'crowbar'].includes(p.hand)) { st.sides[side] = null; ch = true; } }
      if (st.phase === 'melted') {
        const a = this.players.get(st.sides.left), b = this.players.get(st.sides.right);
        const ok = this.solo ? (a || b) : (a && b && a.hand !== b.hand);
        const before = st.push;
        st.push = ok ? Math.min(1, st.push + dt / P.pushSec) : Math.max(0, st.push - dt);
        if (st.push !== before) ch = true;
        if (st.push >= 1) { st.phase = 'open'; st.sides = { left: null, right: null }; this.openAt = now(); this.say('D14', this.pname(a?.id ?? b?.id), '裡面怎麼比外面還暗？'); this.toast('Open 打開 — 大門開了！全隊到門口集合。'); }
      }
      if (st.phase === 'open' && (this.gather(mark('S1', 'gate'), 5, dt) || now() - this.openAt > 30000)) return this.nextStage();
      if (ch) this.sync();
    } else if (S === 'S2') {
      let ch = false;
      for (const room of ['W', 'O']) {
        const id = st.hold[room]; if (id == null) continue;
        const p = this.players.get(id), powered = st.slots[room === 'W' ? 4 : 5];
        if (!powered || !p || (!this.solo && !this.near(p, mark('S2', 'panel'), 3.6))) { st.hold[room] = null; st.faces[room] = 0; st.faceHas[room] = false; ch = true; }
      }
      if (st.done && (this.gather(mark('S2', 'lift'), 5, dt) || now() - this.doneAt > 40000)) return this.nextStage();
      if (ch) this.sync();
    } else if (S === 'S3') {
      let ch = false;
      if (st.op != null) { const p = this.players.get(st.op); if (!p || (!this.solo && !this.near(p, mark('S3', 'vent'), 3.8))) { st.op = null; st.target = null; ch = true; this.toast('排風台沒人操作，風機停了。'); } }
      const active = st.target && st.op != null && st.doors[st.target];
      const before = st.clear;
      if (active) { st.clearT = Math.min(1, st.clearT + dt / P.clearSec); if (st.clearT >= 1) st.clear = st.target; ch = true; }
      else if (st.clearT > 0 || st.clear) { st.clearT = 0; st.clear = null; ch = true; }
      if (st.clear && st.clear !== before) { this.bc({ t: 'toast', text: `${st.clear} 室雪霧降了一半 — 勉強看得清了。` }); }
      if (!st.clear && before) { this.bc({ t: 'toast', text: `${before} 室又被雪吹白了。` }); if (st.search) { this.toast('搜尋被風雪打斷。', this.players.get(st.search.pid)); st.search = null; } }
      if (st.search) {
        const j = st.search, p = this.players.get(j.pid), room = j.spot.slice(-1);
        if (!p || st.clear !== room || !this.near(p, mark('S3', j.spot), 2.6)) { st.search = null; ch = true; }
        else if (now() >= j.end) {
          st.search = null; st.got[j.spot] = true; ch = true;
          if (j.spot.startsWith('card')) { st.cards++; this.toast(`${p.name} 找到 Control card 控制卡 ${room}（${st.cards}/4）`); if (st.cards >= 4) { st.done = true; this.doneAt = now(); this.say('D34', p.name, '保存區。就是這裡。'); this.toast('四張控制卡到齊 — 到讀卡台集合，前往保存區。'); } }
          else { const nx = 'ABCD'['ABCD'.indexOf(room) + 1]; st.unlocked.push(nx); this.toast(`${p.name} 找到 Activation key 啟動鑰匙 — 排風台解鎖 ${nx} 段`); }
          const left = ['card' + room, 'key' + room].filter(s => STAGES.S3.marks[s] && !st.got[s]).length;
          this.toast(left ? `${room} 室：還有一項未找到` : `${room} 室：本室已完成`);
        }
      }
      if (st.done && (this.gather(mark('S3', 'pass'), 5, dt) || now() - this.doneAt > 40000)) return this.nextStage();
      if (ch) this.sync();
    } else if (S === 'S4') {
      if (!st.deadline) return;
      let ch = false; const t = now();
      for (const c of st.crates) { // incomplete grips: drop out when walking away / disconnected
        if (c.state === 'loaded') continue;
        const pt = this.cratePos(c);
        const keep = c.carriers.filter(id => { const p = this.players.get(id); return p && (c.lifted || this.near(p, pt, 3)); });
        if (keep.length !== c.carriers.length) { if (c.lifted) this.dropCrate(c); else c.carriers = keep; ch = true; }
      }
      this.priv.jobs = this.priv.jobs.filter(j => {
        const p = this.players.get(j.pid), c = st.crates.find(c => c.id === j.crate);
        if (!p || !c) return false;
        if (j.kind === 'scan' && (p.hand !== 'scanner' || !this.near(p, this.cratePos(c), 3.2))) { send(p.ws, { t: 'job', done: false }); return false; }
        if (j.kind === 'pc' && !this.near(p, mark('S4', 'index'), 3.6)) { send(p.ws, { t: 'job', done: false }); return false; }
        if (t < j.end) return true;
        this.reveal(c, p); send(p.ws, { t: 'job', done: true, crate: c.id }); ch = true; return false;
      });
      const left = (st.deadline - t) / 1000;
      if (left <= 30 && left > 0) this.say('D44', '總部', '剩三十秒，車子要走了！');
      if (left <= 60 && left > 0 && this.priv.loadedBy.size < this.need() && st.loaded > 0) this.say('needTwo', '提示', '再讓一位隊員幫忙裝車。');
      if (left <= 0 && !st.frozen) { st.frozen = true; this.say('D45', '司機', '就這些了。關車門。'); this.sync(); setTimeout(() => this.settle(), 2500); return; }
      if (ch) this.sync();
    }
  }
  cratePos(c) {
    if (c.lifted) { const p = this.players.get(c.carriers[0]); if (p) return [p.x, p.z]; }
    return c.pos || mark('S4', c.mark);
  }
  dropCrate(c) { const p = this.players.get(c.carriers[0]); c.pos = p ? [p.x, p.z] : (c.pos || mark('S4', c.mark)); c.state = 'ground'; c.lifted = false; for (const id of c.carriers) { const q = this.players.get(id); if (q) q.busy = null; } c.carriers = []; }
  reveal(c, p) {
    const st = this.st; if (c.known) return;
    c.known = this.priv.contents[c.id];
    const seen = new Set(); let dup = false;
    for (const o of st.crates) if (o.known && o !== c) o.known.forEach(k => seen.add(k));
    const own = new Set(); for (const k of c.known) { if (seen.has(k) || own.has(k)) dup = true; own.add(k); }
    st.knownKinds = new Set(st.crates.filter(o => o.known).flatMap(o => o.known)).size;
    if (dup) this.say('D42', p.name, '還是這種。剛剛那箱也一樣。');
  }
  settle() {
    const st = this.st, pv = this.priv;
    const loaded = st.crates.filter(c => c.state === 'loaded');
    const all = loaded.flatMap(c => pv.contents[c.id]);
    const kinds = [...new Set(all)];
    const res = { boxes: loaded.length, portions: all.length, kinds: kinds.length, dups: all.length - kinds.length, list: kinds, unknown: loaded.filter(c => !c.known).map(c => ({ id: c.id, items: pv.contents[c.id] })), loaders: pv.loadedBy.size, time: Math.round((now() - this.runStart) / 1000) };
    this.result = res;
    if (!loaded.length || pv.loadedBy.size < this.need()) return this.finish('fail');
    if (RECIPE.every(k => kinds.includes(k))) {
      const ps = this.list(), sp = ps[Math.floor(Math.random() * ps.length)];
      this.phase = 'invite'; this.invite = { speaker: sp.id, until: now() + 5000 + P.inviteSec * 1000, votes: new Map() };
      this.bc({ t: 'invite', speaker: sp.id, name: sp.name, char: sp.char, text: '做了這麼多事，我肚子有點餓，大家想不想來吃個有趣的東西？', openIn: 5000, sec: P.inviteSec });
    } else this.finish('normal');
  }
  finish(ending) { if (this.phase === 'end') return; this.phase = 'end'; this.bc({ t: 'end', ending, res: this.result, recipe: RECIPE }); }

  // ----- actions -----
  act(p, m) {
    if (this.phase === 'invite' && m.a === 'vote') {
      const iv = this.invite; if (now() < iv.until - P.inviteSec * 1000 || iv.votes.has(p.id)) return;
      iv.votes.set(p.id, !!m.yes);
      if (m.yes) return this.finish('bad');
      if (this.list().every(q => iv.votes.has(q.id))) return this.finish('good');
      return send(p.ws, { t: 'voted' });
    }
    if (this.phase !== 'play') return;
    const st = this.st, S = this.stage, here = [p.x, p.z];
    const fn = this['act' + S]; if (fn && fn.call(this, p, m, st, here) !== false) this.sync();
  }
  /* S1 hints come only when someone asks for help (Q / 求助, design doc v0.5): headquarters points at the next step for this version, at most every 8 s */
  hintS1() {
    const st = this.st, I = st?.items, h = I?.heater, t = now(); if (!h || t < (this.hintAt || 0)) return;
    const moved = h.holder != null || h.at[0] !== h.home[0] || h.at[1] !== h.home[1];
    let text;
    if (st.phase === 'melted') text = '門兩側各要一個人：一把鏟子、一把撬棍，一起出力。';
    else if (st.phase !== 'frozen') return; /* no hint: the 8 s are not spent */
    else if (h.power && (moved || I.battery?.placed)) text = '加熱器能用了，拿到大門前啟動。';
    else if (!h.power && (this.said.has('C_empty') || moved)) text = '加熱器沒電，要換一顆電池。探險車和休息棚那邊有補給。';
    else if (st.variant === 'B') text = '棚子裡有人用過取暖的東西……工作棚那個位置空了，桌上的借用簿也許有記錄。';
    else text = '棚子裡有人用過取暖的東西。';
    this.hintAt = t + 8000; this.bc({ t: 'say', who: '總部', text, key: 'hintS1' });
  }
  holdItem(p, items, key) { // generic one-hand pickup
    const it = Object.hasOwn(items, key) ? items[key] : null; if (!it || it.holder != null || it.placed || p.hand || p.busy) return false;
    if (dist([p.x, p.z], it.at) > 3) return false;
    it.holder = p.id; p.hand = key; return true;
  }
  actS1(p, m, st, here) {
    const gate = mark('S1', 'gate');
    if (m.a === 'pick') { if (!this.holdItem(p, st.items, m.item)) return false; this.toast(`${p.name} 拿起了 ${S1_ZH[m.item]}`); }
    else if (m.a === 'power') { // C: the battery goes into the heater's empty slot (the heater must be standing, not carried)
      const h = st.items.heater, b = st.items.battery; if (!b || p.hand !== 'battery' || h.power || h.holder != null || dist(here, h.at) > 2.2) return false;
      b.holder = null; b.placed = true; b.at = [...h.at]; p.hand = null; h.power = true; this.toast(`Battery 電池 — ${p.name} 裝好了電池，加熱器的指示燈亮了。`); }
    else if (m.a === 'read') { // B: the borrow log on the work shed bench
      if (st.variant !== 'B' || dist(here, S1_SPOT.log) > 2.2) return false; const t = '借用簿最後一筆：Heater → Expedition van。加熱器被借到探險車那邊了。'; if (this.said.has('B_log')) this.toast(t, p); else this.say('B_log', p.name, t); return false; } /* read aloud once for the team, after that only to whoever reads it again */
    else if (m.a === 'drop') { if (!p.hand) return false; const it = st.items[p.hand]; it.holder = null; it.at = here; it.yaw = +p.r || 0; /* the way the dropper faced: every client lays a spade the same way */ p.hand = null; }
    else if (m.a === 'give') { const q = this.players.get(m.to); if (!p.hand || !q || q.hand || dist(here, [q.x, q.z]) > 3.5) return false; st.items[p.hand].holder = q.id; q.hand = p.hand; p.hand = null; this.toast(`${p.name} 把 ${S1_ZH[q.hand]} 交給 ${q.name}`); }
    else if (m.a === 'door') {
      if (dist(here, gate) > 5) return false;
      if (st.phase === 'frozen' || st.phase === 'melting') {
        if (p.hand === 'heater' && st.phase === 'frozen' && !st.items.heater.power) { this.say('C_empty', p.name, '沒反應……電池欄顯示 Empty。這種加熱器應該能換電池。'); this.toast('Empty 沒電 — 加熱器需要一顆 Battery 電池。', p); return false; }
        if (p.hand === 'heater' && st.phase === 'frozen') { const it = st.items.heater; it.holder = null; it.placed = true; it.at = [gate[0] + 0.9, gate[1] + 0.2]; p.hand = null; st.phase = 'melting'; this.toast('Heat 加熱 — 加熱器啟動，冰層開始融化。'); this.say('D12', p.name, '冰下面還有東西。等一下，我去看看。'); }
        else if (p.hand === 'blanket') { this.say('blanket', p.name, '這下門大概不冷了。'); this.toast('毛毯能保暖，但冰層沒有變化。', p); return false; }
        else { this.say('D11', p.name, '到了。欸，這扇門跟牆凍在一起了。'); this.toast('Frozen 冰凍的 — 門只發出悶響。', p); return false; }
      } else if (st.phase === 'melted') { this.say('D13', p.name, '這邊我來，另一邊誰有空？', false); return false; }
      else return false;
    }
    else if (m.a === 'side') {
      const s = m.side === 'left' ? 'left' : 'right';
      if (st.sides[s] === p.id) { st.sides[s] = null; return; }
      if (st.phase !== 'melted') { this.toast(st.phase === 'open' ? '門已經開了。' : 'Frozen — 冰還沒退，工具使不上力。', p); return false; }
      if (!['shovel', 'crowbar'].includes(p.hand)) { this.toast('需要手持 Shovel 鏟子或 Crowbar 撬棍。', p); return false; }
      if (st.sides[s] != null || dist(here, mark('S1', s)) > 2.2) return false;
      const other = s === 'left' ? 'right' : 'left'; if (st.sides[other] === p.id) st.sides[other] = null;
      st.sides[s] = p.id;
      const o = this.players.get(st.sides[other]);
      if (o && o.hand === p.hand) this.toast('兩邊拿的是同一種工具 — 需要一把鏟子、一把撬棍。');
      else if (o) this.toast('Together 一起 — 兩人就位，合力開門！');
    } else return false;
  }
  actS2(p, m, st, here) {
    const atPanel = dist(here, mark('S2', 'panel')) < 3.6;
    if (m.a === 'slot') {
      const i = m.i | 0; if (!atPanel || st.done || i < 0 || i > 5) return false;
      if (st.slots[i]) { st.slots[i] = false; st.tray++; this.say('D22', p.name, '喔，原來這個還能拿回來。');
        if (i >= 4) { const room = i === 4 ? 'W' : 'O'; if (this.list().some(q => q !== p && this.near(q, mark('S2', room), 4.5))) this.say('D23', '房內隊員', '剛才是誰關的？我還在找耶！', false); }
      } else { if (st.tray <= 0) { this.toast('Empty 空的 — 托盤裡沒有可用的保險絲。', p); return false; } st.slots[i] = true; st.tray--; }
      if (st.slots.slice(0, 4).every(Boolean)) { st.done = true; this.doneAt = now(); st.hold = { W: null, O: null }; st.faces = { W: 0, O: 0 }; this.toast('四項必要功能全亮 — 升降平台已抵達，全隊到平台集合。'); this.bc({ t: 'radio', text: '今天我們要教各位，怎麼把馬鈴薯做得吃不出馬鈴薯的味道。' }); }
    } else if (m.a === 'hold') {
      const room = m.room === 'W' ? 'W' : 'O', face = m.face | 0;
      if (!atPanel || st.done || face < 0 || face > 3) return false;
      if (!st.slots[room === 'W' ? 4 : 5]) { this.toast(`Unavailable — ${room === 'W' ? 'Workshop 工務間' : 'Office 辦公室'} 沒有通電。`, p); return false; }
      if (st.hold[room] != null && st.hold[room] !== p.id) { this.toast(`${this.pname(st.hold[room])} 正在操作這個櫃子。`, p); return false; }
      if (face === 0) { st.hold[room] = null; st.faces[room] = 0; st.faceHas[room] = false; }
      else { st.hold[room] = p.id; st.faces[room] = face; st.faceHas[room] = this.priv.fuse[room].includes(face); }
    } else if (m.a === 'take') {
      const room = m.room === 'W' ? 'W' : 'O';
      if (dist(here, mark('S2', room)) > 3.2 || !st.faceHas[room]) return false;
      if (!this.solo && st.hold[room] === p.id) return false;
      const f = this.priv.fuse[room]; f.splice(f.indexOf(st.faces[room]), 1); st.faceHas[room] = false; st.tray++; st.found++;
      this.toast(`${p.name} 找到 Fuse 保險絲 — 保險絲 ${st.found + 1}/4（已送進共用托盤）`);
      if (st.found >= 3) this.say('D24', p.name, '我找到了！你們都出來了嗎？');
    } else if (m.a === 'look') { if (!atPanel) return false; this.say('D21', p.name, '要亮四個。現在只有一個。'); return false; }
    else return false;
  }
  actS3(p, m, st, here) {
    const R = 'ABCD';
    if (m.a === 'door') {
      const room = R.includes(m.room) ? m.room : null; if (!room) return false;
      if (Math.min(dist(here, mark('S3', 'in' + room)), dist(here, mark('S3', 'out' + room))) > 2.8) return false;
      // a closing door must not trap a body in the doorway
      st.doors[room] = !st.doors[room];
    } else if (m.a === 'k0') { if (st.unlocked.length || dist(here, mark('S3', 'vent')) > 3.6) return false; st.unlocked.push('A'); this.toast(`${p.name} 插入起始鑰匙 K0 — 排風台解鎖 A 段`); }
    else if (m.a === 'fan') {
      if (dist(here, mark('S3', 'vent')) > 3.6) return false;
      if (m.room == null) { if (st.op !== p.id) return false; st.op = null; st.target = null; return; }
      if (!st.unlocked.includes(m.room)) { this.toast('這一段還沒有啟動鑰匙。', p); return false; }
      if (st.op != null && st.op !== p.id && this.players.has(st.op)) { this.toast(`${this.pname(st.op)} 正在操作排風台。`, p); return false; }
      const was = st.clear; st.op = p.id; if (st.target !== m.room) { st.target = m.room; st.clearT = 0; st.clear = null; if (was && this.list().some(q => q !== p && this.roomOf(q) === was)) this.say('D32', '室內隊員', '等一下，你那邊清了，雪全跑來我這邊了！'); }
      if (!st.doors[m.room]) this.toast(`${m.room} 室的分區門還開著 — 關門後才會開始清晰。`);
    } else if (m.a === 'search') {
      const spot = String(m.spot), room = spot.slice(-1);
      if (!STAGES.S3.marks[spot] || !/^(card|key)[A-D]$/.test(spot) || st.got[spot] || st.search) return false;
      if (st.clear !== room || dist(here, mark('S3', spot)) > 2.6) return false;
      if (!this.solo && st.op === p.id) return false;
      st.search = { pid: p.id, spot, end: now() + P.searchSec * 1000 }; this.say('D33', p.name, '先別動，我看見櫃子了。');
    } else return false;
  }
  roomOf(p) { if (p.z > -0.1) return null; return p.x < -10 ? 'A' : p.x < 0 ? 'B' : p.x < 10 ? 'C' : 'D'; }
  actS4(p, m, st, here) {
    if (!st.deadline || st.frozen || now() < st.startAt) return false;
    const c = m.crate ? st.crates.find(c => c.id === m.crate) : null;
    const need = { S: 1, L2: 2, L3: 3 };
    if (m.a === 'scanner') { // pick up / return
      if (p.hand === 'scanner') { const s = st.scanners.find(s => s.holder === p.id); s.holder = null; s.at = here; p.hand = null; return; }
      const s = st.scanners.find(s => s.holder == null && dist(here, s.at) < 3); if (!s || p.busy || p.hand) return false; s.holder = p.id; p.hand = 'scanner';
    } else if (m.a === 'grab') {
      if (!c || c.state === 'loaded' || p.busy || c.carriers.includes(p.id) || c.lifted) return false;
      if (p.hand) { this.toast('先放下識別器（G）才能搬箱。', p); return false; }
      if (dist(here, this.cratePos(c)) > 3.2) return false;
      c.carriers.push(p.id); p.busy = c.id;
      const n = this.solo ? 1 : need[c.type];
      if (c.carriers.length >= n) { c.lifted = true; c.state = 'carried'; c.pos = null; }
      else if (n - c.carriers.length === 1) this.say('D43', p.name, '搭把手，這箱還差一個人。', false);
    } else if (m.a === 'release') {
      const k = st.crates.find(c => c.carriers.includes(p.id)); if (!k) return false;
      if (k.lifted) this.dropCrate(k); else { k.carriers = k.carriers.filter(i => i !== p.id); p.busy = null; }
    } else if (m.a === 'load') {
      const k = st.crates.find(c => c.lifted && c.carriers.includes(p.id)); if (!k) return false;
      const lead = this.players.get(k.carriers[0]), pt = [lead.x, lead.z];
      if (Math.min(dist(pt, mark('S4', 'load_left')), dist(pt, mark('S4', 'load_right'))) > 3.4) { this.toast('還沒到車尾裝卸區。', p); return false; }
      if (now() > st.deadline) return false;
      k.state = 'loaded'; k.lifted = false; for (const id of k.carriers) { this.priv.loadedBy.add(id); const q = this.players.get(id); if (q) q.busy = null; }
      k.carriers = []; st.loaded++; st.loaders = this.priv.loadedBy.size; this.priv.loadedAt[k.id] = now();
      this.bc({ t: 'loaded', crate: k.id, n: st.loaded });
    } else if (m.a === 'scan' || m.a === 'pc') {
      if (!c || c.state === 'loaded' || this.priv.jobs.some(j => j.pid === p.id)) return false;
      if (c.known) { send(p.ws, { t: 'job', done: true, crate: c.id }); return false; }
      if (m.a === 'scan' && (p.hand !== 'scanner' || dist(here, this.cratePos(c)) > 3.2)) return false;
      if (m.a === 'pc' && dist(here, mark('S4', 'index')) > 3.6) return false;
      const sec = m.a === 'scan' ? P.scanSec : P.pcSec;
      this.priv.jobs.push({ pid: p.id, crate: c.id, kind: m.a, end: now() + sec * 1000 }); send(p.ws, { t: 'job', start: true, crate: c.id, sec }); return false;
    } else return false;
  }
  leave(p) {
    this.players.delete(p.id);
    if (!this.list().some(q => !q.bot)) { this.players.clear(); rooms.delete(this.code); return; } // only computer teammates left
    const st = this.st;
    if (st && this.phase === 'play') {
      if (this.stage === 'S1') for (const k in st.items) if (st.items[k].holder === p.id) { st.items[k].holder = null; st.items[k].at = [...st.items[k].home]; } /* back to where this run put it */
      if (this.stage === 'S4') { for (const c of st.crates) if (c.carriers.includes(p.id)) { if (c.lifted) this.dropCrate(c); else c.carriers = c.carriers.filter(i => i !== p.id); } for (const s of st.scanners) if (s.holder === p.id) { s.holder = null; s.at = [p.x, p.z]; } }
      this.sync();
    }
    this.bc({ t: 'left', id: p.id, name: p.name });
    if (this.phase !== 'lobby' && this.phase !== 'end' && this.players.size < this.need()) this.toLobby('隊伍人數不足，已返回房間。');
    else this.bc(this.lobbyMsg());
  }
}


  // ---------- computer teammate ----------
  // Fills the second pair of hands each stage needs, so one person can play through. It follows the human's lead:
  // S1 takes the other tool and the other side of the door; S2 searches the room the human powers, or works the panel when the human
  // goes into a room; S3 runs the vent desk for the room the human is in; S4 joins heavy crates the human grabs and carries scanned ones.
  // It acts through room.act() like any player. It walks in straight lines (no collision) — it is a test helper, not a character.
  function addBot(room) {
    if (room.players.size >= P.maxPlayers) return;
    const b = { id: nextId++, ws: { readyState: 0, send() {} }, name: '電腦隊員', char: CHARS.find(c => !room.list().some(q => q.char === c)) || CHARS[0], ready: true, x: 0, z: 0, r: 0, a: 0, hand: null, busy: null, bot: { cool: 0, idle: 0 } };
    room.players.set(b.id, b); room.bc(room.lobbyMsg());
  }
  function botTick(room, b, dt) {
    const B = b.bot, h = room.list().find(q => !q.bot); if (!h) return;
    if (room.phase === 'intro') { room.skips.add(b.id); return; }
    if (room.phase === 'invite') { const iv = room.invite; if (iv && !iv.votes.has(b.id) && now() >= iv.until - P.inviteSec * 1000 && iv.votes.has(h.id)) room.act(b, { a: 'vote', yes: false }); return; }
    if (room.phase !== 'play' || !room.st) return;
    const st = room.st, S = room.stage; B.cool = Math.max(0, B.cool - dt);
    const go = (pt, stop = 1) => { const dx = pt[0] - b.x, dz = pt[1] - b.z, d = Math.hypot(dx, dz); const gap = d - stop * 0.6; if (gap <= 0.03) { b.a = 0; return true; } /* eases in instead of darting and stopping: speed falls with the remaining gap, top speed 3 m/s */ const v = Math.min(3, gap * 3 + 0.3), k = Math.min(gap, v * dt) / d; b.x += dx * k; b.z += dz * k; b.r = Math.atan2(dx, dz); b.a = v > 1.7 ? 2 : v > 0.5 ? 1 : 0; return d <= stop; };
    const act = m => { if (B.cool > 0) return false; B.cool = 0.6; room.act(b, m); return true; };
    const M = n => mark(S, n), beside = () => go([h.x + 1.4, h.z + 0.8], 0.6);
    if (S === 'S1') {
      if (st.phase === 'open') return void go(M('gate'), 1.5);
      const want = h.hand === 'shovel' ? 'crowbar' : h.hand === 'crowbar' ? 'shovel' : st.phase === 'melted' ? (st.items.crowbar.holder == null ? 'crowbar' : 'shovel') : null;
      if (b.hand && want && b.hand !== want && h.hand === b.hand) return void act({ a: 'drop' });
      /* handed the heater, battery or blanket: put it down at once, at the human's feet (a reachable spot), so it can be fitted or carried */
      if (['heater', 'battery', 'blanket'].includes(b.hand)) { const k = b.hand; if (act({ a: 'drop' }) && !b.hand) { st.items[k].at = [h.x, h.z]; room.sync(); } return; } /* where the human stands: the bot walks through walls and the van */
      if (!b.hand && want) { const it = st.items[want]; if (it.holder == null && !it.placed) { if (go(it.at, 1.2)) act({ a: 'pick', item: want }); return; } }
      if (st.phase === 'melted' && b.hand) {
        const hs = st.sides.left === h.id ? 'left' : st.sides.right === h.id ? 'right' : null, mine = st.sides.left === b.id ? 'left' : st.sides.right === b.id ? 'right' : null;
        const side = hs ? (hs === 'left' ? 'right' : 'left') : mine || 'right';
        if (go(M(side), 1.2) && mine !== side) act({ a: 'side', side }); return;
      }
      return void beside();
    }
    if (S === 'S2') {
      if (st.done) return void go(M('lift'), 1.5);
      const panel = M('panel'), hp = room.near(h, panel, 3.6), hr = room.near(h, M('W'), 4.5) ? 'W' : room.near(h, M('O'), 4.5) ? 'O' : null;
      if (hp) { // the human works the panel: search the room being turned
        const R = st.hold.W === h.id ? 'W' : st.hold.O === h.id ? 'O' : st.slots[4] ? 'W' : st.slots[5] ? 'O' : B.room || 'W'; B.room = R;
        if (go(M(R), 1.4) && st.faceHas[R]) act({ a: 'take', room: R }); return;
      }
      if (!go(panel, 1.6)) return;
      if (st.found >= 3 || !hr) { // every fuse is found (or the human is wandering): light the four required circuits
        if (st.found < 3) return; for (const r of ['W', 'O']) if (st.hold[r] === b.id) return void act({ a: 'hold', room: r, face: 0 });
        const i = [0, 1, 2, 3].find(k => !st.slots[k]); if (i == null) return; if (st.tray > 0) return void act({ a: 'slot', i }); const j = [4, 5].find(k => st.slots[k]); if (j != null) act({ a: 'slot', i: j }); return;
      }
      const i = hr === 'W' ? 4 : 5, left = room.priv.fuse[hr]; // the human is inside a room: power it and turn its cabinet to a face that holds a fuse
      if (!left.length) { if (st.hold[hr] === b.id) act({ a: 'hold', room: hr, face: 0 }); return; }
      if (!st.slots[i]) { if (st.tray > 0) return void act({ a: 'slot', i }); const j = [hr === 'W' ? 5 : 4, 3, 2, 1, 0].find(k => st.slots[k]); if (j != null) act({ a: 'slot', i: j }); return; }
      if (st.hold[hr] !== b.id || !st.faceHas[hr]) act({ a: 'hold', room: hr, face: left[0] });
      return;
    }
    if (S === 'S3') {
      if (st.done) return void go(M('pass'), 1.5);
      if (!go(M('vent'), 1.2)) return;
      if (!st.unlocked.length) return void act({ a: 'k0' });
      const hr = room.roomOf(h); if (hr && st.unlocked.includes(hr) && (st.target !== hr || st.op !== b.id)) act({ a: 'fan', room: hr });
      return;
    }
    if (S === 'S4') {
      if (!st.deadline || st.frozen || now() < st.startAt) return;
      const mine = st.crates.find(c => c.carriers.includes(b.id));
      if (mine) {
        if (!mine.lifted) { B.idle += dt; if (B.idle > 12) { B.idle = 0; act({ a: 'release' }); } return; } B.idle = 0;
        const lead = room.players.get(mine.carriers[0]);
        if (lead && lead.id !== b.id) return void go([lead.x + 1.1, lead.z], 0.4); // the human leads and loads
        if (go(M('load_right'), 1.6)) act({ a: 'load' }); return;
      }
      const help = st.crates.find(c => c.state !== 'loaded' && !c.lifted && c.carriers.includes(h.id));
      if (help) { if (go(room.cratePos(help), 1.6)) act({ a: 'grab', crate: help.id }); return; }
      const late = st.deadline - now() < 70000 && !room.priv.loadedBy.has(b.id), free = st.crates.filter(c => c.type === 'S' && c.state !== 'loaded' && !c.carriers.length && (c.known || late));
      if (free.length) { const at = c => room.cratePos(c), c = free.reduce((m, k) => dist(at(k), [b.x, b.z]) < dist(at(m), [b.x, b.z]) ? k : m); if (go(at(c), 1.6)) act({ a: 'grab', crate: c.id }); return; }
      return void beside();
    }
  }

  // one connected client; returns the handlers the transport calls
  function connect(ws) {
    let p = null, room = null;
    return {
      message(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !p) {
      const code = String(m.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || Math.random().toString(36).slice(2, 6).toUpperCase();
      room = rooms.get(code);
      if (!room) { room = new Room(code); room.solo = !!m.solo; rooms.set(code, room); }
      if (room.players.size >= P.maxPlayers) return send(ws, { t: 'err', text: '房間已滿（最多 6 人）。' });
      if (room.phase !== 'lobby') return send(ws, { t: 'err', text: '這個房間正在遊戲中，請等本局結束。' });
      p = { id: nextId++, ws, last: m.last && typeof m.last === 'object' ? { S1: String(m.last.S1 || '').slice(0, 1), S2: String(m.last.S2 || '').slice(0, 1) } : {}, name: String(m.name || '隊員').slice(0, 12) || '隊員', char: CHARS.includes(m.char) ? m.char : CHARS[room.players.size % 3], ready: false, x: 0, z: 0, r: 0, a: 0, hand: null, busy: null };
      room.players.set(p.id, p);
      send(ws, { t: 'hello', id: p.id, room: code, params: P, ice: ICE });
      return room.bc(room.lobbyMsg());
    }
    if (!p) return;
    switch (m.t) {
      case 'pos': if (Number.isFinite(m.x) && Number.isFinite(m.z)) { p.x = m.x; p.z = m.z; p.r = +m.r || 0; p.a = m.a | 0; } break;
      case 'char': if (room.phase === 'lobby' && CHARS.includes(m.char)) { p.char = m.char; room.bc(room.lobbyMsg()); } break;
      case 'ready': if (room.phase === 'lobby') { p.ready = !!m.v; room.bc(room.lobbyMsg()); } break;
      case 'start': if (room.phase === 'lobby') {
        if (room.players.size < room.need()) return room.toast('至少需要兩位玩家才能出發。', p);
        if (!room.list().every(q => q.ready)) return room.toast('還有隊員沒有準備好。', p);
        room.debugStage = room.solo && /^S[1-4]$/.test(m.stage) ? m.stage : null; room.runStart = now(); room.start();
      } break;
      case 'skip': if (room.phase === 'intro') room.skips.add(p.id); break;
      case 'act': room.act(p, m); break;
      case 'ping': room.bc({ t: 'ping', id: p.id, name: p.name, kind: String(m.kind).slice(0, 12), x: +m.x || 0, z: +m.z || 0 }); if (room.phase === 'play' && room.stage === 'S1') room.hintS1(); break;
      // live voice: WebRTC signalling (offer / answer / ICE candidates) is passed to one named peer in the same room
      case 'rtc': { const q = room.players.get(+m.to); if (q && q !== p && m.d && JSON.stringify(m.d).length < 20000) send(q.ws, { t: 'rtc', from: p.id, d: m.d }); break; }
      // recorded clip: only used for peers the sender has no live connection to (m.to lists them)
      case 'voice': if (typeof m.d === 'string' && m.d.length < P.voiceMaxBytes * 1.4 && (room.talker === p.id || (p.clipUntil || 0) > now())) { p.clipUntil = 0; /* one clip per turn on the channel */ const out = { t: 'voice', id: p.id, name: p.name, mime: String(m.mime).slice(0, 60), d: m.d };
        if (Array.isArray(m.to)) { for (const id of m.to.slice(0, 6)) { const q = room.players.get(+id); if (q && q !== p) send(q.ws, out); } } else room.bc(out, p); } break;
      // radio channel: one speaker at a time. Holding the button asks for the channel; release (or the 10 s limit) frees it and starts that player's cooldown.
      case 'talk': if (m.on) { const t = now(); if ((room.talker && room.talker !== p.id) || (p.coolUntil || 0) > t) { send(p.ws, { t: 'talk', id: p.id, on: false, deny: true, cool: Math.max(0, (p.coolUntil || 0) - t) }); break; }
          if (room.talker !== p.id) { room.talker = p.id; room.talkUntil = t + P.talkMaxMs; room.bc({ t: 'talk', id: p.id, on: true, max: P.talkMaxMs }); } }
        else room.talkEnd(p.id); break;
      case 'bot': if (room.phase === 'lobby') { const b = room.list().find(q => q.bot); if (m.on && !b) addBot(room); else if (!m.on && b) { room.players.delete(b.id); room.bc(room.lobbyMsg()); } } break;
      case 'again': if (room.phase === 'end') room.toLobby(); break;
    }
      },
      close() { if (p && room) room.leave(p); },
    };
  }
  let last = now();
  function tick() {
  const t = now(), dt = (t - last) / 1000; last = t;
  for (const room of rooms.values()) {
    try { room.tick(dt); } catch (e) { console.error('tick', e); }
    if (room.phase === 'play' || room.phase === 'trans' || room.phase === 'invite') room.bc({ t: 'pp', now: t, ps: room.list().map(p => [p.id, +p.x.toFixed(2), +p.z.toFixed(2), +p.r.toFixed(2), p.a, p.hand]) });
  }
  }
  return { connect, tick, rooms, params: P };
}
