// Converts the environment package JSON (Unity coords) to three.js coords and extracts the crop catalogue.
const fs=require('fs'),path=require('path');
const SRC=process.argv[2]||'/home/user/nous-src';
const M=path.join(SRC,'env/NOUS-Environment/Unity/Assets/Models');
const fx=p=>[+(-p[0]).toFixed(3),+p[1].toFixed(3),+p[2].toFixed(3)];
const out={};
for(const s of ['S1','S2','S3','S4']){
  const j=JSON.parse(fs.readFileSync(path.join(M,s+'.json'),'utf8'));
  out[s]={
    colliders:j.colliders.filter(c=>c.d[1]>0.45&&c.p[1]-c.d[1]/2<1.6).map(c=>({n:c.name,p:fx(c.p),d:c.d.map(v=>+v.toFixed(3)),yaw:-c.yaw})),
    marks:Object.fromEntries(j.marks.map(m=>[m.name,{p:fx(m.p),hint:m.hint}])),
    lamps:j.lamps.filter(l=>l.kind!=='SUN').map(l=>({p:fx(l.p),rgb:l.rgb.map(v=>+v.toFixed(3)),w:+l.watts.toFixed(1),aim:fx(l.aim),reach:l.reach,c:l.circuit??null,k:l.kind[0],s:l.size})),
    sun:j.lamps.filter(l=>l.kind==='SUN').map(l=>({p:fx(l.p),rgb:l.rgb,w:l.watts}))[0]||null,
    mats:Object.fromEntries(j.mats.map(m=>[m.name,{t:m.tint.map(v=>+v.toFixed(4)),e:m.power,g:m.gloss,m:m.metal,tex:!!m.base}])),
    views:j.views.map(v=>({p:fx(v.p),aim:fx(v.aim)})),
  };
}
const md=fs.readFileSync(path.join(SRC,'drive/design.md'),'utf8');
const crops=[];
for(const l of md.split('\n')){const m=l.match(/^\| (S4-\d\d-\d\d) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|/);if(m&&m[4].includes('出貨箱候選'))crops.push({id:m[2].trim().toLowerCase().replace(/[^a-z]+/g,'_'),en:m[2].trim(),zh:m[3].trim()});}
fs.mkdirSync('public/data',{recursive:true});
fs.writeFileSync('public/data/stages.json',JSON.stringify(out));
fs.writeFileSync('public/data/crops.json',JSON.stringify(crops));
console.log(Object.entries(out).map(([k,v])=>`${k} col ${v.colliders.length} lamps ${v.lamps.length}`).join(' | '),'crops',crops.length);
const rec=['glutinous_rice','red_bean','peanut','mung_bean','lotus_seed','black_rice','jujube','longan'];
console.log(rec.map(r=>r+':'+(crops.find(c=>c.id===r)?.zh||'MISSING')).join(' '));
