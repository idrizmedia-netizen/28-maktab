'use strict';
/* api/_vote.js: O'quvchilar kengashi saylovi (Telegram bot orqali onlayn ovoz berish).
 *
 * Tartib (maktab bilan kelishilgan deb qabul qilingan):
 *  - Saylov = bitta yo'nalish uchun nomzodlar ro'yxati (kg_polls/<id>). Ovoz berish huquqi sinflar bo'yicha belgilanadi.
 *  - «Botga yuborish» bosilganda har bir huquqli o'quvchi uchun BIR bulletin (kg_ballots/<saylov>_<kalit>) yaratiladi
 *    va o'quvchining bazadagi telefon raqamiga ulangan Telegram hisobiga nomzodlar tugmalari yuboriladi.
 *  - Bir o'quvchi — bir ovoz: bulletin tranzaksiyada «ovoz berilgan» deb belgilanadi, qayta ovoz berib bo'lmaydi.
 *  - Ovozni faqat bulletin yuborilgan Telegram hisobi (chatId) bera oladi.
 *  - Natijani faqat admin ko'radi; kim kimga ovoz bergani platformada ko'rsatilmaydi (faqat jami sonlar).
 * ESLATMA: bot ota-onaning raqamiga ulangan, shuning uchun bulletin o'quvchining ro'yxatdagi raqami egasiga boradi.
 * Fayl «_» bilan boshlangani uchun alohida Vercel funksiyasi emas. */
const crypto = require('crypto');

