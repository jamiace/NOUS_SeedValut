import * as THREE from 'three';
import { World, Avatar, ANIM, textSprite, radialTex, view, loadProp } from './world.js';
import { loadDrift } from './vault.js';
import { voice, start as pttStart, stop as pttStop, cancel as pttCancel, receive as voiceRx, beep, sfx, sfxLoad, rtcInit, rtcSync, rtcSignal, rtcClose, setOpen, ensureMic, releaseMic, listMics, setMic } from './voice.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const qs = new URLSearchParams(location.search);
const world = new World($('#gl'));
let ws, me = null, lobby = null, stage = null, st = null, mod = null, stagesData = null, crops = {}, solo = false, params = {};
let myChar = localStorage.nousChar || 'stark', ui = null, loadingStage = false, serverOffset = 0;
const keys = new Set(), roster = new Map(), pings = [];
const local = { x: 0, z: 0, r: 0, anim: 0, hand: null, act: 0, actAnim: 0 };
const ITEM = { heater: 'Heater 加熱器', shovel: 'Shovel 鏟子', crowbar: 'Crowbar 撬棍', blanket: 'Blanket 毛毯', battery: 'Battery 電池', scanner: 'Barcode scanner 識別器' };
const cropName = id => crops[id] ? `${crops[id].zh} ${crops[id].en}` : id;
const snow = () => Date.now() + serverOffset;

// ================= network =================
function connect(joinMsg) {
  // the room code is part of the address so a cloud host can route the socket to that room; a new room gets its code here
  joinMsg.room = String(joinMsg.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?room=${joinMsg.room}`);
  ws.onopen = () => send(joinMsg);
  ws.onmessage = e => { const m = JSON.parse(e.data); H[m.t]?.(m); };
  ws.onclose = () => { if (me) { show('join'); $('#join-err').textContent = '與伺服器的連線中斷了，請重新加入。'; $('#hud').hidden = true; closeUI(); me = null; rtcClose(); } };
}
const send = m => ws?.readyState === 1 && ws.send(JSON.stringify(m));
const okFetch = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${u} ${r.status}`); return r; };
const act = (a, o = {}) => send({ t: 'act', a, ...o });
voice.send = send;

const H = {
  err: m => { $('#join-err').textContent = m.text; ws.close(); },
  rtc: m => rtcSignal(m.from, m.d),
  hello: m => { me = m.id; params = m.params; ensureMic().then(releaseMic); /* ask for permission once, then let go of the microphone until the talk key is held */ $('#room-code').textContent = m.room; history.replaceState(null, '', `?room=${m.room}${qs.get('solo') ? '&solo=1' : ''}`); show('lobby'); },
  lobby: m => { lobby = m; solo = m.solo; roster.clear(); m.players.forEach(p => roster.set(p.id, p)); renderLobby(); renderMates(); if (m.phase === 'lobby' && stage) leaveGame(); },
  intro: () => playIntro(),
  fade: () => { $('#fade').style.opacity = 1; closeUI(); },
  stage: m => { if (m.st?.variant) try { const L = JSON.parse(localStorage.nousLast || '{}'); L[m.stage] = m.st.variant; localStorage.nousLast = JSON.stringify(L); } catch {} enterStage(m); }, /* this browser's last variant per stage, sent at join so even a new room avoids it */
  st: m => { if (m.stage !== stage) return; if (loadingStage) { lateSt = m.st; return; } /* kept for when the load is done */ st = m.st; mod?.apply(); renderHUD(); renderUI(); },
  pp: m => {
    serverOffset = m.now - Date.now();
    for (const [id, x, z, r, a, hand] of m.ps) { const av = world.avatars.get(id); if (!av) continue; av.hand = hand; if (id === me) { local.hand = hand; continue; } av.net(x, z); av.tr = r; av.setAnim(a); }
    renderHand();
  },
  say: m => subtitle(m.who, m.text),
  toast: m => toast(m.text),
  radio: m => subtitle('舊收音機', m.text + '　……（斷訊）'),
  ping: m => { toast(`${m.name}：${m.kind}`); pings.push({ x: m.x, z: m.z, until: performance.now() + 7000 }); beep(1400, 60, 0.04); beep(1400, 60, 0.04, 0.12); },
  voice: m => voiceRx(m),
  talk: m => { const li = $(`#mates li[data-id="${m.id}"]`); li?.classList.toggle('talk', m.on); if (li) li.querySelector('em').textContent = m.on ? 'TX' : '';
    if (m.on) { chan.talker = m.id; if (m.id !== me && pttDown) { pttDown = false; pttCancel(); } } // someone else got the channel first
    else { if (chan.talker === m.id) chan.talker = null; if (m.id === me) { chan.coolUntil = performance.now() + (m.cool || 0); if (pttDown) { pttDown = false; m.deny ? pttCancel() : pttStop(false); } } }
    pttDraw(); },
  left: m => { toast(`${m.name} 離線了`); world.avatars.get(m.id)?.dispose(); world.avatars.delete(m.id); },
  job: m => { if (m.start) startProgress(m.sec); else { stopProgress(); if (m.done) { const c = st?.crates.find(c => c.id === m.crate); if (c?.known) toast(`#${c.id}：${c.known.map(cropName).join('、')}`); } renderUI(); } },
  loaded: m => { beep(520, 90, 0.05); toast(`#${m.crate} 已裝車（共 ${m.n} 箱）`); },
  invite: m => showInvite(m),
  voted: () => { $('#inv-timer').textContent = '已回覆，等待其他隊員…'; $('#inv-yes').disabled = $('#inv-no').disabled = true; },
  end: m => playEnding(m),
};

// ================= screens / lobby =================
function show(name) { for (const s of ['join', 'lobby']) $(`#scr-${s}`).hidden = s !== name; document.documentElement.classList.toggle('ingame', name === 'none'); fit(); }
// Landscape only. Android: full screen + orientation lock (needs a tap). Where the browser cannot lock (iPhone), a phone held upright gets the whole app turned a quarter instead.
function fit() { const root = document.documentElement, rot = document.body.classList.contains('touch') && root.classList.contains('ingame') && innerHeight > innerWidth;
  root.classList.toggle('rot', rot); view.rot = rot; root.style.setProperty('--vw', view.w / 100 + 'px'); root.style.setProperty('--vh', view.h / 100 + 'px'); root.style.setProperty('--sw', innerWidth + 'px'); root.style.setProperty('--sh', innerHeight + 'px');
  root.classList.toggle('narrow', view.w <= 760); root.classList.toggle('short', view.h <= 480); world?.resize(); }
addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 250));
function goLandscape() { if (!document.body.classList.contains('touch')) return; try { const p = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); p?.then(() => screen.orientation?.lock?.('landscape')).catch(() => {}); } catch {} }
$('#in-name').value = localStorage.nousName || ''; $('#in-room').value = (qs.get('room') || '').toUpperCase();
$('#join-form').addEventListener('submit', e => {
  e.preventDefault(); $('#join-err').textContent = ''; const name = $('#in-name').value.trim(); if (!name) return;
  localStorage.nousName = name; connect({ t: 'join', name, room: $('#in-room').value.trim(), char: myChar, solo: !!qs.get('solo'), last: (() => { try { return JSON.parse(localStorage.nousLast || '{}'); } catch { return {}; } })() });
});
$('#chars').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; myChar = localStorage.nousChar = b.dataset.char; send({ t: 'char', char: myChar }); });
$('#btn-bot').onclick = () => send({ t: 'bot', on: !lobby?.players.some(p => p.bot) });
$('#btn-ready').onclick = () => send({ t: 'ready', v: !roster.get(me)?.ready });
$('#btn-start').onclick = () => send({ t: 'start', stage: qs.get('stage') });
$('#btn-copy').onclick = async () => { const url = `${location.origin}${location.pathname}?room=${$('#room-code').textContent}`; try { await navigator.clipboard.writeText(url); $('#btn-copy').textContent = '已複製'; } catch { prompt('邀請連結', url); } setTimeout(() => $('#btn-copy').textContent = '複製邀請連結', 1600); };
$('#btn-again').onclick = () => { send({ t: 'again' }); };
function renderLobby() {
  if (!lobby) return; const ps = lobby.players, need = solo ? 1 : 2;
  $('#solo-tag').hidden = !solo; $('#team-count').textContent = `${ps.length} / 6`;
  $('#team').innerHTML = Array.from({ length: 6 }, (_, i) => { const p = ps[i]; return p ? `<li class="${p.ready ? 'ready' : ''} ${p.id === me ? 'me' : ''}"><i>${String(i + 1).padStart(2, '0')}</i><b>${esc(p.name)}<small>${{ stark: 'Stark', stanlee: 'Stan Lee', gwen: 'Gwen' }[p.char]}</small></b><em>${p.ready ? 'READY' : 'STANDBY'}</em></li>` : `<li class="empty"><i>${String(i + 1).padStart(2, '0')}</i><b>等待隊員加入</b><em></em></li>`; }).join('');
  const mine = roster.get(me); $$('#chars button').forEach(b => b.classList.toggle('sel', b.dataset.char === mine?.char));
  { const hasBot = ps.some(p => p.bot), bb = $('#btn-bot'); bb.textContent = hasBot ? '移除電腦隊員' : '加入電腦隊員'; bb.classList.toggle('on', hasBot); bb.hidden = solo || (!hasBot && ps.length >= 6); }
  $('#btn-ready').textContent = mine?.ready ? '取消準備' : '準備'; $('#btn-ready').classList.toggle('on', !!mine?.ready);
  const all = ps.every(p => p.ready), ok = ps.length >= need && all; $('#btn-start').disabled = !ok;
  $('#lobby-hint').textContent = ps.length < need ? '還需要至少一位隊員才能出發。把邀請連結傳給朋友。' : all ? '全員就緒，可以出發。' : '等待全員按下準備。';
  if (lobby.phase === 'lobby' && !$('#scr-join').hidden === false && me) show('lobby');
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function renderMates() { $('#mates').innerHTML = [...roster.values()].map(p => `<li data-id="${p.id}"><i></i><b>${esc(p.name)}${p.id === me ? '（你）' : ''}</b><em></em></li>`).join(''); }
function leaveGame() { stageLoad++; loadingStage = false; $('#loading').hidden = true; /* a stage load still running is dropped */ stage = null; st = null; mod = null; closeUI(); $('#hud').hidden = true; $('#result').hidden = true; $('#cine').hidden = true; $('#invite').hidden = true; $('#fade').style.opacity = 0; $('#whiteout').style.opacity = 0; for (const a of world.avatars.values()) a.dispose(); world.avatars.clear(); world.clearStage(); show('lobby'); }

// ================= HUD helpers =================
function toast(text) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = text; const box = $('#toasts'); box.append(d); while (box.children.length > 4) box.firstChild.remove(); setTimeout(() => d.remove(), 5200); }
let subT = 0; function subtitle(who, text) { const s = $('#subtitle'); s.hidden = false; s.firstElementChild.textContent = who; s.lastElementChild.textContent = text; clearTimeout(subT); subT = setTimeout(() => s.hidden = true, 4600); }
let prog = null; function startProgress(sec) { prog = { t0: performance.now(), sec }; $('#progress').hidden = false; } function stopProgress() { prog = null; $('#progress').hidden = true; }
function renderHand() { const h = local.hand; $('#hand').hidden = !h; if (h) $('#hand-name').textContent = ITEM[h] || h; }
function objective(tag, title, text, list = []) { $('#obj-tag').textContent = tag; $('#obj-title').textContent = title; $('#obj-text').textContent = text; $('#obj-list').innerHTML = list.map(([k, v, c]) => `<li class="${c || ''}"><span>${k}</span><b>${v}</b></li>`).join(''); }
function renderHUD() { mod?.hud?.(); }

