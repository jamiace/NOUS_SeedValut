// Voice. Live: one WebRTC audio connection to every other player (mesh), mic gated by push-to-talk or left open.
// Fallback: for any player the live connection has not reached, the held phrase is recorded and sent as a clip on release.
const MAX_MS = 10000, TAIL_MS = 350, MIN_MS = 250; // radio rule: one transmission is at most 10 s
let stream = null, recTrack = null, rec = null, chunks = [], t0 = 0, ac = null, denied = false, stopTimer = 0;
const queue = []; let playing = false;
export const voice = { onState: () => {}, onSilent: () => {}, onDevices: () => {}, onRx: () => {}, onPeers: () => {}, onLevel: () => {}, send: () => {}, recording: false, open: false, clipOnly: true }; // clipOnly: walkie-talkie — the phrase is recorded while held and sent on release (no live link)

function ctx() { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); return ac; }
export function beep(f = 880, ms = 70, vol = 0.05, when = 0) {
  try { const a = ctx(), o = a.createOscillator(), g = a.createGain(); o.type = 'square'; o.frequency.value = f; g.gain.value = vol; o.connect(g).connect(a.destination); o.start(a.currentTime + when); o.stop(a.currentTime + when + ms / 1000); } catch {}
}
// recorded sound effects (assets/sfx): decoded once, played through the same unlocked context; returns a function that fades the sound out
const sfxBuf = new Map();
export function sfxLoad(url) { if (!sfxBuf.has(url)) sfxBuf.set(url, fetch(url).then(r => r.arrayBuffer()).then(b => new Promise((ok, no) => ctx().decodeAudioData(b, ok, no))).catch(() => null)); return sfxBuf.get(url); }
export function sfx(url, vol = 1) {
  let src = null, g = null, dead = false;
  sfxLoad(url).then(buf => { if (!buf || dead) return; try { const a = ctx(); src = a.createBufferSource(); g = a.createGain(); src.buffer = buf; g.gain.value = vol; src.connect(g).connect(a.destination); src.start(); } catch {} });
  return (fade = 0.6) => { dead = true; if (!src) return; try { const a = ctx(); g.gain.cancelScheduledValues(a.currentTime); g.gain.setValueAtTime(g.gain.value, a.currentTime); g.gain.linearRampToValueAtTime(0, a.currentTime + fade); src.stop(a.currentTime + fade + 0.05); } catch {} src = null; };
}
function pickMime() { for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m; return ''; }

/* The microphone is held only while a phrase is being recorded. An open capture stream puts the device in "call" mode: other sound is ducked or muted, Bluetooth headsets drop to hands-free. */
export function releaseMic() { if (voice.open || voice.recording || rec) return; const s = stream; stream = null; s?.getTracks().forEach(t => t.stop()); }
voice._live = () => !!stream;
/* the chosen input device is remembered; a device that has gone away falls back to the browser default. A refusal is not remembered: once the site is allowed again in the address bar the next press works without a reload. */
let devId = localStorage.getItem('nous.mic') || '';
export async function listMics() {
  try { const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications'); voice.onDevices(all, devId); return all; } catch { return []; }
}
export function setMic(id) { devId = id || ''; id ? localStorage.setItem('nous.mic', id) : localStorage.removeItem('nous.mic'); if (!voice.open && !voice.recording && !rec) releaseMic(); else if (voice.open) { const s = stream; stream = null; s?.getTracks().forEach(t => t.stop()); ensureMic().then(() => voice.open && setOpen(true)); } }
navigator.mediaDevices?.addEventListener?.('devicechange', listMics);
navigator.permissions?.query({ name: 'microphone' }).then(p => { p.onchange = () => { if (p.state !== 'denied') { denied = false; voice.onState('ready'); listMics(); } else { denied = true; voice.onState('denied'); } }; }).catch(() => {});
export async function ensureMic() {
  if (stream) return true;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { denied = true; voice.onState('unsupported'); return false; }
  const want = { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
  try {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: devId ? { ...want, deviceId: { exact: devId } } : want }); }
    catch (e) { if (!devId || e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e; stream = await navigator.mediaDevices.getUserMedia({ audio: want }); }
    denied = false; attachMic(); voice.onState('ready'); listMics(); return true;
  } catch (e) { stream = null; denied = true; voice.onState(e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'nodevice' : 'denied'); return false; }
}
/* level watch while a phrase is recorded: a phrase whose loudest moment stays under the floor is reported as silent (a muted or virtual device) */
let lvl = null, peak = 0;
function watchLevel(track) { try { const a = ctx(), src = a.createMediaStreamSource(new MediaStream([track])), an = a.createAnalyser(), buf = new Float32Array(1024); an.fftSize = 1024; src.connect(an); peak = 0;
  lvl = { src, id: setInterval(() => { an.getFloatTimeDomainData(buf); for (const v of buf) { const x = Math.abs(v); if (x > peak) peak = x; } }, 50) }; } catch { lvl = null; } }
