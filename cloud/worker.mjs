// NOUS on Cloudflare: static files come from the R2 bucket (prefix site/), each room is one Durable Object running game.mjs.
import { createGame } from './game.mjs';
import STAGES from './stages.mjs';
import CROPS from './crops.mjs';

const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', glb: 'model/gltf-binary', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', exr: 'application/octet-stream', bin: 'application/octet-stream', hdr: 'application/octet-stream', md: 'text/markdown; charset=utf-8' };
const DEFAULT_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const code = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

export class NousRoom {
  constructor(state, env) { let ice = DEFAULT_ICE; try { if (env.ICE_SERVERS) ice = JSON.parse(env.ICE_SERVERS); } catch {}
    /* the last variant per stage survives this object being reclaimed: loaded before any request, written through on every pick */
    this.last = {}; state.blockConcurrencyWhile(async () => { this.last = (await state.storage.get('lastVariant')) || {}; });
    const memo = { get: k => this.last[k], set: (k, v) => { this.last[k] = v; state.storage.put('lastVariant', this.last).catch(e => console.error('memo', e)); } };
    this.game = createGame({ STAGES, CROPS, ICE: ice, memo }); this.open = 0; this.timer = null; }
  async fetch(req) {
    if (new URL(req.url).pathname === '/selftest') return this.selftest();
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair()); server.accept();
    const h = this.game.connect(server); let done = false; this.open++;
    if (!this.timer) this.timer = setInterval(() => this.game.tick(), 100);
    const end = () => { if (done) return; done = true; try { h.close(); } catch {} if (--this.open <= 0) { clearInterval(this.timer); this.timer = null; } };
    server.addEventListener('message', e => { if (typeof e.data === 'string' && e.data.length < 2 * 1024 * 1024) { try { h.message(e.data); } catch (err) { console.error('message', err); } } });
    server.addEventListener('close', end); server.addEventListener('error', end);
    return new Response(null, { status: 101, webSocket: client });
  }
}

// Runs the room rules inside this runtime with two stand-in players (no network): join, ready, start, then two seconds of ticks.
NousRoom.prototype.selftest = async function () {
  const game = createGame({ STAGES, CROPS, ICE: DEFAULT_ICE }), got = [[], []], mk = i => ({ readyState: 1, send: s => got[i].push(JSON.parse(s)) });
  const a = game.connect(mk(0)), b = game.connect(mk(1)), say = (h, m) => h.message(JSON.stringify(m));
  say(a, { t: 'join', name: 'A', room: 'TEST' }); say(b, { t: 'join', name: 'B', room: 'TEST' }); say(a, { t: 'ready', v: true }); say(b, { t: 'ready', v: true }); say(a, { t: 'start' }); say(a, { t: 'skip' }); say(b, { t: 'skip' });
  say(a, { t: 'rtc', to: got[1].find(m => m.t === 'hello').id, d: { c: 1 } });
  await new Promise(res => { let n = 0; const t = setInterval(() => { game.tick(); if (++n >= 20) { clearInterval(t); res(); } }, 100); });
  const types = g => [...new Set(g.map(m => m.t))];
  return Response.json({ ok: got[0].some(m => m.t === 'stage') && got[1].some(m => m.t === 'rtc'), a: types(got[0]), b: types(got[1]), stage: got[0].find(m => m.t === 'stage')?.stage, players: got[0].filter(m => m.t === 'lobby').pop()?.players.length });
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.headers.get('Upgrade') === 'websocket') { const c = code(url.searchParams.get('room')); if (!c) return new Response('room required', { status: 400 }); return env.ROOMS.get(env.ROOMS.idFromName(c)).fetch(req); }
    if (url.pathname === '/healthz') return new Response('ok');
    if (url.pathname === '/selftest') return env.ROOMS.get(env.ROOMS.idFromName('SELFTEST')).fetch(req);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
    let path; try { path = decodeURIComponent(url.pathname); } catch { return new Response('bad path', { status: 400 }); }
    if (path.includes('..')) return new Response('forbidden', { status: 403 });
    const key = 'site' + (path === '/' ? '/index.html' : path), ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
    const obj = await env.BUCKET.get(key, { range: req.headers, onlyIf: req.headers });
    if (!obj) return new Response('not found', { status: 404 });
    const h = new Headers({ 'Content-Type': MIME[ext] || 'application/octet-stream', ETag: obj.httpEtag, 'Accept-Ranges': 'bytes',
      'Cache-Control': /^site\/(assets|vendor)\//.test(key) ? 'public, max-age=86400' : 'no-cache' });
    if (!obj.body) return new Response(null, { status: 304, headers: h }); // If-None-Match matched
    if (obj.range && req.headers.has('Range')) { const o = obj.range.offset ?? 0, l = obj.range.length ?? obj.size - o; h.set('Content-Range', `bytes ${o}-${o + l - 1}/${obj.size}`); h.set('Content-Length', String(l)); return new Response(obj.body, { status: 206, headers: h }); }
    h.set('Content-Length', String(obj.size));
    return new Response(req.method === 'HEAD' ? null : obj.body, { headers: h });
  },
};