// ================= voice UI =================
const ptt = $('#ptt'); let pttDown = false;
const chan = { talker: null, coolUntil: 0, txUntil: 0, state: 'ready' }; // one speaker at a time (server-enforced): hold = record, release = send, 10 s limit, 5 s cooldown
function pttDraw() { const t = performance.now(), b = ptt.querySelector('b'), mine = chan.talker === me && pttDown, busy = chan.talker != null && chan.talker !== me, cool = !mine && !busy && t < chan.coolUntil, off = chan.state === 'denied' || chan.state === 'unsupported' || chan.state === 'nodevice';
  ptt.classList.toggle('tx', mine); ptt.classList.toggle('busy', busy); ptt.classList.toggle('cool', cool); ptt.classList.toggle('off', off);
  b.textContent = off ? (chan.state === 'denied' ? '麥克風\n未授權' : chan.state === 'nodevice' ? '找不到\n麥克風' : '此瀏覽器\n不支援') : mine ? `發話中 ${Math.max(0, Math.ceil((chan.txUntil - t) / 1000))}` : busy ? `${roster.get(chan.talker)?.name || '隊員'} 發話中` : cool ? `冷卻 ${Math.ceil((chan.coolUntil - t) / 1000)}` : '按住發話';
  ptt.style.setProperty('--left', mine ? Math.max(0, (chan.txUntil - t) / (params?.talkMaxMs || 10000)) : cool ? Math.max(0, (chan.coolUntil - t) / (params?.talkCoolMs || 5000)) : 0); }
setInterval(pttDraw, 200);
/* the channel is asked for only once the microphone is open: a player without a working microphone never holds it */
async function pttOn() { if (pttDown || !me) return; if (chan.talker != null || performance.now() < chan.coolUntil) { beep(300, 90, 0.04); return; }
  pttDown = true; chan.talker = me; chan.txUntil = performance.now() + (params?.talkMaxMs || 10000); pttDraw();
  if (!(await pttStart())) { if (chan.talker === me) chan.talker = null; pttDown = false; beep(300, 90, 0.04); toast(chan.state === 'nodevice' ? '找不到麥克風，請接上麥克風或在大廳換一個。' : '麥克風沒有權限：請在網址列左邊的圖示允許麥克風，不用重新整理。'); pttDraw(); return; }
  if (!pttDown) return; chan.txUntil = performance.now() + (params?.talkMaxMs || 10000); send({ t: 'talk', on: true }); pttDraw(); }
function pttOff() { if (!pttDown) return; pttDown = false; pttStop(false); if (chan.talker !== me) return; send({ t: 'talk', on: false }); if (chan.talker === me) chan.talker = null; chan.coolUntil = performance.now() + (params?.talkCoolMs || 5000); pttDraw(); }
// open mic (V): the microphone stays on, like a voice channel; push-to-talk is the default
ptt.addEventListener('pointerdown', e => { e.preventDefault(); ptt.setPointerCapture(e.pointerId); pttOn(); }); ptt.addEventListener('pointerup', pttOff); ptt.addEventListener('pointercancel', pttOff);
voice.onState = s => { chan.state = s; pttDraw();
  const ms = $('#mic-state'); ms.classList.remove('warn'); ms.textContent = s === 'tx' ? '錄音中…放開後播放。' : s === 'denied' ? '麥克風權限被拒絕。請點網址列左邊的圖示允許麥克風，不用重新整理。沒有麥克風也能完成所有關卡。' : s === 'nodevice' ? '找不到麥克風，請接上麥克風或換一個。' : s === 'unsupported' ? '這個瀏覽器或連線（需 HTTPS）不支援錄音。' : '放開後會播放你剛才的錄音。'; };
/* a phrase with no sound at all: usually a muted or virtual input (e.g. Steam Streaming Microphone) */
voice.onSilent = () => { const msg = '剛才的錄音沒有聲音，可能選到靜音或虛擬的麥克風。', lobby = !$('#scr-lobby').hidden, ms = $('#mic-state'); ms.textContent = msg + '請在上方選單換一個麥克風。'; ms.classList.add('warn'); if (!lobby) toast(msg + '請回大廳「無線電」換一個麥克風。'); };
const micSel = $('#mic-dev');
voice.onDevices = (all, cur) => { const def = all.find(d => d.deviceId === 'default'), named = all.filter(d => d.label && d.deviceId !== 'default'); micSel.hidden = !named.length; if (!named.length) return;
  micSel.innerHTML = `<option value="">系統預設${def?.label ? '（' + def.label.replace(/^[^-]*-\s*/, '').replace(/[<>&"]/g, '') + '）' : '麥克風'}</option>` + named.map(d => `<option value="${d.deviceId}">${d.label.replace(/[<>&"]/g, '')}</option>`).join(''); micSel.value = named.some(d => d.deviceId === cur) ? cur : ''; };
micSel.addEventListener('change', () => setMic(micSel.value)); listMics();
voice.onRx = c => { const el = $('#radio-rx'); el.hidden = !c; if (c) el.lastElementChild.textContent = c.name; $$('#mates li').forEach(li => { const on = c && +li.dataset.id === c.id; li.classList.toggle('talk', !!on); li.querySelector('em').textContent = on ? 'RX' : ''; }); };
const mt = $('#btn-mictest'); mt.addEventListener('pointerdown', e => { mt.setPointerCapture(e.pointerId); pttStart(true); }); const mtUp = () => pttStop(true); mt.addEventListener('pointerup', mtUp); mt.addEventListener('pointercancel', mtUp);

// ================= input =================
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return; const k = e.code;
  if (k === 'Space') { e.preventDefault(); if (!e.repeat) pttOn(); return; }
  if (e.repeat) return; keys.add(k);
  if (!stage || loadingStage) return;
  if (k === 'Escape') closeUI();
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k) && ui) closeUI();
  if (k === 'KeyE' && !ui && focus?.go) { focus.go(); if (focus.anim != null) { local.actAnim = focus.anim; local.act = 1.1; } }
  if (k === 'KeyG') mod?.drop?.();
  if (k === 'KeyQ') send({ t: 'ping', kind: '這裡需要幫手！', x: local.x, z: local.z });
});
addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'Space') pttOff(); });
addEventListener('blur', () => { keys.clear(); pttOff(); });

// ================= touch =================
const touch = { x: 0, z: 0, run: false };
{ const enable = () => { document.body.classList.add('touch'); fit(); }; for (const id of ['#btn-ready', '#btn-start']) $(id).addEventListener('click', goLandscape);
  { const ob = $('#objective'); let t = 0; const open = ms => { ob.classList.add('open'); clearTimeout(t); t = setTimeout(() => ob.classList.remove('open'), ms); }; ob.addEventListener('click', () => ob.classList.contains('open') ? ob.classList.remove('open') : open(6000)); new MutationObserver(() => open(4500)).observe($('#obj-title'), { childList: true, characterData: true, subtree: true }); } /* touch: the objective is a one-line chip; it opens on a new objective or a tap */  if (matchMedia('(pointer: coarse)').matches) enable(); addEventListener('touchstart', enable, { once: true, passive: true });
  const sk = $('#stick'), knob = sk.firstElementChild; let id = null;
  const move = e => { const r = sk.getBoundingClientRect(), R = r.width / 2; let [x, y] = view.d((e.clientX - r.left - R) / R, (e.clientY - r.top - R) / R); const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    touch.x = Math.abs(x) < 0.12 ? 0 : x; touch.z = Math.abs(y) < 0.12 ? 0 : -y; touch.run = m > 0.92; sk.classList.toggle('run', touch.run); knob.style.transform = `translate(${x * R * 0.58}px,${y * R * 0.58}px)`; if (ui && (touch.x || touch.z)) closeUI(); };
  const end = () => { id = null; touch.x = touch.z = 0; touch.run = false; sk.classList.remove('run'); knob.style.transform = ''; };
  sk.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; sk.setPointerCapture(id); move(e); }); sk.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); }); sk.addEventListener('pointerup', end); sk.addEventListener('pointercancel', end);
  $('#prompt').addEventListener('click', () => { if (!ui && focus?.go && stage && !loadingStage) { focus.go(); if (focus.anim != null) { local.actAnim = focus.anim; local.act = 1.1; } } });
  $('#hand').addEventListener('click', () => mod?.drop?.());
  $('#t-ping').addEventListener('click', () => send({ t: 'ping', kind: '這裡需要幫手！', x: local.x, z: local.z })); }

