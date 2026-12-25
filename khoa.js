/* Mở khóa nội dung bài đọc rồi mới chạy app. Mã chỉ nhập một lần, chìa đã tính được giữ trong máy này. */
(() => {
'use strict';
const KEY = 'luyen-giong-chia', main = document.getElementById('main');
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const APP = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), to64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const store = { get() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }, set(v) { try { localStorage.setItem(KEY, v); } catch (e) {} } };

if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); })).catch(() => {});
navigator.storage?.persist?.().catch(() => {});

let pack = null, khoa = null;
const load = async () => pack ||= await fetch('noi-dung.json').then(r => { if (!r.ok) throw Object.assign(new Error(), { name: 'Net' }); return r.json(); }, () => { throw Object.assign(new Error(), { name: 'Net' }); });
async function derive(code) {
  const p = await load(), k = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  return to64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(p.muoi), iterations: p.vong }, k, 256));
}
async function decrypt(key) {
  const p = await load(), k = await crypto.subtle.importKey('raw', un64(key), 'AES-GCM', false, ['decrypt']);
  khoa = k; return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(p.iv) }, k, un64(p.du_lieu))));
}
function run(content) {
  self.CONTENT = content; self.GIONG = content.GIONG;
  if (content.GIONG) { const g = content.GIONG.goi, ten = f => `giong-${f}.bin?v=${g[f].v}`; self.KHO_GIONG = {   // giọng mẫu cũng được khóa bằng mã, tải khi cần rồi giữ trong máy
    async lay(f) { const r = await fetch(ten(f)); if (!r.ok) throw new Error('mạng'); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(g[f].iv) }, khoa, await r.arrayBuffer()); },
    async co() { try { const c = await caches.open('luyen-giong-tieng'); return (await Promise.all(Object.keys(g).map(f => c.match(ten(f))))).every(Boolean); } catch (e) { return false; } }
  }; }
  main.replaceChildren(); foot.hidden = false;
  const s = document.createElement('script'); s.src = 'app.js'; document.body.append(s);
}
const foot = document.querySelector('footer');
function page(html) { foot.hidden = true; main.innerHTML = `<div class="band"><div class="wrap">${html}</div></div>`; scrollTo(0, 0); }

function install() {
  page(`<h1>Cài lên iPhone</h1><p>Làm một lần, sau đó app mở như ứng dụng thường, không cần mạng.</p>
    <ol class="steps"><li>Mở trang này bằng <b>Safari</b>.</li><li>Chạm nút <b>Chia sẻ</b> (hình vuông có mũi tên đi lên). Nếu không thấy, chạm nút <b>…</b> cạnh thanh địa chỉ rồi chọn Chia sẻ.</li><li>Kéo xuống, chọn <b>Thêm vào MH chính</b>. Nếu có mục <b>Mở dưới dạng ứng dụng web</b> thì bật lên, rồi chạm <b>Thêm</b>.</li><li>Mở app từ biểu tượng mới trên màn hình, <b>nhập mã ở đó</b>.</li></ol>
    <p class="mut">Tên nút có thể hơi khác tùy phiên bản iOS.</p><div class="row"><button type="button" id="here">Dùng ngay trong Safari</button></div>`);
  document.getElementById('here').onclick = () => ask();
}
function ask(note) {
  page(`<h1>Nhập mã mở khóa</h1><p>Bài đọc được khóa vì trích từ tài liệu chưa công bố. Bạn chỉ nhập mã một lần trên mỗi máy.</p>
    <form id="lock" class="lock"><label for="ma">Mã gồm 20 chữ số</label><input id="ma" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="0000 0000 0000 0000 0000" aria-describedby="loi"><p id="loi" class="fix" role="alert"></p><button class="pri">Mở khóa</button></form>`);
  const f = document.getElementById('lock'), i = document.getElementById('ma'), err = document.getElementById('loi'), b = f.querySelector('button'); err.textContent = note || '';
  i.oninput = () => { const d = i.value.replace(/\D/g, '').slice(0, 20), end = i.selectionStart === i.value.length; if (end) i.value = d.replace(/(\d{4})(?=\d)/g, '$1 '); };
  f.onsubmit = async e => {
    e.preventDefault(); const code = i.value.replace(/\D/g, '');
    if (code.length !== 20) { err.textContent = `Mã có 20 chữ số, bạn mới nhập ${code.length}.`; i.focus(); return; }
    b.disabled = true; b.textContent = 'Đang mở…'; err.textContent = '';
    try { const k = await derive(code), c = await decrypt(k); store.set(k); run(c); }
    catch (x) { b.disabled = false; b.textContent = 'Mở khóa'; err.textContent = x.name === 'Net' ? 'Chưa tải được nội dung. Kiểm tra mạng rồi thử lại.' : 'Mã chưa đúng. Kiểm tra lại từng nhóm bốn số.'; i.focus(); }
  };
}
(async () => {
  const k = store.get();
  if (!k) return IOS && !APP ? install() : ask();
  try { run(await decrypt(k)); }
  catch (e) { if (e.name === 'Net') { page('<h1>Chưa tải được bài đọc</h1><p>Kiểm tra mạng rồi mở lại app.</p><div class="row"><button type="button" class="pri" id="re">Thử lại</button></div>'); document.getElementById('re').onclick = () => location.reload(); } else ask('Mã đã đổi hoặc không còn dùng được. Nhập mã mới.'); }
})();
})();