function endLevel(dur) { if (!lvl) return; clearInterval(lvl.id); voice._peak = peak; try { lvl.src.disconnect(); } catch {} lvl = null; if (dur >= 800 && peak < 0.008) voice.onSilent(peak); }
// start(): begins recording. stop(loopback): finishes; resolves once sent (or played back locally when loopback).
export async function start(test = false) {
  if (voice.recording) return true; voice.recording = true; ctx();
  if (!(await ensureMic())) { voice.recording = false; return false; }
  if (!voice.recording) { releaseMic(); return true; } /* released while the microphone was still opening */
  if (!test && !voice.clipOnly) gate(true);
  clipTo = test || voice.clipOnly ? null : missing(); rec = null;
  if (!test && clipTo && !clipTo.length) { t0 = performance.now(); beep(1200, 50); voice.onState('tx'); return true; } // everyone hears it live
  chunks = []; recTrack = micTrack().clone(); recTrack.enabled = true;
  rec = new MediaRecorder(new MediaStream([recTrack]), { mimeType: pickMime() || undefined, audioBitsPerSecond: 24000 });
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.start(); t0 = performance.now(); beep(1200, 50); voice.onState('tx'); watchLevel(recTrack);
  stopTimer = setTimeout(() => stop(voice._loop), MAX_MS); return true;
}
export function stop(loopback = false) {
  if (!voice.recording) return; voice.recording = false; clearTimeout(stopTimer); if (!voice.open) gate(false);
  if (!rec || rec.state === 'inactive') { if (stream) beep(700, 60); voice.onState('ready'); releaseMic(); return; }
  const r = rec, dur = performance.now() - t0 + TAIL_MS, tr = recTrack; rec = null; recTrack = null;
  r.onstop = async () => { tr?.stop(); releaseMic();
    beep(700, 60); voice.onState('ready'); endLevel(dur);
    if (dur < MIN_MS || !chunks.length) return;
    const blob = new Blob(chunks, { type: r.mimeType });
    if (loopback) return enqueue({ name: '你的錄音', blob });
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    voice.send({ t: 'voice', mime: r.mimeType, d: btoa(s), to: clipTo || undefined });
  };
  setTimeout(() => { try { r.stop(); } catch { r.onstop?.(); } }, TAIL_MS); /* the microphone path runs a little behind the finger: keep recording so the last syllable is not cut */
}
// drop the phrase being recorded without sending it (the channel was refused)
export function cancel() { if (!voice.recording) return; chunks = []; peak = 1; const r = rec; if (r) r.ondataavailable = null; stop(true); chunks = []; }
export function receive(m) {
  const bin = atob(m.d), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  enqueue({ id: m.id, name: m.name, blob: new Blob([u8], { type: m.mime }) });
}
function enqueue(c) { queue.push(c); if (!playing) next(); }
function next() {
  const c = queue.shift(); if (!c) { playing = false; voice.onRx(null); return; }
  playing = true; voice.onRx(c); beep(1000, 40, 0.04);
  const done = () => { beep(600, 50, 0.04); setTimeout(next, 120); };
  const tag = () => { const a = new Audio(URL.createObjectURL(c.blob)), end = () => { URL.revokeObjectURL(a.src); done(); }; a.onended = end; a.onerror = end; a.play().catch(end); };
  c.blob.arrayBuffer().then(b => new Promise((ok, no) => ctx().decodeAudioData(b, ok, no))).then(buf => { const a = ctx(), src = a.createBufferSource(), g = a.createGain(); src.buffer = buf; src.connect(g).connect(a.destination); src.onended = done; src.start(); }, tag);
}

