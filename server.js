// NOUS 末日種子庫 — authoritative room server (HTTP static + WebSocket)
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const PUB = path.join(__dirname, 'public');
const STAGES = JSON.parse(fs.readFileSync(path.join(PUB, 'data/stages.json'), 'utf8'));
const CROPS = JSON.parse(fs.readFileSync(path.join(PUB, 'data/crops.json'), 'utf8'));
// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.tsv': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };
// ICE servers handed to every client for live voice. Override with ICE_SERVERS='[{"urls":"turn:host:3478","username":"u","credential":"p"}]'
let ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]; try { if (process.env.ICE_SERVERS) ICE = JSON.parse(process.env.ICE_SERVERS); } catch { console.log('ICE_SERVERS is not valid JSON; using the default STUN servers'); }
// HTTPS when key.pem + cert.pem sit next to this file (browsers only allow the microphone on https or localhost)
const TLS = fs.existsSync(path.join(__dirname, 'key.pem')) && fs.existsSync(path.join(__dirname, 'cert.pem'));
const create = h => TLS ? require('https').createServer({ key: fs.readFileSync(path.join(__dirname, 'key.pem')), cert: fs.readFileSync(path.join(__dirname, 'cert.pem')) }, h) : http.createServer(h);
const server = create((req, res) => {
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/healthz') { res.writeHead(200); return res.end('ok'); }
  let file;
  if (u.startsWith('/vendor/three/')) file = path.join(__dirname, 'node_modules/three', u.slice('/vendor/three/'.length));
  else file = path.join(PUB, u === '/' ? 'index.html' : u);
  const root = u.startsWith('/vendor/three/') ? path.join(__dirname, 'node_modules/three') : PUB;
  if (!path.resolve(file).startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': ext === '.glb' ? 'public, max-age=86400' : 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
});

// ---------- sockets: the rules live in game.mjs ----------
import('./game.mjs').then(({ createGame }) => {
  /* the last variant per room code and stage, kept in a file so a restart does not forget it */
  const MEMO = path.join(__dirname, 'build/state/last_variant.json'); let last = {}; try { const o = JSON.parse(fs.readFileSync(MEMO, 'utf8')); if (o && typeof o === 'object' && !Array.isArray(o)) last = o; } catch {}
  /* at most 500 entries, one per room code and stage (least recently written dropped); written to a temp file and renamed, so a crash mid-write cannot leave a broken file */
  const memo = { get: k => Object.hasOwn(last, k) ? last[k] : undefined, set: (k, v) => { delete last[k]; last[k] = v; const ks = Object.keys(last); for (const x of ks.slice(0, Math.max(0, ks.length - 500))) delete last[x];
    fs.mkdirSync(path.dirname(MEMO), { recursive: true }); fs.writeFileSync(MEMO + '.tmp', JSON.stringify(last)); fs.renameSync(MEMO + '.tmp', MEMO); } };
  const game = createGame({ STAGES, CROPS, ICE, memo });
  const wss = new WebSocketServer({ server, maxPayload: 2 * 1024 * 1024 });
  wss.on('connection', ws => { const h = game.connect(ws); ws.on('message', raw => h.message(raw)); ws.on('close', () => h.close()); });
  setInterval(() => game.tick(), 100);
  server.listen(PORT, () => { const sc = TLS ? 'https' : 'http'; console.log(`NOUS server on ${sc}://localhost:${PORT}`);
    for (const list of Object.values(require('os').networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  LAN: ${sc}://${n.address}:${PORT}`); });
});
