/* Giao diện và các bài tập. Phần đo nằm ở dsp.js, bài đọc nằm ở content.js. */
{
'use strict';
const D = self.DSP, C = self.CONTENT;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, d = 0) => x == null || !isFinite(x) ? '–' : x.toFixed(d).replace('.', ',');
const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dm = ts => { const d = new Date(ts); return `${d.getDate()}/${d.getMonth() + 1}`; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const css = (n, el = document.body) => { const p = document.createElement('i'); p.style.color = `var(${n})`; el.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };

/* iPhone: loa, màn hình và micro phải xin riêng */
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const sound = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) {} };   // 'playback': vẫn ra tiếng khi gạt nút im lặng
const hear = el => el.addEventListener('play', () => { if (!IOS || rec.busy) return; if (mic.stream) mic.close(); sound('playback'); });   // micro còn mở thì iPhone phát rất nhỏ
const awake = {   // giữ màn hình sáng trong lúc tập
  want: false, lock: null,
  async set(on) {
    this.want = on; if (!on) { this.lock?.release().catch(() => {}); this.lock = null; return; }
    if (this.lock && !this.lock.released) return;
    try { const l = await navigator.wakeLock.request('screen'); if (this.want) this.lock = l; else l.release(); } catch (e) {}
  }
};
document.addEventListener('visibilitychange', async () => { if (document.hidden) return; if (awake.want) awake.set(true); if (rec.busy && mic.stream && !await mic.run()) mic.gone(); });

/* Phông chữ tải sau để app mở ngay cả khi mất mạng */
{ const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600&family=Overpass:wght@600;800&display=swap'; document.head.append(l); }

/* ================= Lưu trữ ================= */
const KEY = 'luyen-giong-v1';
const DEF = { talk: '', limit: 10, target: 210, calib: 1, art: 0, sessions: [], scripts: null, plans: {}, pick: {} };
let S = { ...DEF };
try { S = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}
const mau = () => ({ id: 'mau', title: 'Bài mẫu: mặt đường mát', limit: 3, src: C.LIB.find(g => g.id === 'mat').items.map(p => p.text).join('\n') });
const seed = () => { if (!S.scripts) S.scripts = [mau()]; if (S.lib) return; S.lib = 1; S.scripts.unshift(...C.SETS.filter(x => !S.scripts.some(y => y.id === x.id)).map(x => ({ ...x }))); };
seed();
let saveBad = false;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); saveBad = false; } catch (e) { saveBad = true; }
  cloud.push('cfg');
}
const nhap = v => { try { if (v == null) return localStorage.getItem(KEY + '-nhap') || ''; localStorage.setItem(KEY + '-nhap', v); } catch (e) {} return ''; };   // bài đang soạn dở
function log(ex, m) {
  const s = { id: uid(), ts: Date.now(), ex, m };
  S.sessions.push(s); save(); cloud.push(s.id); return s;
}

/* Khi mở trên claude.ai: nhật ký đi theo tài khoản, chỉ chủ tài khoản đọc được. Mở từ máy thì phần này nằm im. */
const cloud = {
  col: null, q: new Set(), busy: false,
  async init() {
    if (!self.claude?.use) return;
    try {
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      if (!db || !user) return;
      const col = db.collection('data/users/' + await user.id()), snap = await col.get();
      const have = new Set();
      snap.docs.forEach(d => {
        have.add(d.id); const v = d.data();
        if (d.id === 'cfg') { if (!S.sessions.length || (v.at || 0) > (S.at || 0)) { for (const k of ['talk', 'limit', 'target', 'calib', 'art', 'scripts']) if (v[k] != null) S[k] = JSON.parse(JSON.stringify(v[k])); if (v.scripts) { S.lib = v.lib || 0; seed(); } } }
        else if (v.ts && !S.sessions.some(s => s.id === d.id)) S.sessions.push({ id: d.id, ts: v.ts, ex: v.ex, m: { ...v.m } });
      });
      S.sessions.sort((a, b) => a.ts - b.ts);
      try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
      if (snap.metadata?.fromCache) return;
      this.col = col; S.sessions.forEach(s => have.has(s.id) || this.q.add(s.id)); this.flush();
      if (!rec.busy && ['hom-nay', 'nhat-ky'].includes(route())) go();
    } catch (e) {}
  },
  push(id) { if (id === 'cfg') S.at = Date.now(); if (this.col) { this.q.add(id); this.flush(); } },
  async flush() {
    if (this.busy || !this.col) return; this.busy = true;
    while (this.q.size) {
      const id = this.q.values().next().value; this.q.delete(id);
      const { talk, limit, target, calib, art, scripts, lib, at } = S, s = S.sessions.find(x => x.id === id);
      const doc = id === 'cfg' ? { talk, limit, target, calib, art, scripts, lib, at: at || 0 } : s && { ts: s.ts, ex: s.ex, m: s.m };
      if (doc) try { await this.col.doc(id).set(JSON.parse(JSON.stringify(doc))); } catch (e) { break; }
    }
    this.busy = false;
  }
};

/* Bản ghi âm giữ lại: IndexedDB trên máy này */
const vault = {
  open() { return this.p ||= new Promise((ok, no) => { const r = indexedDB.open('luyen-giong', 1); r.onupgradeneeded = () => r.result.createObjectStore('rec', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); },
  async run(mode, f) { const db = await this.open(); return new Promise((ok, no) => { const t = db.transaction('rec', mode), q = f(t.objectStore('rec')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); },
  put(title, pcm) { return this.run('readwrite', s => s.put({ id: uid(), ts: Date.now(), title, pcm })); },
  all() { return this.run('readonly', s => s.getAll()); },
  del(id) { return this.run('readwrite', s => s.delete(id)); }
};

async function saveFile(name, text) {
  const dl = self.claude?.use ? await claude.use('downloads') : null;
  if (dl) return dl.save({ filename: name, data: text });
  if (self.claude) throw new Error('no');
  if (IOS) { const f = new File([text], name, { type: 'application/json' }); if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }); }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click();
}

/* ================= Micro ================= */
const mic = {
  stream: null, idle: 0,
  async open() {
    clearTimeout(this.idle);
    if (this.stream?.active && await this.run()) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'Unsupported' });
    if (this.stream) this.close();
    sound('play-and-record');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    this.ctx = new (self.AudioContext || self.webkitAudioContext)();
    this.stream.getAudioTracks()[0].onended = () => this.gone();
    this.begin();
    const src = this.ctx.createMediaStreamSource(this.stream), sp = this.ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = e => this.feed(e.inputBuffer.getChannelData(0));
    src.connect(sp); sp.connect(this.ctx.destination); this.node = sp;
    $('#micoff').hidden = false;
    if (!await this.run()) { this.idle = setTimeout(() => this.close(), 120000); throw Object.assign(new Error(), { name: 'Stuck' }); }
  },
  run() { return Promise.race([this.ctx.resume().catch(() => {}), wait(1500)]).then(() => this.ctx?.state === 'running'); },
  gone() { this.lost?.(); this.close(); },   // máy tự ngắt micro: có cuộc gọi, khóa màn hình, rút tai nghe
  begin() { this.rs = new D.Resampler(this.ctx.sampleRate); this.fr = new D.Framer(); this.db = []; this.son = []; this.pcm = []; this.len = 0; },
  feed(f) {
    const x = this.rs.push(f), p = new Int16Array(x.length);
    for (let i = 0; i < x.length; i++) p[i] = clamp(x[i] * 32768, -32768, 32767);
    this.pcm.push(p); this.len += p.length;
    this.fr.push(x, (d, s) => { this.db.push(d); this.son.push(s); this.onframe?.(d); });
    this.onchunk?.();
  },
  end() {
    const pcm = new Int16Array(this.len); let o = 0; for (const p of this.pcm) { pcm.set(p, o); o += p.length; }
    const t = { pcm, db: Float32Array.from(this.db), son: Float32Array.from(this.son) };
    this.onframe = this.onchunk = null; this.begin();
    this.idle = setTimeout(() => this.close(), 120000);   // không tập nữa thì tự tắt micro
    return t;
  },
  close() {
    clearTimeout(this.idle); this.onframe = this.onchunk = null;
    this.node?.disconnect(); this.stream?.getTracks().forEach(t => t.stop()); if (this.ctx && this.ctx.state !== 'closed') this.ctx.close().catch(() => {});
    this.stream = this.node = this.lost = null; $('#micoff').hidden = true;
  }
};
const micError = e => ({
  Stuck: 'Micro đã mở nhưng chưa chạy. Bấm Bắt đầu thêm một lần nữa.',
  NotAllowedError: IOS ? 'iPhone đang chặn micro. Đóng hẳn app, mở lại rồi chọn Cho phép. Nếu không thấy câu hỏi, vào Cài đặt của máy, tìm Safari, mục Micro, chọn Hỏi.' : 'Trình duyệt đang chặn micro. Bấm biểu tượng ổ khóa hoặc micro ở thanh địa chỉ, chọn Cho phép, rồi bấm Bắt đầu lại. Nếu bạn đang mở trong ứng dụng Claude, hãy mở trang này bằng Edge hoặc Chrome.',
  NotFoundError: IOS ? 'Máy không tìm thấy micro. Tháo tai nghe ra rồi thử lại.' : 'Máy chưa có micro. Cắm tai nghe có mic hoặc bật micro trong Cài đặt âm thanh của Windows.',
  NotReadableError: 'Một ứng dụng khác đang giữ micro. Tắt cuộc gọi hoặc phần mềm ghi âm rồi thử lại.',
  Unsupported: 'Trình duyệt này không cho trang web dùng micro. Hãy mở bằng Edge hoặc Chrome bản mới.'
}[e.name] || 'Chưa mở được micro. Tải lại trang rồi thử lại.');

/* Trạng thái giọng theo thời gian thực, tính bằng khung 10 ms */
class Live {
  constructor(noise) { this.noise = noise; this.pk = noise + 32; this.thr = this.pk - 28; this.up = 0; this.sil = 0; this.sp = 0; this.run = 0; this.runs = 0; this.started = false; this.n = 0; }
  push(d) {
    this.n++;
    this.av = this.av == null ? d : this.av + (d - this.av) * 0.12;      // nền thật thấp hơn lúc đếm ngược thì hạ theo
    if (this.n > 20 && this.av < this.noise) this.noise = Math.max(-90, this.av);
    this.pk = d > this.pk ? this.pk * 0.8 + d * 0.2 : Math.max(this.noise + 32, this.pk - 0.002);
    this.thr = Math.max(this.noise + 7, this.pk - 28);
    if (d > this.thr - (this.sil < 5 && this.started ? 2 : 0)) {
      this.up++; this.sp++;
      if (this.up >= 6) { if (!this.started || this.sil >= 25) { this.runs++; this.run = this.up; this.runAt = (this.n - this.up) / 100; this.lastGap = this.started ? this.sil : 0; } this.started = true; this.sil = 0; }
      this.run++;
    } else { this.up = 0; this.sil++; }
  }
  get talking() { return this.started && this.sil < 25; }
}

/* ================= Sân tập ================= */
function stage(el, o = {}) {
  el.innerHTML = `<div class="stage"><div class="wrap"><div class="prompt" aria-live="polite">${o.prompt || ''}</div>
    <canvas class="road" role="img" aria-label="Độ to của giọng theo thời gian"></canvas>
    <div class="deck"><button class="pri go" type="button">${o.go || 'Bắt đầu'}</button><span class="clock">0:00</span>
    <span class="live" hidden><b></b><span class="gauge" title="Tốc độ so với đích: chậm – vừa – nhanh"><i style="left:50%"></i></span></span><span class="deck-x row"></span></div>
    <div class="err" role="alert" hidden></div></div></div>`;
  const st = { el, prompt: $('.prompt', el), cv: $('.road', el), btn: $('.go', el), clock: $('.clock', el), live: $('.live', el), x: $('.deck-x', el), label: o.go || 'Bắt đầu' };
  st.say = t => { const e = $('.err', el); e.hidden = !t; e.textContent = t || ''; };
  st.mode = m => { st.btn.textContent = m === 'rec' ? (o.stop || 'Dừng') : m === 'wait' ? 'Hủy' : m === 'done' ? (o.again || 'Tập lại') : st.label; st.btn.classList.toggle('pri', m !== 'rec' && m !== 'wait'); };
  drawRoad(st.cv, null, null);
  return st;
}

/* Giọng vẽ như trắc dọc: nói thì nổi lên thành đồi, nghỉ thì về mặt đường */
function drawRoad(cv, db, live) {
  const w = cv.clientWidth, h = cv.clientHeight, k = Math.min(2, devicePixelRatio || 1); if (!w) return;
  if (cv.width !== Math.round(w * k)) { cv.width = Math.round(w * k); cv.height = Math.round(h * k); }
  const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
  const base = h - 26, SPAN = Math.max(600, w), px = w / SPAN;
  g.fillStyle = '#ffffff5e'; const off = db ? (db.length * px) % 70 : 0;
  for (let x = -off; x < w; x += 70) g.fillRect(x, h - 10, 38, 3);
  g.fillStyle = '#ffffff40'; g.fillRect(0, base, w, 1);
  if (!db || !live) return;
  const n = db.length, i0 = Math.max(0, n - SPAN), x0 = w - (n - i0) * px, span = live.pk - live.thr;
  g.beginPath(); g.moveTo(x0, base); let s = 0, gap = 0; const gaps = [];
  for (let i = i0; i < n; i++) {
    const on = db[i] > live.thr, v = on ? clamp((db[i] - live.thr) / span, 0, 1.05) : 0;
    s += (v - s) * 0.35; g.lineTo(x0 + (i - i0) * px, base - s * (base - 8));
    if (on) { if (gap >= 25 && i - gap > i0) gaps.push([i - gap, gap]); gap = 0; } else gap++;
  }
  g.lineTo(w, base); g.closePath(); g.fillStyle = '#fff'; g.fill();
  if (live.started && gap >= 25) gaps.push([n - gap, gap]);
  g.font = '600 14px Overpass, "Segoe UI", sans-serif'; g.textAlign = 'center';
  for (const [a, d] of gaps) if (d * px > 30) { g.fillStyle = d >= D.CFG.freeze * 100 ? '#ff6a62' : '#d5d8db'; g.fillText(num(d / 100, 1) + ' s', x0 + (a - i0 + d / 2) * px, base - 8); }
}

/* Một lượt thu: đếm ngược (đồng thời đo nền ồn) → thu → trả về bản ghi */
const rec = { busy: false, kill() {} };
function recorder(st, h) {
  let phase = 'idle', live, noise = -70;
  const max = h.max || 1800;
  async function start() {
    if (phase !== 'idle' || rec.busy) return;
    if (h.before?.() === false) return;
    rec.busy = true; phase = 'wait'; st.say(''); st.mode('wait'); st.el.scrollIntoView({ block: 'start' }); rec.kill = kill; stopAudio(); awake.set(true);
    try { await mic.open(); } catch (e) { reset(); st.say(micError(e)); return; }
    mic.lost = () => { if (phase === 'idle') return; const had = phase === 'rec'; stop(); st.say('Máy vừa ngắt micro, có thể do cuộc gọi hoặc khóa màn hình.' + (had ? ' App chấm phần đã thu được.' : ' Bấm Bắt đầu để thử lại.')); };
    if (phase !== 'wait') return;
    mic.begin(); const old = [...st.prompt.childNodes], hold = document.createElement('div'); hold.className = 'count';
    if (!h.keep) st.prompt.replaceChildren(hold); else st.clock.after(hold), hold.className = 'clock';
    for (const n of [3, 2, 1]) { hold.textContent = h.keep ? 'Chuẩn bị ' + n : n; await wait(750); if (phase !== 'wait') { hold.remove(); if (!h.keep) st.prompt.replaceChildren(...old); return; } }
    hold.remove(); if (!h.keep) st.prompt.replaceChildren(...old);
    const q = mic.db.slice(40); if (q.length > 30) noise = clamp(D.pct(q, 0.3), -90, -22);
    mic.begin(); live = new Live(noise); phase = 'rec'; st.mode('rec'); h.start?.(live);
    mic.onframe = d => live.push(d); let last = 0;
    mic.onchunk = () => {
      const t = mic.db.length / 100; st.clock.textContent = mmss(h.left ? Math.max(0, h.left - t) : t);
      h.tick?.(live, t);
      if (phase === 'rec' && h.gauge && t - last > 0.4) { last = t; pace(); }
      if (phase === 'rec' && t > 3 && !live.started && D.pct(mic.db, 0.95) < -80) st.say('Micro đang mở nhưng không có tiếng. Kiểm tra nút tắt tiếng trên tai nghe' + (IOS ? ', hoặc tháo tai nghe ra rồi thử lại.' : ' hoặc chọn đúng micro trong Windows.'));
      else if (live.started) st.say('');
      if (phase === 'rec' && t >= max) stop();
    };
    const loop = () => { if (phase !== 'rec') return; drawRoad(st.cv, mic.db, live); requestAnimationFrame(loop); }; loop();
  }
  function pace() {
    const m = mic.db.length, a = Math.max(0, m - 700); if (live.sp < 250) return;
    const db = Float32Array.from(mic.db.slice(a)), son = Float32Array.from(mic.son.slice(a)), pk = D.pct(son, 0.95);
    let n = 0; for (const [x, y] of D.runsOf(db, live.thr)) n += D.nucleiOf(son, x, y, pk).length;
    const r = n * S.calib / (db.length / 100) * 60, d = (r / S.target - 1) / 0.4;
    st.live.hidden = false; $('b', st.live).textContent = r > S.target * 1.15 ? 'Nhanh ' : r < S.target * 0.8 ? 'Chậm ' : 'Vừa ';
    $('i', st.live).style.left = clamp(50 + d * 50, 2, 98) + '%';
  }
  function reset() { phase = 'idle'; rec.busy = false; awake.set(false); rec.kill = () => {}; st.live.hidden = true; st.mode('idle'); }
  function stop() {
    if (phase === 'wait') { reset(); return; }
    if (phase !== 'rec') return;
    const take = { ...mic.end(), noise }; reset(); st.mode('done');
    setTimeout(() => h.done(take, live), 30);
  }
  function kill() { if (phase === 'rec') mic.end(); reset(); }
  st.btn.onclick = () => phase === 'idle' ? start() : stop();
  return { start, stop, get on() { return phase === 'rec'; }, get noise() { return noise; } };
}