// ================= consoles =================
function openUI(name) { closeUI(); ui = name; $(`#ui-${name}`).hidden = false; renderUI(); }
function closeUI() { if (!ui) return; $(`#ui-${ui}`).hidden = true; if (ui === 'panel' && st?.hold) for (const r of ['W', 'O']) if (st.hold[r] === me) act('hold', { room: r, face: 0 }); ui = null; }
$$('[data-close]').forEach(b => b.onclick = closeUI);
function renderUI() { if (ui && mod?.ui) mod.ui(); }
const SLOT = [['Lighting', '照明', '設備區工作燈'], ['Ventilation', '通風', '下一區排風台'], ['Cooling', '冷卻', '保存區狀態燈'], ['Elevator', '升降機', '前往下一區'], ['Workshop', '工務間', '零件櫃可搜尋'], ['Office', '辦公室', '檔案櫃可搜尋']];
$('#slots').innerHTML = SLOT.map((s, i) => `<button class="slot ${i < 4 ? 'req' : 'opt'}" data-i="${i}" type="button"><u>0${i + 1}</u><b>${s[0]}</b><span>${s[1]}｜${s[2]}</span><em></em></button>`).join('');
$('#slots').onclick = e => { const b = e.target.closest('.slot'); if (b) { act('slot', { i: +b.dataset.i }); beep(300, 40, 0.04); } };
$$('.carousels > div').forEach(d => { d.querySelector('.faces').innerHTML = [1, 2, 3].map(f => `<button class="btn" data-f="${f}" type="button">櫃面 ${f}</button>`).join(''); d.onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; const room = d.dataset.room, f = +b.dataset.f; act('hold', { room, face: st.faces[room] === f && st.hold[room] === me ? 0 : f }); }; });
$('#vent-rooms').onclick = e => { const b = e.target.closest('[data-a]'); if (!b) return; if (b.dataset.a === 'k0') act('k0'); else act('fan', { room: b.dataset.a === 'stop' ? null : b.dataset.a }); };
$('#pc-list').onclick = e => { const b = e.target.closest('[data-c]'); if (b) act('pc', { crate: b.dataset.c }); };

// ================= stage modules =================
const M = n => { const p = stagesData[stage].marks[n].p; return { x: p[0], z: p[2] }; };
const d2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const av = id => world.avatars.get(id);
function holdPos(a, side = 0.34, fwd = 0.25) { return { x: a.x + Math.cos(a.r) * side + Math.sin(a.r) * fwd, z: a.z - Math.sin(a.r) * side + Math.cos(a.r) * fwd }; }

