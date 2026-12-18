/* 本機預覽：用本機的程式碼（public/、game.mjs），但本機沒有的美術資產（場景、角色等，放在 R2）從線上版抓，
   存進 build/asset_cache/ 之後就讀快取。不改 server.js，也不需要把 1 GB 的資產全部下載下來。
   用法：node tools/preview.js        然後開 http://localhost:8090/?solo=1&stage=S1
   環境變數：PORT（預設 8090）、ORIGIN（預設線上網址） */
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const R = path.join(__dirname, '..'), PUB = path.join(R, 'public'), CACHE = path.join(R, 'build/asset_cache');
const PORT = process.env.PORT || 8090, ORIGIN = process.env.ORIGIN || 'https://nous-seedvault.jamiace.workers.dev';
const STAGES = JSON.parse(fs.readFileSync(path.join(PUB, 'data/stages.json'), 'utf8'));
const CROPS = JSON.parse(fs.readFileSync(path.join(PUB, 'data/crops.json'), 'utf8'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.ktx2': 'image/ktx2' };

const sendFile = (res, file) => fs.stat(file, (err, st) => {
  if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

/* 從線上抓一個檔案存進快取；同一個檔案同時被要很多次時只抓一次 */
const pending = new Map();
const fetchToCache = (u, dest) => pending.get(u) || pending.set(u, new Promise(ok => {
  https.get(ORIGIN + u, r => {
    if (r.statusCode !== 200) { r.resume(); return ok(false); }
    fs.mkdirSync(path.dirname(dest), { recursive: true }); const tmp = dest + '.part', out = fs.createWriteStream(tmp);
    r.pipe(out); out.on('finish', () => { fs.renameSync(tmp, dest); ok(true); }); out.on('error', () => ok(false));
  }).on('error', () => ok(false));
}).finally(() => pending.delete(u))).get(u);

const server = http.createServer(async (req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/healthz') { res.writeHead(200); return res.end('ok'); }
  const vendor = u.startsWith('/vendor/three/'), lab = u.startsWith('/lab/'), root = vendor ? path.join(R, 'node_modules/three') : lab ? path.join(R, 'tools/charanim') : PUB; /* /lab/ = 動作實驗室（tools/charanim） */
  const file = path.join(root, vendor ? u.slice('/vendor/three/'.length) : lab ? u.slice('/lab/'.length) : (u === '/' ? 'index.html' : u));
  if (!path.resolve(file).startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file)) return sendFile(res, file);
  /* 本機沒有：只有 /assets/ 底下的才去線上拿（程式碼一律用本機的） */
  if (!u.startsWith('/assets/')) { res.writeHead(404); return res.end('not found'); }
  const cached = path.join(CACHE, u);
  if (!path.resolve(cached).startsWith(CACHE)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(cached) || await fetchToCache(u, cached)) return sendFile(res, cached);
  res.writeHead(404); res.end('not found');
});

import(require('url').pathToFileURL(path.join(R, 'game.mjs')).href).then(({ createGame }) => {
  const game = createGame({ STAGES, CROPS, ICE: [] });
  const wss = new WebSocketServer({ server, maxPayload: 2 * 1024 * 1024 });
  wss.on('connection', ws => { const h = game.connect(ws); ws.on('message', raw => h.message(raw)); ws.on('close', () => h.close()); });
  setInterval(() => game.tick(), 100);
  server.listen(PORT, () => console.log(`NOUS preview on http://localhost:${PORT}  (assets fall back to ${ORIGIN})`));
});