// ================= live voice (WebRTC mesh) =================
const peers = new Map(); let myId = null, ice = [], want = [], clipTo = null, meter = 0, speaking = false, quietAt = 0;
voice._peers = peers;
const micTrack = () => stream?.getAudioTracks()[0] || null;
function gate(on) { const t = micTrack(); if (t) t.enabled = on; }
function attachMic() { const t = micTrack(); if (!t) return; t.enabled = voice.open || voice.recording; for (const p of peers.values()) p.pc.getTransceivers()[0]?.sender.replaceTrack(t).catch(() => {}); }
const missing = () => want.filter(id => !peers.get(id)?.ok); // players the live connection has not reached
export function rtcInit(id, servers) { myId = id; ice = servers || []; }
export function rtcClose() { for (const id of [...peers.keys()]) drop(id); want = []; myId = null; }
// ids = everyone else in the room right now. The lower id places the call, so two players never call each other at once.
export function rtcSync(ids) {
  if (!window.RTCPeerConnection || myId == null) return; want = ids.filter(id => id !== myId);
  for (const id of [...peers.keys()]) if (!want.includes(id)) drop(id);
  for (const id of want) if (!peers.has(id) && myId < id) call(id);
  voice.onPeers(status());
}
export const status = () => ({ live: want.filter(id => peers.get(id)?.ok).length, total: want.length });
function drop(id) { const p = peers.get(id); if (!p) return; peers.delete(id); p.pc.onconnectionstatechange = null; try { p.pc.close(); } catch {} p.audio.srcObject = null; }
function make(id) {
  const pc = new RTCPeerConnection({ iceServers: ice }), p = { pc, audio: new Audio(), ok: false, pend: [] }; p.audio.autoplay = true; peers.set(id, p);
  pc.onicecandidate = e => e.candidate && voice.send({ t: 'rtc', to: id, d: { c: e.candidate } });
  pc.ontrack = e => { p.audio.srcObject = e.streams[0] || new MediaStream([e.track]); p.audio.play().catch(() => {}); };
  pc.onconnectionstatechange = () => { p.ok = pc.connectionState === 'connected';
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') { drop(id); if (myId != null && myId < id) setTimeout(() => want.includes(id) && !peers.has(id) && call(id), 3000); }
    voice.onPeers(status()); };
  return p;
}
async function call(id) {
  const p = make(id), tr = p.pc.addTransceiver('audio', { direction: 'sendrecv' }); if (micTrack()) await tr.sender.replaceTrack(micTrack());
  try { await p.pc.setLocalDescription(await p.pc.createOffer()); voice.send({ t: 'rtc', to: id, d: { s: p.pc.localDescription } }); } catch { drop(id); }
}
export async function rtcSignal(from, d) {
  if (!window.RTCPeerConnection || myId == null) return; let p = peers.get(from);
  try {
    if (d.s?.type === 'offer') { if (p) drop(from); p = make(from); await p.pc.setRemoteDescription(d.s);
      const tr = p.pc.getTransceivers()[0]; tr.direction = 'sendrecv'; if (micTrack()) await tr.sender.replaceTrack(micTrack());
      await p.pc.setLocalDescription(await p.pc.createAnswer()); voice.send({ t: 'rtc', to: from, d: { s: p.pc.localDescription } }); }
    else if (d.s?.type === 'answer' && p) await p.pc.setRemoteDescription(d.s);
    else if (d.c && p) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(d.c); else p.pend.push(d.c); return; }
    if (p?.pc.remoteDescription) { for (const c of p.pend.splice(0)) await p.pc.addIceCandidate(c); }
  } catch (e) { console.warn('voice signalling', e); }
}
// Open mic: the microphone stays live; "talking" is shown to the others while the level is above the gate.
export async function setOpen(on) {
  if (on && !(await ensureMic())) return false; voice.open = on; gate(on || voice.recording); clearInterval(meter);
  if (speaking) { speaking = false; voice.onLevel(false); }
  if (on) { const a = ctx(), an = a.createAnalyser(), buf = new Float32Array(1024); an.fftSize = 1024; a.createMediaStreamSource(stream).connect(an);
    meter = setInterval(() => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const now = performance.now(), loud = Math.sqrt(s / buf.length) > 0.02; if (loud) quietAt = now + 450;
      const sp = loud || now < quietAt; if (sp !== speaking) { speaking = sp; voice.onLevel(sp); } }, 80); }
  return true;
}