const MODS = {
  // ---------------- S1 ----------------
  S1: {
    setup() {
      this.obj = { heater: world.pivot('Heater'), crowbar: world.pivot('Crowbar'), shovel: world.pivot('rusted_spade') }; this.holders = {};
      const g = new THREE.Group(); g.userData.home = new THREE.Vector3(-12, 0.095, 9); /* on the shed floor */ world.dyn.add(g); this.obj.blanket = g;
      /* version C: a spare battery pack, and a status lamp on the heater (red blink = Empty, green = charged) */
      if (st.items.battery) { const b = new THREE.Group(), body = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.6, metalness: 0.2 }), band = new THREE.MeshStandardMaterial({ color: 0xe0a21a, roughness: 0.5 }), term = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.3, metalness: 0.9 });
        const geos = [new THREE.BoxGeometry(0.26, 0.3, 0.18).translate(0, 0.15, 0), new THREE.BoxGeometry(0.266, 0.08, 0.186).translate(0, 0.2, 0), new THREE.CylinderGeometry(0.02, 0.02, 0.03, 10).translate(-0.065, 0.315, 0), new THREE.CylinderGeometry(0.02, 0.02, 0.03, 10).translate(0.065, 0.315, 0)]; /* a 26 x 30 x 18 cm pack: smaller is lost on the floor at play distance */
        [body, band, term, term].forEach((m, i) => { const me = new THREE.Mesh(geos[i], m); me.layers.enable(1); /* layer 1 = casts a character-style shadow, as the props do */ b.add(me); }); world.stage.disposables.push(...geos, body, band, term);
        b.userData.home = new THREE.Vector3(st.items.battery.home[0], world.groundAt(st.items.battery.home[0], st.items.battery.home[1]), st.items.battery.home[1]); /* the rest shed floor is 0.094 m up */ world.dyn.add(b); this.obj.battery = b; }
      if (this.obj.heater && st.variant === 'C') { const m = new THREE.MeshBasicMaterial({ color: 0xff2a1a }), geo = new THREE.SphereGeometry(0.035, 12, 8); this.lamp = new THREE.Mesh(geo, m); this.lamp.userData.keep = true; /* the prop hides the old mesh's children when it loads, not this */ this.lamp.position.set(0, (this.obj.heater.userData.size?.y ?? 0.79) + 0.02, 0); /* on top of the old mesh until seatLamp finds the prop's top face */ this.obj.heater.add(this.lamp); world.stage.disposables.push(m, geo); } else this.lamp = null; this.grille = null;
      /* the detailed props (tools/props) take the place of the stage's own low-poly heater, crowbar and spade; until one has loaded the old mesh stays */
      { const sg = world.stage; for (const k in this.obj) { const o = this.obj[k]; if (!o) continue; o.userData.item = k; if (k === 'battery') continue; /* built here, no prop file */ loadProp(k).then(m => { if (world.stage !== sg) return; for (const c of [...o.children]) if (!c.userData.keep) c.visible = false; o.add(m); if (k === 'heater' && this.lamp) this.seatLamp(o, m); }).catch(e => { console.warn('prop', k, e); if (k === 'blanket') o.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.16, 0.42).translate(0, 0.08, 0), new THREE.MeshStandardMaterial({ color: 0xb5562e, roughness: 0.95 }))); }); } }
      this.ice = world.pivot('WinterSeal'); this.leaf = [world.pivot('LeafL'), world.pivot('LeafR')]; this.opened = false;
      /* roofs of the three work sheds, and the shutter header over each open front (2.53–3.82 m, measured from S1.bin): above head height, so they stop the camera and never the players */
      [[-12.68, -3.43, 58], [12.68, -3.43, -58], [-12.0, 9.0, 116]].forEach(([x, z, yaw], i) => { const a = yaw * Math.PI / 180; world.addCollider('ShedRoof' + i, x, z, 7.6, 5.4, yaw, 3.75, 4.2); world.addCollider('ShedHead' + i, x + 2.07 * Math.sin(a), z + 2.07 * Math.cos(a), 7.4, 1.4, yaw, 2.5, 3.85); });
      this.glow = new THREE.PointLight(0xff7a2a, 0, 9, 1.5); world.dyn.add(this.glow);
      // the portal is dead: sign, N/E panels, the tubes around the gate, the amber strips above and the gate sconces do not glow
      { const sg = world.stage, S = sg.shared; S.uDarkC.value.set(0, 7, -12.2); S.uDarkH.value.set(8.6, 8, 4); S.uDark.value = 0.1;
        for (const sv of sg.service) if (Math.abs(sv.light?.p.x) < 8.6 && sv.light.p.z < -8.2) sv.powered = false; }
      // warm pools on the snow around the amber bollards, and two dim red beacons on the dead portal as the far focus
      { const sg = world.stage, halo = (x, y, z, col, size) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex(), color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); sp.position.set(x, y, z); sp.scale.setScalar(size); sp.userData.noMirror = true; world.dyn.add(sp); return sp; },
          light = (x, y, z, col, intensity, range) => { const l = { src: { i: -1, active: true }, on: true, intensity, color: new THREE.Color(...col), p: new THREE.Vector3(x, y, z), dir: new THREE.Vector4(0, 0, 0, 0), add: 1, range, spot: false, service: false }; sg.lights.push(l); return l; };
        for (const x of [-5.28, 5.28]) for (const z of [2.7, 10.52, -5.88]) { light(x, 1.25, z, [1, 0.42, 0.11], 7, 7); halo(x, 1.2, z, 0xff8a3a, 2.6).material.opacity = 0.55; }
        this.beacons = [-4.7, 4.7].map(x => { const b = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff2a1a })); b.position.set(x, 6.9, -8.75); world.dyn.add(b); return { b, l: light(x, 6.9, -8.2, [1, 0.04, 0.02], 0, 9), h: halo(x, 6.9, -8.7, 0xff2414, 3.4) }; }); }
      /* steam off the ice while the heater works: three sheets of flowing noise in front of the frozen seam — one continuous plume, thick at the ice and thinning as it rises */
      { const box = this.ice ? new THREE.Box3().setFromObject(this.ice) : new THREE.Box3(new THREE.Vector3(-2.6, 0, -8.4), new THREE.Vector3(2.6, 3, -8)), w = box.max.x - box.min.x + 1.6, h = 5.2, cx = (box.min.x + box.max.x) / 2;
        const frag = `uniform float uTime, uK, uSeed; varying vec2 vUv; varying float vD;
          float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y); }
          float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return s; }
          void main(){ vec2 u = vUv; float t = uTime;
            vec2 q = vec2(u.x * 3.2 + uSeed, u.y * 2.4 - t * .42);
            q += (vec2(fbm(q * .9 + vec2(0., t * .11)), fbm(q * .9 + vec2(5.2, -t * .09))) - .5) * (.9 + u.y * 1.4);
            float n = fbm(q), rise = pow(max(1. - u.y, 0.), 1.5);
            float d = smoothstep(.44, .60, n + rise * .34 - .05); /* solid against the ice, breaking into separate wisps higher up */
            float side = smoothstep(0., .22, u.x) * (1. - smoothstep(.78, 1., u.x)), foot = smoothstep(0., .05 + .08 * noise(vec2(u.x * 9. + uSeed, t * .3)), u.y);
            gl_FragColor = vec4(vec3(.95, .97, 1.), clamp(d * side * foot * (1. - smoothstep(.82, 1., u.y)) * mix(.85, .93, rise) * uK * smoothstep(1., 4., vD), 0., 1.)); }`; /* with 4x MSAA an edge pixel is shaded at its centre, outside the sheet, so vUv runs past 1: pow(1 - u.y) of a negative base is NaN, which the bloom spread over the whole frame; max() keeps the base >= 0 (the smoothsteps are only rewritten with edge0 < edge1, as GLSL defines them) */ /* opacity 0.85 (thin, high) to 0.93 (against the ice); fades out within 4 m of the camera so the sheet never fills the screen when the camera is up against it */
        this.steamU = { uTime: { value: 0 }, uK: { value: 0 } }; const geo = new THREE.PlaneGeometry(w, h); geo.translate(0, h / 2, 0); world.stage.disposables.push(geo);
        this.steam = [0.2, 0.75].map((dz, i) => { const m = new THREE.ShaderMaterial({ uniforms: { ...this.steamU, uSeed: { value: i * 7.3 } }, vertexShader: 'varying vec2 vUv; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.); vD = -mv.z; gl_Position = projectionMatrix * mv; }', fragmentShader: frag, transparent: true, depthWrite: false, side: THREE.DoubleSide });
          const pl = new THREE.Mesh(geo, m); pl.position.set(cx, 0.05, box.max.z + dz); pl.visible = false; pl.renderOrder = 5; pl.userData.noMirror = true; world.dyn.add(pl); world.stage.disposables.push(m); return pl; }); sfxLoad(SFX.melt); }
      // half of the S3 white-out sheet + drifting snow over the whole yard
      const dyn = world.dyn, sg = world.stage; loadDrift(sg).then(mk => { if (world.stage !== sg) return; const at = []; for (const [y, ox, oz] of [[0, 0, 0], [4, 3, 5], [8, 0, 0]]) for (let x = -21; x <= 21; x += 6) for (let z = -15; z <= 15; z += 10) at.push([x + ox, z + oz, y]); dyn.add(mk.field(at)); });
    },
    /* a spade off its start spot on a shed's steel floor lies flat (its blade cannot be pushed in): the yaw it lies at, or null to stand.
       It keeps the way it was facing if both ends (0.6 m either side) are on the same floor and in no wall or furniture, else turns a quarter or half way */
    flatYaw(it, o) { const B = o.userData.propObj?.userData.bakedAt; if (it.placed || (B && Math.abs(B.x - it.at[0]) < 0.01 && Math.abs(B.z - it.at[1]) < 0.01)) return null;
      const g = world.groundAt(it.at[0], it.at[1]); if (g < 0.05) return null; const y0 = it.yaw ?? o.userData.yaw ?? 0;
      for (const dy of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) { const y = y0 + dy, sx = Math.sin(y) * 0.6, sz = Math.cos(y) * 0.6; let ok = true;
        for (const e of [-1, 1]) { const x = it.at[0] + e * sx, z = it.at[1] + e * sz; if (Math.abs(world.groundAt(x, z) - g) > 0.01 || world.blocked(x, g + 0.05, z)) ok = false; } if (ok) return y; }
      return null; },
    /* the status lamp sits on the heater's own top face, found by a ray cast straight down onto the prop, 12 cm off centre (clear of the handle) */
    seatLamp(o, m) { o.updateWorldMatrix(true, true); const rc = new THREE.Raycaster(), loc = new THREE.Vector3(0.12, 3, 0), w = o.localToWorld(loc.clone());
      rc.set(w, new THREE.Vector3(0, -1, 0)); const hit = rc.intersectObject(m, true)[0]; if (!hit) return; const p = o.worldToLocal(hit.point.clone()); this.lamp.position.set(p.x, p.y + 0.02, p.z);
      /* and its heating grille stays dark until the battery is in */ this.grille = []; m.traverse(c => { const M = c.material; if (M?.emissive && M.emissive.getHex() !== 0) this.grille.push([M, M.emissiveIntensity]); }); },
    apply() {
      if (this.ice) { const k = 1 - st.melt; this.ice.visible = st.phase === 'frozen' || st.phase === 'melting'; this.ice.scale.set(1, 0.25 + 0.75 * k, 0.4 + 0.6 * k); }
      if (st.phase === 'open' && !this.opened) { this.opened = true; world.removeCollider('Ice'); world.removeCollider('Gate'); this.leaf.forEach(l => l && world.tween(l, 'position', { x: l.position.x + Math.sign(l.position.x) * 2.7 }, 2.2)); beep(120, 500, 0.06); }
      if (st.phase === 'melting' && !this.hiss) this.hiss = sfx(SFX.melt, 0.9); else if (st.phase !== 'melting' && this.hiss) { this.hiss(); this.hiss = null; }
      const h = st.items.heater; this.glow.intensity = st.phase === 'melting' ? 26 : 0; this.glow.position.set(h.at[0], 1.4, h.at[1]); /* 0.6 m above the 0.79 m heater: three's falloff is clamped at 100x under 0.1 m, so a glow inside its own top face lit the heater 2600x and the bloom washed the whole screen out */
    },
    frame(dt) {
      $('#whiteout').style.opacity = 0.5;
      { const on = st.phase === 'melting'; const t = performance.now() / 1000, real = Math.min(0.5, t - (this.steamT || t)); this.steamT = t; this.steamK = Math.max(0, Math.min(1, (this.steamK || 0) + (on ? real / 0.8 : -real / 2.5))); const K = this.steamK;
        this.steamU.uTime.value = t % 1000; this.steamU.uK.value = K; for (const pl of this.steam) pl.visible = K > 0; }
      { const t = performance.now() / 1000, k = 0.18 + 0.82 * Math.pow(Math.max(0, Math.sin(t * 2.2)), 6); for (const q of this.beacons) { q.l.intensity = 5 * k; q.h.material.opacity = 0.2 + 0.8 * k; q.b.material.color.setRGB(0.25 + 0.75 * k, 0.03, 0.02); } }
    },
    /* after the avatars have moved and posed this frame, so a held item sits in this frame's hand, not the last one's */
    post(dt) {
      if (this.lamp) { const on = st.items.heater.power; if (on) this.lamp.material.color.setRGB(0.4, 4, 0.8); else if (performance.now() % 1000 < 500) this.lamp.material.color.setRGB(12, 0.6, 0.3); else this.lamp.material.color.setRGB(0.7, 0.05, 0.03); } /* luminance well above the S1 bloom threshold (1.0) so it glows */
      if (this.grille) for (const [M, i] of this.grille) M.emissiveIntensity = st.items.heater.power ? i : 0;
      for (const k in this.obj) { const o = this.obj[k], it = st.items[k]; if (!o) continue; if (!it) { o.visible = false; continue; } o.visible = !(k === 'battery' && it.placed); /* the battery is inside the heater once fitted */ const a = it.holder != null && av(it.holder);
        /* baked light holds only where it was baked: held or moved away, the prop fades to live light */
        const pr = o.userData.propObj ??= o.children.find(c => c.userData.prop); if (pr?.userData.light) { const L = pr.userData.light, dy = o.rotation.y - pr.userData.bakedYaw, to = a || o.position.distanceTo(pr.userData.bakedAt) > 0.25 || Math.abs(Math.atan2(Math.sin(dy), Math.cos(dy))) > 0.05 ? 1 : 0; /* turned, the baked light and shade would face the wrong way */ L.value += (to - L.value) * Math.min(1, dt * 4); }
        /* who holds it changed: the new holder plays the pick-up (and turns to face it if it is me), the old one lets go */
        if (this.holders[k] !== it.holder) { const from = this.holders[k]; if (from != null) av(from)?.drop(); if (a && from != null) { a.take(k); o.userData.grabK = 0; } /* handed over: it slides from the giver's hand into the taker's */ else if (a) { const flat = k === 'shovel' ? this.flatYaw(it, o) : null; a.pickUp(flat != null ? 'shovel_flat' : k); /* a spade lying on a floor is picked up off the floor */ if (it.holder === me) { local.r = flat != null ? flat - Math.PI / 2 /* the shaft across in front, tip to the right, as the clip was designed */ : Math.atan2(o.position.x - local.x, o.position.z - local.z); a.tr = local.r; } } this.holders[k] = it.holder; }
        const pose = a ? a.itemPose(a.holding || k, this.pose ??= { p: new THREE.Vector3(), q: new THREE.Quaternion() }) : null;
        if (a && pose) { /* in the hand; it slides there over the moment of the grab */ const g = o.userData.grabK = Math.min(1, (o.userData.grabK ?? 0) + dt / 0.15); o.position.lerp(this.pose.p, g < 1 ? g : 1); o.quaternion.slerp(this.pose.q, g < 1 ? g : 1); o.userData.yaw = a.r; }
        else if (a && pose === false) { const p = holdPos(a); o.position.set(p.x, 0.95, p.z); o.rotation.set(0, a.r, 0); }
        else { if (!a) { o.userData.grabK = 0; o.rotation.set(0, o.userData.yaw || 0, 0); } if (!a) { const B = pr?.userData.bakedAt, onBake = B && !it.placed && Math.abs(B.x - it.at[0]) < 0.01 && Math.abs(B.z - it.at[1]) < 0.01; /* at its start spot it stands on the ground measured there (shed floors are 0.095 m up) */
          o.position.set(it.at[0], onBake ? B.y : o.userData.home.x === it.at[0] && o.userData.home.z === it.at[1] ? o.userData.home.y : world.groundAt(it.at[0], it.at[1]), it.at[1]); if (onBake) o.rotation.set(0, o.userData.yaw = pr.userData.bakedYaw, 0); /* back on its start spot (the server returns items there) it stands as it was baked */
          else if (k === 'shovel' && (o.userData.flatYaw = this.flatYaw(it, o)) != null) { const y = o.userData.flatYaw; o.userData.yaw = y; o.rotation.set(Math.PI / 2, y, 0, 'YXZ'); o.position.x -= Math.sin(y) * 0.55; o.position.z -= Math.cos(y) * 0.55; o.position.y += 0.023; } /* the spade stands only where its blade is pushed into snow: on a shed's steel floor it lies flat (0.046 m thick), its 1.1 m centred on the spot, handle the way it was facing */
          else if (k === 'shovel' && !onBake && o.position.y > 0.05) o.position.y += 0.08; /* no room to lie flat on a floor: stand on the blade tip (mesh reaches 0.08 m below its origin), not in the steel */ } } }
    },
    hud() { const ph = st.phase; objective('S1', '冰封入口', '想辦法進入種子庫。', [['大門 Door', { frozen: 'Frozen 冰封', melting: `Melt 融冰 ${Math.round(st.melt * 100)}%`, melted: '冰退了，待開門', open: 'Open 已開啟' }[ph], ph === 'open' ? 'ok' : 'warn'], ...(ph === 'melted' ? [['左側 Left', st.sides.left ? roster.get(st.sides.left)?.name : '— 空位'], ['右側 Right', st.sides.right ? roster.get(st.sides.right)?.name : '— 空位']] : []), ...(ph === 'open' ? [['全隊到門口集合', '→', 'ok']] : [])]); },
    list() {
      const out = [], I = st.items, D = { heater: I.heater.power ? '讓周圍變暖。' : '指示燈閃著紅光，電池欄顯示 Empty。', shovel: '鏟面上還沾著一點黑色的土。', crowbar: '上面的標籤寫著「用完請放回原處」。', blanket: '毛毯能保暖。', battery: '一顆充飽的電池，接頭和加熱器的電池欄一樣。' };
      if (local.hand === 'battery' && !I.heater.power && I.heater.holder == null) out.push({ x: I.heater.at[0], z: I.heater.at[1], r: 2.2, verb: 'Insert 裝入電池', name: ITEM.heater, desc: '把電池推進加熱器的電池欄。', go: () => act('power'), anim: ANIM.press, mark: true });
      if (st.variant === 'B') out.push({ x: -14.06, z: -4.04, r: 2.2, verb: 'Read 查看', name: 'Borrow log 借用簿', desc: '工作台上的借用紀錄，最後一頁有一筆還沒歸還。', go: () => act('read') });
      if (!local.hand) for (const k in I) if (I[k].holder == null && !I[k].placed) out.push({ x: I[k].at[0], z: I[k].at[1], r: 2.2, verb: 'Pick up 拾取', name: ITEM[k], desc: D[k], go: () => act('pick', { item: k }), mark: true });
      const g = M('gate');
      if (st.phase !== 'open') {
        if (st.phase === 'melted') for (const s of ['left', 'right']) { const m = M(s), mine = st.sides[s] === me; out.push({ ...m, r: 1.7, verb: mine ? 'Release 鬆手' : 'Together 一起出力', name: s === 'left' ? '門左側' : '門右側', desc: st.sides[s] && !mine ? `${roster.get(st.sides[s])?.name} 已就位` : '需要一人持鏟子、一人持撬棍，各站一側。', go: () => act('side', { side: s }), anim: ANIM.valve, mark: !st.sides[s] }); }
        out.push({ ...g, r: 2.6, verb: local.hand === 'heater' && st.phase === 'frozen' ? 'Heat 啟動加熱器' : local.hand === 'blanket' ? 'Use 使用毛毯' : st.phase === 'melted' ? 'Help 求助' : 'Open 試著開門', name: 'Door 大門', desc: { frozen: 'Frozen — 厚冰把門和牆凍在一起。', melting: 'Melt — 冰層正在消退…', melted: '冰退了。兩側各需要一個人出力。' }[st.phase], go: () => act('door'), anim: ANIM.press, mark: st.phase === 'frozen' });
      } else out.push({ ...g, r: 3, verb: '', name: '全隊到這裡集合', desc: '所有隊員靠近大門後進入設備區。', mark: true });
      return out;
    },
    drop() { if (!local.hand) return; let best = null; for (const a of world.avatars.values()) if (a.id !== me && !a.hand && !roster.get(a.id)?.bot && d2(a, local) < 2.6) best = a; /* never to the computer teammate: it only uses the shovel and crowbar */ best ? act('give', { to: best.id }) : act('drop'); },
    pushing() { return st.sides.left === me || st.sides.right === me; },
  },
  // ---------------- S2 ----------------
  S2: {
    setup() {
      this.slots = [1, 2, 3, 4, 5, 6].map(i => world.pivot('Slot' + i)); this.car = { W: world.pivot('CarouselW'), O: world.pivot('CarouselO') };
      this.fuse = {}; for (const r of ['W', 'O']) { const m = M(r), f = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 12), new THREE.MeshStandardMaterial({ color: 0xf5b041, emissive: 0xf5b041, emissiveIntensity: 1.6 })); f.rotation.z = Math.PI / 2; f.position.set(m.x, 1.25, m.z - 0.9); world.dyn.add(f); this.fuse[r] = f; }
      world.lampGate = l => l.c == null || l.c === 0 || st.slots[l.c - 1];
      this.sideWalls();
    },
    /* the side of each room toward the centre block was open from the front wall (z -2.71) back to the block's own wall (z -5.32): a player could walk
       from behind the panel straight into either room. A wall closes it, so the doorway is the only way in. It goes on as the block's wall face
       (x ±4.715) with its material and texel density; the light it carries is the lightmap column at that face's front edge (z -5.319). */
    sideWalls() {
      let mat = null; for (const m of world.stage.meshes) { for (const x of [].concat(m.material || [])) if (x?.name === 'wall_27_41_51') { mat = x; break; } if (mat) break; }
      const Z0 = -2.71, Z1 = -5.32, H = 5.8, T = 0.3;
      for (const s of [-1, 1]) { const xf = 4.715 * s, xb = xf - T * s, g = new THREE.BoxGeometry(T, H, Z0 - Z1); g.translate((xf + xb) / 2, H / 2, (Z0 + Z1) / 2);
        const P = g.attributes.position, N = g.attributes.normal, uv = g.attributes.uv, uv2 = new Float32Array(P.count * 2), tan = new Float32Array(P.count * 4);
        for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = N.getX(i), nz = N.getZ(i);
          /* the block face: u = ∓0.303 z, v = 0.303 y; the ends (facing ±z) run their u along x */
          const u = Math.abs(nz) > 0.5 ? 0.303 * x : -0.303 * s * z; uv.setXY(i, u, 0.303 * y);
          uv2[i * 2] = s < 0 ? 0.8625 : 0.9199; /* one texel column inside the face's chart: its very edge is padding */ uv2[i * 2 + 1] = 0.6031 - (Math.min(8.676, Math.max(0.124, y)) - 0.124) * 0.009085;
          /* tangent = the way u grows; w puts the bitangent up (+y) */ if (Math.abs(nz) > 0.5) tan.set([1, 0, 0, Math.sign(nz)], i * 4); else tan.set([0, 0, -s, Math.sign(nx * s)], i * 4); }
        g.setAttribute('aUv2', new THREE.BufferAttribute(uv2, 2)); g.setAttribute('aTan', new THREE.BufferAttribute(tan, 4)); world.stage.disposables.push(g);
        const w = new THREE.Mesh(g, mat || new THREE.MeshStandardMaterial({ color: 0x1b2933, roughness: 0.8 })); w.name = 'SideWall' + (s < 0 ? 'W' : 'O'); w.layers.enable(2); /* stops a lamp's light for character shadows */
        world.dyn.add(w); world.shWalls?.push(w);
        world.addCollider(w.name, (xf + xb) / 2, (Z0 + Z1) / 2, T, Z0 - Z1, 0, 0, H); }
    },
    apply() {
      this.slots.forEach((s, i) => s && (s.visible = st.slots[i]));
      for (const r of ['W', 'O']) { const c = this.car[r]; if (c && c.userData.face !== st.faces[r]) { c.userData.face = st.faces[r]; world.tween(c, 'rotation', { y: st.faces[r] * Math.PI * 2 / 3 }, 0.7); beep(180, 120, 0.03); } this.fuse[r].visible = st.faceHas[r]; }
      const on = st.slots[0], n = st.slots.filter(Boolean).length; if (!world.lm) world.hemi.intensity = on ? 0.3 : 0.1; world.lampT = 0; world.setCircuits(c => st.slots[c - 1]);
    },
    hud() { const req = st.slots.slice(0, 4).filter(Boolean).length; objective('S2', '還差三個', st.done ? '升降平台已抵達，全隊到平台集合。' : '恢復交班單圈出的四項功能。', [['保險絲 Fuse', `${st.found + 1}/4`], ['托盤可用 Tray', st.tray, st.tray ? 'warn' : ''], ['必要功能 Required', `${req}/4`, req === 4 ? 'ok' : '']]); },
    list() {
      const out = [];
      if (!st.done) out.push({ ...M('panel'), r: 2.8, verb: 'Check 操作', name: 'Panel 配電盤', desc: '六個開關、一個共用托盤。旁邊的交班單圈出四項 Required。', go: () => { openUI('panel'); act('look'); }, anim: ANIM.press, mark: true });
      for (const r of ['W', 'O']) { const powered = st.slots[r === 'W' ? 4 : 5], nm = r === 'W' ? 'Cabinet 旋轉零件櫃' : 'Cabinet 旋轉檔案櫃';
        if (st.faceHas[r]) out.push({ ...M(r), r: 2.6, verb: 'Take 取出', name: 'Fuse 保險絲', desc: '和面板裡的那枚一模一樣。', go: () => act('take', { room: r }), anim: ANIM.press, mark: true });
        else if (!st.done) out.push({ ...M(r), r: 2.6, verb: '', name: nm, desc: !powered ? 'Unavailable — 這一區沒有通電，櫃子轉不動。' : st.faces[r] ? `櫃面 ${st.faces[r]}：這一面沒有保險絲。請面板隊友換一面。` : '展示面。請面板隊友切換櫃面並保持。' }); }
      if (st.done) out.push({ ...M('lift'), r: 3.5, verb: '', name: 'Elevator 升降平台', desc: '全隊到這裡集合，前往下一區。', mark: true });
      return out;
    },
    ui() {
      $('#tray-n').textContent = st.tray; $('#fuse-n').textContent = `${st.found + 1}/4`; $('#req-n').textContent = `${st.slots.slice(0, 4).filter(Boolean).length}/4`;
      $$('#slots .slot').forEach((b, i) => { b.classList.toggle('on', st.slots[i]); b.querySelector('em').textContent = st.slots[i] ? '● ON — 點擊取回 Remove' : st.tray ? '○ EMPTY — 點擊插入 Insert' : '○ EMPTY'; b.disabled = st.done; });
      $$('.carousels > div').forEach(d => { const r = d.dataset.room, on = st.slots[r === 'W' ? 4 : 5]; d.toggleAttribute('data-off', !on); d.querySelectorAll('[data-f]').forEach(b => { b.disabled = !on || st.done; b.classList.toggle('on', st.faces[r] === +b.dataset.f); }); });
    },
  },
  // ---------------- S3 ----------------
  S3: {
    CX: { A: -15, B: -5, C: 5, D: 15 },
    setup() {
      this.doors = {}; this.fog = {};
      const dm = new THREE.MeshStandardMaterial({ color: 0x8a6a2c, metalness: 0.5, roughness: 0.55 });
      for (const r of 'ABCD') { const cx = this.CX[r];
        const d = new THREE.Mesh(new THREE.BoxGeometry(3.7, 3.4, 0.14), dm); d.position.set(cx + 3.6, 1.7, -0.1); world.dyn.add(d); this.doors[r] = d;
        const lab = textSprite(`${r}`, { size: 44, color: '#f5b041', scale: 1.8 }); lab.position.set(cx, 3.9, 0.3); world.dyn.add(lab); lab.material.depthTest = true;
        this.fog[r] = 1; }
      // the spindrift authored for room A, repeated in the other three rooms and along the corridor
      const src = world.stage.meshes.find(m => m.material?.uniforms?.uTime); this.drift = {};
      if (src) for (const r of 'ABCD') { let d = src; if (r !== 'A') { d = new THREE.Mesh(src.geometry, src.material); d.frustumCulled = false; d.renderOrder = src.renderOrder; d.matrixAutoUpdate = false; d.matrix.copy(src.matrix); d.matrix.elements[12] += this.CX[r] - this.CX.A; world.dyn.add(d); } this.drift[r] = d; }
      if (src) for (let x = -18; x <= 18; x += 6) { const d = new THREE.Mesh(src.geometry, src.material); d.frustumCulled = false; d.renderOrder = src.renderOrder; d.matrixAutoUpdate = false; d.matrix.copy(src.matrix); d.matrix.elements[12] += x - this.CX.A; d.matrix.elements[14] += 10.5; world.dyn.add(d); }
    },
    room(p) { if (p.z > -0.1) return null; return p.x < -10 ? 'A' : p.x < 0 ? 'B' : p.x < 10 ? 'C' : 'D'; },
    apply() {
      for (const r of 'ABCD') { const d = this.doors[r], closed = st.doors[r]; if (d.userData.c !== closed) { d.userData.c = closed; world.tween(d, 'position', { x: this.CX[r] + (closed ? 0 : 3.6) }, 0.6); beep(closed ? 140 : 200, 90, 0.04); closed ? world.addCollider('door' + r, this.CX[r], -0.1, 3.7, 0.3, 0, 0, 3.4) : world.removeCollider('door' + r); } }
    },
    frame(dt) {
      // the white-out is a sheet in front of each player's own camera (centre 75%, rim 95%); only the falling snow lives in the scene
      for (const r of 'ABCD') { const want = st.clear === r ? 0.5 : st.target === r && st.doors[r] ? 1 - 0.5 * st.clearT : 1; this.fog[r] += (want - this.fog[r]) * Math.min(1, dt * 4); }
      const r = this.room(local); $('#whiteout').style.opacity = r ? this.fog[r] : 1;
    },
    hud() { objective('S3', '白色迷宮', st.done ? '四卡就緒。全隊到讀卡台集合。' : '全區雪霧。進房、關門、排風，雪霧減半時找卡與鑰匙。', [['控制卡 Control card', `${st.cards}/4`, st.cards === 4 ? 'ok' : ''], ['已解鎖路段 Duct', st.unlocked.join(' ') || '—'], ['排風中 Fan', st.target ? `${st.target}${st.clear ? ' · 雪霧減半' : st.doors[st.target] ? ' · 清理中' : ' · 門未關'}` : '—', st.clear ? 'ok' : 'warn']]); },
    list() {
      const out = [], my = this.room(local);
      for (const r of 'ABCD') for (const s of ['in', 'out']) out.push({ ...M(s + r), r: 2.2, verb: st.doors[r] ? 'Open 開門' : 'Close 關門', name: `Door 分區門 ${r}`, desc: st.doors[r] ? '門關著，風雪進不來。' : '門開著，排風沒有作用。關上才能降雪霧。', go: () => act('door', { room: r }), anim: ANIM.press });
      out.push({ ...M('vent'), r: 2.8, verb: 'Check 操作', name: 'Fan 排風台', desc: st.unlocked.length ? '選擇要清理的房間。操作者必須留在台上。' : '台上留著一把起始鑰匙 K0。', go: () => openUI('vent'), anim: ANIM.computer, mark: true });
      if (my && st.clear === my && !st.search) for (const k of ['card', 'key']) { const spot = k + my; if (stagesData.S3.marks[spot] && !st.got[spot]) out.push({ ...M(spot), r: 2.2, verb: 'Search 搜尋', name: k === 'card' ? 'Cabinet 櫃子' : 'Drawer 抽屜', desc: '雪霧降了一半 — 勉強看得清房裡的東西。', go: () => { act('search', { spot }); startProgress(params.searchSec); }, anim: ANIM.computer, mark: true }); }
      if (st.done) out.push({ ...M('pass'), r: 3.5, verb: '', name: '讀卡台 → 保存區', desc: '全隊到這裡集合。', mark: true });
      return out;
    },
    ui() {
      $('#vent-rooms').innerHTML = [...'ABCD'].map(r => { const un = st.unlocked.includes(r), tgt = st.target === r, clear = st.clear === r;
        const status = !un ? '🔒 未解鎖' : clear ? '雪霧減半' : tgt ? (st.doors[r] ? '清理中…' : '⚠ 分區門未關') : st.doors[r] ? '門已關' : '門開著';
        return `<div class="vroom ${clear ? 'clear' : ''}"><b>${r}</b><span>${status}</span><div class="meter"><i style="width:${clear ? 100 : tgt ? st.clearT * 100 : 0}%"></i></div><button class="btn ${tgt ? 'on' : ''}" data-a="${tgt ? 'stop' : r}" ${un ? '' : 'disabled'} type="button">${tgt ? '停止' : '排風'}</button></div>`; }).join('') + (st.unlocked.length ? '' : `<button class="btn primary" data-a="k0" style="grid-column:1/-1" type="button">插入起始鑰匙 K0</button>`);
    },
    onState() { if (prog && !st.search) stopProgress(); },
  },
  // ---------------- S4 ----------------
  S4: {
    setup() {
      this.c = new Map(); const used = new Set(st.crates.map(c => c.mark.slice(4)));
      for (let i = 0; i < 36; i++) { const n = String(i).padStart(2, '0'), p = world.pivot('Cargo' + n); if (p && !used.has(n)) p.visible = false; }
      for (const c of st.crates) { const p = world.pivot('Cargo' + c.mark.slice(4)); if (!p) continue; const s = { S: 1, L2: 1.35, L3: 1.7 }[c.type]; p.scale.setScalar(s); p.userData.h = p.userData.size.y * s; this.c.set(c.id, { p, label: null, key: '' }); }
      this.sc = st.scanners.map(() => { const g = new THREE.Group(), b = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.2, 0.05), new THREE.MeshStandardMaterial({ color: 0x1b2a31 })), s = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.09), new THREE.MeshBasicMaterial({ color: 0x5fe3d4 })); s.position.set(0, 0.04, 0.027); g.add(b, s); world.dyn.add(g); return g; });
      this.lastSec = -1;
    },
    need: { S: 1, L2: 2, L3: 3 },
    pos(c) { if (c.lifted) { const a = av(c.carriers[0]); if (a) return a; } if (c.pos) return { x: c.pos[0], z: c.pos[1] }; return M(c.mark); },
    mine() { return st.crates.find(c => c.carriers.includes(me)); },
    apply() {
      let n = 0;
      for (const c of st.crates) { const v = this.c.get(c.id); if (!v) continue;
        const need = solo ? 1 : this.need[c.type], key = `${c.state}|${c.carriers.length}|${c.known ? c.known.length : '?'}`;
        if (v.key !== key) { v.key = key; if (v.label) world.dyn.remove(v.label); v.label = null;
          if (c.state !== 'loaded') { const txt = `#${c.id}　${'●'.repeat(c.carriers.length)}${'○'.repeat(Math.max(0, need - c.carriers.length))}　${c.known ? '✓ ' + c.known.length + ' 份' : '?'}`; v.label = textSprite(txt, { size: 26, color: c.known ? '#7ddc8a' : '#e8f1f3', scale: 0.9 }); world.dyn.add(v.label); } }
        if (c.state === 'loaded') { const i = n++; v.p.scale.setScalar(0.7); v.p.rotation.y = 0; v.p.position.set((i % 3 - 1) * 1.25, 1.3 + Math.floor(i / 12) * 0.62, 17.4 + (Math.floor(i / 3) % 4) * 1.25); }
        else if (c.state === 'ground') { v.p.position.set(c.pos[0], 0, c.pos[1]); }
        else if (c.state === 'shelf') { v.p.position.copy(v.p.userData.home); }
      }
    },
    frame() {
      for (const c of st.crates) { const v = this.c.get(c.id); if (!v) continue;
        if (c.lifted) { const a = av(c.carriers[0]); if (a) { const f = c.type === 'S' ? 0.55 : 1.15; v.p.position.set(a.x + Math.sin(a.r) * f, 0.8, a.z + Math.cos(a.r) * f); v.p.rotation.y = a.r + Math.PI / 2; } }
        if (v.label) { v.label.position.set(v.p.position.x, v.p.position.y + v.p.userData.h + 0.35, v.p.position.z); v.label.visible = d2(v.p.position, local) < 9; } }
      st.scanners.forEach((s, i) => { const g = this.sc[i], a = s.holder != null && av(s.holder); if (a) { const p = holdPos(a); g.position.set(p.x, 1.05, p.z); g.rotation.y = a.r; } else { g.position.set(s.at[0], 0.95, s.at[1]); } });
      const T = $('#timer'), left = st.deadline ? Math.max(0, (st.deadline - snow()) / 1000) : params.s4Sec, sec = Math.ceil(Math.min(left, params.s4Sec));
      T.hidden = false; $('#timer-val').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; T.classList.toggle('late', sec <= 30 && sec > 10); T.classList.toggle('last', sec <= 10);
      if (sec !== this.lastSec && sec <= 10 && sec > 0 && st.deadline) beep(660, 60, 0.03); this.lastSec = sec;
    },
    follow() { // followers of a lifted big crate are carried along at their grip
      const c = this.mine(); if (!c || !c.lifted) return null; const i = c.carriers.indexOf(me); if (i <= 0) return null; const a = av(c.carriers[0]); if (!a) return null;
      const cx = a.x + Math.sin(a.r) * 1.15, cz = a.z + Math.cos(a.r) * 1.15;
      if (c.type === 'L2' || i === 1 && c.carriers.length === 2) return { x: cx + Math.sin(a.r) * 1.15, z: cz + Math.cos(a.r) * 1.15, r: a.r + Math.PI };
      const s = i === 1 ? 1 : -1; return { x: cx + Math.cos(a.r) * 1.05 * s, z: cz - Math.sin(a.r) * 1.05 * s, r: a.r - Math.PI / 2 * s };
    },
    speed() { const c = this.mine(); return c?.lifted ? (c.type === 'S' ? 2.2 : 1.65) : null; },
    hud() { objective('S4', '最後一趟', '時間內，把盡可能多種的種子送上車。', [['已裝箱 Loaded', st.loaded], ['已知種類至少 Known', st.knownKinds], ['裝車隊員', `${st.loaders} 人`, st.loaders >= (solo ? 1 : 2) ? 'ok' : 'warn']]); },
    list() {
      const out = []; if (!st.deadline || st.frozen) return out; const mine = this.mine();
      if (mine?.lifted) { for (const s of ['load_left', 'load_right']) out.push({ ...M(s), r: 3.2, verb: 'Load 裝車', name: `Seed crate 種子箱 #${mine.id}`, desc: '放進車斗才算數。', go: () => act('load'), mark: true }); return out; }
      if (mine) { const p = this.pos(mine); out.push({ x: p.x, z: p.z, r: 3.2, verb: '', name: `等待隊友 #${mine.id}`, desc: `Heavy — 還差 ${this.need[mine.type] - mine.carriers.length} 人。按 G 鬆手。` }); return out; }
      for (const c of st.crates) { if (c.state === 'loaded' || c.lifted) continue; const p = this.pos(c), need = this.need[c.type];
        const info = c.known ? c.known.map(cropName).join('、') : 'Barcode — 外觀看不出內容。';
        if (local.hand === 'scanner') out.push({ x: p.x, z: p.z, r: 2.6, verb: c.known ? '' : 'Scan 鑑定', name: `Seed crate #${c.id}`, desc: info, go: c.known ? null : () => act('scan', { crate: c.id }), anim: ANIM.press });
        else out.push({ x: p.x, z: p.z, r: 2.6, verb: need > 1 ? `Lift 合搬（${need} 人）` : 'Carry 搬運', name: `Seed crate #${c.id}`, desc: info, go: () => act('grab', { crate: c.id }) }); }
      st.scanners.forEach(s => { if (s.holder == null && !local.hand) out.push({ x: s.at[0], z: s.at[1], r: 2.2, verb: 'Pick up 拾取', name: ITEM.scanner, desc: '對準任一箱近距離讀取，約 1.5 秒。', go: () => act('scanner'), mark: true }); });
      out.push({ ...M('index'), r: 2.8, verb: 'Check 查詢', name: 'Computer 目錄電腦', desc: '逐筆查條碼，約一秒一筆。', go: () => openUI('pc'), anim: ANIM.computer, mark: true });
      return out;
    },
    drop() { if (this.mine()) act('release'); else if (local.hand === 'scanner') act('scanner'); },
    ui() {
      const seen = {}; for (const c of st.crates) if (c.known) c.known.forEach(k => seen[k] = (seen[k] || 0) + 1);
      $('#pc-known').textContent = st.crates.filter(c => c.known).length; $('#pc-kinds').textContent = st.knownKinds;
      $('#pc-list').innerHTML = st.crates.map(c => { const hint = stagesData.S4.marks[c.mark].hint.replace(/\s+/g, ' ');
        const body = c.known ? c.known.map(k => `<span class="${seen[k] > 1 ? 'dup' : ''}">${esc(cropName(k))}${seen[k] > 1 ? ' ⧉' : ''}</span>`).join('、') : '<span class="q">? 未查</span>';
        return `<div class="pc-row ${c.state === 'loaded' ? 'gone' : ''}"><b>#${c.id}</b><i>${{ S: '小箱', L2: '雙人', L3: '三人' }[c.type]}</i><i>${esc(hint)}</i><div>${body}</div>${c.state === 'loaded' ? '<i>已裝車</i>' : c.known ? '' : `<button class="btn sm" data-c="${c.id}" type="button">查詢</button>`}</div>`; }).join('');
    },
  },
};