/* ================= Máy nhắc chữ ================= */
const chunkHtml = c => c.words.map(w => w.em ? `<mark>${esc(w.w)}</mark>` : esc(w.w)).join(' ').replace(/<\/mark> <mark>/g, ' ');
class Prompter {
  constructor(el, chunks, mode, rate, at) {
    this.c = chunks; this.mode = mode; this.i = 0; this.over = false;
    const N = chunks.reduce((s, c) => s + c.syl, 0), P = chunks.reduce((s, c) => s + (c.br === 2 ? 0.8 : 0.35), 0), T = N / rate * 60;
    const speak = Math.max(N / 5.6, T - P), k = clamp((T - speak) / P, 0.3, 1.6);
    this.art = N / speak; let t = 0.4; this.at = chunks.map(c => { const a = t; t += c.syl / this.art; const b = t; t += (c.br === 2 ? 0.8 : 0.35) * k; return [a, b]; }); if (at) this.at = at;   // có giọng mẫu thì chữ chạy đúng nhịp của mẫu
    let h = '<div class="tp" tabindex="0" aria-label="Máy nhắc chữ"><p>', p = 0;
    chunks.forEach((c, i) => { if (c.para !== p) { h += '</p><p>'; p = c.para; } h += `<span data-i="${i}">${chunkHtml(c)}</span><i class="b${c.br}" data-b="${i}">${c.br === 2 ? 'hít' : '/'}</i> `; });
    el.innerHTML = h + '</p></div>'; this.box = $('.tp', el); this.s = $$('span', el); this.b = $$('i', el);
    this.box.onclick = e => { const x = e.target.closest('[data-i]'); if (x) { this.to(+x.dataset.i); this.tap?.(+x.dataset.i); } };
    this.to(0);
  }
  to(i) {
    if (i >= this.c.length) { this.over = true; i = this.c.length - 1; }
    this.i = i; this.sp0 = null; this.s.forEach((e, k) => { e.className = k === i ? 'now' : k < i ? 'past' : ''; });
    const e = this.s[i]; if (e) this.y1 = clamp(e.offsetTop - this.box.offsetTop - this.box.clientHeight * 0.28, 0, this.box.scrollHeight - this.box.clientHeight);
    if (!rec.busy && !this.soft) { this.y = this.y1; this.box.scrollTop = this.y; }
  }
  glide() { this.y = (this.y || 0) + (this.y1 - (this.y || 0)) * 0.2; this.box.scrollTop = this.y; }   // tự cuộn mượt, không phụ thuộc trình duyệt
  tick(live, t) {
    this.glide();
    if (this.over) return;
    if (this.mode === 'pace') {
      let i = this.at.findIndex(a => t < a[1]); if (i < 0) { this.over = true; i = this.c.length - 1; }
      const j = this.at.findIndex(a => t < a[0]) - 1, cur = j >= 0 ? j : i;
      if (cur !== this.i) this.to(cur);
      this.b.forEach((e, k) => e.classList.toggle('on', k === this.i && t > this.at[k][1]));
    } else if (this.mode === 'voice') {
      if (this.sp0 == null) this.sp0 = live.sp;
      const said = (live.sp - this.sp0) / 100, want = this.c[this.i].syl / (S.art || 4.6);
      if (live.sil >= 22 && said >= 0.5 * want) { this.to(this.i + 1); this.sp0 = live.sp; }
      else if (said >= 1.35 * want + 0.3) { this.to(this.i + 1); this.sp0 = live.sp - (said - want) * 100; }
    }
  }
}
/* Thẻ ý: chỉ còn từ khóa, tự nói thành câu */
function cueCards(el, title, items, hide) {
  el.innerHTML = `<div class="big wide">${esc(title)}</div><div class="cards${items.length > 8 ? ' long' : ''}">${items.map((x, i) => `<button type="button" data-k="${i}"><small>${esc(x[0])}</small><span>${hide ? 'Chạm để xem gợi ý' : esc(x[1])}</span></button>`).join('')}</div><div class="raft" hidden></div>`;
  const box = $('.cards', el), bs = $$('button', box), o = { i: 0, marks: [], hints: 0, raft: $('.raft', el) };
  o.to = i => { o.i = clamp(i, 0, items.length - 1); bs.forEach((b, k) => { b.className = k === o.i ? 'now' : k < o.i ? 'past' : ''; }); if (rec.busy) o.marks.push([o.i, mic.db.length / 100]); if (items.length > 8) { box.scrollTop = bs[o.i].offsetTop - 6; if (rec.busy) box.scrollIntoView({ block: 'nearest' }); } else bs[o.i].scrollIntoView({ block: 'nearest' }); };
  bs.forEach((b, k) => b.onclick = () => { if (hide && k === o.i) { o.hints++; const s = $('span', b); s.textContent = items[k][1]; setTimeout(() => { s.textContent = 'Chạm để xem gợi ý'; }, 2500); } else o.to(k); });
  bs.forEach((b, k) => { b.className = k ? '' : 'now'; });
  return o;
}
let onSpace = null;
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.code === 'Space' && onSpace && rec.busy) { e.preventDefault(); onSpace(); }
});

/* ================= Kết quả một lượt ================= */
let audio = null, audioUrl = null;
function stopAudio() { audio?.pause(); gm.stop(); }

/* ================= Giọng mẫu ================= */
const TIENG = self.GIONG || { clip: {} };
const gm = {
  el: new Audio(), n: 0, off: null, url: {}, kho: {},
  has: id => !!TIENG.clip[id],
  k: id => clamp(S.target / TIENG.clip[id].r, 0.7, 1.35),   // mẫu luôn đọc ở tốc độ đích bạn đặt
  dai(id) { const t = TIENG.clip[id].t; return (t[t.length - 1][1] - t[0][0]) / this.k(id); },
  env(id) { const c = TIENG.clip[id], k = this.k(id); return Float32Array.from({ length: Math.ceil(c.d / k * 100) }, (_, i) => (c.e.charCodeAt(Math.min(c.e.length - 1, Math.floor(i * k / 2))) - 48) / 40); },   // 0 là ngưỡng nói, 1 là mức to nhất
  goi(f) { return this.kho[f] ||= self.KHO_GIONG.lay(f).catch(e => { delete this.kho[f]; throw e; }); },
  async src(id) { const c = TIENG.clip[id]; return this.url[id] ||= self.KHO_GIONG ? URL.createObjectURL(new Blob([(await this.goi(c.f)).slice(c.o, c.o + c.n)], { type: 'audio/mpeg' })) : `giong/${id}.mp3`; },
  stop() { this.n++; this.el.pause(); const f = this.off; this.off = null; f?.(); },
  async say(list, o = {}) {   // phát lần lượt: {id, a, b} là đoạn của mẫu, {url, a, b} là đoạn của bạn
    stopAudio(); const my = ++this.n, el = this.el, on = () => my === this.n; this.off = o.off || null;
    this.im ||= URL.createObjectURL(new Blob([D.wav(new Int16Array(1600))], { type: 'audio/wav' })); el.src = this.im; el.playbackRate = 1; el.play().catch(() => {});   // iPhone chỉ cho phát tiếp khi lệnh đầu đi thẳng từ cú chạm
    try {
      for (const x of list) {
        const url = x.url || await this.src(x.id); if (!on()) return;
        await new Promise((ok, no) => { el.onloadedmetadata = ok; el.onerror = () => no(new Error('tep')); el.src = url; el.load(); }); if (!on()) return;
        el.preservesPitch = true; el.playbackRate = x.id ? this.k(x.id) : 1; if (x.a > 0) el.currentTime = x.a;
        await el.play();
        while (on() && !el.ended && !(x.b && el.currentTime >= x.b)) { if (el.paused) return this.stop(); o.tick?.(x, el.currentTime); await wait(25); }
        if (!on()) return; el.pause(); if (x !== list[list.length - 1]) await wait(350); if (!on()) return;
      }
    } catch (e) { if (on()) o.fail?.(self.KHO_GIONG ? 'Chưa tải được giọng mẫu. Kiểm tra mạng rồi bấm lại.' : 'Chưa mở được giọng mẫu. Thư mục “giong” phải nằm cạnh app.'); }
    if (on()) this.stop();
  }
};
hear(gm.el);
function nutMau(label, list, o = {}) {   // bấm để nghe, bấm lần nữa để dừng
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label; let on = false;
  b.onclick = () => {
    if (on) return gm.stop(); if (rec.busy) return;
    const l = list(); stopAudio(); on = true; b.textContent = 'Đang mở…'; b.setAttribute('aria-pressed', 'true'); o.start?.();
    gm.say(l, { tick(x, t) { if (b.textContent !== 'Dừng nghe') b.textContent = 'Dừng nghe'; o.tick?.(x, t); }, fail: m => (o.fail || alertNear.bind(null, b))(m), off() { on = false; b.textContent = label; b.removeAttribute('aria-pressed'); o.off?.(); } });
  };
  return b;
}
function alertNear(b, m) { const p = document.createElement('p'); p.setAttribute('role', 'alert'); p.className = 'loi'; p.textContent = m; b.parentNode.querySelector('.loi')?.remove(); b.after(p); setTimeout(() => p.remove(), 8000); }
/* Vẽ giọng mẫu lên dải đường của sân tập trong lúc nghe */
function theoMau(st) { let e, k, cho; return { start(x) { st.say(''); cho = x.id; e = gm.env(cho); k = gm.k(cho); }, tick(x, t) { if (x.id !== cho) return; st.clock.textContent = mmss(t / k); drawRoad(st.cv, e.subarray(0, Math.round(t / k * 100)), { thr: 0, pk: 1, started: true }); }, off() { st.clock.textContent = '0:00'; drawRoad(st.cv, null, null); } }; }

/* Điểm trên thang 10 so với giọng mẫu: con số lớn, từng phần cộng lại đúng bằng điểm, và chỗ đang mất nhiều điểm nhất */
const PHAN = { nhip: 'Nhịp từng câu', ngat: 'Ngắt đúng chỗ', nghi: 'Nghỉ lấy hơi cuối câu', hoi: 'Giữ hơi cuối cụm', lang: 'Lặng quanh từ khóa', dai: 'Kéo dài từ khóa', to: 'Độ to của từ khóa' };
const khongCham = t => { const p = document.createElement('p'); p.textContent = t; return p; };
const so1 = v => num(v, v % 1 ? 1 : 0);
function bangDiem(z, loi, cu, ghi) {
  const el = document.createElement('section'); el.className = 'diem'; el.setAttribute('aria-label', 'Điểm so với giọng mẫu');
  el.innerHTML = `<div class="to10"><b>${so1(z.d)}</b><span>/10</span><em>so với giọng mẫu</em></div><div><ul>${z.parts.map(p => `<li><span>${PHAN[p.k]}</span><i><u style="width:${p.d / p.max * 100}%"></u></i><b>${so1(p.d)}/${p.max}</b></li>`).join('')}</ul><p>${loi}${cu ? ` Cao nhất trước đây ở bài này: ${so1(cu)}.` : ''}</p>${ghi ? `<p class="mut">${ghi}</p>` : ''}</div>`;
  return el;
}
function loiDiem(z, cau, m, x) {   // nói rõ phần mất nhiều điểm nhất
  const p = [...z.parts].sort((a, b) => (b.max - b.d) - (a.max - a.d))[0], mat = p.max - p.d; if (mat < 0.35) return 'Bạn đọc rất sát mẫu.';
  const so = a => a.length > 4 ? a.slice(0, 4).join(', ') + '…' : a.join(', ');
  if (p.k === 'nhip') { const v = cau.reduce((s, q) => s + q.dm, 0) / cau.reduce((s, q) => s + q.db, 0), l = cau.map((q, i) => [Math.abs(Math.log(q.v)), i + 1, q.v]).sort((a, b) => b[0] - a[0])[0], nh = v => v > 1 ? `nhanh hơn ${num((v - 1) * 100)}%` : `chậm hơn ${num((1 - v) * 100)}%`;
    return `Mất nhiều điểm nhất ở nhịp: ${Math.abs(Math.log(v)) > 0.1 ? `cả bài ${nh(v)} so với mẫu.` : `câu ${l[1]} ${nh(l[2])} so với mẫu.`}`; }
  if (p.k === 'ngat') return `Mất nhiều điểm nhất ở chỗ ngắt: ${[m.missed.length ? `bỏ qua ${m.missed.length} dấu ngắt` : '', m.extra.length ? `ngắt giữa cụm ${m.extra.length} chỗ` : ''].filter(Boolean).join(', ')}.`;
  if (p.k === 'nghi') { const q = cau.map((c, i) => [c, i + 1]).filter(([c]) => c.nb != null), a = q.filter(([c]) => c.nb < 0.6 * c.nm).map(y => y[1]), b = q.filter(([c]) => c.nb > 1.8 * c.nm).map(y => y[1]); return `Mất nhiều điểm nhất ở chỗ nghỉ cuối câu: ${[a.length ? `sau câu ${so(a)} nghỉ quá ngắn` : '', b.length ? `sau câu ${so(b)} nghỉ quá lâu` : ''].filter(Boolean).join(', ')}.`; }
  return `Mất nhiều điểm nhất ở giữ hơi: ${x.fades.length}/${x.fadeBase} cụm hụt hơi ở tiếng cuối.`;
}

/* So từng câu của bạn với giọng mẫu */
const soCau = (id, chunks, x, m) => D.pairSentences(chunks, TIENG.clip[id].t, gm.k(id), D.chunkTimes(chunks, x, m));
function soMau(id, chunks, take, x, cau) {
  const c = TIENG.clip[id], k = gm.k(id);
  cau.forEach(q => { const w = chunks.slice(q.i0, q.i + 1).flatMap(y => y.words).map(y => y.w); q.loi = w.slice(0, 7).join(' ') + (w.length > 7 ? '…' : ''); q.x = q.v > 1.12 ? `Nhanh hơn ${num((q.v - 1) * 100)}%` : q.v < 0.85 ? `Chậm hơn ${num((1 - q.v) * 100)}%` : ''; });
  const xa = cau.filter(q => q.x).sort((p, q) => Math.abs(Math.log(q.v)) - Math.abs(Math.log(p.v)))[0], hut = cau.flatMap((q, i) => q.nb != null && q.nb < 0.25 ? [i + 1] : []);
  const el = document.createElement('section'); el.className = 'so';
  el.innerHTML = `<h2>So với giọng mẫu</h2><p>${xa ? `Lệch nhiều nhất là câu ${cau.indexOf(xa) + 1}: ${xa.x.toLowerCase()} so với mẫu. Nghe lại câu này trước.` : 'Nhịp từng câu của bạn sát với mẫu.'}${hut.length ? ` Bạn nói liền sang câu sau, chưa dừng lấy hơi, ở cuối câu ${hut.join(', ')}.` : ''}</p>
    <div class="doi"><span>Mẫu</span><canvas role="img" aria-label="Độ to của giọng mẫu theo thời gian"></canvas><span>Bạn</span><canvas role="img" aria-label="Độ to của giọng bạn theo thời gian"></canvas></div><div class="row"></div>
    <table class="stack"><thead><tr><th>Câu</th><th class="n">Mẫu</th><th class="n">Bạn</th><th>Nhịp của bạn</th><th>Nghỉ sau câu</th><th></th></tr></thead><tbody>${cau.map((q, i) => `<tr><td data-l="Câu ${i + 1}"><span class="stt">${i + 1}. </span>${esc(q.loi)}</td><td class="n" data-l="Mẫu">${num(q.dm, 1)} giây</td><td class="n" data-l="Bạn">${num(q.db, 1)} giây</td><td data-l="Nhịp của bạn">${q.x ? `<span class="chip fix">${q.x}</span>` : '<span class="chip ok">✓ Sát mẫu</span>'}</td><td data-l="Nghỉ sau câu">${q.nb == null ? '–' : `${q.nb < 0.25 ? 'Không nghỉ' : num(q.nb, 1) + ' giây'}, mẫu ${num(q.nm, 1)}`}</td><td class="nut"></td></tr>`).join('')}</tbody></table>
    <p class="mut">Mẫu được tính ở tốc độ đích ${S.target} âm tiết/phút. App tách câu của bạn theo các chỗ nghỉ nghe được, nên số giây là gần đúng.</p>`;
  const tr = $$('tbody tr', el), doan = i => { const q = cau[i]; return [{ id, a: Math.max(0, q.A - 0.05), b: q.B + 0.12, i }, { url: audioUrl, a: Math.max(0, q.a - 0.12), b: q.b + 0.15, i }]; };
  let cur = -1; const o = { tick(p) { if (p.i !== cur) { cur = p.i; tr.forEach((r, j) => r.classList.toggle('now', j === cur)); } }, off() { cur = -1; tr.forEach(r => r.classList.remove('now')); } };
  tr.forEach((r, i) => r.lastElementChild.append(nutMau('Nghe mẫu rồi nghe bạn', () => doan(i), o)));
  $('.row', el).append(nutMau('Nghe lần lượt từng câu', () => cau.flatMap((_, i) => doan(i)), o));
  const cv = $$('canvas', el), E = gm.env(id), dau = cau[0].a, dai = Math.max(c.d / k - c.t[0][0] / k, cau[cau.length - 1].b - dau) + 0.3;
  const ve = () => cv.forEach((g0, j) => {
    const W = g0.clientWidth, H = 72, r = Math.min(2, devicePixelRatio || 1); if (!W) return; g0.width = W * r; g0.height = H * r; const g = g0.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0);
    const t0 = j ? dau : c.t[0][0] / k, db = j ? take.db : E, lo = j ? x.thr : 0, hi = j ? x.peak : 1, X = t => t / dai * W, b0 = H - 20;
    g.fillStyle = css(j ? '--ink' : '--mut'); g.beginPath(); g.moveTo(0, b0);
    for (let p = 0; p < W; p++) { const a = Math.floor((p / W * dai + t0) * 100), b = Math.max(a + 1, Math.floor(((p + 1) / W * dai + t0) * 100)); let v = -200; for (let q = Math.max(0, a); q < b && q < db.length; q++) v = Math.max(v, db[q]); g.lineTo(p, b0 - clamp((v - lo) / (hi - lo), 0, 1.05) * (b0 - 6)); }
    g.lineTo(W, b0); g.closePath(); g.fill(); g.fillRect(0, b0, W, 1); g.fillStyle = css('--ink'); g.font = '600 13px "Be Vietnam Pro","Segoe UI",sans-serif'; let xa = -99;
    cau.forEach((q, i) => { const p = X((j ? q.a : q.A / k) - t0); if (p - xa > 16) { g.fillText(i + 1, p, H - 5); xa = p; } });
  });
  new ResizeObserver(ve).observe($('.doi', el));
  return el;
}
const figs = a => `<div class="figs">${a.map(([v, u, l, n]) => `<div><b>${v}${u ? ` <small>${u}</small>` : ''}</b><span>${l}</span><em>${n || ''}</em></div>`).join('')}</div>`;

