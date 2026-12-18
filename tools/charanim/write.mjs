/* 把 lab.js 烘焙出的動作（anim_<角色>.json）寫進角色 GLB。
   用法：node tools/charanim/write.mjs <原始 glb> <anim json> <輸出 glb>
   需要 @gltf-transform/core 與 @gltf-transform/extensions（v4）：可以裝在別的資料夾，用 GT_MODULES=<那個 node_modules> 指過去。
   已有的 Pick_ / Hold_ 動作會先移除，所以可以重複執行。 */
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { pathToFileURL } from 'url';
const req = createRequire(import.meta.url), from = [process.env.GT_MODULES, process.cwd()].filter(Boolean);
const load = async n => import(pathToFileURL(req.resolve(n, { paths: from })).href);
const { NodeIO } = await load('@gltf-transform/core'), { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');

const [src, json, dst] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(src), root = doc.getRoot(), buf = root.listBuffers()[0], nodes = root.listNodes();
for (const a of root.listAnimations()) if (/^(Pick|Hold)_/.test(a.getName())) { a.listSamplers().forEach(s => { s.getInput()?.dispose(); s.getOutput()?.dispose(); s.dispose(); }); a.listChannels().forEach(c => c.dispose()); a.dispose(); }
const PATH = { quaternion: ['rotation', 'VEC4', 4], position: ['translation', 'VEC3', 3], scale: ['scale', 'VEC3', 3] };
for (const clip of JSON.parse(fs.readFileSync(json, 'utf8'))) {
  const anim = doc.createAnimation(clip.name).setExtras(clip.extras || {});
  const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(clip.times)).setBuffer(buf);
  const two = new Map(); /* inputs for two-key tracks, shared */
  for (const tr of clip.tracks) { const [p, type] = PATH[tr.prop], node = nodes[tr.node]; if (!node) throw new Error('node ' + tr.node);
    const inp = !tr.times ? input : two.get(tr.times.join()) || two.set(tr.times.join(), doc.createAccessor().setType('SCALAR').setArray(new Float32Array(tr.times)).setBuffer(buf)).get(tr.times.join());
    const out = doc.createAccessor().setType(type).setArray(new Float32Array(tr.values)).setBuffer(buf);
    const s = doc.createAnimationSampler().setInput(inp).setOutput(out).setInterpolation('LINEAR');
    anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(p).setSampler(s)); }
}
await io.write(dst, doc);
console.log(path.basename(dst), (fs.statSync(src).size / 1e6).toFixed(2), '->', (fs.statSync(dst).size / 1e6).toFixed(2), 'MB', root.listAnimations().map(a => a.getName()).join(' '));