// ================= stage flow =================
/* stage loads run one after another; a load that a newer stage message overtook stops at its next await, so two loads never build the scene at once.
   Any failure (a fetch, a decode, out of memory) shows on the loading screen with a retry instead of leaving the bar frozen */
let stageLoad = 0, stageBusy = Promise.resolve(), lateSt = null;
function enterStage(m) { const my = ++stageLoad, prev = stageBusy; stageBusy = (async () => { await prev; if (my === stageLoad) await loadStageNow(m, my); })(); return stageBusy; }
async function loadStageNow(m, my) { const cur = () => my === stageLoad;
  loadingStage = true; closeUI(); $('#cine').hidden = true; cineQuiet(0.8); stage = m.stage; st = m.st; lateSt = null; solo = m.solo; for (const a of world.avatars.values()) a.drop(); /* nobody carries an S1 item into the next stage */
  show('none'); $('#hud').hidden = false; $('#loading').hidden = false; $('#loading').classList.remove('fail'); $('#loading span').textContent = '載入場景…'; $('#timer').hidden = true; $('#whiteout').style.opacity = 0; stopProgress();
  try {
    stagesData = stagesData || await (await okFetch('data/stages.json')).json();
    if (!Object.keys(crops).length) for (const c of await (await okFetch('data/crops.json')).json()) crops[c.id] = c;
    if (!cur()) return;
    for (const a of world.avatars.values()) a.dispose(); world.avatars.clear();
    await world.loadStage(stage, stagesData[stage], f => { if (cur()) $('#loading .bar i').style.width = `${Math.round(f * 100)}%`; });
    if (!cur()) return;
    for (const p of roster.values()) { const a = new Avatar(world, { ...p, local: p.id === me }); world.avatars.set(p.id, a); }
    local.x = m.spawn[0]; local.z = m.spawn[1]; local.r = Math.PI; local.hand = null; av(me)?.place(local.x, local.z, local.r);
    world.cam.yaw = 0; world.cam.pitch = 0.36;
    await Promise.race([Promise.all([...world.avatars.values()].map(a => a.ready)), new Promise(r => setTimeout(r, 15000))]);
    if (!cur()) return;
    if (lateSt) { st = lateSt; lateSt = null; } /* the newest state the server sent while this loaded */
    mod = MODS[stage]; mod.setup(); loadingStage = false; mod.apply(); renderHUD();
    $('#loading').hidden = true; $('#fade').style.opacity = 0;
  } catch (e) { if (!cur()) return; console.error('stage load failed', e);
    const L = $('#loading'), sp = L.querySelector('span'); L.classList.add('fail'); sp.textContent = `場景載入失敗：${e?.message || e}`;
    const b = document.createElement('button'); b.className = 'btn'; b.type = 'button'; b.textContent = '重試'; b.onclick = () => { if (cur()) enterStage(m); }; sp.append(document.createElement('br'), b); }
}
const _st = H.st; H.st = m => { _st(m); mod?.onState?.(); };

