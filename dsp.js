/* Bộ đo giọng: nhận âm thanh 16 kHz, trả về nhịp, chỗ ngắt, hơi, độ nhấn.
   Không phụ thuộc giao diện nên chạy được cả trong trình duyệt lẫn Node (để kiểm thử). */
(function (root) {
'use strict';

const SR = 16000;      // tần số lấy mẫu sau khi quy đổi
const HOP = 160;       // 1 khung = 10 ms
const FPS = SR / HOP;  // 100 khung/giây

/* Ngưỡng của app. Đây là quy ước để luyện tập, không phải tiêu chuẩn. */
const CFG = {
  pause: 0.25,      // s, khoảng lặng từ mức này mới tính là một chỗ ngắt
  freeze: 2.5,      // s, lặng lâu hơn mức này khi đang nói thì coi là đứt mạch
  fade: 7,          // dB, cuối cụm nhỏ hơn thân cụm chừng này là hụt hơi
  rush: 1.3,        // lần, cụm nhanh hơn trung vị chừng này là nói dồn
  hold: 0.45,       // s, nguyên âm giữ đều lâu hơn mức này là chỗ ngân (có thể là ờ, à)
  overNoise: 7,     // dB trên nền ồn mới tính là có tiếng
  underPeak: 28,    // dB dưới mức nói to thì không còn là tiếng nói
  minSnr: 15        // dB, dưới mức này kết quả không đáng tin
};

/* ---------- lọc và chia khung ---------- */
function biquad(type, f, q) {
  const w = 2 * Math.PI * f / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
  const a0 = 1 + al, a1 = -2 * c / a0, a2 = (1 - al) / a0;
  b0 /= a0; b1 /= a0; b2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/* Nhận mẫu liên tục, trả ra từng khung 10 ms: db (độ to) và son (độ vang, để đếm âm tiết). */
class Framer {
  constructor() {
    this.hp = biquad('hp', 90, 0.707);
    this.b1 = biquad('hp', 300, 0.707);
    this.b2 = biquad('lp', 2500, 0.707);
    this.n = 0; this.e = 0; this.s = 0;
    this.eh = [0, 0, 0]; this.sh = [0, 0, 0];
  }
  push(x, out) {
    for (let i = 0; i < x.length; i++) {
      const h = this.hp(x[i]), v = this.b2(this.b1(h));
      this.e += h * h; this.s += v * v;
      if (++this.n === HOP) {
        this.eh.shift(); this.eh.push(this.e / HOP);
        this.sh.shift(); this.sh.push(this.s / HOP);
        out(toDb((this.eh[0] + this.eh[1] + this.eh[2]) / 3),
            toDb((this.sh[0] + this.sh[1] + this.sh[2]) / 3));
        this.n = 0; this.e = 0; this.s = 0;
      }
    }
  }
}
const toDb = p => 10 * Math.log10(p + 1e-10);

/* Đổi tần số lấy mẫu của micro về 16 kHz bằng trung bình diện tích. */
class Resampler {
  constructor(from) { this.r = from / SR; this.acc = 0; this.w = 0; }
  push(x) {
    if (this.r === 1) return Float32Array.from(x);
    const out = [];
    for (let i = 0; i < x.length; i++) {
      let left = 1;
      while (left > 0) {
        const need = this.r - this.w, take = Math.min(need, left);
        this.acc += x[i] * take; this.w += take; left -= take;
        if (this.w >= this.r - 1e-9) { out.push(this.acc / this.r); this.acc = 0; this.w = 0; }
      }
    }
    return Float32Array.from(out);
  }
}

function framesOf(pcm) {
  const f = new Framer(), db = [], son = [];
  const x = pcm instanceof Int16Array ? Float32Array.from(pcm, v => v / 32768) : pcm;
  f.push(x, (a, b) => { db.push(a); son.push(b); });
  return { db: Float32Array.from(db), son: Float32Array.from(son) };
}

/* ---------- thống kê nhỏ ---------- */
function pct(arr, p) {
  if (!arr.length) return 0;
  const s = Float32Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
}
const mean = a => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
const sd = a => { const m = mean(a); let s = 0; for (const v of a) s += (v - m) ** 2; return a.length > 1 ? Math.sqrt(s / (a.length - 1)) : 0; };
const median = a => pct(a, 0.5);

/* ---------- tách tiếng nói và khoảng lặng ---------- */
function threshold(db, noiseRef) {
  const peak = pct(db, 0.95);
  let noise = pct(db, 0.05);
  if (noiseRef != null && isFinite(noiseRef)) noise = Math.min(noiseRef, noise + 3);
  else noise = Math.min(noise, peak - 12);
  return { noise, peak, thr: Math.max(noise + CFG.overNoise, peak - CFG.underPeak) };
}

/* Trả về các đoạn nói liền [a, b) tính bằng khung, ngăn nhau bởi khoảng lặng >= gap giây. */
function runsOf(db, thr, gap) {
  const raw = []; let on = false, a = 0;
  for (let i = 0; i < db.length; i++) {
    if (!on && db[i] > thr) { on = true; a = i; }
    else if (on && db[i] < thr - 2) { on = false; if (i - a >= 5) raw.push([a, i]); }
  }
  if (on && db.length - a >= 5) raw.push([a, db.length]);
  const g = Math.round((gap == null ? CFG.pause : gap) * FPS), out = [];
  for (const r of raw) {
    const last = out[out.length - 1];
    if (last && r[0] - last[1] < g) last[1] = r[1]; else out.push([r[0], r[1]]);
  }
  return out.filter(r => r[1] - r[0] >= 12);
}

/* ---------- đếm âm tiết theo đỉnh vang ---------- */
function nucleiOf(son, a, b, peakSon) {
  const n = b - a; if (n < 5) return [];
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let t = 0, c = 0;
    for (let k = -2; k <= 2; k++) { const j = a + i + k; if (j >= 0 && j < son.length) { t += son[j]; c++; } }
    s[i] = t / c;
  }
  const floor = peakSon - 25, DIP = 2, MIN = 9, out = [];
  let hi = -Infinity, hiAt = 0, lo = Infinity, up = true;
  for (let i = 0; i < n; i++) {
    const v = s[i];
    if (up) {
      if (v > hi) { hi = v; hiAt = i; }
      else if (v < hi - DIP) {
        if (hi > floor && (!out.length || hiAt - out[out.length - 1] >= MIN)) out.push(hiAt);
        up = false; lo = v;
      }
    } else {
      if (v < lo) lo = v;
      else if (v > lo + DIP) { up = true; hi = v; hiAt = i; }
    }
  }
  if (up && hi > floor && (!out.length || hiAt - out[out.length - 1] >= MIN)) out.push(hiAt);
  return out.map(i => a + i);
}

/* ---------- cao độ (F0) bằng tự tương quan, mỗi 20 ms ---------- */
function pitchTrack(pcm, runs) {
  const x = new Float32Array(pcm.length >> 1), k = pcm instanceof Int16Array ? 1 / 65536 : 0.5;
  for (let i = 0; i < x.length; i++) x[i] = (pcm[2 * i] + pcm[2 * i + 1]) * k;
  const sr = SR / 2, W = 320, H = 160, L0 = Math.floor(sr / 380), L1 = Math.ceil(sr / 70);
  const N = Math.floor(x.length / H), f0 = new Float32Array(N);
  for (const [a, b] of runs) {
    for (let i = a >> 1; i < b >> 1 && i < N; i++) {
      const o = i * H; if (o + W + L1 + 1 >= x.length) break;
      let e0 = 0; for (let j = 0; j < W; j++) e0 += x[o + j] * x[o + j];
      if (e0 < 1e-6) continue;
      const r = new Float32Array(L1 + 2);
      let eL = 0; for (let j = 0; j < W; j++) eL += x[o + L0 + j] * x[o + L0 + j];
      let best = 0, at = 0;
      for (let L = L0; L <= L1; L++) {
        let c = 0; for (let j = 0; j < W; j++) c += x[o + j] * x[o + L + j];
        r[L] = c / Math.sqrt(e0 * eL + 1e-12);
        if (r[L] > best) { best = r[L]; at = L; }
        eL += x[o + L + W] ** 2 - x[o + L] ** 2;
      }
      if (best < 0.55) continue;
      for (let L = L0 + 1; L < at; L++)   // ưu tiên chu kỳ ngắn để không nhảy xuống một quãng tám
        if (r[L] > 0.9 * best && r[L] >= r[L - 1] && r[L] >= r[L + 1]) { at = L; break; }
      f0[i] = sr / at;
    }
  }
  return f0;
}

/* ---------- phổ 14 dải, mỗi 20 ms ---------- */
const FN = 512, HANN = Float32Array.from({ length: FN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FN));
const COS = Float32Array.from({ length: FN / 2 }, (_, i) => Math.cos(2 * Math.PI * i / FN));
const SIN = Float32Array.from({ length: FN / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / FN));
function fft(re, im) {
  for (let i = 1, j = 0; i < FN; i++) {
    let bit = FN >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= FN; len <<= 1) {
    const h = len >> 1, st = FN / len;
    for (let i = 0; i < FN; i += len) for (let k = 0; k < h; k++) {
      const c = COS[k * st], s = SIN[k * st], p = i + k, q = p + h;
      const xr = re[q] * c - im[q] * s, xi = re[q] * s + im[q] * c;
      re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
    }
  }
}
const NB = 14, EDGES = (() => {
  const mel = f => 1127 * Math.log(1 + f / 700), inv = m => 700 * (Math.exp(m / 1127) - 1);
  const a = mel(120), b = mel(6000);
  return Array.from({ length: NB + 1 }, (_, i) => Math.round(inv(a + (b - a) * i / NB) * FN / SR));
})();
function bandsAt(pcm, o, out) {
  const re = new Float32Array(FN), im = new Float32Array(FN), k = pcm instanceof Int16Array ? 1 / 32768 : 1;
  for (let i = 0; i < FN; i++) re[i] = (pcm[o + i] || 0) * k * HANN[i];
  fft(re, im);
  let m = 0;
  for (let b = 0; b < NB; b++) {
    let e = 0; const lo = EDGES[b], hi = Math.max(lo + 1, EDGES[b + 1]);
    for (let i = lo; i < hi; i++) e += re[i] * re[i] + im[i] * im[i];
    out[b] = 10 * Math.log10(e / (hi - lo) + 1e-7); m += out[b];
  }
  m /= NB; for (let b = 0; b < NB; b++) out[b] -= m;
  return out;
}

/* Chỗ giữ nguyên một âm quá lâu: phổ và cao độ gần như đứng yên. */
function holdsOf(pcm, runs, f0) {
  const out = [], LAG = 3;
  for (const [a, b] of runs) {
    const i0 = a >> 1, i1 = b >> 1, B = [];
    for (let i = i0; i < i1; i++) B.push(bandsAt(pcm, i * 320 - 96 < 0 ? 0 : i * 320 - 96, new Float32Array(NB)));
    let st = -1;
    const end = i => { if (st >= 0 && (i - st + LAG) * 0.02 >= CFG.hold) out.push({ t: (i0 + st - LAG) * 0.02, d: (i - st + LAG) * 0.02 }); st = -1; };
    for (let i = LAG; i < B.length; i++) {
      const p = f0[i0 + i], q = f0[i0 + i - LAG];
      let fl = 0; for (let k = 0; k < NB; k++) fl += Math.abs(B[i][k] - B[i - LAG][k]); fl /= NB;
      const steady = p > 0 && q > 0 && Math.abs(12 * Math.log2(p / q)) < 0.8 && fl < 3.2;
      if (steady) { if (st < 0) st = i; } else end(i);
    }
    end(B.length);
  }
  return out;
}

/* ---------- phân tích trọn một lượt nói ---------- */
/* take: {pcm, db, son, noise}; opt: {syl: số âm tiết của văn bản (nếu có), calib: hệ số riêng của giọng} */
function analyze(take, opt) {
  opt = opt || {};
  const { db, son, pcm } = take, lv = threshold(db, take.noise);
  const res = { ok: false, dur: db.length / FPS, snr: lv.peak - lv.noise, thr: lv.thr, noise: lv.noise, peak: lv.peak };
  const runs = runsOf(db, lv.thr);
  let speechF = 0; for (const r of runs) speechF += r[1] - r[0];
  if (lv.peak < -62 || speechF < 0.6 * FPS) { res.why = 'silent'; return res; }
  if (res.snr < CFG.minSnr) res.noisy = true;
  if (pcm) { let c = 0; for (let i = 0; i < pcm.length; i++) if (pcm[i] > 32000 || pcm[i] < -32000) c++; res.clipped = c > SR * 0.005; }

  const t0 = runs[0][0], t1 = runs[runs.length - 1][1];
  res.ok = true; res.t0 = t0 / FPS; res.t1 = t1 / FPS; res.span = (t1 - t0) / FPS; res.speech = speechF / FPS;
  res.pauses = [];
  for (let i = 1; i < runs.length; i++) res.pauses.push({ t: runs[i - 1][1] / FPS, d: (runs[i][0] - runs[i - 1][1]) / FPS });
  res.pauseShare = 1 - res.speech / res.span;
  res.freezes = res.pauses.filter(p => p.d >= CFG.freeze);

  const sonPk = pct(son.subarray(t0, t1), 0.95), calib = opt.calib || 1;
  const nu = []; res.runs = runs.map(([a, b]) => {
    const k = nucleiOf(son, a, b, sonPk); nu.push(...k);
    const r = { t: a / FPS, d: (b - a) / FPS, n: k.length };
    if (k.length >= 6) {
      const lvls = k.map(i => db[i]), tail = mean(lvls.slice(-2)), body = mean(lvls.slice(0, -2));
      r.drop = body - tail;
    }
    return r;
  });
  res.nuclei = nu.length;
  res.sylEst = Math.round(nu.length * calib);
  res.syl = opt.syl || res.sylEst; res.sylFrom = opt.syl ? 'text' : 'audio';
  res.rate = res.syl / res.span * 60;
  res.art = res.syl / res.speech;
  const scale = nu.length ? res.syl / nu.length : 1;
  res.runs.forEach(r => { r.syl = r.n * scale; r.rate = r.syl / r.d; });

  const longest = res.runs.reduce((m, r) => r.d > m.d ? r : m, res.runs[0]);
  res.longest = { t: longest.t, d: longest.d, syl: Math.round(longest.syl) };
  const fr = res.runs.filter(r => r.drop != null);
  res.fades = fr.filter(r => r.drop >= CFG.fade).map(r => ({ t: r.t, d: r.d, drop: r.drop }));
  res.fadeBase = fr.length; res.fadePct = fr.length ? res.fades.length / fr.length * 100 : null;
  const big = res.runs.filter(r => r.d >= 1.5 && r.n >= 5), med = median(big.map(r => r.rate));
  res.rushes = big.length >= 3 ? big.filter(r => r.rate > CFG.rush * med).map(r => ({ t: r.t, d: r.d, x: r.rate / med })) : [];
  res.dyn = sd(nu.map(i => db[i]));

  if (pcm && opt.voice !== false) {
    const f0 = pitchTrack(pcm, runs), v = [];
    for (const f of f0) if (f > 0) v.push(f);
    if (v.length > 20) {
      res.f0 = median(v);
      res.f0range = 12 * Math.log2(pct(v, 0.9) / pct(v, 0.1));
    }
    res.holds = holdsOf(pcm, runs, f0);
  } else res.holds = [];
  return res;
}

/* Một hơi giữ đều: dùng cho bài xì "s" và ngân "a". */
function sustain(db, noiseRef) {
  const lv = threshold(db, noiseRef), runs = runsOf(db, lv.thr, 0.3);
  if (!runs.length || lv.peak < -62) return null;
  const r = runs.reduce((m, x) => x[1] - x[0] > m[1] - m[0] ? x : m), n = r[1] - r[0];
  const mid = db.subarray(r[0] + Math.round(n * 0.1), r[1] - Math.round(n * 0.1));
  const sm = []; for (let i = 0; i + 20 <= mid.length; i += 20) sm.push(mean(mid.subarray(i, i + 20)));
  return { t: r[0] / FPS, d: n / FPS, wobble: sd(sm) };
}

/* So chỗ ngắt thật với dấu ngắt trong bài. chunks: [{syl, br}] với br = 1 (/) hoặc 2 (//). */
function matchPauses(chunks, res) {
  const total = chunks.reduce((s, c) => s + c.syl, 0), plan = [];
  let acc = 0;
  chunks.forEach((c, i) => { acc += c.syl; if (i < chunks.length - 1) plan.push({ at: acc / total, syl: acc, br: c.br, i }); });
  const got = []; let sp = 0, nu = 0; const all = Math.max(1, res.runs.reduce((s, r) => s + r.n, 0));
  res.runs.forEach((r, i) => { sp += r.d; nu += r.n; if (i < res.runs.length - 1) got.push({ at: sp / res.speech, syl: nu / all * total, d: res.pauses[i].d, t: res.pauses[i].t }); });
  /* Ghép theo thứ tự: đoạn giữa hai dấu ngắt có bao nhiêu âm tiết thì đoạn giữa hai chỗ nghỉ cũng phải nghe được chừng ấy.
     So bằng số âm tiết chứ không bằng thời gian, nên đọc câu nhanh câu chậm vẫn ghép đúng. */
  const P = plan.length, G = got.length, W = 9, used = new Set(), sy = i => i < 0 ? 0 : i >= P ? total : plan[i].syl, gy = j => j < 0 ? 0 : j >= G ? total : got[j].syl;
  const cost = new Map([['-1,-1', 0]]), from = new Map(), miss = i => plan[i].br === 2 ? 1.5 : 0.9;
  const step = (i, j) => {
    let best = Infinity, who = null;
    for (let p = i - 1, m = 0; p >= -1 && p >= i - W; p--) {
      for (let q = j - 1, x = 0; q >= -1 && q >= j - W; q--) {
        const c0 = cost.get(p + ',' + q);
        if (c0 != null) { const c = c0 + m + x + Math.max(0, Math.abs((sy(i) - sy(p)) - (gy(j) - gy(q))) - 0.8) * 0.8; if (c < best) { best = c; who = [p, q]; } }
        if (q >= 0) x += got[q].d >= 0.5 ? 1.2 : 0.9;
      }
      if (p >= 0) m += miss(p);
    }
    if (who) { cost.set(i + ',' + j, best); from.set(i + ',' + j, who); }
  };
  for (let i = 0; i < P; i++) for (let j = 0; j < G; j++) step(i, j);
  step(P, G);
  for (let k = from.get(P + ',' + G); k && k[0] >= 0 && k[1] >= 0; k = from.get(k[0] + ',' + k[1])) { plan[k[0]].hit = got[k[1]]; used.add(k[1]); }
  const extra = got.filter((_, i) => !used.has(i)).map(g => {
    let a = 0, k = 0; while (k < chunks.length - 1 && a + chunks[k].syl < g.syl) a += chunks[k++].syl;
    return { t: g.t, d: g.d, chunk: k };
  });
  return { planned: plan.length, hit: plan.filter(p => p.hit).length, hits: plan.map(p => p.hit || null),
           longPlanned: plan.filter(p => p.br === 2).length, longHit: plan.filter(p => p.br === 2 && p.hit).length,
           missed: plan.filter(p => !p.hit).map(p => p.i), extra };
}

/* Lúc bắt đầu và kết thúc của từng cụm trong bản thu. Neo ở các dấu ngắt đã khớp, giữa hai neo thì chia theo số âm tiết. */
function chunkTimes(chunks, res, m) {
  const total = chunks.reduce((s, c) => s + c.syl, 0), n = chunks.length, last = res.runs[res.runs.length - 1];
  const at = s => { for (const r of res.runs) { if (s <= r.d) return r.t + s; s -= r.d; } return last.t + last.d; };   // giây nói thứ s rơi vào lúc nào
  const cum = []; chunks.reduce((s, c) => (cum.push(s + c.syl), s + c.syl), 0);
  const anchor = [[0, 0]]; m.hits.forEach((h, i) => { if (h) anchor.push([cum[i], h.at * res.speech]); }); anchor.push([total, res.speech]);
  const out = chunks.map(() => [0, 0, true]); out[0][0] = res.runs[0].t; out[n - 1][1] = last.t + last.d;
  for (let i = 0; i < n - 1; i++) {
    const h = m.hits[i]; if (h) { out[i][1] = h.t; out[i + 1][0] = h.t + h.d; continue; }
    const k = anchor.findIndex(a => a[0] > cum[i]), [s0, v0] = anchor[k - 1], [s1, v1] = anchor[k], t = at(v0 + (cum[i] - s0) / (s1 - s0) * (v1 - v0));
    out[i][1] = out[i + 1][0] = t; out[i][2] = false;   // không có chỗ nghỉ ở đây, mốc chỉ là ước lượng
  }
  return out;
}

/* ---------- chấm điểm trên thang 10 so với giọng mẫu ---------- */
/* Ghép từng câu: T là mốc từng cụm của mẫu, k là tốc độ phát của mẫu, me là mốc từng cụm của người đọc */
function pairSentences(chunks, T, k, me) {
  const n = chunks.length, out = []; let i0 = 0;
  chunks.forEach((ch, i) => {
    if (ch.br !== 2 && i < n - 1) return;
    const A = T[i0][0], B = T[i][1], a = me[i0][0], b = me[i][1], het = i === n - 1;
    out.push({ i0, i, syl: chunks.slice(i0, i + 1).reduce((x, c) => x + c.syl, 0), A, B, a, b, dm: (B - A) / k, db: b - a, nm: het ? null : (T[i + 1][0] - B) / k, nb: het ? null : me[i + 1][0] - b }); i0 = i + 1;
  });
  out.forEach(q => { q.v = q.dm / q.db; });
  return out;
}
/* Lệch tới 5% coi như bằng mẫu, lệch khoảng 1,45 lần thì hết điểm */
const nearTempo = v => clampN(1 - (Math.abs(Math.log(v)) - 0.05) / 0.33, 0, 1);
/* Nghỉ cuối câu: dưới 0,25 giây là không nghỉ; từ 0,6 đến 1,8 lần mẫu là đủ; dài quá thì giảm dần */
const nearRest = (d, m) => d < 0.25 ? 0 : d < 0.6 * m ? 0.3 + 0.7 * (d - 0.25) / Math.max(0.01, 0.6 * m - 0.25) : d <= 1.8 * m ? 1 : clampN(1 - (d - 1.8 * m) / 2.5, 0, 1);
const tenth = x => Math.round(x * 10) / 10;
const total10 = p => ({ parts: p.map(([k, max, v]) => ({ k, max, d: tenth(max * v) })), d: tenth(p.reduce((s, [, max, v]) => s + tenth(max * v), 0)) });
function scoreRead(chunks, cau, m, fadePct) {
  const wsum = (a, w, v) => a.reduce((s, q) => s + w(q) * v(q), 0) / Math.max(1e-9, a.reduce((s, q) => s + w(q), 0));
  const sot = m.missed.reduce((s, i) => s + (chunks[i].br === 2 ? 1 : 0.6), 0), nghi = cau.filter(q => q.nb != null);
  const co = fadePct != null;
  return total10([['nhip', co ? 4 : 5, wsum(cau, q => q.syl, q => nearTempo(q.v))],
    ['ngat', 3, clampN(1 - (sot + m.extra.length) / Math.max(4, m.planned), 0, 1)],
    ['nghi', 2, nghi.length ? wsum(nghi, () => 1, q => nearRest(q.nb, q.nm)) : 1],
    ...(co ? [['hoi', 1, clampN(1 - fadePct / 50, 0, 1)]] : [])]);
}
/* Đọc nhấn: z = [lặng, độ dài, dB] của mẫu. Hai cách nhấn rõ nhất được tính nặng hơn, vì bài tập chỉ đòi hai trong ba cách */
function scoreEmphasis(m, z) {
  const f = (v, o, dat, mau) => v >= mau ? 1 : v >= dat ? 0.7 + 0.3 * (v - dat) / Math.max(1e-6, mau - dat) : clampN(0.7 * (v - o) / (dat - o), 0, 0.7), gap = Math.max(m.before, m.after);
  const c = [['lang', f(gap, 0, 0.15, clampN(z[0], 0.3, 0.5)) * (gap > 1.5 ? 0.6 : 1)], ['dai', f(m.stretch, 1, 1.15, clampN(z[1], 1.25, 1.6))], ['to', f(m.gain, 0, 2, clampN(z[2], 3, 6))]];
  return total10(c.sort((a, b) => b[1] - a[1]).map(([k, v], i) => [k, i < 2 ? 4 : 2, v]));
}
/* Một hơi, một ý: trọn hơi 5 điểm, sát thời gian của mẫu 3 điểm, giữ được tiếng cuối 2 điểm */
const scoreBreath = (breaks, dur, mau, drop) => total10([['tron', 5, clampN(1 - 0.7 * breaks, 0, 1)], ['nhip', 3, nearTempo(mau / dur)], ['cuoi', 2, clampN(1 - (drop - 5) / 5, 0, 1)]]);

/* ---------- so hai lượt đọc cùng câu: đọc đều và đọc nhấn ---------- */
const clampN = (x, a, b) => Math.min(b, Math.max(a, x));
function speechFrames(take) {   // bỏ khoảng lặng >= 120 ms để hai lượt khớp nhau theo tiếng
  const lv = threshold(take.db, take.noise), runs = runsOf(take.db, lv.thr, 0.12), idx = [];
  for (const [a, b] of runs) for (let i = a >> 1; i < b >> 1; i++) idx.push(i);
  return { idx, runs, lv, B: idx.map(i => bandsAt(take.pcm, Math.max(0, i * 320 - 96), new Float32Array(NB))) };
}
function dtw(A, B) {
  const n = A.length, m = B.length, w = Math.max(Math.abs(n - m) + 10, Math.round(Math.max(n, m) * 0.25));
  const D = new Float32Array((n + 1) * (m + 1)).fill(1e30), S = new Uint8Array((n + 1) * (m + 1)), W = m + 1;
  D[0] = 0;
  for (let i = 1; i <= n; i++) {
    const c = i * m / n, j0 = Math.max(1, Math.floor(c - w)), j1 = Math.min(m, Math.ceil(c + w));
    for (let j = j0; j <= j1; j++) {
      let d = 0; for (let k = 0; k < NB; k++) d += Math.abs(A[i - 1][k] - B[j - 1][k]);
      const a = D[(i - 1) * W + j - 1], b = D[(i - 1) * W + j] + d * 0.15, e = D[i * W + j - 1] + d * 0.15;
      let v = a, s = 0; if (b < v) { v = b; s = 1; } if (e < v) { v = e; s = 2; }
      D[i * W + j] = v + d; S[i * W + j] = s;
    }
  }
  const map = new Int32Array(n).fill(-1); let i = n, j = m;
  while (i > 0 && j > 0) { map[i - 1] = j - 1; const s = S[i * W + j]; if (s === 0) { i--; j--; } else if (s === 1) i--; else j--; }
  return map;
}
/* from, to: vị trí âm tiết của từ khóa trong câu (nửa khoảng), total: tổng âm tiết */
function compareEmphasis(flat, emph, from, to, total) {
  const A = speechFrames(flat), B = speechFrames(emph);
  if (A.idx.length < 25 || B.idx.length < 25) return null;
  const map = dtw(A.B, B.B), nA = A.idx.length, nB = B.idx.length;
  /* Từ khóa ở lượt đều: đếm theo đỉnh âm tiết. Sang lượt nhấn: dò theo âm sắc, rồi nếu sát đó có khoảng lặng thì mép từ khóa chính là mép khoảng lặng. */
  const nucs = (tk, S) => { const pk = pct(tk.son, 0.95); return S.runs.flatMap(([x, y]) => nucleiOf(tk.son, x, y, pk)); }, nuc = nucs(flat, A), nucB = nucs(emph, B);
  const edge = k => {
    if (k <= 0) return 0; if (k >= total) return nA; if (nuc.length < 4) return Math.round(k / total * nA);
    const q = k / total * nuc.length, j = clampN(Math.round(q), 1, nuc.length - 1), t = (nuc[j - 1] + nuc[j]) / 2 / 2, i = A.idx.findIndex(v => v >= t); return i < 0 ? nA : i;
  };
  const a0 = Math.min(edge(from), nA - 2), a1 = Math.max(a0 + 1, edge(to));
  let b0 = Math.max(0, map[a0]), b1 = a1 >= nA ? nB : Math.max(b0 + 1, map[a1]);
  const gaps = B.runs.slice(1).map((r, i) => [B.runs[i][1] / FPS, r[0] / FPS]).filter(([x, y]) => y - x >= 0.15), NEAR = 0.3;
  const sylB = t => nucB.filter(i => i < t * FPS).length / Math.max(1, nucB.length) * total;   // đọc tới giây t thì được bao nhiêu âm tiết
  const snap = (t, k) => gaps.filter(([x, y]) => t > x - NEAR && t < y + NEAR).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0] || gaps.map(g => [Math.abs(sylB(g[0]) - k), g]).filter(q => q[0] <= 0.7).sort((p, q) => p[0] - q[0])[0]?.[1];
  const g0 = from > 0 ? snap(B.idx[b0] * 0.02, from) : null, g1 = to < total ? snap(B.idx[Math.min(nB - 1, b1)] * 0.02, to) : null;
  if (g0) { const i = B.idx.findIndex(v => v * 0.02 >= g0[1] - 0.02); if (i >= 0 && i < b1 - 4) b0 = i; }
  if (g1 && g1 !== g0) { const i = B.idx.findIndex(v => v * 0.02 >= g1[0] - 0.001); if (i > b0 + 4) b1 = i; }
  const lvl = (S, tk, i0, i1) => { const v = []; for (let i = i0; i < i1; i++) v.push(tk.db[Math.min(tk.db.length - 1, S.idx[i] * 2)]); return v.length ? pct(v, 0.7) : 0; };
  const rest = (S, tk, i0, i1, n) => { const v = []; for (let i = 0; i < n; i++) if (i < i0 || i >= i1) v.push(tk.db[Math.min(tk.db.length - 1, S.idx[i] * 2)]); return v.length ? pct(v, 0.7) : 0; };
  const gain = (lvl(B, emph, b0, b1) - rest(B, emph, b0, b1, nB)) - (lvl(A, flat, a0, a1) - rest(A, flat, a0, a1, nA));
  const share = (a, b, n) => (b - a) / Math.max(1, n - (b - a));
  const stretch = share(b0, b1, nB) / share(a0, a1, nA);
  const tB0 = B.idx[b0] * 0.02, tB1 = B.idx[Math.min(nB - 1, b1)] * 0.02;
  const before = g0 ? g0[1] - g0[0] : 0, after = g1 && g1 !== g0 ? g1[1] - g1[0] : 0;
  const cues = { loud: gain >= 2, long: stretch >= 1.15, pause: before >= 0.15 || after >= 0.15 };
  return { gain, stretch, before, after, cues, pass: cues.loud + cues.long + cues.pause >= 2,
           flat: { t0: A.idx[a0] * 0.02, t1: A.idx[Math.min(nA - 1, a1)] * 0.02 }, emph: { t0: tB0, t1: tB1 } };
}

/* ---------- đếm âm tiết tiếng Việt từ chữ viết ---------- */
const D0 = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
function read3(n, full) {
  const h = Math.floor(n / 100), t = Math.floor(n % 100 / 10), u = n % 10, o = [];
  if (h || full) o.push(D0[h], 'trăm');
  if (t > 1) { o.push(D0[t], 'mươi'); if (u === 1) o.push('mốt'); else if (u === 5) o.push('lăm'); else if (u) o.push(D0[u]); }
  else if (t === 1) { o.push('mười'); if (u === 5) o.push('lăm'); else if (u) o.push(D0[u]); }
  else if (u) { if (h || full) o.push('linh'); o.push(D0[u]); }
  return o;
}
function readInt(s) {
  s = s.replace(/^0+(?=\d)/, ''); if (s === '0') return ['không'];
  if (s.length > 12) return [...s].map(c => D0[+c]);
  const g = []; while (s.length) { g.unshift(+s.slice(-3)); s = s.slice(0, -3); }
  const U = ['', 'nghìn', 'triệu', 'tỷ'], o = [];
  g.forEach((n, i) => { if (n) { o.push(...read3(n, i > 0)); const u = U[g.length - 1 - i]; if (u) o.push(u); } });
  return o;
}
function readNumber(tok) {
  let [a, b] = tok.replace(/\.(?=\d{3}(\D|$))/g, '').split(/[.,]/);
  const o = readInt(a);
  if (b) { o.push('phẩy'); if (b[0] === '0' || b.length > 2) o.push(...[...b].map(c => D0[+c])); else o.push(...readInt(b)); }
  return o;
}
const UNIT = [[/°\s?C/g, ' độ xê '], [/%/g, ' phần trăm '], [/m²|m2\b/g, ' mét vuông '], [/m³|m3\b/g, ' mét khối '],
  [/\bMPa\b/g, ' mê ga pát can '], [/\bkPa\b/g, ' ki lô pát can '], [/\bkN\b/g, ' ki lô niu tơn '], [/\bmm\b/g, ' mi li mét '], [/\bcm\b/g, ' xăng ti mét '], [/\bkm\b/g, ' ki lô mét ']];
const plain = s => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const VN = /^(ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(ch|ng|nh|[cmnpt])?$/;
function wordSyl(w) {
  const t = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!t) return 0;
  if (/\d/.test(t)) {
    let n = 0;
    for (const p of t.match(/\d[\d.,]*\d|\d|\p{L}+/gu) || []) n += /\d/.test(p) ? readNumber(p).length : /^\p{Lu}+$/u.test(p) ? [...p].length : wordSyl(p);
    return n;
  }
  if (/[-–/]/.test(t)) return t.split(/[-–/]/).reduce((s, p) => s + wordSyl(p), 0);
  const p = plain(t);
  if (VN.test(p)) return 1;
  if (/^\p{Lu}{2,6}$/u.test(t)) return [...t].length;
  const g = p.replace(/([^aeiouy])e$/, '$1').match(/[aeiouy]+/g);
  return g ? g.length : Math.max(1, p.length);
}
function sylCount(text) {
  let s = ' ' + text + ' ';
  for (const [r, v] of UNIT) s = s.replace(r, v);
  return s.split(/\s+/).reduce((n, w) => n + wordSyl(w), 0);
}

/* ---------- đọc bài có dấu: "/" ngắt, "//" lấy hơi, *từ khóa* ---------- */
function parseMarked(src) {
  const words = []; let em = false;
  src.replace(/\r/g, '').split(/\n+/).filter(l => l.trim()).forEach(line => {
    const toks = line.replace(/\*/g, ' * ').replace(/\/\/?/g, (m, i, s) => m === '/' && /\d/.test(s[i - 1] || '') && /\d/.test(s[i + 1] || '') ? m : ` ${m} `).trim().split(/\s+/);
    for (const k of toks) {
      const last = words[words.length - 1];
      if (k === '*') { em = !em; continue; }
      if (k === '/' || k === '//') { if (last) last.br = Math.max(last.br, k.length); continue; }
      if (!/[\p{L}\p{N}%°]/u.test(k)) { if (last) last.w += (/^[–—-]$/.test(k) ? ' ' : '') + k; continue; }
      words.push({ w: k, em, br: 0, nl: false });
    }
    if (words.length) { const l = words[words.length - 1]; l.nl = true; l.br = 2; }
    em = false;
  });
  return words;
}
function toChunks(words) {
  const out = []; let cur = [], para = 0;
  const flush = br => { if (cur.length) { const syl = sylCount(cur.map(w => w.w).join(' ')); out.push({ words: cur, syl: Math.max(1, syl), br, para }); } cur = []; };
  words.forEach((w, i) => { cur.push(w); if (w.br || i === words.length - 1) { flush(w.br || 2); if (w.nl) para++; } });
  return out;
}
const toMarked = words => {
  let s = '', em = false;
  words.forEach((w, i) => {
    if (w.em && !em) s += '*';
    s += w.w; const nx = words[i + 1];
    em = w.em; if (em && (!nx || !nx.em || w.br)) { s += '*'; em = false; }
    if (w.br) s += w.br === 2 ? ' //' : ' /';
    s += w.nl ? '\n' : ' ';
  });
  return s.trim();
};
/* Tự chia một văn bản thường thành cụm vừa hơi. max: số âm tiết tối đa mỗi cụm. */
const LINK = new Set('và nhưng mà để do vì nên khi nếu thì trong với cho từ theo bằng tại là được bị sau trước giữa gồm hoặc đồng còn cũng như đến'.split(' '));
function autoMark(text, max) {
  max = max || 16;
  if (/\/|\*/.test(text.replace(/(\d)\/(?=\d)/g, '$1'))) return parseMarked(text);
  const words = parseMarked(text);
  words.forEach(w => { if (/[.!?…]["”»)]*$/.test(w.w)) w.br = 2; else if (/[,;:]["”»)]*$/.test(w.w)) w.br = Math.max(w.br, 1); });
  const tidy = () => {       // gộp cụm quá ngắn vào cụm sau
    let n = 0;
    words.forEach((w, i) => { n += wordSyl(w.w); if (w.br === 1 && n < 3 && i < words.length - 1 && !w.nl) w.br = 0; if (w.br) n = 0; });
  };
  tidy();
  const split = (a, b) => {
    const syl = words.slice(a, b + 1).map(w => wordSyl(w.w)), tot = syl.reduce((x, y) => x + y, 0);
    if (tot <= max) return;
    let best = -1, cost = 1e9, acc = 0;
    for (let i = a; i < b; i++) {
      acc += syl[i - a]; if (acc < 4 || tot - acc < 4) continue;
      const link = LINK.has(words[i + 1].w.toLowerCase()) && !LINK.has(words[i].w.toLowerCase());
      const c = Math.abs(acc - tot / 2) + (link ? 0 : 7) + (LINK.has(words[i].w.toLowerCase()) ? 9 : 0);
      if (c < cost) { cost = c; best = i; }
    }
    if (best < 0) return;
    words[best].br = 1; split(a, best); split(best + 1, b);
  };
  let a = 0; words.forEach((w, i) => { if (w.br || i === words.length - 1) { split(a, i); a = i + 1; } });
  let st = 0, prev = -1;      // đuôi câu chỉ còn một, hai tiếng thì nối vào cụm trước
  words.forEach((w, i) => {
    if (!w.br && i < words.length - 1) return;
    const n = words.slice(st, i + 1).reduce((x, y) => x + wordSyl(y.w), 0);
    if (n < 3 && prev >= 0 && words[prev].br === 1) words[prev].br = 0;
    prev = i; st = i + 1;
  });
  words.forEach((w, i) => { if (/\d/.test(w.w)) { w.em = true; const nx = words[i + 1]; if (nx && !w.br && /^(%|°C|m²|độ|phần|năm|tháng|mm|MPa|lần)/.test(nx.w)) nx.em = true; } });
  return words;
}

/* ---------- xuất WAV để nghe lại ---------- */
function wav(pcm) {
  const b = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(b), s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  new Int16Array(b, 44).set(pcm);
  return b;
}

const API = { SR, HOP, FPS, CFG, pairSentences, scoreRead, scoreEmphasis, scoreBreath, Framer, Resampler, framesOf, pct, mean, sd, median, threshold, runsOf, nucleiOf, analyze, sustain,
  matchPauses, chunkTimes, compareEmphasis, sylCount, wordSyl, readNumber, parseMarked, toChunks, toMarked, autoMark, wav };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.DSP = API;
})(typeof self !== 'undefined' ? self : this);