function profile(el, take, res, pins = [], zone) {
  const box = document.createElement('div'); box.className = 'prof'; box.innerHTML = '<canvas></canvas><div class="head" hidden></div>'; el.append(box);
  const cv = $('canvas', box), head = $('.head', box), dur = take.db.length / 100, H = 150, k = Math.min(2, devicePixelRatio || 1); let W = 0;
  const draw = () => {
    const nw = Math.min(12000, Math.max(box.clientWidth, Math.round(dur * 13))); if (!nw || nw === W) return; W = nw;
    cv.width = W * k; cv.height = H * k; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); const base = H - 26, X = t => t / dur * W, ink = css('--ink'), mut = css('--mut'), red = css('--red');
    if (zone) { g.fillStyle = red; g.globalAlpha = 0.2; g.fillRect(X(zone.t0), 0, Math.max(3, X(zone.t1 - zone.t0)), base); g.globalAlpha = 1; }
    g.fillStyle = ink; g.beginPath(); g.moveTo(0, base); const st = Math.max(1, Math.floor(take.db.length / W));
    for (let i = 0; i < take.db.length; i += st) { let m = -200; for (let j = i; j < i + st && j < take.db.length; j++) m = Math.max(m, take.db[j]); g.lineTo(X(i / 100), base - clamp((m - res.thr) / (res.peak - res.thr), 0, 1.1) * (base - 40)); }
    g.lineTo(W, base); g.closePath(); g.fill();
    g.font = '500 13px "Be Vietnam Pro","Segoe UI",sans-serif'; g.textAlign = 'center'; let lastX = -99;
    for (const p of res.pauses || []) { const x = X(p.t + p.d / 2); if (p.d >= 0.4 && x - lastX > 44) { g.fillStyle = p.d >= D.CFG.freeze ? red : mut; g.fillText(num(p.d, 1) + ' s', x, H - 8); lastX = x; } }
    $$('.pin', box).forEach(e => e.remove());
    pins.forEach(p => { const b = document.createElement('button'); b.className = 'pin'; b.type = 'button'; b.textContent = p.k; b.title = p.t; b.style.left = clamp(X(p.at), 16, W - 16) + 'px'; b.onclick = () => seek(p.at); box.append(b); });
  };
  const ro = new ResizeObserver(draw); ro.observe(box);
  const seek = t => { if (audio && el.contains(audio)) { audio.currentTime = Math.max(0, t - 1.2); audio.play().catch(() => {}); } };
  cv.onclick = e => seek(e.offsetX / W * dur + 1.2);
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; box.append(tip);
  cv.onpointermove = e => { const t = e.offsetX / W * dur, d = take.db[Math.floor(t * 100)]; tip.hidden = false; tip.textContent = `${mmss(t)}${d > res.thr ? '' : ' · lặng'} · bấm để nghe từ đây`; tip.style.left = Math.min(innerWidth - 220, e.clientX + 12) + 'px'; tip.style.top = e.clientY - 38 + 'px'; };
  cv.onpointerleave = () => { tip.hidden = true; };
  return { seek, head(t) { head.hidden = false; head.style.left = t / dur * W + 'px'; const x = t / dur * W; if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = x - 60; } };
}
function player(el, take, prof, title) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(new Blob([D.wav(take.pcm)], { type: 'audio/wav' }));
  const r = document.createElement('div'); r.className = 'row'; audio = document.createElement('audio'); audio.controls = true; audio.src = audioUrl;
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Giữ bản ghi này';
  b.onclick = async () => { b.disabled = true; try { await vault.put(title, take.pcm); b.textContent = 'Đã giữ trong Nhật ký'; } catch (e) { b.textContent = 'Máy không cho lưu'; } };
  hear(audio); audio.onplay = () => gm.stop(); audio.ontimeupdate = e => prof.head(e.target.currentTime); r.append(audio, b); el.append(r);
}

/* Nhận xét theo luật, việc nào làm mất mạch nặng nhất thì xếp trước */
function advise(r, x = {}) {
  const a = [], fix = (t, s, at) => a.push({ k: 'fix', t, s, at }), ok = (t, s) => a.push({ k: 'ok', t, s });
  if (r.noisy) fix('Phòng ồn hoặc micro ở xa', 'Giọng chỉ nhỉnh hơn nền ' + num(r.snr) + ' dB. Kết quả lượt này nên coi là tham khảo. Đưa micro lại gần, tắt quạt hoặc máy móc rồi đo lại.');
  if (r.clipped) fix('Tiếng bị vỡ', 'Micro quá gần hoặc âm lượng đầu vào quá cao. Lùi micro ra chừng một gang tay.');
  if (r.freezes.length) fix(`Đứng lại ${r.freezes.length} lần quá 2,5 giây`, 'Khi quên ý: dừng, thở, rồi nói một câu nối như “Tôi xin nhắc lại ý chính vừa rồi”. Tập thêm ở bài Cứu mạch.', r.freezes.map(p => p.t));
  else if (r.span > 20) ok('Không bị đứng giữa chừng', 'Không có khoảng lặng nào quá 2,5 giây.');
  if (r.fadeBase >= 3) {
    if (r.fadePct >= 25) fix(`Hụt hơi ở ${r.fades.length}/${r.fadeBase} cụm`, 'Cuối cụm nhỏ hẳn so với thân cụm, người ngồi xa sẽ mất từ cuối. Hít ở dấu “hít”, chia cụm ngắn hơn và giữ lực đến tiếng cuối.', r.fades.map(p => p.t + p.d - 0.4));
    else ok('Giữ hơi đến cuối cụm', `${r.fadeBase - r.fades.length}/${r.fadeBase} cụm giữ được độ to đến tiếng cuối.`);
  }
  if (r.syl >= 30) {
    const d = r.rate / S.target, slowBy = r.pauseShare > 0.38;
    if (d > 1.12) fix(`Nhanh hơn đích ${num((d - 1) * 100)}%`, r.pauseShare < 0.15 ? 'Bạn gần như không nghỉ. Chưa cần nói chậm lại, hãy nghỉ đủ ở mỗi dấu “hít” trước.' : 'Kéo dài từ khóa và nghỉ trọn ở cuối câu, các từ nối vẫn giữ tốc độ cũ.');
    else if (d < 0.85) fix(`Chậm hơn đích ${num((1 - d) * 100)}%`, slowBy ? 'Tốc độ phát âm ổn, thời gian mất ở các khoảng nghỉ dài. Rút ngắn chỗ nghỉ giữa câu.' : 'Gộp hai cụm ngắn vào một hơi để câu liền mạch hơn.');
    else ok('Tốc độ trong khoảng đích', `${num(r.rate)} âm tiết/phút, đích ${S.target}.`);
  }
  if (x.match) {
    const m = x.match;
    if (m.extra.length >= 2) fix(`Ngắt giữa cụm ${m.extra.length} chỗ`, 'Người nghe thấy ý bị cắt đôi. Nhìn trọn cụm trước khi cất tiếng.' + (m.extra[0] ? ` Chỗ đầu tiên ở gần “${x.chunks[m.extra[0].chunk].words.map(w => w.w).join(' ')}”.` : ''), m.extra.map(e => e.t));
    if (m.longPlanned && m.longHit / m.longPlanned < 0.6) fix(`Bỏ qua ${m.longPlanned - m.longHit}/${m.longPlanned} chỗ lấy hơi`, 'Đây là lý do hay gặp nhất khiến câu sau bị hụt. Dừng hẳn ở dấu “hít”, kể cả khi thấy còn hơi.');
    if (!m.extra.length && m.hit / Math.max(1, m.planned) >= 0.7) ok('Ngắt đúng chỗ', `${m.hit}/${m.planned} dấu ngắt khớp với giọng, không ngắt giữa cụm.`);
  }
  if (r.longest.syl > 26) fix(`Một mạch ${r.longest.syl} âm tiết không nghỉ`, 'Cụm này quá dài cho một hơi. Tìm chỗ có “và”, “nhưng”, “để” để nghỉ.', [r.longest.t]);
  if (r.rushes.length) fix(`Nói dồn ở ${r.rushes.length} cụm`, `Nhanh gấp ${num(Math.max(...r.rushes.map(p => p.x)), 1)} lần nhịp chung của chính bạn. Thường xảy ra ngay sau chỗ vấp.`, r.rushes.map(p => p.t));
  if (r.holds.length) fix(`${r.holds.length} chỗ ngân dài, có thể là “ờ”, “à”`, 'Bấm nghe lại. Nếu đúng là tiếng đệm, lần sau hãy im lặng thay cho nó.', r.holds.map(p => p.t));
  const f = a.filter(y => y.k === 'fix').slice(0, 4), g = a.filter(y => y.k === 'ok').slice(0, f.length ? 2 : 4);
  return [...f, ...g];
}
function showResult(el, take, r, o) {
  el.innerHTML = `<div class="band"><div class="wrap"><h2>${o.title || 'Kết quả lượt này'}</h2>${figs(o.figs)}</div></div>`;
  const w = $('.wrap', el), adv = o.adv || advise(r, o), pins = []; if (o.diem) $('h2', w).after(o.diem);
  adv.forEach(a => { if (a.at) { a.no = []; a.at.slice(0, 6).forEach(t => { pins.push({ k: pins.length + 1, at: t, t: a.t }); a.no.push([pins.length, t]); }); } });
  const p = profile(w, take, r, pins, o.zone); player(w, take, p, o.name);
  const ul = document.createElement('ul'); ul.className = 'adv';
  ul.innerHTML = adv.map(a => `<li><span><span class="chip ${a.k}">${a.k === 'ok' ? '✓ Đạt' : 'Cần sửa'}</span></span><div><h3>${esc(a.t)}</h3><p>${esc(a.s)}</p>${a.no ? `<div class="at">${a.no.map(([n, t]) => `<button type="button" data-t="${t}">Nghe chỗ ${n} (${mmss(t)})</button>`).join('')}</div>` : ''}</div></li>`).join('');
  ul.onclick = e => { const b = e.target.closest('[data-t]'); if (b) p.seek(+b.dataset.t); };
  if (o.so) w.append(o.so); w.append(ul); if (o.foot) w.append(o.foot);
  el.scrollIntoView({ block: 'start' });
}
const failed = r => r.ok ? '' : 'Chưa nghe rõ giọng bạn trong lượt này. Nói to hơn hoặc đưa micro lại gần rồi tập lại.';
const core = r => ({ rate: +r.rate.toFixed(1), art: +r.art.toFixed(2), rest: +(r.pauseShare * 100).toFixed(1), fpm: +(r.freezes.length / r.span * 60).toFixed(2), fade: r.fadePct == null ? null : +r.fadePct.toFixed(1), long: r.longest.syl, holds: r.holds.length, dur: +r.span.toFixed(1), from: r.sylFrom });
const figRate = r => [num(r.rate), 'âm tiết/phút', r.sylFrom === 'text' ? 'Tốc độ nói' : 'Tốc độ nói (ước lượng)', 'Đích của bạn: ' + S.target];
const figRest = r => [num(r.pauseShare * 100), '%', 'Thời gian dành để nghỉ', `${r.pauses.length} chỗ ngắt từ 0,25 giây`];
const figLong = r => [num(r.longest.syl), 'âm tiết', 'Cụm dài nhất trong một hơi', num(r.longest.d, 1) + ' giây'];
const figFade = r => [r.fadePct == null ? '–' : num(r.fadePct), r.fadePct == null ? '' : '%', 'Số cụm bị hụt hơi', r.fadeBase ? `${r.fades.length} trên ${r.fadeBase} cụm đủ dài` : 'Chưa đủ cụm dài để đo'];