let focus = null, sendT = 0, last = performance.now();
function loop(t) {
  requestAnimationFrame(loop); const dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (!stage || loadingStage || !mod) return;
  const a = av(me);
  // ---- movement ----
  let mx = 0, mz = 0; if (!ui && $('#cine').hidden) { if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1; if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1; if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1; if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1; mx += touch.x; mz += touch.z; }
  const fol = mod.follow?.(), pushing = mod.pushing?.();
  let anim = ANIM.idle;
  if (fol) { local.x = fol.x; local.z = fol.z; local.r = fol.r; anim = ANIM.walk; }
  else if (mx || mz) {
    const y = world.cam.yaw, fx = -Math.sin(y), fz = -Math.cos(y), rx = Math.cos(y), rz = -Math.sin(y);
    let vx = fx * mz + rx * mx, vz = fz * mz + rz * mx; const l = Math.hypot(vx, vz); vx /= l; vz /= l;
    const carry = mod.speed?.(), run = keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.run, sp = carry ?? (run ? 3.2 : 1.2); /* walk 1.2 m/s (60% of the earlier 2.0), run 3.2 */
    [local.x, local.z] = world.moveCircle(local.x + vx * sp * dt, local.z + vz * sp * dt, 0.36);
    local.r = Math.atan2(vx, vz); anim = run && !carry ? ANIM.run : ANIM.walk; local.act = 0;
  }
  if (local.act > 0) { local.act -= dt; anim = local.actAnim; } else if (pushing) anim = ANIM.valve; else if (ui) anim = ANIM.computer;
  local.anim = anim;
  if (a) { a.x = local.x; a.z = local.z; a.tr = local.r; a.setAnim(anim); a.hand = local.hand; }
  if ((sendT -= dt) <= 0) { sendT = 0.1; send({ t: 'pos', x: local.x, z: local.z, r: local.r, a: anim }); }
  // ---- interactions ----
  const list = mod.list(); let best = null, bd = 1e9;
  for (const it of list) { const d = d2(it, local); if (d < it.r && d < bd) { bd = d; best = it; } }
  focus = best; const P = $('#prompt'); P.hidden = !best || !!ui;
  if (best && !ui) { P.querySelector('kbd').hidden = !best.go; $('#prompt-verb').textContent = best.verb || ''; $('#prompt-name').textContent = best.name; $('#prompt-desc').textContent = best.desc || ''; }
  const now = performance.now(), marks = list.filter(i => i.mark).map(i => ({ x: i.x, z: i.z, y: 1.9 }));
  for (const p of pings) if (p.until > now) marks.push({ x: p.x, z: p.z, y: 2.6, color: 0xff6b5e });
  world.setMarkers(marks);
  if (prog) { const k = Math.min(1, (now - prog.t0) / 1000 / prog.sec); $('#progress i').style.width = `${k * 100}%`; if (k >= 1 && now - prog.t0 > prog.sec * 1000 + 1500) stopProgress(); }
  mod.frame?.(dt);
  world.update(dt, local);
}
world.afterAvatars = d => { if (mod && !loadingStage) mod.post?.(d); };
requestAnimationFrame(loop);

