'use strict';
/* api/_cert.js: sertifikat va yorliqlarning haqiqiyligini tekshirish.
 *
 * Qanday ishlaydi:
 *  - Studiya hujjat chop etishdan oldin shu yerga (api/seen.js: cert_issue) hujjat ma'lumotini yuboradi.
 *  - Server har bir hujjat uchun HMAC belgi (12 ta harf-raqam) hisoblaydi va cert_tok/<belgi> ga yozadi.
 *    Belgini mijoz o'ylab topa olmaydi: u faqat serverda (PARENT_SECRET yoki bot tokeni bilan) hosil bo'ladi.
 *  - Hujjatdagi QR  <sayt>/#/tekshirish/<belgi>  manziliga olib boradi, sahifa cert_check ni chaqiradi.
 *  - Bekor qilingan (revoked) hujjat «haqiqiy emas» deb ko'rsatiladi.
 * Bu fayl «_» bilan boshlangani uchun Vercel'da alohida funksiya hisoblanmaydi (12 ta chegara saqlanadi). */
const crypto = require('crypto');

const KINDS = ['cert', 'win', 'council'];

function clip(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
function secret() { return process.env.PARENT_SECRET || process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_TOKEN || ''; }

/* Hujjat ma'lumotini bir xil ko'rinishga keltiradi (belgi shu ma'lumotdan hisoblanadi) */
function normalize(it) {
  it = it && typeof it === 'object' ? it : {};
  const k = KINDS.indexOf(it.k) >= 0 ? it.k : 'cert';
  return {
    k,
    n: clip(it.n, 90),                 // ism familiya
    c: clip(it.c, 40),                 // sinf yoki fan
    r: it.r === 't' ? 't' : 's',       // o'quvchi / o'qituvchi
    ttl: clip(it.ttl, 90),             // hujjat nomi (FAXRIY YORLIQ, KENGASH A'ZOSI ...)
    why: clip(it.why, 320),            // nima uchun berilgan
    lbl: clip(it.lbl, 120),            // davr (2026–2027 o'quv yili ...)
    d: clip(it.d, 20),                 // berilgan sana
  };
}
function token(it) {
  const n = normalize(it);
  const sec = secret();
  if (!sec) throw new Error('secret');
  const msg = [n.k, n.n.toLowerCase(), n.c.toLowerCase(), n.r, n.ttl, n.why, n.lbl, n.d].join('\u0001');
  return crypto.createHmac('sha256', sec).update('cert|' + msg).digest('hex').slice(0, 12);
}

/* items -> [{ i, t }] va cert_tok ga yozadi. Bir xil hujjat qayta berilsa, belgi o'zgarmaydi. */
async function issue(db, email, items, now) {
  now = now || Date.now();
  const out = [];
  const src = (Array.isArray(items) ? items : []).slice(0, 80);
  for (let i = 0; i < src.length; i++) {
    const n = normalize(src[i]);
    if (!n.n) continue;
    const t = token(n);
    const ref = db.collection('cert_tok').doc(t);
    const old = await ref.get();
    const doc = Object.assign({}, n, { updatedAt: now });
    if (!old.exists) { doc.issuedAt = now; doc.issuedBy = email; doc.revoked = false; doc.views = 0; }
    await ref.set(doc, { merge: true });
    out.push({ i, t });
  }
  return out;
}

/* Ochiq tekshiruv: faqat hujjatning o'zida bor ma'lumot qaytariladi (telefon yoki boshqa shaxsiy ma'lumot yo'q) */
async function check(db, t, now) {
  t = String(t || '').toLowerCase();
  if (!/^[a-f0-9]{12}$/.test(t)) return { ok: false, status: 400, error: 'token' };
  const ref = db.collection('cert_tok').doc(t);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, status: 200, found: false };
  const d = snap.data();
  try { await ref.update({ views: (d.views || 0) + 1, lastViewAt: now || Date.now() }); } catch (e) { /* hisoblagich majburiy emas */ }
  return {
    ok: true, status: 200, found: true, revoked: !!d.revoked,
    doc: { k: d.k, n: d.n, c: d.c, r: d.r, ttl: d.ttl, why: d.why, lbl: d.lbl, d: d.d, issuedAt: d.issuedAt || 0 },
  };
}

async function revoke(db, email, t, on, now) {
  t = String(t || '').toLowerCase();
  if (!/^[a-f0-9]{12}$/.test(t)) return { ok: false, status: 400, error: 'token' };
  const ref = db.collection('cert_tok').doc(t);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, error: 'topilmadi' };
  await ref.update({ revoked: !!on, revokedAt: on ? (now || Date.now()) : 0, revokedBy: on ? email : '' });
  return { ok: true, status: 200, revoked: !!on };
}

async function list(db, limit) {
  const rows = [];
  const snap = await db.collection('cert_tok').get();
  snap.forEach((d) => { const x = d.data(); rows.push({ t: d.id, k: x.k, n: x.n, c: x.c, ttl: x.ttl, d: x.d, issuedAt: x.issuedAt || 0, revoked: !!x.revoked, views: x.views || 0 }); });
  rows.sort((a, b) => (b.issuedAt || 0) - (a.issuedAt || 0));
  return rows.slice(0, limit || 60);
}

module.exports = { normalize, token, issue, check, revoke, list, clip, KINDS };