/* ================= Danh mục bài, kỹ năng, lộ trình ================= */
const EX = {
  'dau-vao': { n: 'Đo đầu vào', min: 4, w: 'Biết mình đang ở đâu' },
  'hoi-tho': { n: 'Thở theo nhịp', min: 2, sk: 'hoi', w: 'Hạ nhịp, mở hơi bụng' },
  'hoi-dai': { n: 'Giữ hơi dài', min: 3, sk: 'hoi', w: 'Nhả hơi đều tay' },
  'hoi-thang': { n: 'Một hơi, một ý', min: 3, sk: 'hoi', w: 'Trọn cụm không đứt' },
  'nhip': { n: 'Đọc theo dấu ngắt', min: 4, sk: 'nhip', w: 'Ngắt đúng chỗ, đúng tốc độ' },
  'nhan': { n: 'Đọc đều, đọc nhấn', min: 4, sk: 'nhan', w: 'Từ khóa phải nổi lên' },
  'mach-khung': { n: 'Nói theo bốn ý', min: 4, sk: 'mach', w: 'Nói từ khung, không đọc' },
  'mach-cuu': { n: 'Cứu mạch', min: 4, sk: 'mach', w: 'Quên ý mà vẫn chủ động' },
  'dien-tap': { n: 'Diễn tập bài của bạn', min: 5, w: 'Nói trọn bài, bớt dần chữ' }
};
const NAV = [['hom-nay', 'Hôm nay'], ['hoi-tho', 'Hơi', 'hoi'], ['nhip', 'Nhịp', 'nhip'], ['nhan', 'Nhấn'], ['mach-khung', 'Mạch ý', 'mach'], ['dien-tap', 'Diễn tập'], ['nhat-ky', 'Nhật ký']];
const by = (...ex) => S.sessions.filter(s => ex.includes(s.ex));
const last = (a, n) => a.slice(-n);
const SK = {
  hoi: { n: 'Hơi', to: 'hoi-thang', goal: 'Đọc trọn 20 âm tiết trong một hơi', now() { const a = last(by('hoi-thang'), 3); if (a.length) { const v = Math.max(...a.map(s => s.m.rung)); return [v ? v + ' âm tiết một hơi' : 'Chưa qua bậc 8 âm tiết', v >= 20]; } const b = last(by('dau-vao'), 1)[0]; return b ? [num(b.m.fade) + '% cụm hụt hơi lúc đo đầu vào', b.m.fade != null && b.m.fade < 25 ? null : false] : null; } },
  nhip: { n: 'Nhịp', to: 'nhip', goal: () => `Quanh ${S.target} âm tiết/phút, lệch dưới 12%`, now() { const a = last(by('nhip', 'dien-tap', 'dau-vao'), 3).filter(s => s.m.rate); if (!a.length) return null; const v = D.mean(a.map(s => s.m.rate)); return [num(v) + ' âm tiết/phút', Math.abs(v / S.target - 1) <= 0.12]; } },
  nhan: { n: 'Nhấn', to: 'nhan', goal: 'Ít nhất 7 trên 10 câu nghe rõ từ khóa', now() { const a = last(by('nhan'), 10); if (!a.length) return null; const k = a.filter(s => s.m.pass).length; return [`${k}/${a.length} câu nghe rõ từ khóa`, a.length >= 5 && k / a.length >= 0.7]; } },
  mach: { n: 'Mạch ý', to: 'mach-cuu', goal: 'Mất ý thì nối lại trong 4 giây', now() { const a = last(by('mach-cuu').filter(s => s.m.rec), 1)[0]; if (a) return [`Nối lại sau ${num(a.m.rec, 1)} giây`, a.m.rec <= 4 && !a.m.miss]; const b = last(by('mach-khung', 'dau-vao'), 1)[0]; return b ? [num(b.m.fpm, 1) + ' lần đứng mỗi phút', b.m.fpm === 0 ? null : false] : null; } }
};
const daysLeft = () => { if (!S.talk) return null; const [y, m, d] = S.talk.split('-').map(Number), n = new Date(); return Math.round((new Date(y, m - 1, d) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); };
function weakest() {
  const bad = Object.keys(SK).filter(k => { const v = SK[k].now(); return !v || v[1] === false; });
  const lastOf = k => Math.max(0, ...S.sessions.filter(s => EX[s.ex]?.sk === k).map(s => s.ts));
  return (bad.length ? bad : Object.keys(SK)).sort((a, b) => lastOf(a) - lastOf(b))[0];
}
function plan() {
  const k = dayKey(), n = daysLeft(), sig = `${n != null && n >= 0 && n <= 3 ? n : 'x'}${by('dau-vao').length ? 1 : 0}`;
  if (S.plans[k]?.sig === sig) return S.plans[k].ex;
  let ex; const w = weakest(), odd = new Date().getDate() % 2;
  if (n === 0) ex = ['hoi-tho', 'hoi-dai', 'dien-tap'];
  else if (!by('dau-vao').length || S.sessions.every(s => s.ex !== 'dau-vao' || dayKey(new Date(s.ts)) === k)) ex = ['dau-vao', 'hoi-tho', 'hoi-thang', 'nhip'];
  else if (n != null && n > 0 && n <= 3) ex = ['hoi-tho', 'hoi-thang', 'mach-cuu', 'dien-tap'];
  else { ex = ['hoi-tho', w === 'hoi' || odd ? 'hoi-thang' : 'hoi-dai', w === 'nhan' ? 'nhan' : w === 'nhip' ? 'nhip' : odd ? 'nhan' : 'nhip', w === 'mach' || !odd ? 'mach-cuu' : 'mach-khung', 'dien-tap']; }
  S.plans = { [k]: { sig, ex } }; save(); return ex;
}
const doneToday = ex => S.sessions.some(s => s.ex === ex && dayKey(new Date(s.ts)) === dayKey());
function streak() { const d = new Set(S.sessions.map(s => dayKey(new Date(s.ts)))); let n = 0; const t = new Date(); if (!d.has(dayKey(t))) t.setDate(t.getDate() - 1); while (d.has(dayKey(t))) { n++; t.setDate(t.getDate() - 1); } return n; }

/* ================= Các trang ================= */
const V = {};
const page = (main, title, lead, extra = '') => { main.innerHTML = `<div class="band" style="padding-bottom:20px"><div class="wrap" style="gap:10px">${extra}<h1>${title}</h1><p>${lead}</p></div></div><div id="opt"></div><div id="st"></div><div id="out"></div><div id="how"></div>`; return ['#opt', '#st', '#out', '#how'].map(s => $(s, main)); };
const subs = (list, cur) => `<div class="subs">${list.map(([h, n]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</div>`;
const HOI = [['hoi-tho', 'Thở theo nhịp'], ['hoi-dai', 'Giữ hơi dài'], ['hoi-thang', 'Một hơi, một ý']], MACH = [['mach-khung', 'Nói theo bốn ý'], ['mach-cuu', 'Cứu mạch']], NHIP = [['nhip', 'Đọc theo dấu ngắt'], ['nhip-thu-vien', 'Thư viện bài đọc']];
const how = (el, t, li, why) => { el.innerHTML = `<div class="band tint"><div class="wrap two"><div><h2>${t}</h2><ol style="margin-top:12px">${li.map(x => `<li>${x}</li>`).join('')}</ol></div><div><h2>Vì sao tập bài này</h2><p style="margin-top:12px">${why}</p></div></div></div>`; };
const band = (el, html) => { el.innerHTML = `<div class="band" style="padding-block:4px 20px"><div class="wrap">${html}</div></div>`; };
const nextBtn = ex => { const p = plan(), i = p.indexOf(ex), nx = p.slice(i + 1).find(x => !doneToday(x)) || p.find(x => !doneToday(x)); const d = document.createElement('div'); d.className = 'row'; d.innerHTML = nx && nx !== ex ? `<a href="#${nx}"><button type="button" class="pri" tabindex="-1">Bài tiếp: ${EX[nx].n}</button></a>` : '<a href="#hom-nay">Về trang hôm nay</a>'; return d; };

V['hom-nay'] = main => {
  const p = plan(), n = daysLeft(), nx = p.find(x => !doneToday(x)), left = p.filter(x => !doneToday(x)).reduce((s, x) => s + EX[x].min, 0), sk = streak(), base = by('dau-vao').length;
  const when = n == null ? 'Chọn ngày thuyết trình để app xếp lịch lùi từ hôm đó.' : n > 0 ? `Còn ${n} ngày đến buổi thuyết trình.` : n === 0 ? 'Hôm nay bạn lên nói. Chỉ khởi động nhẹ, không tập nặng.' : 'Buổi thuyết trình đã qua. Đặt ngày cho buổi tiếp theo.';
  main.innerHTML = `<div class="band" style="padding-bottom:0"><div class="wrap"><div class="two" style="align-items:end"><div style="display:grid;gap:10px">
    <h1>${!nx ? 'Xong buổi tập hôm nay' : base ? `Hôm nay tập ${left}\u00a0phút` : 'Bắt đầu bằng 4\u00a0phút đo giọng'}</h1><p>${when}${sk > 1 ? ` Bạn đã tập ${sk} ngày liền.` : ''}</p></div>
    <div class="row end"><label>Ngày thuyết trình<input type="date" id="talk" value="${esc(S.talk)}"></label></div></div></div></div>
    <div class="trip"><div class="posts">${p.map((x, i) => `<button type="button" class="post${x === nx ? ' next' : ''}" data-go="${x}"><b>${doneToday(x) ? '✓' : 'Km ' + (i + 1)}</b><span>${EX[x].n}</span><small>${EX[x].w}</small><em>${doneToday(x) ? 'Đã tập' : x === nx ? 'Bắt đầu, ' + EX[x].min + ' phút' : EX[x].min + ' phút'}</em></button>`).join('')}</div><div class="lane"></div></div>
    <div class="band"><div class="wrap"><h2>Bốn kỹ năng của người nói trước đám đông</h2><div class="skills">${Object.values(SK).map(s => { const v = s.now(), g = typeof s.goal === 'function' ? s.goal() : s.goal; return `<a href="#${s.to}"><h3>${s.n}</h3><span>${v ? v[0] : 'Chưa đo'}</span><span class="mut">${g}</span>${!v ? '<span class="chip">Chưa đo</span>' : v[1] === false ? '<span class="chip fix">Cần tập</span>' : v[1] ? '<span class="chip ok">✓ Đạt</span>' : '<span class="chip">Ổn, tập tiếp</span>'}</a>`; }).join('')}</div>
    <div class="row"><a href="#dau-vao">${base ? 'Đo lại để so với lần đầu' : 'Đo đầu vào'}</a><a href="#dien-tap">Soạn bài nói của tôi</a></div></div></div>`;
  $('#talk').onchange = e => { S.talk = e.target.value; S.plans = {}; save(); go(); };
  const tr = $('.trip', main), np = $('.post.next', main); if (np) tr.scrollLeft = np.offsetLeft - (tr.clientWidth - np.offsetWidth) / 2;
  $$('[data-go]', main).forEach(b => b.onclick = () => { location.hash = b.dataset.go; });
};

/* ---------- Thở theo nhịp ---------- */
V['hoi-tho'] = main => {
  const [opt, sEl, , hw] = page(main, 'Thở theo nhịp', 'Đi theo chấm đỏ: lên dốc thì hít, xuống dốc thì thở ra. Bài này không cần micro.', subs(HOI, 'hoi-tho'));
  let b = C.BREATHS[S.pick.tho || 0], min = 2, on = false, t0 = 0, raf = 0, ac = null, snd = false, ph = '';
  const ui = () => { band(opt, `<div class="row"><div class="seg">${C.BREATHS.map((x, i) => `<button type="button" data-b="${i}" aria-pressed="${x === b}">${x.name}</button>`).join('')}</div><div class="seg">${[1, 2, 3].map(m => `<button type="button" data-m="${m}" aria-pressed="${m === min}">${m} phút</button>`).join('')}</div><button type="button" id="snd" aria-pressed="${snd}">${snd ? 'Tắt tiếng dẫn' : 'Bật tiếng dẫn'}</button><span class="mut">${b.why}</span></div>`);
    $$('[data-b]', opt).forEach(x => x.onclick = () => { S.pick.tho = +x.dataset.b; b = C.BREATHS[S.pick.tho]; save(); stop(); ui(); draw(0); }); $$('[data-m]', opt).forEach(x => x.onclick = () => { min = +x.dataset.m; stop(); ui(); }); $('#snd').onclick = () => { snd = !snd; if (snd) { sound('playback'); ac ||= new AudioContext(); ac.resume(); } ui(); }; };
  sEl.innerHTML = '<div class="stage"><div class="wrap"><div class="row" style="justify-content:space-between"><div class="count" id="bw" style="font-size:clamp(34px,6vw,64px)">Sẵn sàng</div><div class="clock" id="bc"></div></div><canvas class="road" style="height:clamp(170px,32vh,290px)"></canvas><div class="deck"><button type="button" class="pri" id="bg">Bắt đầu</button><span class="cue">Một tay đặt lên bụng. Hít bằng mũi cho bụng phồng, vai không nhô. Thấy chóng mặt thì dừng, thở bình thường.</span></div></div></div>';
  const cv = $('canvas', sEl);
  const lung = t => { const c = b.inn + b.out, x = ((t % c) + c) % c, e = u => 0.5 - 0.5 * Math.cos(Math.PI * u); return x < b.inn ? e(x / b.inn) : 1 - e((x - b.inn) / b.out); };
  const draw = t => {
    const w = cv.clientWidth, h = cv.clientHeight, k = Math.min(2, devicePixelRatio || 1); if (!w) return; cv.width = w * k; cv.height = h * k;
    const g = cv.getContext('2d'); g.scale(k, k); const base = h - 24, X0 = w * 0.3, px = w / 22, Y = v => base - 14 - v * (base - 50);
    g.beginPath(); g.moveTo(0, base); for (let x = 0; x <= w; x += 3) g.lineTo(x, Y(lung(t + (x - X0) / px))); g.lineTo(w, base); g.closePath(); g.fillStyle = '#ffffff24'; g.fill();
    g.beginPath(); for (let x = 0; x <= w; x += 3) { const y = Y(lung(t + (x - X0) / px)); x ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
    g.beginPath(); g.arc(X0, Y(lung(t)) - 13, 13, 0, 7); g.fillStyle = '#ff6a62'; g.fill();
    g.fillStyle = '#ffffff5e'; for (let x = -(t * px) % 70; x < w; x += 70) g.fillRect(x, h - 10, 38, 3);
  };
  const tone = up => { if (!snd || !ac) return; const o = ac.createOscillator(), v = ac.createGain(), n = ac.currentTime; o.frequency.setValueAtTime(up ? 330 : 440, n); o.frequency.linearRampToValueAtTime(up ? 440 : 294, n + 0.5); v.gain.setValueAtTime(0, n); v.gain.linearRampToValueAtTime(0.08, n + 0.05); v.gain.linearRampToValueAtTime(0, n + 0.55); o.connect(v).connect(ac.destination); o.start(); o.stop(n + 0.6); };
  const loop = () => { const t = (performance.now() - t0) / 1000, c = b.inn + b.out, x = t % c, inn = x < b.inn, q = inn ? 'Hít vào' : 'Thở ra'; if (q !== ph) { ph = q; tone(inn); } $('#bw').textContent = `${q} ${Math.ceil(inn ? b.inn - x : c - x)}`; $('#bc').textContent = mmss(Math.max(0, min * 60 - t)); draw(t); if (t >= min * 60 && x < 0.3) return stop(true); if (on) raf = requestAnimationFrame(loop); };
  const stop = fin => { const t = (performance.now() - t0) / 1000; if (on && (fin || t >= 55)) { log('hoi-tho', { dur: Math.round(t) }); } if (on) { $('#bw').textContent = fin || t >= 55 ? 'Xong, bạn đã tập ' + mmss(t) : 'Sẵn sàng'; $('#bg').textContent = 'Tập lại'; if (fin || t >= 55) $('.deck', sEl).append(nextBtn('hoi-tho')); } on = false; awake.set(false); cancelAnimationFrame(raf); };
  $('#bg').onclick = () => { if (on) return stop(); awake.set(true); $('.deck > .row', sEl)?.remove(); on = true; ph = ''; t0 = performance.now(); $('#bg').textContent = 'Dừng'; loop(); };
  ui(); draw(0); const ro = new ResizeObserver(() => on || draw(0)); ro.observe(cv);
  how(hw, 'Cách tập', ['Ngồi hoặc đứng thẳng, thả lỏng vai và hàm.', 'Hít bằng mũi, bụng phồng ra trước, ngực gần như đứng yên.', 'Thở ra bằng miệng thật nhẹ, bụng xẹp từ từ, đừng xả hết hơi trong giây đầu.', 'Giữ đúng nhịp chấm đỏ. Nếu hụt, bỏ một nhịp rồi vào lại.'], 'Hồi hộp làm hơi thở lên cao ở ngực, nên câu nói mau hết hơi. Một vài nghiên cứu nhỏ trên sinh viên ghi nhận thở bụng giúp bớt lo khi nói trước đám đông. Khi đang nói thì rất khó nhớ để làm, nên hãy tập trước cho thành quen.');
  return () => { on = false; awake.set(false); cancelAnimationFrame(raf); ro.disconnect(); ac?.close(); };
};

/* ---------- Giữ hơi dài ---------- */
V['hoi-dai'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Giữ hơi dài', 'Một hơi hít vào, một âm nhả ra thật đều. App tự dừng khi bạn hết hơi.', subs(HOI, 'hoi-dai'));
  let kind = S.pick.dai || 's', tries = [];
  const ui = () => { band(opt, `<div class="row"><div class="seg"><button type="button" data-k="s" aria-pressed="${kind === 's'}">Xì “s…”</button><button type="button" data-k="a" aria-pressed="${kind === 'a'}">Ngân “a…”</button></div><span class="mut">${kind === 's' ? 'Tập riêng phần hơi, không dùng giọng.' : 'Tập hơi cùng giọng. Giữ độ to như khi nói chuyện, đừng hét.'}</span></div>`); $$('[data-k]', opt).forEach(b => b.onclick = () => { if (rec.busy) return; kind = b.dataset.k; S.pick.dai = kind; save(); tries = []; out.innerHTML = ''; ui(); st.prompt.innerHTML = pr(); }); };
  const pr = () => `<div class="big">${kind === 's' ? 'Hít đầy bụng, rồi xì “s…” nhỏ và đều.' : 'Hít đầy bụng, rồi ngân “a…” vừa phải, thật phẳng.'}</div><div class="cue">Trắc dọc bên dưới càng phẳng càng tốt. Tập ba lượt, nghỉ vài nhịp thở giữa các lượt.</div>`;
  const st = stage(sEl, { prompt: '', go: 'Bắt đầu', again: 'Lượt nữa' }); ui(); st.prompt.innerHTML = pr();
  const r = recorder(st, { max: 90, tick(l) { if (l.started && l.sil >= 60 && l.sp > 80) r.stop(); else if (l.started) st.clock.textContent = num(l.sp / 100, 1) + ' s'; },
    done(take) {
      const m = D.sustain(take.db, take.noise); if (!m || m.d < 1) { st.say('Chưa bắt được hơi. Lại gần micro hơn rồi thử lại.'); return; }
      tries.push(m); st.clock.textContent = num(m.d, 1) + ' s';
      const old = Math.max(0, ...by('hoi-dai').filter(s => s.m.kind === kind).map(s => s.m.best)), best = Math.max(...tries.map(t => t.d)); log('hoi-dai', { kind, best: +m.d.toFixed(1), wob: +m.wobble.toFixed(2) });
      out.innerHTML = `<div class="band"><div class="wrap"><h2>${m.d > old && old ? `Dài hơn kỷ lục cũ ${num(m.d - old, 1)} giây` : `Giữ được ${num(m.d, 1)} giây`}</h2><div class="bars">${tries.map((t, i) => `<div class="${t.d === best ? 'best' : ''}"><span>Lượt ${i + 1}</span><i style="width:${t.d / Math.max(best, old) * 100}%"></i><span>${num(t.d, 1)} giây</span></div>`).join('')}${old ? `<div><span>Kỷ lục cũ</span><i style="width:${old / Math.max(best, old) * 100}%;opacity:.35"></i><span>${num(old, 1)} giây</span></div>` : ''}</div>
        <p>${m.wobble < 1.5 ? 'Hơi ra đều: độ to chỉ dao động ' : 'Hơi còn gợn: độ to dao động '}${num(m.wobble, 1)} dB. ${m.wobble < 1.5 ? 'Lượt sau cố dài thêm một chút.' : 'Lượt sau nhả nhỏ hơn ngay từ đầu, bụng xẹp chậm lại.'}</p></div></div>`;
      if (tries.length >= 3) $('.wrap', out).append(nextBtn('hoi-dai'));
    } });
  how(hw, 'Cách tập', ['Đứng thẳng, hít vào trong khoảng hai giây cho bụng phồng.', 'Bắt đầu nhỏ hơn mức bạn nghĩ là cần. Mở đầu to thì hết hơi sớm.', 'Giữ đều đến khi còn một chút hơi thì dừng, không vắt kiệt.', 'So với chính mình của hôm trước, không cần so với ai.'], 'Câu bị đứt giữa chừng nhiều khi do hơi ra ào lúc đầu, đến cuối câu không còn gì. Tập nhả đều giúp tiếng cuối câu vẫn rõ.');
};

/* ---------- Một hơi, một ý ---------- */
V['hoi-thang'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Một hơi, một ý', 'Mỗi bậc là một câu dài hơn. Hít nhanh, nói trọn câu không nghỉ, tiếng cuối vẫn rõ thì lên bậc.', subs(HOI, 'hoi-thang'));
  const st = stage(sEl, { prompt: '<div class="big">Câu đầu dài 8 âm tiết. Bậc cao nhất là 28.</div><div class="cue">Khi thấy chữ “Hít”, hít nhanh bằng mũi và miệng. Câu hiện ra thì đọc ngay, nói xong cứ im lặng, app tự chuyển.</div>', go: 'Lên thang' });
  const cauSo = (lv, k = 0) => (k + new Date().getDate()) % C.LADDER[lv].lines.length;
  if (gm.has('thang-0-0')) {
    band(opt, '<div class="row" id="ng"><span>Nghe mẫu câu dài:</span></div>'); const ve = theoMau(st); let old;
    C.LADDER.forEach((L, i) => { const id = `thang-${i}-${cauSo(i)}`; $('#ng').append(nutMau(L.syl + ' âm tiết', () => [{ id }], { start() { old = st.prompt.innerHTML; st.prompt.innerHTML = `<div class="big">${esc(L.lines[cauSo(i)])}</div><div class="cue">Giọng mẫu đọc trọn câu trong một hơi.</div>`; ve.start({ id }); }, tick: ve.tick, off() { ve.off(); if (!rec.busy) st.prompt.innerHTML = old; }, fail: st.say })); });
  }
  let lv, miss, a0, ph, txt, hist, lastTake;
  const ask = () => { ph = 'in'; const L = C.LADDER[lv]; so = cauSo(lv, hist.filter(h => h.lv === lv).length); txt = L.lines[so]; st.prompt.innerHTML = '<div class="count" style="font-size:clamp(48px,8vw,90px)">Hít</div>'; a0 = mic.db.length; };
  const judge = l => {
    const L = C.LADDER[lv], b = mic.db.length, take = { db: Float32Array.from(mic.db.slice(a0, b)), son: Float32Array.from(mic.son.slice(a0, b)), noise: r.noise }, x = D.analyze(take, { calib: S.calib });
    if (!x.ok) return ask();
    const brk = x.pauses.filter(p => p.d >= 0.3).length, tail = x.runs[x.runs.length - 1].drop || 0, few = x.sylEst < L.syl * 0.55;
    const why = few ? 'Có vẻ bạn chưa đọc hết câu.' : brk ? `Bị ngắt ${brk} lần giữa câu.` : tail >= D.CFG.fade ? 'Hụt hơi ở mấy tiếng cuối.' : '';
    const idm = `thang-${lv}-${so}`; hist.push({ lv, so, syl: L.syl, ok: !why, why, t: x.span, d: gm.has(idm) ? D.scoreBreath(brk, x.span, gm.dai(idm), tail).d : null }); if (few) hist.pop();
    ph = 'say'; sayAt = b; st.prompt.innerHTML = `<div class="big">${why ? esc(why) : 'Trọn hơi.'}</div><div class="cue">${why ? (miss || few ? '' : 'Thử lại bậc này với câu khác.') : lv < C.LADDER.length - 1 ? `Lên bậc ${C.LADDER[lv + 1].syl} âm tiết.` : 'Hết thang!'}</div>`;
    if (why && !few) { if (++miss >= 2) end = true; } else if (!why) { lv++; miss = 0; if (lv >= C.LADDER.length) end = true; }
  };
  let sayAt = 0, end = false, so = 0;
  const r = recorder(st, { max: 240, start() { lv = clamp((S.pick.bac || 0) - 1, 0, 3); miss = 0; hist = []; end = false; ask(); },
    tick(l) {
      const n = mic.db.length;
      if (ph === 'in' && n - a0 > 130) { ph = 'say?'; a0 = n; l.started = false; l.sil = 0; st.prompt.innerHTML = `<div class="big">${esc(txt)}</div><div class="cue">${C.LADDER[lv].syl} âm tiết, một hơi.</div>`; }
      else if (ph === 'say?') { if (l.started && l.sil >= 80) judge(l); else if (!l.started && n - a0 > 900) { r.stop(); } }
      else if (ph === 'say' && n - sayAt > 170) end ? r.stop() : ask();
    },
    done(take) {
      if (!hist.length) { st.prompt.innerHTML = '<div class="big">Chưa nghe rõ giọng bạn.</div><div class="cue">Lại gần micro rồi lên thang lại.</div>'; return; }
      const top = Math.max(0, ...hist.filter(h => h.ok).map(h => h.syl)), old = Math.max(0, ...by('hoi-thang').map(s => s.m.rung)); S.pick.bac = Math.max(0, C.LADDER.findIndex(L => L.syl === top)); const cd = hist.filter(h => h.d != null), tb = cd.length ? Math.round(cd.reduce((s, h) => s + h.d, 0) / cd.length * 10) / 10 : null; log('hoi-thang', { rung: top, ...(tb != null ? { d: tb } : {}) });
      st.prompt.innerHTML = `<div class="big">${top ? `Bạn nói trọn ${top} âm tiết trong một hơi.` : 'Chưa qua bậc đầu, thử lại nhé.'}</div><div class="cue">${top > old && old ? `Cao hơn lần trước ${top - old} âm tiết.` : top >= 20 ? 'Đủ hơi cho hầu hết câu nói trên bục.' : 'Khi soạn bài, đừng để cụm nào dài hơn số này.'}</div>`;
      out.innerHTML = `<div class="band"><div class="wrap"><h2>Từng bậc</h2>${tb != null ? `<section class="diem"><div class="to10"><b>${so1(tb)}</b><span>/10</span><em>so với giọng mẫu</em></div><div><p>Trung bình ${cd.length} câu vừa đọc. Mỗi câu: trọn một hơi 5 điểm, sát thời gian của mẫu 3 điểm, tiếng cuối còn rõ 2 điểm.</p></div></section>` : ''}<table class="stack"><thead><tr><th>Độ dài câu</th><th>Kết quả</th><th>Điểm</th><th>Thời gian đọc</th><th>Giọng mẫu</th></tr></thead><tbody>${hist.map(h => `<tr><td data-l="Độ dài câu">${h.syl} âm tiết</td><td data-l="Kết quả">${h.ok ? '✓ Trọn hơi' : esc(h.why)}</td><td data-l="Điểm">${h.d == null ? '–' : so1(h.d) + '/10'}</td><td data-l="Thời gian đọc">${num(h.t, 1)} giây${gm.has(`thang-${h.lv}-${h.so}`) ? `, mẫu ${num(gm.dai(`thang-${h.lv}-${h.so}`), 1)}` : ''}</td><td data-l="Giọng mẫu" class="nut" data-m="thang-${h.lv}-${h.so}"></td></tr>`).join('')}</tbody></table></div></div>`;
      $$('[data-m]', out).forEach(e => { if (gm.has(e.dataset.m)) e.append(nutMau('Nghe mẫu', () => [{ id: e.dataset.m }])); });
      $('.wrap', out).append(nextBtn('hoi-thang'));
    } });
  how(hw, 'Cách tập', ['Nhìn trọn câu một thoáng rồi mới cất tiếng.', 'Đọc bằng giọng nói bình thường, không chạy nhanh cho kịp hơi.', 'Dồn chút lực vào ba tiếng cuối.', 'Rớt hai lần ở một bậc thì dừng. Hôm sau app bắt đầu lại gần bậc đó.'], 'Người nghe hiểu theo từng cụm. Khi một ý nằm gọn trong một hơi, bạn không phải hớp hơi giữa cụm và ý không bị cắt đôi.');
};

/* ---------- Đọc theo dấu ngắt ---------- */
const readable = () => [...C.LIB.flatMap(g => g.items.map(p => ({ id: p.id, g: g.name, n: p.name, src: p.text, note: p.src }))), ...S.scripts.filter(s => s.id !== 'mau' && !C.SETS.some(x => x.id === s.id)).map(s => ({ id: 's-' + s.id, g: 'Bài của tôi', n: s.title, src: s.src }))];
const grouped = (list, cur) => [...new Set(list.map(x => x.g))].map(g => `<optgroup label="${esc(g)}">${list.filter(x => x.g === g).map(x => `<option value="${esc(x.id)}"${x === cur ? ' selected' : ''}>${esc(x.n)}</option>`).join('')}</optgroup>`).join('');
const MODES = [['pace', 'Chạy theo nhịp đích'], ['voice', 'Chạy theo giọng tôi'], ['hand', 'Tự bấm']];
function readRun(st, chunks, mode, o) {
  let tp; const N = chunks.reduce((s, c) => s + c.syl, 0); const show = () => { tp = new Prompter(st.prompt, chunks, mode(), S.target, o.at?.()); tp.tap = o.tap; }; show();
  const r = recorder(st, { keep: true, gauge: true, max: o.max || 1800, before() { show(); },
    start() { onSpace = () => tp.to(tp.i + 1); },
    tick(l, t) { tp.tick(l, t); o.tick?.(t); if ((tp.over || tp.i === chunks.length - 1) && l.started && l.sil >= 170 && l.sp > N / 6.5 * 100 * 0.7) r.stop(); },
    done(take, live) {
      let x = D.analyze(take, { syl: N, calib: S.calib }); if (!x.ok) { st.say(failed(x)); return; }
      const got = x.nuclei * S.calib / N, full = got > 0.68 && got < 1.5; if (!full) x = D.analyze(take, { calib: S.calib });
      o.done(take, x, full ? D.matchPauses(chunks, x) : null, full);
    } });
  return { r, show, get tp() { return tp; } };
}
V['nhip'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Đọc theo dấu ngắt', 'Dấu “/” là ngắt nhẹ, “hít” là dừng hẳn để lấy hơi. Từ gạch chân là từ cần nhấn.', subs(NHIP, 'nhip'));
  const list = readable(); let cur = list.find(x => x.id === S.pick.nhip) || list[0], mode = S.pick.mode || 'pace', run;
  const ui = () => {
    band(opt, `<div class="row end"><label style="flex:1 1 240px">Bài đọc<select id="pp">${grouped(list, cur)}</select></label><label style="flex:1 1 240px"><span>Tốc độ đích: <b id="tv">${S.target}</b> âm tiết/phút</span><input type="range" id="tg" min="150" max="270" step="5" value="${S.target}"></label></div><div class="row"><div class="seg">${MODES.map(([k, n]) => `<button type="button" data-m="${k}" aria-pressed="${k === mode}">${n}</button>`).join('')}</div>${cur.note ? `<small>${esc(cur.note)}</small>` : ''}</div>`);
    $('#pp').onchange = e => pick(list.find(x => x.id === e.target.value));
    $('#tg').oninput = e => { S.target = +e.target.value; $('#tv').textContent = S.target; }; $('#tg').onchange = () => { save(); if (rec.busy) return; gm.stop(); run.show(); };
    $$('[data-m]', opt).forEach(b => b.onclick = () => { if (rec.busy) return; mode = b.dataset.m; S.pick.mode = mode; save(); ui(); });
  };
  const pick = x => { gm.stop(); cur = x; S.pick.nhip = x.id; save(); out.innerHTML = ''; ui(); mk(); };
  const foot = () => { const f = nextBtn('nhip'), nx = list[list.indexOf(cur) + 1]; if (nx && nx.g === cur.g) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Đọc tiếp: ' + nx.n; b.onclick = () => { pick(nx); main.scrollIntoView(); }; f.append(b); } return f; };
  let st; const mk = () => {
    const ch = D.toChunks(D.parseMarked(cur.src)); st = stage(sEl, { go: 'Bắt đầu đọc', again: 'Đọc lại' });
    const id = cur.id, c = TIENG.clip[id]; let tu = 0;
    const tap = i => { if (rec.busy || !c) return; tu = i; if (nghe?.getAttribute('aria-pressed')) gm.el.currentTime = c.t[i][0]; };
    run = readRun(st, ch, () => mode, { tap, at: () => { if (!c) return; const k = gm.k(id); return c.t.map(([a, b]) => [a / k + 0.3, b / k + 0.3]); }, done(take, x, m, full) {
      const cau = c && m ? soCau(id, ch, x, m) : null, z = cau && D.scoreRead(ch, cau, m, x.fadePct), cu = Math.max(0, ...by('nhip').filter(s => s.m.pid === id && s.m.d != null).map(s => s.m.d));
      log('nhip', { ...core(x), hit: m ? +(m.hit / Math.max(1, m.planned) * 100).toFixed(0) : null, pid: cur.id, ...(z ? { d: z.d } : {}) });
      let diem = z && bangDiem(z, loiDiem(z, cau, m, x), cu, x.noisy ? 'Phòng ồn hoặc micro ở xa, điểm này chỉ để tham khảo.' : ''); if (c && !z) diem = khongCham('Đọc hết bài thì app mới chấm điểm so với giọng mẫu.');
      showResult(out, take, x, { figs: [figRate(x), m ? [`${m.hit}/${m.planned}`, '', 'Dấu ngắt khớp với giọng', m.extra.length ? `${m.extra.length} chỗ ngắt giữa cụm` : 'Không ngắt giữa cụm'] : figRest(x), figFade(x), figRest(x)].slice(0, m ? 4 : 3), match: m, chunks: ch, diem, so: cau ? soMau(id, ch, take, x, cau) : null, name: 'Đọc: ' + cur.n, title: full ? 'Kết quả lượt này' : 'Bạn dừng giữa bài, đây là phần đã đọc', foot: foot() });
    } });
    let nghe = null; if (!c) return;
    const ve = theoMau(st); let at = -1;
    nghe = nutMau('Nghe mẫu', () => [{ id, a: tu ? c.t[tu][0] : 0 }], { start() { ve.start({ id }); at = -1; run.tp.soft = true; st.el.scrollIntoView({ block: 'start' }); }, fail: st.say,
      tick(x, t) { const tp = run.tp; let i = c.t.findIndex(q => t < q[0] - 0.05); i = (i < 0 ? c.t.length : i) - 1; if (i < 0) i = 0; if (i !== at) tp.to(at = i); tp.b.forEach((e, j) => e.classList.toggle('on', j === i && t > c.t[i][1])); tp.glide(); ve.tick(x, t); },
      off() { const tp = run.tp; tu = 0; tp.soft = false; tp.b.forEach(e => e.classList.remove('on')); tp.to(0); ve.off(); } });
    st.x.append(nghe);
  };
  ui(); mk();
  how(hw, 'Cách tập', ['Bấm “Nghe mẫu”, mắt theo chữ, để ý chỗ mẫu dừng. Chạm vào một cụm để nghe từ cụm đó.', 'Lượt một để máy chạy theo nhịp đích, bạn bám theo.', 'Lượt hai chuyển sang “Chạy theo giọng tôi” và giữ nguyên nhịp vừa rồi.', 'Đến chữ “hít” thì dừng hẳn, ngậm miệng, hít xong mới nói tiếp.', 'Xem điểm và bảng “So với giọng mẫu”, nghe lại câu lệch nhiều nhất rồi đọc lại bài.'], 'Giữ nhịp là biết chỗ nào được nghỉ, không phải nói đều như máy. Khi chỗ nghỉ đã định sẵn, bạn không bị cuốn theo tốc độ của cơn hồi hộp.');
};

/* ---------- Thư viện bài đọc ---------- */
let openRun = false;
const lineKey = t => t.replace(/[^\p{L}\p{N}]/gu, ''), LINES = new Map(C.LIB.flatMap(g => g.items.flatMap(p => p.text.split('\n').map(l => [lineKey(l), p.name]))));
const lineName = chunks => LINES.get(lineKey(chunks.flatMap(c => c.words).map(w => w.w).join('')));   // thẻ từ khóa mang tên bài gốc trong thư viện
V['nhip-thu-vien'] = main => {
  const sylOf = p => D.toChunks(D.parseMarked(p.text)).reduce((a, c) => a + c.syl, 0), len = n => mmss(n / S.target * 60), all = C.LIB.flatMap(g => g.items), n = Object.fromEntries(all.map(p => [p.id, sylOf(p)])), sel = new Set();
  const state = p => { const a = by('nhip').filter(s => s.m.pid === p.id), h = a.map(s => s.m.hit).filter(x => x != null); return a.length ? `<span class="chip ok">✓ Đã đọc ${a.length} lần${h.length ? `, khớp nhịp ${Math.max(...h)}%` : ''}</span>` : ''; };
  const show = t => t.replace(/\s*\/\/\s*/g, ' ').replace(/\s\/\s/g, ' ').split('\n').map(l => `<p>${esc(l.trim()).replace(/\*([^*]+)\*/g, '<b>$1</b>')}</p>`).join('');
  main.innerHTML = `<div class="band"><div class="wrap">${subs(NHIP, 'nhip-thu-vien')}<h1>Thư viện bài đọc</h1><p>Bấm Luyện để đọc từng bài. Đánh dấu vài bài rồi ghép lại, bạn có ngay một bài nói để diễn tập.</p><p class="mut">Giọng mẫu do máy đọc, chạy theo tốc độ đích bạn đặt (đang là ${S.target} âm tiết/phút).</p><div id="taisan" class="row" hidden></div>
    <div class="row">${C.LIB.map(g => `<a href="#nhip-thu-vien" data-jump="${g.id}">${esc(g.name)}, ${g.items.length} bài</a>`).join('')}</div></div></div>
    ${C.LIB.map(g => { const t = g.items.reduce((a, p) => a + n[p.id], 0); return `<div class="band" id="lib-${g.id}"><div class="wrap"><div class="row" style="justify-content:space-between"><h2>${esc(g.name)}</h2><button type="button" class="link" data-all="${g.id}">Chọn cả nhóm, khoảng ${len(t)} phút</button></div><p>${esc(g.note)}</p>
      <div class="list lib">${g.items.map((p, i) => `<div><label><input type="checkbox" data-sel="${p.id}"><span><b>${g.id === 'ppa' ? i + 1 + '. ' : ''}${esc(p.name)}</b><small>${n[p.id]} âm tiết, khoảng ${len(n[p.id])} phút.${p.src ? ' ' + esc(p.src) + '.' : ''}</small></span></label><div class="row">${state(p)}<span class="nghe" data-nghe="${p.id}"></span><button type="button" data-read="${p.id}">Luyện</button></div><details><summary>Xem lời</summary>${show(p.text)}</details></div>`).join('')}</div></div></div>`; }).join('')}
    <div class="tray" hidden><div class="wrap"><span aria-live="polite"></span><div class="row"><button type="button" class="pri" id="join">Ghép thành bài diễn tập</button><button type="button" id="none">Bỏ chọn</button></div></div></div>`;
  const tray = $('.tray', main), boxes = $$('[data-sel]', main), chosen = () => all.filter(p => sel.has(p.id));
  const sum = () => { boxes.forEach(b => b.checked = sel.has(b.dataset.sel)); tray.hidden = !sel.size; $('span', tray).textContent = `Đã chọn ${sel.size} bài, khoảng ${len(chosen().reduce((a, p) => a + n[p.id], 0))} phút ở nhịp ${S.target}.`; };
  boxes.forEach(b => b.onchange = () => { sel[b.checked ? 'add' : 'delete'](b.dataset.sel); sum(); });
  $$('[data-all]', main).forEach(b => b.onclick = () => { const it = C.LIB.find(g => g.id === b.dataset.all).items, full = it.every(p => sel.has(p.id)); it.forEach(p => sel[full ? 'delete' : 'add'](p.id)); sum(); });
  $$('[data-jump]', main).forEach(b => b.onclick = e => { e.preventDefault(); $('#lib-' + b.dataset.jump).scrollIntoView(); });
  $$('[data-read]', main).forEach(b => b.onclick = () => { S.pick.nhip = b.dataset.read; save(); location.hash = 'nhip'; });
  $$('[data-nghe]', main).forEach(e => { if (gm.has(e.dataset.nghe)) e.replaceWith(nutMau('Nghe mẫu', () => [{ id: e.dataset.nghe }])); else e.remove(); });
  if (self.KHO_GIONG) (async () => {
    const box = $('#taisan'), g = Object.keys(TIENG.goi), mb = g.reduce((a, f) => a + TIENG.goi[f].n, 0) / 1e6, xong = () => { box.innerHTML = '<span class="mut">✓ Giọng mẫu đã nằm trong máy, mất mạng vẫn nghe được.</span>'; }; box.hidden = false;
    if (await KHO_GIONG.co()) return xong();
    const b = document.createElement('button'); b.type = 'button'; b.textContent = `Tải sẵn để nghe khi mất mạng, ${num(mb, 1)} MB`; box.append(b);
    b.onclick = async () => { b.disabled = true; try { for (let i = 0; i < g.length; i++) { b.textContent = `Đang tải ${i + 1}/${g.length}…`; await gm.goi(g[i]); } xong(); } catch (e) { b.disabled = false; b.textContent = 'Chưa tải xong, bấm để thử lại'; } };
  })();
  $('#none').onclick = () => { sel.clear(); sum(); };
  $('#join').onclick = () => { const p = chosen(), k = p.reduce((a, x) => a + n[x.id], 0), g = C.LIB.find(g => g.items.length === p.length && g.items.every(x => sel.has(x.id))); const sc = { id: uid(), title: g ? g.name : p.length > 1 ? `${p[0].name} và ${p.length - 1} bài khác` : p[0].name, limit: Math.max(1, Math.ceil(k / S.target * 1.25)), src: p.map(x => x.text).join('\n') }; S.scripts.unshift(sc); S.pick.sc = sc.id; save(); openRun = true; location.hash = 'dien-tap'; };
};

/* ---------- Đọc đều, đọc nhấn ---------- */
V['nhan'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Đọc đều, đọc nhấn', 'Đọc cùng một câu hai lần: lần đầu phẳng, lần sau nhấn từ khóa. App so hai lần của chính bạn.');
  const n0 = by('nhan').length, all = C.EMPH.flatMap((e, i) => e.k.map((k, j) => [i, j])); all.sort((a, b) => a[1] - b[1]);
  let c = n0 % all.length, flat = null; const cur = () => { const [i, j] = all[c], e = C.EMPH[i]; return { s: e.s, kw: e.k[j][0], why: e.k[j][1], id: `nhan-${i}`, idk: `nhan-${i}-${j}` }; };
  const st = stage(sEl, { go: 'Lượt 1: đọc đều', again: 'Lượt 1: đọc đều' });
  const paint = () => { const q = cur(), a = q.s.indexOf(q.kw); st.prompt.innerHTML = flat ? `<div class="big">${esc(q.s.slice(0, a))}<mark>${esc(q.kw)}</mark>${esc(q.s.slice(a + q.kw.length))}</div><div class="cue">Lặng một nhịp trước từ gạch chân, rồi nói từ đó chậm và chắc hơn. ${esc(q.why)}</div>` : `<div class="big">${esc(q.s)}</div><div class="cue">Lượt này đọc thật phẳng, chưa nhấn từ nào.</div>`; st.label = flat ? 'Lượt 2: đọc nhấn' : 'Lượt 1: đọc đều'; st.btn.textContent = st.label; };
  const bar = () => { band(opt, `<div class="row"><button type="button" id="nx">Câu khác</button>${flat ? '<button type="button" id="re">Đọc lại lượt đều</button>' : ''}<span class="mut">Câu ${c + 1}/${all.length}</span></div>`); $('#nx').onclick = () => { if (rec.busy) return; gm.stop(); c = (c + 1) % all.length; flat = null; out.innerHTML = ''; paint(); bar(); }; if (flat) $('#re').onclick = () => { if (rec.busy) return; gm.stop(); flat = null; paint(); bar(); }; };
  if (gm.has('nhan-0')) { const ve = theoMau(st), id = () => flat ? cur().idk : cur().id; st.x.append(nutMau('Nghe mẫu', () => [{ id: id() }], { start: () => ve.start({ id: id() }), tick: ve.tick, off: ve.off, fail: st.say })); }
  const r = recorder(st, { keep: true, max: 25, tick(l) { if (l.started && l.sil >= 110 && l.sp > D.sylCount(cur().s) / 7 * 100 * 0.6) r.stop(); },
    done(take) {
      const q = cur(), N = D.sylCount(q.s), x = D.analyze(take, { syl: N }); if (!x.ok || x.nuclei * S.calib < N * 0.5) { st.say(x.ok ? 'Có vẻ bạn chưa đọc hết câu. Đọc lại lượt này.' : failed(x)); paint(); return; }
      if (!flat) { flat = { take, x }; out.innerHTML = ''; paint(); bar(); return; }
      const from = D.sylCount(q.s.slice(0, q.s.indexOf(q.kw))), to = from + D.sylCount(q.kw), m = D.compareEmphasis(flat.take, take, from, to, N);
      if (!m) { st.say('Chưa so được hai lượt. Đọc lại lượt nhấn.'); paint(); return; }
      const mz = TIENG.clip[q.idk], dn = mz?.z && D.scoreEmphasis(m, mz.z);   // mẫu mà app còn chưa đo được thì không chấm, kẻo đọc đúng vẫn bị điểm thấp
      log('nhan', { pass: m.pass, gain: +m.gain.toFixed(1), str: +m.stretch.toFixed(2), ...(dn ? { d: dn.d } : {}) }); paint();
      const gap = Math.max(m.before, m.after), chip = (o, t, s) => ({ k: o ? 'ok' : 'fix', t, s });
      const adv = [chip(m.cues.pause, m.cues.pause ? `Có khoảng lặng ${num(gap, 1)} giây ${m.before >= m.after ? 'trước' : 'sau'} từ khóa` : 'Chưa có khoảng lặng quanh từ khóa', m.cues.pause ? 'Khoảng lặng báo cho người nghe: phần quan trọng ở đây.' : 'Ngừng khoảng nửa giây ngay trước từ khóa. Đây là cách nhấn dễ nhất.'),
        chip(m.cues.long, m.cues.long ? `Từ khóa dài gấp ${num(m.stretch, 2)} lần lượt đều` : 'Từ khóa chưa được kéo dài', m.cues.long ? 'Người nghe kịp ghi nhận.' : 'Nói chậm riêng từ khóa, phần còn lại giữ nguyên tốc độ.'),
        chip(m.cues.loud, m.cues.loud ? `Từ khóa to hơn ${num(m.gain, 1)} dB so với lượt đều` : 'Từ khóa chưa to hơn', m.cues.loud ? 'Độ to vừa đủ để nổi lên.' : 'Đẩy thêm hơi từ bụng vào từ khóa. Đừng lên giọng, vì dễ làm sai dấu thanh.')].sort((a, b) => (a.k === 'fix' ? 0 : 1) - (b.k === 'fix' ? 0 : 1));
      const f = document.createElement('div'); f.className = 'row'; f.innerHTML = '<button type="button" class="pri">Câu tiếp</button>'; f.firstChild.onclick = () => { $('#nx').click(); main.scrollIntoView(); }; if (gm.has(q.idk)) f.append(nutMau('Nghe mẫu rồi nghe bạn', () => [{ id: q.idk }, { url: audioUrl }])); if (n0 + 3 <= by('nhan').length) f.append(nextBtn('nhan'));
      const z = TIENG.clip[q.idk]?.z, moc = (t, u) => z ? `Mẫu ${t}, ${u}` : u[0].toUpperCase() + u.slice(1);
      showResult(out, take, x, { title: m.pass ? `Nghe rõ từ khóa “${esc(q.kw)}”` : `Từ khóa “${esc(q.kw)}” chưa nổi lên`, figs: [[num(gap, 1), 'giây', 'Lặng quanh từ khóa', moc(num(z?.[0], 1), 'đạt từ 0,15 giây')], ['×' + num(m.stretch, 2), '', 'Độ dài so với lượt đều', moc('×' + num(z?.[1], 2), 'đạt từ 1,15 lần')], [(m.gain >= 0 ? '+' : '−') + num(Math.abs(m.gain), 1), 'dB', 'Độ to so với lượt đều', moc('+' + num(z?.[2], 1), 'đạt từ 2 dB')]], adv, zone: m.emph, name: 'Nhấn: ' + q.kw, foot: f, diem: mz && !dn ? khongCham('Câu này app chưa đo chắc được từ khóa ở giọng mẫu nên không chấm điểm.') : dn && bangDiem(dn, 'Hai cách nhấn rõ nhất của bạn tính 4 điểm mỗi cách, cách còn lại 2 điểm. Bằng mẫu là trọn điểm.', 0, x.noisy ? 'Phòng ồn hoặc micro ở xa, điểm này chỉ để tham khảo.' : '') });
    } });
  paint(); bar();
  how(hw, 'Cách tập', ['Bấm “Nghe mẫu” trước mỗi lượt: mẫu đọc phẳng ở lượt một, đọc nhấn ở lượt hai.', 'Lượt một đọc phẳng để làm mốc so sánh.', 'Lượt hai chỉ nhấn đúng từ gạch chân, các từ khác giữ nguyên.', 'Dùng ít nhất hai trong ba cách: lặng trước, kéo dài, nói to hơn.', 'Thử từ khóa khác trong cùng câu để thấy ý thay đổi.'], 'Tiếng Việt có dấu thanh, lên giọng tùy tiện có thể làm từ nghe thành nghĩa khác. Vì vậy app tập nhấn bằng khoảng lặng, độ dài và độ to. Nghiên cứu ngữ âm về nhấn trong tiếng Việt cũng ghi nhận vai trò của độ dài và độ to, bên cạnh cao độ.');
};

/* ---------- Nói theo bốn ý ---------- */
const topicPick = (id, i) => `<label style="flex:1 1 320px">Chủ đề<select id="${id}">${C.TOPIC_GROUPS.map(([g, n]) => `<optgroup label="${n}">${C.TOPICS.map((t, k) => (t.g || '') === g ? `<option value="${k}"${k === i ? ' selected' : ''}>${esc(t.q)}</option>` : '').join('')}</optgroup>`).join('')}<option value="x"${i === 'x' ? ' selected' : ''}>Chủ đề của tôi…</option></select></label>`;
const TOP0 = C.TOPICS.findIndex(t => t.g === 'ppa');
const topicOf = i => i === 'x' ? { q: S.pick.own?.q || 'Chủ đề của tôi', c: S.pick.own?.c || ['', '', '', ''] } : C.TOPICS[i] || C.TOPICS[0];
function topicUi(opt, key, extra, re) {
  const i = S.pick[key] ?? TOP0, t = topicOf(i);
  band(opt, `<div class="row end">${topicPick('tp', i)}${extra}</div>${i === 'x' ? `<div class="charts" style="gap:12px"><label>Câu hỏi hoặc chủ đề<input id="oq" value="${esc(S.pick.own?.q || '')}" placeholder="Ví dụ: Vì sao chọn tuyến lớp phủ?"></label>${C.FRAME.map((f, k) => `<label>${f}<input data-c="${k}" value="${esc(t.c[k] || '')}" placeholder="Vài từ khóa, không viết cả câu"></label>`).join('')}</div>` : ''}`);
  $('#tp').onchange = e => { S.pick[key] = e.target.value === 'x' ? 'x' : +e.target.value; save(); re(); };
  if (i === 'x') $$('#oq,[data-c]', opt).forEach(e => e.onchange = () => { S.pick.own = { q: $('#oq').value, c: $$('[data-c]', opt).map(x => x.value) }; save(); re(true); });
}
V['mach-khung'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Nói theo bốn ý', 'Không đọc câu có sẵn. Nhìn từ khóa và tự nói thành lời. Bấm phím cách hoặc chạm thẻ để sang ý.', subs(MACH, 'mach-khung'));
  let sec = S.pick.sec || 90, cc, st;
  const seg = () => `<div class="seg">${[60, 90, 120].map(s => `<button type="button" data-s="${s}" aria-pressed="${s === sec}">${s} giây</button>`).join('')}</div>`;
  const ui = k => { topicUi(opt, 'khung', seg(), ui); $$('[data-s]', opt).forEach(b => b.onclick = () => { if (rec.busy) return; sec = +b.dataset.s; S.pick.sec = sec; save(); ui(); }); if (!k) out.innerHTML = ''; mk(); };
  const mk = () => {
    const t = topicOf(S.pick.khung ?? TOP0), items = t.c.map((x, i) => [C.FRAME[i], x || '…']); st = stage(sEl, { go: 'Bắt đầu nói', again: 'Nói lại' }); cc = cueCards(st.prompt, t.q, items); let nb = 0, helped = 0, shown = false, bell = false;
    const r = recorder(st, { keep: true, gauge: true, max: sec + 45, left: sec, before() { cc = cueCards(st.prompt, t.q, items); nb = helped = 0; shown = bell = false; },
      start() { onSpace = () => cc.to(cc.i + 1); cc.to(0); },
      tick(l, tt) {
        if (l.started && l.sil >= 250 && !shown) { shown = true; cc.raft.hidden = false; cc.raft.textContent = `Thở. Rồi nói: “${C.BRIDGES[nb++ % C.BRIDGES.length]}”`; }
        else if (shown && l.talking) { shown = false; helped++; setTimeout(() => { if (!shown) cc.raft.hidden = true; }, 1500); }
        if (tt >= sec && !bell) { bell = true; cc.to(3); cc.raft.hidden = false; cc.raft.textContent = 'Hết giờ. Kết lại bằng một câu rồi bấm Dừng.'; }
      },
      done(take) {
        const x = D.analyze(take, { calib: S.calib }); if (!x.ok) { st.say(failed(x)); return; }
        log('mach-khung', core(x)); const mk4 = cc.marks.filter((m, i, a) => !i || m[0] !== a[i - 1][0]), f = nextBtn('mach-khung'), seen = new Set(mk4.map(m => m[0])).size;
        const adv = advise(x); if (seen < 4) adv.unshift({ k: 'fix', t: `Mới đi được ${seen}/4 ý`, s: 'Mỗi ý chỉ cần hai đến ba câu. Nhớ bấm phím cách khi sang ý mới để app tính thời gian từng ý.' });
        showResult(out, take, x, { adv, figs: [[x.freezes.length, 'lần', 'Đứng lại quá 2,5 giây', helped ? `App đưa câu nối ${helped} lần` : 'Không cần câu nối'], figRate(x), figRest(x), figLong(x)], name: 'Nói: ' + t.q, foot: f });
      } });
  };
  ui();
  how(hw, 'Cách tập', ['Nói kết luận ngay câu đầu tiên. Lỡ bị cắt lời, người nghe vẫn nắm được ý chính.', 'Mỗi ý hai đến ba câu, sang ý bằng một nhịp nghỉ.', 'Quên chữ thì nhìn thẻ, không cố nhớ nguyên văn.', 'Lặng quá 2,5 giây, app sẽ đưa một câu nối để bạn đi tiếp.'], 'Ý hay bị đứt vì ta cố nhớ từng câu chữ. Nhớ bốn mốc thì dễ hơn: quên một câu, bạn vẫn biết mình đang ở đâu và sắp đi đến đâu.');
};

/* ---------- Cứu mạch ---------- */
V['mach-cuu'] = main => {
  const [opt, sEl, out, hw] = page(main, 'Cứu mạch', 'Bạn đang nói thì app bất ngờ che hết chữ, giống lúc quên ý trên bục. Việc của bạn: dừng, thở, nối lại.', subs(MACH, 'mach-cuu'));
  let st; const ui = k => { topicUi(opt, 'cuu', '', ui); if (!k) out.innerHTML = ''; mk(); };
  const mk = () => {
    const t = topicOf(S.pick.cuu ?? TOP0), items = t.c.map((x, i) => [C.FRAME[i], x || '…']); st = stage(sEl, { go: 'Bắt đầu nói', again: 'Tập lại' }); let cc = cueCards(st.prompt, t.q, items), next, sig, ev, nb;
    const clear = () => { $('.lost', st.prompt)?.remove(); };
    const r = recorder(st, { keep: true, max: 120, before() { cc = cueCards(st.prompt, t.q, items); ev = []; sig = null; nb = Math.floor(Math.random() * 7); next = 9 + Math.random() * 5; },
      start() { onSpace = () => cc.to(cc.i + 1); cc.to(0); },
      tick(l, tt) {
        if (!sig && ev.length < 4 && tt >= next && l.talking && l.run > 120) {
          sig = { t: tt }; const b = C.BRIDGES[nb++ % C.BRIDGES.length]; const d = document.createElement('div'); d.className = 'lost'; d.innerHTML = `<b>Mất ý!</b><div>Dừng. Thở một nhịp. Rồi nói:</div><b style="font-size:clamp(20px,3vw,32px)">“${esc(b)}”</b>`; st.prompt.append(d);
        } else if (sig) {
          if (sig.stop == null && l.sil >= 40) { sig.stop = Math.max(0, tt - 0.4 - sig.t); sig.k = l.runs; }
          if (sig.stop != null && l.runs > sig.k && l.run >= 20) { sig.rec = l.runAt - sig.t; ev.push(sig); sig = null; next = tt + 11 + Math.random() * 7; setTimeout(clear, 900); }
          else if (sig.stop == null && tt - sig.t > 5) { sig.miss = true; ev.push(sig); sig = null; next = tt + 11 + Math.random() * 7; clear(); }
        }
        if (ev.length >= 4 && tt >= next - 4) r.stop();
      },
      done(take) {
        clear(); const x = D.analyze(take, { calib: S.calib }); if (!x.ok) { st.say(failed(x)); return; }
        const good = ev.filter(e => e.rec != null); if (!ev.length) { st.say('Bạn dừng trước khi app kịp ngắt. Nói liên tục ít nhất 20 giây rồi thử lại.'); return; }
        const m = good.length ? D.median(good.map(e => e.rec)) : null, miss = ev.length - good.length; log('mach-cuu', { ...core(x), rec: m && +m.toFixed(2), miss });
        const adv = []; if (miss) adv.push({ k: 'fix', t: `${miss} lần bạn nói đè lên, không dừng`, s: 'Nói cố khi đã mất ý là lúc dễ rối nhất. Cho phép mình im lặng một nhịp trước.', at: ev.filter(e => e.miss).map(e => e.t) });
        if (m) adv.push(m <= 4 ? { k: 'ok', t: `Nối lại sau ${num(m, 1)} giây`, s: 'Đủ để thở mà mạch không đứt.' } : { k: 'fix', t: `Nối lại sau ${num(m, 1)} giây, còn lâu`, s: 'Học thuộc hai câu nối và dùng ngay, không cần tìm câu hay. Vừa nói câu nối vừa nhớ ý.', at: good.filter(e => e.rec > 4).map(e => e.t) });
        const h = good.filter(e => e.stop > 1.5); if (h.length) adv.push({ k: 'fix', t: 'Dừng còn chậm', s: `Có ${h.length} lần bạn nói thêm hơn 1,5 giây sau khi mất ý. Dừng gọn ngay ở tiếng đang nói.`, at: h.map(e => e.t) });
        showResult(out, take, x, { title: m ? 'Bạn giành lại mạch nói' : 'Lần này chưa kịp dừng để nối', adv, figs: [[m ? num(m, 1) : '–', m ? 'giây' : '', 'Từ lúc mất ý đến lúc nói tiếp', 'Đích: trong 4 giây'], [`${good.length}/${ev.length}`, 'lần', 'Dừng và nối lại được', ''], ...good.slice(0, 1).map(() => [num(Math.max(...good.map(e => e.rec)), 1), 'giây', 'Lần lâu nhất', ''])], name: 'Cứu mạch: ' + t.q, foot: nextBtn('mach-cuu') });
      } });
  };
  ui();
  how(hw, 'Ba bước khi mất ý', ['Dừng: khép miệng, không “ờ”, không xin lỗi.', 'Thở: hít một nhịp bằng mũi, mắt nhìn xuống cử tọa.', 'Nối: nói một câu nối đã thuộc, rồi nhắc lại ý vừa nói. Ý tiếp theo thường tự quay về.', `Câu nối nên thuộc: ${C.BRIDGES.slice(0, 4).map(b => `“${b}”`).join(' ')}`], 'Quên ý thì ai cũng có lúc quên. Thứ làm bạn mất chủ động là không biết phải làm gì trong mấy giây đó. Tập tình huống này nhiều lần để phản xạ đến trước cơn hoảng.');
};

/* ---------- Diễn tập ---------- */
V['dien-tap'] = main => {
  const cur = () => S.scripts.find(s => s.id === S.pick.sc) || S.scripts[0]; let edit = null;
  const list = () => {
    main.innerHTML = `<div class="band"><div class="wrap"><h1>Diễn tập bài của bạn</h1><p>Dán bài nói vào, app chia thành cụm vừa hơi. Tập ba vòng: nhìn cả bài, chỉ nhìn từ khóa, rồi không nhìn chữ.</p>
      <div class="list">${S.scripts.map(s => { const n = D.toChunks(D.parseMarked(s.src)).reduce((a, c) => a + c.syl, 0), m = n / S.target, over = m > s.limit; return `<div><div><h3>${esc(s.title)}</h3><small>${n} âm tiết, khoảng ${mmss(m * 60)} phút ở nhịp ${S.target}. ${over ? `<b style="color:var(--red)">Dài hơn giới hạn ${s.limit} phút.</b>` : `Giới hạn ${+s.limit} phút.`}</small></div><div class="row"><button type="button" class="pri" data-run="${esc(s.id)}">Diễn tập</button><button type="button" data-ed="${esc(s.id)}">Sửa</button></div></div>`; }).join('')}</div>
      <div class="row"><button type="button" id="new">Thêm bài mới</button><a href="#nhip-thu-vien">Ghép bài từ thư viện</a></div></div></div>`;
    $$('[data-run]', main).forEach(b => b.onclick = () => { S.pick.sc = b.dataset.run; save(); run(); }); $$('[data-ed]', main).forEach(b => b.onclick = () => editor(S.scripts.find(s => s.id === b.dataset.ed)));
    $('#new').onclick = () => editor({ id: uid(), title: '', limit: S.limit, src: '', fresh: true });
  };
  const editor = sc => {
    let words = sc.src ? D.parseMarked(sc.src) : null, raw = !words; scrollTo(0, 0);
    const keep = () => { sc.title = $('#ti').value.trim() || 'Bài chưa đặt tên'; sc.limit = clamp(+$('#li').value || 10, 1, 120); if (raw) words = D.autoMark($('#tx').value, +$('#mx').value); sc.src = D.toMarked(words); if (!sc.src) return false; if (sc.fresh) { delete sc.fresh; S.scripts.push(sc); } S.limit = sc.limit; save(); return true; };
    const paint = () => {
      main.innerHTML = `<div class="band"><div class="wrap"><div class="row" style="justify-content:space-between"><h1>${sc.fresh ? 'Bài mới' : 'Sửa bài'}</h1><button type="button" class="link" id="bk">Quay lại danh sách</button></div>
        <div class="row end"><label style="flex:2 1 260px">Tên bài<input id="ti" value="${esc(sc.title)}" placeholder="Ví dụ: Báo cáo đề cương"></label><label style="flex:0 1 150px">Giới hạn (phút)<input id="li" type="number" min="1" max="120" value="${sc.limit}"></label>${raw ? `<label style="flex:0 1 220px">Mỗi hơi tối đa<select id="mx">${[12, 14, 16, 20].map(n => `<option value="${n}"${n === 16 ? ' selected' : ''}>${n} âm tiết</option>`).join('')}</select></label>` : ''}</div>
        ${raw ? `<label>Nội dung bài nói<textarea id="tx" placeholder="Dán bài nói vào đây. Mỗi ý lớn viết thành một đoạn, xuống dòng giữa các đoạn.">${esc(words ? D.toMarked(words) : nhap())}</textarea></label><div class="row"><button type="button" class="pri" id="mk">Chia nhịp</button><span class="mut">Bài đã có sẵn dấu /, // và *từ khóa* thì app giữ nguyên.</span></div>`
        : `<p>Bấm vào <b>từ</b> để nhấn hoặc bỏ nhấn. Bấm vào <b>khoảng trống</b> giữa hai từ để đổi: không ngắt, ngắt nhẹ, lấy hơi.</p><div class="edit"></div><p id="sum" class="mut"></p><div class="row"><button type="button" class="pri" id="ok">Lưu và diễn tập</button><button type="button" id="rw">Sửa chữ</button>${sc.fresh ? '' : '<button type="button" id="rm">Xóa bài này</button>'}</div>`}</div></div>`;
      $('#bk').onclick = () => { if (!raw) keep(); list(); };
      if (raw) { if (sc.fresh) $('#tx').oninput = e => nhap(e.target.value); $('#mk').onclick = () => { if (!$('#tx').value.trim()) { $('#tx').focus(); return; } sc.title = $('#ti').value.trim() || $('#tx').value.trim().split(/\s+/).slice(0, 6).join(' '); sc.limit = clamp(+$('#li').value || 10, 1, 120); $('#ti').value = sc.title; words = D.autoMark($('#tx').value, +$('#mx').value); raw = false; keep(); nhap(''); paint(); }; return; }
      const box = $('.edit', main), G = ['·', '/', 'hít'];
      const fill = () => { let h = '<p>'; words.forEach((w, i) => { h += `<button type="button" class="w" data-w="${i}" aria-pressed="${w.em}">${esc(w.w)}</button>`; h += w.nl ? '</p><p>' : `<button type="button" class="g b${w.br}" data-g="${i}" aria-label="${['không ngắt', 'ngắt nhẹ', 'lấy hơi'][w.br]}">${G[w.br]}</button>`; }); box.innerHTML = h + '</p>'; sum(); };
      const sum = () => { const ch = D.toChunks(words), n = ch.reduce((a, c) => a + c.syl, 0), lg = ch.filter(c => c.syl > 20).length; $('#sum').textContent = `${n} âm tiết, ${ch.length} cụm, khoảng ${mmss(n / S.target * 60)} phút ở nhịp ${S.target}. ${lg ? `Còn ${lg} cụm dài hơn 20 âm tiết, nên chia thêm.` : 'Mọi cụm đều vừa một hơi.'}`; };
      box.onclick = e => { const w = e.target.closest('[data-w]'), g = e.target.closest('[data-g]'); if (w) { const x = words[w.dataset.w]; x.em = !x.em; w.setAttribute('aria-pressed', x.em); } else if (g) { const x = words[g.dataset.g]; x.br = (x.br + 1) % 3; g.className = 'g b' + x.br; g.textContent = G[x.br]; g.ariaLabel = ['không ngắt', 'ngắt nhẹ', 'lấy hơi'][x.br]; } else return; sum(); };
      fill(); $('#ok').onclick = () => { keep(); S.pick.sc = sc.id; save(); run(); }; $('#rw').onclick = () => { keep(); raw = true; paint(); };
      if (!sc.fresh && $('#rm')) $('#rm').onclick = e => { if (e.target.dataset.sure) { S.scripts = S.scripts.filter(s => s.id !== sc.id); if (!S.scripts.length) S.scripts = [mau()]; save(); list(); } else { e.target.dataset.sure = 1; e.target.textContent = 'Bấm lần nữa để xóa hẳn'; } };
    };
    paint();
  };
  const run = () => {
    const sc = cur(), ch = D.toChunks(D.parseMarked(sc.src)), paras = []; ch.forEach(c => { (paras[c.para] ||= []).push(c); });
    let see = S.pick.see || 'full', mode = S.pick.mode2 || 'voice';
    const [opt, sEl, out] = page(main, esc(sc.title), `Giới hạn ${sc.limit} phút. Vòng nào thấy vững rồi thì bỏ bớt chữ ở vòng sau.`, '<div class="row"><button type="button" class="link" id="bk">Danh sách bài</button></div>'); $('#bk').onclick = () => { rec.kill(); onSpace = null; list(); };
    const ui = () => { band(opt, `<div class="row"><div class="seg">${[['full', 'Nhìn cả bài'], ['key', 'Chỉ từ khóa'], ['off', 'Không nhìn chữ']].map(([k, n]) => `<button type="button" data-e="${k}" aria-pressed="${k === see}">${n}</button>`).join('')}</div>${see === 'full' ? `<label style="display:flex;align-items:center;gap:8px"><span class="mut">Chữ</span><select id="md">${MODES.slice().sort((a, b) => (b[0] === 'voice') - (a[0] === 'voice')).map(([k, n]) => `<option value="${k}"${k === mode ? ' selected' : ''}>${n.toLowerCase()}</option>`).join('')}</select></label>` : ''}</div>`);
      $$('[data-e]', opt).forEach(b => b.onclick = () => { if (rec.busy) return; see = b.dataset.e; S.pick.see = see; save(); out.innerHTML = ''; ui(); mk(); }); if ($('#md')) $('#md').onchange = e => { mode = e.target.value; S.pick.mode2 = mode; save(); }; };
    const lim = sc.limit * 60, over = t => t > lim ? `Quá giờ ${mmss(t - lim)}` : `Còn ${mmss(lim - t)}`;
    const res = (take, x, m, full, note) => { log('dien-tap', { ...core(x), see }); const adv = advise(x, { match: m, chunks: ch }); if (x.span > lim) adv.unshift({ k: 'fix', t: `Quá giờ ${mmss(x.span - lim)}`, s: 'Cắt bớt một ý phụ, đừng nói nhanh lên để kịp.' }); if (note) adv.push(note); showResult(out, take, x, { adv, figs: [[mmss(x.span), '', 'Tổng thời gian nói', 'Giới hạn ' + sc.limit + ' phút'], figRate(x), [x.freezes.length, 'lần', 'Đứng lại quá 2,5 giây', ''], figFade(x)], name: 'Diễn tập: ' + sc.title, title: see === 'full' && !full ? 'Phần bạn vừa nói' : 'Kết quả lượt diễn tập', foot: nextBtn('dien-tap') }); };
    const mk = () => {
      const st = stage(sEl, { go: 'Bắt đầu diễn tập', again: 'Diễn tập lại' });
      if (see === 'full') { const rr = readRun(st, ch, () => mode, { tick(t) { st.x.textContent = over(t); }, done: res }); return rr; }
      const items = paras.map((p, i) => { const kw = p.flatMap(c => c.words).reduce((a, w, k, all) => { if (w.em) { if (k && all[k - 1].em && a.length) a[a.length - 1] += ' ' + w.w; else a.push(w.w); } return a; }, []).map(k => k.replace(/[.,;:?!]+$/, '')); const nm = lineName(p); return [`Ý ${i + 1}${nm ? ': ' + nm : ''}`, kw.length ? kw.map(k => k.replace(/ /g, '\u00a0').replace(/\u00a0(?=\p{L}{2})/gu, ' ')).join(' · ') : p[0].words.map(w => w.w).join(' ') + '…']; });
      let cc = cueCards(st.prompt, sc.title, items, see === 'off'), shown = false, nb = 0;
      recorder(st, { keep: true, gauge: true, before() { cc = cueCards(st.prompt, sc.title, items, see === 'off'); shown = false; }, start() { onSpace = () => cc.to(cc.i + 1); cc.to(0); },
        tick(l, t) { st.x.textContent = over(t); if (l.started && l.sil >= 250 && !shown) { shown = true; cc.raft.hidden = false; cc.raft.textContent = `Thở. Rồi nói: “${C.BRIDGES[nb++ % C.BRIDGES.length]}”`; } else if (shown && l.talking) { shown = false; cc.raft.hidden = true; } },
        done(take) { const x = D.analyze(take, { calib: S.calib }); if (!x.ok) { st.say(failed(x)); return; } res(take, x, null, true, see === 'off' ? { k: cc.hints ? 'fix' : 'ok', t: cc.hints ? `Phải xem gợi ý ${cc.hints} lần` : 'Không cần xem gợi ý', s: cc.hints ? 'Đọc lại các ý đó một lượt trước vòng sau.' : 'Bạn đã nắm mạch của bài.' } : null); } });
    };
    ui(); mk();
  };
  if (openRun) { openRun = false; run(); } else list();
};

/* ---------- Đo đầu vào ---------- */
V['dau-vao'] = main => {
  const [opt, sEl, out] = page(main, 'Đo đầu vào', 'Ba phần, khoảng 4 phút. Chưa cần nói hay, cứ nói như mọi ngày để sau này có mốc so sánh.');
  const P = C.PASSAGES.find(p => p.id === 'mo-dau'), ch = D.toChunks(D.parseMarked(P.text)), N = ch.reduce((s, c) => s + c.syl, 0), m = {}; let step = 0, readX;
  const head = () => band(opt, `<div class="subs">${['Ngân “a…”', 'Đọc một đoạn', 'Nói tự do 60 giây'].map((n, i) => `<a${i === step ? ' aria-current="step"' : ''}>${i < step ? '✓ ' : ''}${n}</a>`).join('')}</div>`);
  const go1 = () => { step = 0; head(); const st = stage(sEl, { prompt: '<div class="big">Hít sâu rồi ngân “a…” đều, dài nhất có thể.</div><div class="cue">App tự dừng khi bạn hết hơi.</div>' });
    const r = recorder(st, { max: 60, tick(l) { if (l.started && l.sil >= 60 && l.sp > 60) r.stop(); }, done(t) { const q = D.sustain(t.db, t.noise); if (!q || q.d < 1) { st.say('Chưa nghe thấy tiếng. Kiểm tra micro rồi thử lại.'); return; } m.a = +q.d.toFixed(1); go2(); } }); };
  const go2 = () => { step = 1; head(); const plain = P.text.replace(/\/|\*/g, '').replace(/ +/g, ' ').replace(/ ([.,:?])/g, '$1'), st = stage(sEl, { prompt: `<div class="big wide" style="font-size:clamp(20px,2.4vw,28px);max-width:44em">${plain.split('\n').map(x => `<p style="max-width:none;margin-bottom:.4em">${esc(x)}</p>`).join('')}</div><div class="cue">Đọc hết đoạn theo cách của bạn, xong thì bấm Dừng.</div>`, go: 'Bắt đầu đọc', again: 'Đọc lại' });
    recorder(st, { keep: true, max: 120, done(t) { const x = D.analyze(t, { syl: N }); if (!x.ok) { st.say(failed(x)); return; } const c = N / x.nuclei; if (c < 0.65 || c > 1.6) { st.say('Có vẻ bạn chưa đọc trọn đoạn, hoặc phòng ồn quá. Đọc lại lần nữa nhé.'); return; } S.calib = +c.toFixed(3); S.art = +x.art.toFixed(2); readX = x; vault.put('Đo đầu vào: đọc đoạn', t.pcm).catch(() => {}); go3(); } }); };
  const go3 = () => { step = 2; head(); const st = stage(sEl, { prompt: '<div class="big">Kể về đề tài hoặc công việc của bạn cho một người ngoài ngành nghe.</div><div class="cue">Không chuẩn bị, không viết ra. Nói liên tục 60 giây, app tự dừng.</div>', go: 'Bắt đầu nói', again: 'Nói lại' });
    recorder(st, { keep: true, max: 60, left: 60, done(t) { const x = D.analyze(t, { calib: S.calib }); if (!x.ok || x.span < 20) { st.say(x.ok ? 'Mới nói được ít quá. Cố nói đủ 60 giây để số đo có nghĩa.' : failed(x)); return; } vault.put('Đo đầu vào: nói tự do', t.pcm).catch(() => {}); fin(t, x); } }); };
  const fin = (t, x) => {
    step = 3; head(); const first = by('dau-vao')[0], fades = readX.fades.length + x.fades.length, fb = readX.fadeBase + x.fadeBase;
    const mm = { ...core(x), rate: +readX.rate.toFixed(1), art: +readX.art.toFixed(2), free: +x.rate.toFixed(1), fade: fb ? +(fades / fb * 100).toFixed(1) : null, a: m.a, from: 'text' }; S.plans = {}; log('dau-vao', mm);
    const vs = (k, u, d = 0) => first ? `Lần đầu: ${num(first.m[k], d)}${u}` : '', f = document.createElement('div'); f.className = 'row'; f.innerHTML = '<a href="#hom-nay"><button type="button" class="pri" tabindex="-1">Xem lịch tập</button></a>';
    sEl.innerHTML = '';
    showResult(out, t, x, { title: first ? 'So với lần đo đầu tiên' : 'Điểm xuất phát của bạn', figs: [[num(mm.rate), 'âm tiết/phút', 'Tốc độ khi đọc', vs('rate', '') || 'Đích ban đầu: ' + S.target], [num(mm.a, 1), 'giây', 'Ngân “a” một hơi', vs('a', ' giây', 1)], [x.freezes.length, 'lần', 'Đứng lại khi nói tự do', first ? `Lần đầu: ${num(first.m.fpm, 1)} lần/phút` : 'Tính khoảng lặng quá 2,5 giây'], [num(mm.fade), mm.fade == null ? '' : '%', 'Số cụm bị hụt hơi', vs('fade', '%')]], name: 'Đo đầu vào: nói tự do', foot: f });
  };
  go1();
};

/* ---------- Nhật ký ---------- */
function lineChart(el, title, pts, o) {
  const d = document.createElement('div'); d.innerHTML = `<h3>${title}</h3><small>${o.sub}</small><svg role="img" aria-label="${title}"></svg>`; el.append(d); const svg = $('svg', d), tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; d.append(tip);
  const draw = () => {
    const w = svg.clientWidth, h = 170, L = 38, R = 46, T = 14, B = 24; if (!w) return; const vs = pts.map(p => p.v).concat(o.ref || []); let lo = o.zero === false ? Math.min(...vs) : 0, hi = Math.max(...vs, lo + 1); if (o.zero === false) { const q = (hi - lo) * 0.2 || 10; lo -= q; hi += q; } else hi = o.max || hi * 1.12;
    const X = i => pts.length < 2 ? (L + w - R) / 2 : L + i / (pts.length - 1) * (w - L - R), Y = v => T + (1 - (v - lo) / (hi - lo)) * (h - T - B), step = [0.5, 1, 2, 5, 10, 20, 25, 50, 100].find(s => (hi - lo) / s <= 4) || 200, tk = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) tk.push(v);
    const e = pts[pts.length - 1], tx = (x, y, s, a = '') => `<text x="${x}" y="${y}" font-size="13" fill="var(--mut)" ${a}>${s}</text>`;
    svg.innerHTML = tk.map(v => `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/>` + tx(L - 8, Y(v) + 4, num(v, step < 1 ? 1 : 0), 'text-anchor="end"')).join('') + (o.ref || []).map(v => `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--mut)" stroke-width="1.5" stroke-dasharray="6 4"/>`).join('') + (o.ref ? tx(w - R + 6, Y(o.ref[0]) + 4, 'Đích') : '')
      + `<path d="${pts.map((p, i) => (i ? 'L' : 'M') + X(i) + ' ' + Y(p.v)).join('')}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>` + `<circle cx="${X(pts.length - 1)}" cy="${Y(e.v)}" r="5" fill="var(--red)" stroke="var(--bg)" stroke-width="2"/>` + tx(L, h - 4, dm(pts[0].ts)) + (pts.length > 1 ? tx(w - R, h - 4, dm(e.ts), 'text-anchor="end"') : '') + `<circle class="h" r="5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2" visibility="hidden"/>`;
    svg.onpointermove = ev => { const x = ev.clientX - svg.getBoundingClientRect().left, i = pts.length < 2 ? 0 : clamp(Math.round((x - L) / (w - L - R) * (pts.length - 1)), 0, pts.length - 1), c = $('.h', svg); c.setAttribute('cx', X(i)); c.setAttribute('cy', Y(pts[i].v)); c.setAttribute('visibility', 'visible'); tip.hidden = false; tip.textContent = `${dm(pts[i].ts)}: ${num(pts[i].v, o.d || 0)} ${o.u}`; tip.style.left = Math.min(innerWidth - 180, ev.clientX + 12) + 'px'; tip.style.top = ev.clientY - 40 + 'px'; };
    svg.onpointerleave = () => { tip.hidden = true; $('.h', svg).setAttribute('visibility', 'hidden'); };
  };
  const ro = new ResizeObserver(draw); ro.observe(svg);
}
V['nhat-ky'] = main => {
  main.innerHTML = `<div class="band"><div class="wrap"><h1>Nhật ký</h1><p>${S.sessions.length ? `${S.sessions.length} lượt tập trong ${new Set(S.sessions.map(s => dayKey(new Date(s.ts)))).size} ngày.` : 'Chưa có lượt tập nào. Tập xong một bài, số đo sẽ hiện ở đây.'}${saveBad ? ' <b>Trình duyệt đang chặn lưu dữ liệu, nhật ký sẽ mất khi đóng trang.</b>' : ''}</p><div class="charts" id="ch"></div></div></div>
    <div class="band tint"><div class="wrap"><h2>Bản ghi đã giữ</h2><p>Nghe lại bản đầu tiên rồi nghe bản mới nhất để thấy khác biệt. Bản ghi chỉ nằm trong trình duyệt này.</p><p id="r0" class="mut" hidden>Chưa có bản ghi nào. Đo đầu vào xong, app tự giữ hai bản đầu tiên. Sau mỗi lượt tập, bấm “Giữ bản ghi này” để giữ thêm.</p><div id="rc" class="list" hidden></div></div></div>
    <div class="band"><div class="wrap"><h2>Các lượt gần đây</h2><div id="tb"></div><div class="row"><button type="button" id="ex">Tải bản sao lưu</button><button type="button" id="im">Khôi phục từ bản sao lưu</button><input type="file" id="fi" accept=".json,application/json" hidden><span id="ms" class="mut" role="status"></span></div></div></div>`;
  const ch = $('#ch'), pt = (ex, f) => by(...ex).map(s => ({ ts: s.ts, v: f(s.m) })).filter(p => p.v != null && isFinite(p.v)).slice(-40);
  [['Tốc độ nói', pt(['nhip', 'dien-tap', 'dau-vao'], m => m.rate), { u: 'âm tiết/phút', sub: 'Âm tiết mỗi phút, tính cả chỗ nghỉ', ref: [S.target], zero: false }],
   ['Điểm so với giọng mẫu', pt(['nhip'], m => m.d), { u: 'điểm', d: 1, sub: 'Thang 10, tính ở bài Đọc theo dấu ngắt', max: 10 }],
   ['Độ dài một hơi', pt(['hoi-thang'], m => m.rung), { u: 'âm tiết', sub: 'Bậc cao nhất đọc trọn, tính bằng âm tiết', ref: [20] }],
   ['Giữ hơi “s…”', pt(['hoi-dai'], m => m.kind === 's' ? m.best : null), { u: 'giây', d: 1, sub: 'Giây, càng dài càng tốt' }],
   ['Cụm bị hụt hơi', pt(['nhip', 'dien-tap', 'dau-vao', 'mach-khung'], m => m.fade), { u: '%', sub: 'Phần trăm số cụm, càng thấp càng tốt', ref: [25] }],
   ['Đứng lại giữa chừng', pt(['mach-khung', 'dien-tap', 'dau-vao'], m => m.fpm), { u: 'lần/phút', d: 1, sub: 'Số lần lặng quá 2,5 giây trong mỗi phút' }],
   ['Nối lại khi mất ý', pt(['mach-cuu'], m => m.rec), { u: 'giây', d: 1, sub: 'Giây, từ lúc mất ý đến lúc nói tiếp', ref: [4] }]].forEach(([t, p, o]) => { if (p.length) lineChart(ch, t, p, o); });
  const dg = m => m.d != null ? so1(m.d) + '/10, ' : '', say = { 'dau-vao': m => `${num(m.rate)} âm tiết/phút khi đọc, ngân ${num(m.a, 1)} giây`, 'hoi-tho': m => mmss(m.dur) + ' phút', 'hoi-dai': m => `${m.kind === 's' ? 'Xì' : 'Ngân'} ${num(m.best, 1)} giây`, 'hoi-thang': m => dg(m) + m.rung + ' âm tiết một hơi', nhip: m => `${dg(m)}${num(m.rate)} âm tiết/phút${m.hit != null ? `, khớp ${m.hit}% dấu ngắt` : ''}`, nhan: m => dg(m) + (m.pass ? 'nghe rõ từ khóa' : 'từ khóa chưa nổi'), 'mach-khung': m => `Đứng ${num(m.fpm, 1)} lần/phút`, 'mach-cuu': m => m.rec ? `Nối lại sau ${num(m.rec, 1)} giây` : 'Chưa kịp dừng', 'dien-tap': m => `${mmss(m.dur)} phút, ${num(m.rate)} âm tiết/phút, ${{ full: 'nhìn cả bài', key: 'chỉ từ khóa', off: 'không nhìn chữ' }[m.see] || ''}` };
  const rows = S.sessions.slice(-30).reverse(); $('#tb').innerHTML = rows.length ? `<table class="stack"><thead><tr><th>Ngày</th><th>Bài</th><th>Kết quả</th></tr></thead><tbody>${rows.map(s => { const d = new Date(s.ts); return `<tr><td data-l="Ngày">${dm(s.ts)}, ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}</td><td data-l="Bài">${EX[s.ex]?.n || esc(s.ex)}</td><td data-l="Kết quả">${EX[s.ex] ? esc((t => t[0].toUpperCase() + t.slice(1))(say[s.ex](s.m))) : ''}</td></tr>`; }).join('')}</tbody></table>` : '<p class="mut">Chưa có dữ liệu.</p>';
  const recs = async () => { const box = $('#rc'); if (!box) return; let a = []; try { a = await vault.all(); } catch (e) {} if (!$('#rc')) return; a.sort((x, y) => x.ts - y.ts); box.hidden = !a.length; $('#r0').hidden = !!a.length; box.innerHTML = ''; a.forEach(x => { const r = document.createElement('div'); r.innerHTML = `<div><h3></h3><small>${dm(x.ts)}, dài ${mmss(x.pcm.length / D.SR)}</small></div><div class="row"><button type="button">Nghe</button><button type="button" class="link">Xóa</button></div>`; $('h3', r).textContent = x.title; const [p, q] = $$('button', r); p.onclick = () => { stopAudio(); audio = document.createElement('audio'); audio.controls = true; audio.src = URL.createObjectURL(new Blob([D.wav(x.pcm)], { type: 'audio/wav' })); hear(audio); p.replaceWith(audio); audio.play().catch(() => {}); }; q.onclick = async () => { if (!q.dataset.sure) { q.dataset.sure = 1; q.textContent = 'Bấm lần nữa để xóa'; return; } await vault.del(x.id); recs(); }; box.append(r); }); }; recs();
  const ms = t => { $('#ms').textContent = t; };
  $('#ex').onclick = async () => { try { await saveFile(`luyen-giong-${dayKey()}.json`, JSON.stringify(S)); ms('Đã tạo bản sao lưu (không gồm bản ghi âm).'); } catch (e) { ms('Chưa tải được bản sao lưu.'); } };
  $('#im').onclick = () => $('#fi').click();
  $('#fi').onchange = async e => { try { const o = JSON.parse(await e.target.files[0].text()); if (!Array.isArray(o.sessions)) throw 0; const ids = new Set(S.sessions.map(s => s.id)), add = o.sessions.filter(s => s && s.id && s.ts && EX[s.ex] && s.m && !ids.has(s.id)); S.sessions = [...S.sessions, ...add].sort((a, b) => a.ts - b.ts); const sid = new Set(S.scripts.map(s => s.id)); (o.scripts || []).forEach(s => { if (s.id && typeof s.src === 'string' && !sid.has(s.id)) S.scripts.push({ id: String(s.id), title: String(s.title), limit: +s.limit || 10, src: s.src }); }); save(); add.forEach(s => cloud.push(s.id)); go(); $('#ms').textContent = `Đã thêm ${add.length} lượt tập.`; } catch (x) { ms('Tệp này không phải bản sao lưu của app.'); } };
};

/* ---------- Cách đo ---------- */
V['cach-do'] = main => {
  const row = a => `<tr>${a.map((x, i) => `<td data-l="${['Số đo', 'Cách tính', 'Mức app dùng'][i]}">${x}</td>`).join('')}</tr>`;
  main.innerHTML = `<div class="band"><div class="wrap"><h1>Cách app đo và giới hạn</h1><p>App đo âm thanh, không hiểu nội dung bạn nói. Các mức dưới đây là quy ước để luyện tập do app đặt ra, không phải tiêu chuẩn.</p>
    <table class="stack"><thead><tr><th>Số đo</th><th>Cách tính</th><th>Mức app dùng</th></tr></thead><tbody>${[
      ['Tốc độ nói', 'Số âm tiết chia cho thời gian từ tiếng đầu đến tiếng cuối, tính cả chỗ nghỉ. Khi đọc bài có sẵn, âm tiết đếm từ chữ. Khi nói tự do, âm tiết đếm từ âm thanh rồi hiệu chỉnh theo giọng bạn ở bài Đo đầu vào.', 'Đích ban đầu 210 âm tiết/phút, bạn chỉnh được'],
      ['Chỗ ngắt', 'Khoảng độ to rơi xuống dưới ngưỡng nói. Ngưỡng tính theo nền ồn đo trong lúc đếm ngược.', 'Từ 0,25 giây'],
      ['Đứng lại', 'Khoảng lặng dài khi đang nói.', 'Từ 2,5 giây'],
      ['Hụt hơi', 'Hai âm tiết cuối cụm nhỏ hơn trung bình phần trước của cụm.', 'Từ 7 dB'],
      ['Nói dồn', 'Tốc độ của một cụm so với trung vị các cụm trong cùng lượt.', 'Từ 1,3 lần'],
      ['Chỗ ngân dài', 'Âm giữ nguyên cao độ và âm sắc. Có thể là “ờ”, “à”, cũng có thể là từ bạn cố ý kéo dài.', 'Từ 0,45 giây'],
      ['Độ nhấn', 'So từ khóa ở lượt nhấn với chính nó ở lượt đọc đều.', 'Đạt 2 trong 3: lặng 0,15 giây, dài 1,15 lần, to 2 dB']].map(row).join('')}</tbody></table>
    <h2>Đích 210 âm tiết/phút từ đâu ra</h2><p>Nghiên cứu của Pellegrino, Coupé và Marsico (2011) đo được người Việt đọc thành tiếng ở tốc độ bình thường khoảng 5,22 âm tiết/giây, không tính khoảng lặng trên 0,15 giây. App lấy chậm hơn một chút, khoảng 4,4 âm tiết/giây, và dành 20% thời gian để nghỉ: 4,4 × 60 × 0,8 ≈ 211. Đây là cách ước lượng của app cho người nói trước đám đông. Phòng lớn, nhiều vang hoặc nhiều số liệu thì nên chậm hơn.</p>
    ${Object.keys(TIENG.clip).length ? `<h2>Giọng mẫu và phần so sánh</h2><p>Giọng mẫu là giọng máy, giọng nam miền Bắc “Minh Đức” của bộ VieNeu-TTS v3 Turbo. Mỗi câu được nghe lại bằng một bộ nhận dạng tiếng Việt để tìm chỗ đọc sai chữ, rồi chỗ ngắt được đặt về khoảng 0,35 giây ở dấu “/” và 0,8 giây ở dấu “hít”. Ở lượt đọc nhấn, từ khóa của mẫu được app kéo dài và tăng độ to để dễ nhận ra.</p><p>Điểm trên thang 10 cho biết bạn đọc sát mẫu đến đâu. Mẫu luôn được tính ở tốc độ đích bạn đang đặt.</p><table class="stack"><thead><tr><th>Bài đọc</th><th>Trọn điểm</th><th>Trừ điểm khi</th></tr></thead><tbody>${[['Nhịp từng câu, 4 điểm', 'Thời gian đọc câu lệch mẫu không quá 5%', 'Lệch càng nhiều trừ càng nhiều, nhanh gấp 1,45 lần là hết điểm'], ['Ngắt đúng chỗ, 3 điểm', 'Dừng ở mọi dấu ngắt, không dừng giữa cụm', 'Bỏ dấu “hít” hoặc dừng giữa cụm trừ đủ một phần, bỏ dấu “/” trừ nhẹ hơn'], ['Nghỉ cuối câu, 2 điểm', 'Nghỉ từ 0,6 đến 1,8 lần mẫu', 'Dưới 0,25 giây là mất điểm chỗ đó, nghỉ quá lâu thì trừ dần'], ['Giữ hơi cuối cụm, 1 điểm', 'Không cụm nào hụt hơi', 'Một nửa số cụm hụt hơi là hết điểm']].map(a => `<tr>${a.map((t, i) => `<td data-l="${['Bài đọc', 'Trọn điểm', 'Trừ điểm khi'][i]}">${t}</td>`).join('')}</tr>`).join('')}</tbody></table><p>Ở câu nhấn, hai cách nhấn rõ nhất tính 4 điểm mỗi cách, cách còn lại 2 điểm. Ở thang hơi, trọn một hơi 5 điểm, sát thời gian của mẫu 3 điểm, tiếng cuối còn rõ 2 điểm. Cách chia điểm do app đặt ra để bạn theo dõi mình qua các lần tập, không phải thang chấm của hội đồng.</p><p>App so nhịp, thời gian từng câu và chỗ nghỉ của bạn với mẫu, không chấm phát âm. Từ vay mượn được đọc theo lối quen dùng: bitum là “bi tum”, polymer là “pô li me”, PPA là “pê pê a”. Mẫu dùng để tham khảo nhịp, bạn không cần bắt chước giọng.</p>` : ''}
    <h2>Những gì app không đo được</h2><ul><li>Phát âm đúng hay sai, giọng vùng miền, nội dung hay hoặc dở.</li><li>Ánh mắt, dáng đứng, cử chỉ.</li><li>Độ to thật ở cuối phòng. App chỉ so giọng bạn với chính nó trong cùng một lượt.</li><li>Khi phòng ồn hoặc micro tự chỉnh âm lượng (hay gặp ở điện thoại, tai nghe không dây), phần hụt hơi và độ nhấn kém chính xác.</li></ul>
    <p>Nếu bạn khàn tiếng kéo dài hoặc đau khi nói, hãy ngừng tập và đi khám tai mũi họng.</p>
    <h2>Nguồn</h2><ol><li>F. Pellegrino, C. Coupé và E. Marsico, “A cross-language perspective on speech information rate,” <i>Language</i>, tập 87, số 3, tr. 539–558, 2011. Số 5,22 ± 0,08 ở Bảng 1.</li><li>S. Jannedy, “Prosodic focus in Vietnamese,” <i>Interdisciplinary Studies on Information Structure</i>, tập 8, tr. 209–230, 2007. Khảo sát thăm dò về cao độ, độ dài và độ to khi nhấn trong tiếng Việt.</li><li>Howe và Dwyer (2007), <i>Basic Communication Course Annual</i>, tập 19: nhóm sinh viên tập thở bụng giảm lo lắng qua các lần nói. Mới đối chiếu ở phần tóm tắt, chưa đọc toàn văn.</li><li>Giọng mẫu: VieNeu-TTS v3 Turbo của Phạm Nguyễn Ngọc Bảo, giấy phép Apache 2.0, huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo.</li><li>Số liệu mặt đường mát trong bài đọc: lấy từ đề cương đề tài của bạn.</li></ol></div></div>`;
};

/* ================= Điều hướng ================= */
let clean = null;
const route = () => { const h = location.hash.slice(1); return V[h] ? h : 'hom-nay'; };
function go() {
  const r = route(); rec.kill(); stopAudio(); audio = null; onSpace = null; clean?.(); clean = null;
  $('#nav').innerHTML = NAV.map(([h, n, g]) => `<a href="#${h}"${r === h || (g && r.startsWith(g + '-')) ? ' aria-current="page"' : ''}>${n}</a>`).join('');
  const m = $('#main'); m.replaceChildren(); clean = V[r](m) || null; scrollTo(0, 0); $('#nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
addEventListener('hashchange', go);
$('#micoff').onclick = () => { rec.kill(); mic.close(); };
addEventListener('pagehide', () => mic.close());
go(); cloud.init();
self.LG = { S, mic, rec, gm };
}