// ================= cinematics =================
let cineRun = 0, cineFx = null;
const SFX = { drive: 'assets/sfx/intro_door_start_drive.mp3', door: 'assets/sfx/car_door_close.mp3', melt: 'assets/sfx/ice_melt_steam.mp3' };
const cineQuiet = fade => { cineFx?.(fade); cineFx = null; };
async function slides(list, skippable) {
  const run = ++cineRun, C = $('#cine'); C.hidden = false; cineQuiet(0.3); $('#cine-skip').hidden = !skippable;
  for (const [tag, text, sub, ms, fx] of list) { if (run !== cineRun || C.hidden) return; /* skipped or replaced: no further slide, no further sound */ if (fx !== undefined) { cineQuiet(1.2); if (fx) cineFx = sfx(fx); } $('#cine-tag').textContent = tag; $('#cine-text').textContent = text; $('#cine-sub').textContent = sub || ''; const el = C.firstElementChild; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; await new Promise(r => setTimeout(r, ms || 4200)); }
  if (run === cineRun && C.hidden) cineQuiet(0.3);
}
function playIntro() {
  show('none'); $('#result').hidden = true; sfxLoad(SFX.drive);
  slides([['O01', '「今天可以吃點不一樣的嗎？」', '晨光下，一顆馬鈴薯被放進孩子的盤子。'], ['O02', '「可以啊。今天有蠟燭。」', '午餐的薯泥，晚飯的烤馬鈴薯。最後一根生日蠟燭插進薯泥。'], ['O03', '人類成功度過了末日，卻沒能度過馬鈴薯。', '一頁舊作物目錄翻開。'], ['O04', '總部「還記得要帶什麼回來吧？」', '冰原車窗上別著同一張照片。', 7000, SFX.drive], ['O05', '「記得。除了馬鈴薯，什麼都好。」', '車門打開，風聲灌入。', 60000, null]], true);
}
$('#cine-skip').onclick = () => { send({ t: 'skip' }); $('#cine-skip').textContent = '等待其他隊員…'; };
let invT = 0;
function showInvite(m) {
  closeUI(); $('#invite').hidden = false; $('#inv-face').src = `assets/portraits/${m.char}.webp`; $('#inv-name').textContent = m.name; $('#inv-text').textContent = `「${m.text}」`;
  const y = $('#inv-yes'), n = $('#inv-no'); y.disabled = n.disabled = true; $('#inv-timer').textContent = ''; const open = Date.now() + m.openIn; clearInterval(invT);
  invT = setInterval(() => { const left = open + m.sec * 1000 - Date.now(); if (Date.now() >= open && y.dataset.v !== '1' && y.disabled && !$('#inv-timer').textContent.startsWith('已')) { y.disabled = n.disabled = false; } if (!$('#inv-timer').textContent.startsWith('已')) $('#inv-timer').textContent = Date.now() < open ? '' : `回答剩餘 ${Math.max(0, Math.ceil(left / 1000))} 秒`; if (left < 0) clearInterval(invT); }, 200);
  y.onclick = () => act('vote', { yes: true }); n.onclick = () => act('vote', { yes: false });
}
const END = {
  bad: ['世界上最後一鍋八寶粥', [['B01', '「原來紅豆是這個味道。」', '隊員圍著一鍋冒熱氣的粥，冰雪反光被爐火染成橘色。'], ['B02', '「還有嗎？」「沒了。」', '湯匙刮過鍋底。旁邊放著八種空包裝。'], ['B03', '孩子「以後還可以煮嗎？」', '舊食譜上，八個作物名稱逐一淡去。'], ['B04', '那是世界上最後一鍋八寶粥。', ''], ['B05', '人類失去了這八種作物。那個味道，只剩下他們記得。', '']]],
  good: ['家家戶戶的八寶粥', [['G01', '「回去再吃吧。」', '要拿起湯匙的手停了一下，把餐具收進袋裡，車門關上。'], ['G02', '幾年後', '先出現一塊田，再出現一整片田。'], ['G03', '孩子「還有嗎？」大人「有啊，鍋裡還很多。」', '遠處窗戶裡也有人端著碗。'], ['G04', '後來，家家戶戶都能煮上一鍋八寶粥。', '桌上還擺著一小盤馬鈴薯。']]],
  normal: ['第一批樣本已送達', [['N01', '孩子「明天可以換別的嗎？」', '餐桌上擺著這一趟帶回來的作物。'], ['N02', '大人「我們再去一趟。」', ''], ['N03', '人類農業復興計畫，第一批樣本已送達。', '']]],
  fail: ['遠征未完成', [['—', '遠征未完成。', '沒有足夠的隊員把種子送上車。']]],
};
async function playEnding(m) {
  clearInterval(invT); $('#invite').hidden = true; closeUI(); $('#hud').hidden = true; const [title, sl] = END[m.ending]; const r = m.res;
  await slides(sl.map(s => [...s, 4600, /車門關上/.test(s[2]) ? SFX.door : undefined]), false); $('#cine').hidden = true;
  $('#res-ending').textContent = { bad: 'BAD END', good: 'GOOD END', normal: 'DELIVERED', fail: 'INCOMPLETE' }[m.ending]; $('#res-title').textContent = title;
  $('#res-kinds').textContent = r.kinds; $('#res-boxes').textContent = r.boxes; $('#res-portions').textContent = r.portions; $('#res-dups').textContent = r.dups;
  const lost = m.ending === 'bad' ? m.recipe : [];
  $('#res-list').innerHTML = r.list.map(id => `<span class="${lost.includes(id) ? 'lost' : m.recipe.includes(id) ? 'rec' : ''}">${esc(crops[id]?.zh || id)}<small>${esc(crops[id]?.en || '')}</small></span>`).join('') || '<span>沒有任何箱子上車</span>';
  $('#res-note').textContent = (m.ending === 'bad' ? '隊伍把這八類剩下的種子全拿來煮了。搬運成績保留，但這八個品項沒有被保存。' : m.ending === 'fail' ? `有效遠征需要至少兩位不同隊員把箱子裝上車（本局 ${r.loaders} 位）。` : '每新增一種作物加一分；鑑定、箱數與剩餘秒數都不加分。') + (r.unknown.length ? `　未鑑定就上車的箱子：${r.unknown.map(u => '#' + u.id).join(' ')}` : '');
  $('#result').hidden = false;
}
window.__nous = { voice, world, local, get st() { return st; }, get stage() { return stage; }, act, send };
window.__nousReady = true; // tells the page-level error reporter in index.html that the game script started