function clip(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
function nameKey(s) { return String(s || '').toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/\s+/g, ' ').trim(); }
function normClass(c) {
  c = String(c || '').trim(); if (!c) return c;
  const n = /^(\d{1,2})\s*-?\s*(?:sinf|класс)?$/i.exec(c);      // «9-sinf» yoki «9» -> «9» (butun parallel)
  if (n) return n[1];
  const m = /^(\d{1,2})\s*-?\s*([A-Za-zА-Яа-яЎўҚқҒғҲҳ']+)$/.exec(c);
  return m ? m[1] + '-' + m[2].toUpperCase() : c;
}
function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 9) d = '998' + d; else if (d.length === 13 && d.indexOf('8998') === 0) d = d.slice(1);
  return d;
}
/* Sinf saylov ro'yxatiga to'g'ri keladimi: «9» butun parallel (9-A, 9-B...), «9-A» faqat shu sinf */
function classMatch(list, cls) {
  if (!list || !list.length) return true;
  const c = normClass(cls), par = (/^(\d{1,2})/.exec(c) || [])[1] || '';
  return list.some((x) => x === c || (/^\d{1,2}$/.test(x) && x === par));
}
function ballotKey(pollId, name, cls) {
  return crypto.createHash('sha1').update(pollId + '|' + nameKey(name) + '|' + normClass(cls)).digest('hex').slice(0, 8);
}
function newPollId() { return 'p' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'); }

async function createPoll(db, email, b, now) {
  now = now || Date.now();
  const cands = (Array.isArray(b.cands) ? b.cands : []).map((x) => ({ n: clip(x && x.n, 80), c: clip(x && x.c, 20) })).filter((x) => x.n);
  const seen = {}; const uniq = [];
  cands.forEach((x) => { const k = nameKey(x.n) + '|' + normClass(x.c); if (!seen[k]) { seen[k] = 1; uniq.push(x); } });
  if (uniq.length < 2) return { ok: false, status: 400, error: 'Kamida 2 ta nomzod kerak' };
  if (uniq.length > 40) return { ok: false, status: 400, error: 'Nomzodlar 40 tadan oshmasin' };
  const title = clip(b.title, 100);
  if (!title) return { ok: false, status: 400, error: 'Saylov nomini yozing' };
  const id = newPollId();
  const poll = {
    id, title, dir: clip(b.dir, 60), school: clip(b.school, 80),
    classes: (Array.isArray(b.classes) ? b.classes : []).map((c) => normClass(clip(c, 20))).filter(Boolean).slice(0, 40),
    cands: uniq.map((x, i) => ({ i, n: x.n, c: x.c })),
    status: 'open', createdAt: now, createdBy: email, sentAt: 0,
    web: false,   // true bo'lsa, saytdagi «Ovoz berish» tugmasi shu saylov uchun ishlaydi (kg_poll_web)
  };
  await db.collection('kg_polls').doc(id).set(poll);
  return { ok: true, status: 200, poll };
}

function eligible(roster, poll) {
  const seen = {}, out = [];
  (roster || []).forEach((s) => {
    if (!s || !s.name) return;
    if (!classMatch(poll.classes, s.cls)) return;
    const k = ballotKey(poll.id, s.name, s.cls);
    if (seen[k]) return; seen[k] = 1;
    out.push({ k, name: s.name, cls: s.cls || '', phone: normPhone(s.phone) });
  });
  return out;
}

function keyboard(poll, vk) {
  return { inline_keyboard: poll.cands.map((c) => [{ text: c.n + (c.c ? ' (' + c.c + ')' : ''), callback_data: 'kv|' + poll.id + '|' + c.i + '|' + vk }]) };
}

/* deps: { db, tgApi, t, normLang } */
async function sendPoll(deps, pollId, roster, only) {
  const { db, tgApi, t, normLang } = deps;
  const ps = await db.collection('kg_polls').doc(pollId).get();
  if (!ps.exists) return { ok: false, status: 404, error: 'topilmadi' };
  const poll = ps.data();
  if (poll.status !== 'open') return { ok: false, status: 400, error: 'Saylov yopilgan' };
  const res = { ok: true, status: 200, eligible: 0, sent: 0, nolink: 0, nophone: 0, failed: 0, skipped: 0 };
  const list = eligible(roster, poll);
  res.eligible = list.length;
  for (const v of list) {
    const bref = db.collection('kg_ballots').doc(poll.id + '_' + v.k);
    const bs = await bref.get();
    const b = bs.exists ? bs.data() : null;
    if (b && (b.voted || (only !== 'all' && b.sentAt))) { res.skipped++; continue; }
    if (v.phone.length !== 12) { res.nophone++; continue; }
    const ls = await db.collection('telegram_links').doc(v.phone).get();
    const chatId = ls.exists ? ls.data().chatId : '';
    if (!chatId) { res.nolink++; continue; }
    const lang = normLang(ls.data().lang);
    const who = v.name + (v.cls ? ', ' + t(lang, 'cls_sfx', { c: v.cls }) : '');
    const r = await tgApi('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: t(lang, 'kv_ask', { title: esc(poll.title), who: esc(who) }), reply_markup: keyboard(poll, v.k) });
    if (r && r.ok) {
      await bref.set({ pollId: poll.id, vk: v.k, name: v.name, cls: v.cls, phone: v.phone, chatId, sentAt: Date.now(), voted: false }, { merge: true });
      res.sent++;
    } else res.failed++;
  }
  try { await db.collection('kg_polls').doc(poll.id).update({ sentAt: Date.now() }); } catch (e) { /* muhim emas */ }
  return res;
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/* Telegram tugmasi bosilganda: kv|<saylov>|<nomzod indeksi>|<kalit> */
async function castVote(db, p, now) {
  const ps = await db.collection('kg_polls').doc(String(p.pollId || '')).get();
  if (!ps.exists) return { status: 'notfound' };
  const poll = ps.data();
  if (poll.status !== 'open') return { status: 'closed' };
  const cand = poll.cands.filter((c) => c.i === +p.idx)[0];
  if (!cand) return { status: 'notfound' };
  if (!/^[a-f0-9]{8}$/.test(String(p.vk || ''))) return { status: 'denied' };
  const bref = db.collection('kg_ballots').doc(poll.id + '_' + p.vk);
  let result = { status: 'denied' };
  await db.runTransaction(async (tx) => {
    const bs = await tx.get(bref);
    if (!bs.exists) { result = { status: 'denied' }; return; }
    const b = bs.data();
    if (String(b.chatId) !== String(p.chatId)) { result = { status: 'denied' }; return; }
    if (b.voted) { result = { status: 'already', who: b.name, cls: b.cls }; return; }
    tx.update(bref, { voted: true, cand: cand.i, votedAt: now || Date.now() });
    result = { status: 'ok', who: b.name, cls: b.cls, cand };
  });
  return result;
}

async function tally(db, poll) {
  const counts = {}; poll.cands.forEach((c) => { counts[c.i] = 0; });
  let sent = 0, voted = 0;
  const snap = await db.collection('kg_ballots').where('pollId', '==', poll.id).get();
  snap.forEach((d) => { const b = d.data(); sent++; if (b.voted) { voted++; if (counts[b.cand] != null) counts[b.cand]++; } });
  return { counts, sent, voted };
}

async function listPolls(db) {
  const snap = await db.collection('kg_polls').get();
  const polls = []; snap.forEach((d) => polls.push(d.data()));
  polls.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const out = [];
  for (const p of polls.slice(0, 20)) {
    const tl = await tally(db, p);
    out.push({ id: p.id, title: p.title, dir: p.dir, school: p.school, classes: p.classes, status: p.status, web: !!p.web, createdAt: p.createdAt, sentAt: p.sentAt || 0, sent: tl.sent, voted: tl.voted, cands: p.cands.map((c) => ({ i: c.i, n: c.n, c: c.c, votes: tl.counts[c.i] || 0 })) });
  }
  return out;
}

async function setStatus(db, id, status) {
  const ref = db.collection('kg_polls').doc(String(id || ''));
  const s = await ref.get();
  if (!s.exists) return { ok: false, status: 404, error: 'topilmadi' };
  await ref.update({ status: status === 'closed' ? 'closed' : 'open', closedAt: status === 'closed' ? Date.now() : 0 });
  return { ok: true, status: 200 };
}

async function removePoll(db, id) {
  id = String(id || '');
  const snap = await db.collection('kg_ballots').where('pollId', '==', id).get();
  const refs = []; snap.forEach((d) => refs.push(d.ref));
  for (const r of refs) await r.delete();
  await db.collection('kg_polls').doc(id).delete();
  return { ok: true, status: 200 };
}

/* ===== Saytdan onlayn ovoz berish =====
 * Admin saylovga «Saytda ovoz berishni ochish» ni bossa (poll.web = true), saytdagi #/ovoz sahifasida «Ovoz berish» tugmasi chiqadi.
 * Tugma botga t.me/<bot>?start=ov_<saylov> bilan olib boradi; bot Telegramga ulangan raqam bo'yicha shu odamga tegishli
 * o'quvchilarni topib, har biriga BIR bulletin yuboradi (qolgan qoidalar avvalgidek: bir o'quvchi — bir ovoz). */
async function setWeb(db, id, on) {
  const ref = db.collection('kg_polls').doc(String(id || ''));
  const s = await ref.get();
  if (!s.exists) return { ok: false, status: 404, error: 'topilmadi' };
  await ref.update({ web: !!on, webAt: on ? Date.now() : 0 });
  return { ok: true, status: 200 };
}
/* Ochiq sahifa uchun: faqat ochiq va saytdan ruxsat berilgan saylovlar; nomzod ismlari va shaxsiy ma'lumot qaytarilmaydi */
async function publicOpen(db) {
  const snap = await db.collection('kg_polls').where('status', '==', 'open').get();
  const out = [];
  snap.forEach((d) => { const p = d.data(); if (p && p.web) out.push({ id: p.id, title: p.title, dir: p.dir || '', school: p.school || '', n: (p.cands || []).length }); });
  out.sort((a, b) => (a.title < b.title ? -1 : 1));
  return out;
}
/* Botda «ov_<saylov>» bilan kirgan odam uchun bulletenlar. deps: { db, tgApi, t, normLang }, chatId — shu Telegram chat */
async function webStart(deps, pollId, chatId, roster, lang) {
  const { db, tgApi, t, normLang } = deps;
  const ps = await db.collection('kg_polls').doc(String(pollId || '')).get();
  if (!ps.exists) return { status: 'closed' };
  const poll = ps.data();
  if (poll.status !== 'open' || !poll.web) return { status: 'closed' };
  const lq = await db.collection('telegram_links').where('chatId', '==', chatId).limit(5).get();
  const phones = {}; lq.docs.forEach((d) => { phones[d.id] = 1; });
  if (!lq.docs.length) return { status: 'nolink' };
  const mineAll = (roster || []).filter((s) => s && s.name && phones[normPhone(s.phone)]);
  if (!mineAll.length) return { status: 'nostudent' };
  const mine = eligible(roster, poll).filter((v) => phones[v.phone]);
  if (!mine.length) return { status: 'noclass' };
  lang = normLang(lang);
  const res = { status: 'ok', sent: 0, already: 0, failed: 0 };
  for (const v of mine) {
    const bref = db.collection('kg_ballots').doc(poll.id + '_' + v.k);
    const bs = await bref.get();
    if (bs.exists && bs.data().voted) { res.already++; continue; }
    const who = v.name + (v.cls ? ', ' + t(lang, 'cls_sfx', { c: v.cls }) : '');
    const r = await tgApi('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: t(lang, 'kv_ask', { title: esc(poll.title), who: esc(who) }), reply_markup: keyboard(poll, v.k) });
    if (r && r.ok) {
      await bref.set({ pollId: poll.id, vk: v.k, name: v.name, cls: v.cls, phone: v.phone, chatId, sentAt: Date.now(), voted: false, via: 'web' }, { merge: true });
      res.sent++;
    } else res.failed++;
  }
  return res;
}

module.exports = { setWeb, publicOpen, webStart, createPoll, sendPoll, castVote, tally, listPolls, setStatus, removePoll, eligible, classMatch, ballotKey, normClass, nameKey, keyboard };
