'use strict';
/* api/_tasks.js: avtomatik vazifalar (kuniga bir marta, Toshkent vaqti bilan soat 10:00 da ishga tushadi).
 *   taskNews      - rejalashtirilgan yangiliklarni e'lon qiladi (va Telegram kanalga joylaydi)
 *   taskAbsence   - davomatda "kelmadi" deb belgilangan o'quvchilarning ota-onasiga Telegramda xabar yuboradi
 *   taskReminders - ko'rilmagan xatlar haqida ota-onaga eslatma yuboradi
 *   taskBackup    - dushanba kuni hamma ma'lumotning zaxira faylini hisobot raqamiga yuboradi
 * Hammasi sozlamalarga (publicinfo/settings -> data.auto) bo'ysunadi va takror xabar yubormaydi.
 * ctx orqali tashqi dunyo (Firestore, Telegram, vaqt) almashtiriladi, shuning uchun sinab ko'rish mumkin. */
const crypto = require('crypto');
const zlib = require('zlib');
const L = require('./_lib');
const { t, normLang, kindKey } = require('./_i18n');

const DAY = 86400000, TZ_MS = 5 * 3600000;   // Toshkent: UTC+5 (yoz/qish vaqti yo'q)
const clamp = (v, a, b, d) => { v = +v; if (!isFinite(v)) v = d; return v < a ? a : (v > b ? b : v); };
const pad = (n) => String(n).padStart(2, '0');
const h = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function tz(ms) {
  const d = new Date(ms + TZ_MS);
  return { ymd: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()), month: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1), day: d.getUTCDate(), dow: d.getUTCDay(), hour: d.getUTCHours() };
}
function dmy(ymd) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? m[3] + '.' + m[2] + '.' + m[1] : String(ymd || ''); }
function normClass(c) {
  c = String(c || '').trim(); if (!c) return c;
  const m = /^(\d{1,2})\s*-?\s*([A-Za-zА-Яа-яЎўҚқҒғҲҳ']+)$/.exec(c);
  return m ? m[1] + '-' + m[2].toUpperCase() : c;
}
function nameKey(s) { return String(s || '').toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/\s+/g, ' ').trim(); }
function hash36(s) { let x = 5381; s = String(s); for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36); }
function b64u(s) { return Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
const phoneOf = (p) => L.normPhone(p);

/* ---------- tashqi dunyo (almashtiriladigan) ---------- */
function tgToken() { return process.env.TELEGRAM_TOKEN || process.env.TELEGRAM_BOT_TOKEN || ''; }
async function defaultCall(method, payload) {
  const r = await fetch('https://api.telegram.org/bot' + tgToken() + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Telegram xatosi');
  return j.result;
}
async function defaultTgDoc(chatId, buf, filename, caption, mime) {
  const fd = new FormData();
  fd.append('chat_id', String(chatId));
  if (caption) fd.append('caption', caption);
  fd.append('document', new Blob([buf], { type: mime || 'application/json' }), filename);
  const r = await fetch('https://api.telegram.org/bot' + tgToken() + '/sendDocument', { method: 'POST', body: fd });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'sendDocument xato');
  return j;
}
async function defaultListAtt(ctx, prefix) {
  const FieldPath = require('firebase-admin').firestore.FieldPath;
  const q = await ctx.db().collection('m28letters').where(FieldPath.documentId(), '>=', prefix).where(FieldPath.documentId(), '<', prefix + '\uf8ff').get();
  const out = []; q.forEach((d) => out.push({ id: d.id, data: d.data() })); return out;
}
function makeCtx(over) {
  return Object.assign({ db: L.db, tgApi: L.tgApi, call: defaultCall, tgDoc: defaultTgDoc, listAtt: defaultListAtt, now: Date.now(), origin: L.ORIGIN, _links: {}, _mem: {} }, over || {});
}

/* ---------- umumiy o'qish yordamchilari ---------- */
async function readItems(ctx, docId) {
  const s = await ctx.db().collection('m28letters').doc(docId).get();
  const d = s.exists ? s.data() : null;
  return d && Array.isArray(d.items) ? d.items : [];
}
async function readRoster(ctx) {
  const s = await ctx.db().collection('adminonly').doc('roster').get();
  const d = s.exists ? (s.data().data || {}) : {};
  return { students: Array.isArray(d.students) ? d.students : [], teachers: d.teachers || [], reportPhone: d.reportPhone || '' };
}
function rosterPhone(roster, name, cls) {
  const k = nameKey(name), c = normClass(cls);
  const hit = roster.students.filter((s) => nameKey(s.name) === k && (!c || !s.cls || normClass(s.cls) === c))[0];
  return hit ? phoneOf(hit.phone) : '';
}
async function getSettings(ctx) {
  const s = await ctx.db().collection('publicinfo').doc('settings').get();
  const d = s.exists ? ((s.data() && s.data().data) || {}) : {};
  const a = d.auto || {};
  return {
    rem: { on: !!(a.rem && a.rem.on), days: clamp(a.rem && a.rem.days, 1, 14, 3), max: clamp(a.rem && a.rem.max, 1, 3, 1) },
    bk: { on: !(a.bk && a.bk.on === false) },
    abs: { on: !!(a.abs && a.abs.on), late: !!(a.abs && a.abs.late) },
    eng: { on: !(a.eng && a.eng.on === false) },
    wkp: { on: !!(a.wkp && a.wkp.on) },
    wkt: { on: !!(a.wkt && a.wkt.on) },
  };
}
async function linkFor(ctx, phone) {
  if (!phone) return null;
  if (ctx._links[phone] !== undefined) return ctx._links[phone];
  const s = await ctx.db().collection('telegram_links').doc(phone).get();
  const d = s.exists ? s.data() : null;
  ctx._links[phone] = d && d.chatId ? d : null;
  return ctx._links[phone];
}
async function sendMsg(ctx, chatId, text, markup) {
  const p = { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (markup) p.reply_markup = markup;
  const r = await ctx.tgApi('sendMessage', p);
  return !!(r && r.ok);
}

/* ---------- 1) ko'rilmagan xatlar uchun eslatma ---------- */
async function loadSeenData(ctx) {
  if (ctx._mem.seen) return ctx._mem.seen;
  const acks = {}, notices = {};
  (await ctx.db().collection('letter_acks').get()).forEach((d) => { acks[d.id] = true; });
  (await ctx.db().collection('notify_log').get()).forEach((d) => { const v = d.data(); notices[d.id] = v; });
  const byQt = {};
  Object.keys(notices).forEach((id) => { const v = notices[id]; if (v && v.qt && v.ackAt) byQt[v.qt] = true; });
  return (ctx._mem.seen = { acks, notices, byQt });
}
function isSeen(S, e) {
  if (e.deliv) return true;                                  // sinf rahbari qo'lda topshirdi / qo'ng'iroq qildi
  if (e.qt && (S.acks[e.qt] || S.byQt[e.qt])) return true;
  if (e.tg && S.notices[e.tg] && S.notices[e.tg].ackAt) return true;
  return false;
}
async function taskReminders(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx);
  const res = { task: 'reminders', on: S.rem.on, sent: 0, wouldSend: 0, noLink: 0, seen: 0, waiting: 0, maxed: 0, errors: 0 };
  if (!S.rem.on && !opts.force) { res.skipped = 'off'; return res; }
  const log = await readItems(ctx, 'm28_log');
  const roster = await readRoster(ctx);
  const now = ctx.now;
  const seenData = await loadSeenData(ctx);
  for (const e of log) {
    if (!e || !e.name) continue;
    const kind = e.kind || '';
    if (kind === 'praise') continue;                       // minnatdorchilik xatiga eslatma kerak emas
    const created = e.at || Date.parse(e.date) || 0;
    const age = (now - created) / DAY;
    if (age > 45) continue;                                // juda eski xatlarga eslatma yuborilmaydi
    if (isSeen(seenData, e)) { res.seen++; continue; }
    if (age < S.rem.days) { res.waiting++; continue; }
    const key = e.qt ? 'q_' + e.qt : 'h_' + hash36(e.id || (e.name + '|' + e.date));
    const rref = ctx.db().collection('letter_reminders').doc(key);
    const rs = await rref.get();
    const r = rs.exists ? rs.data() : { count: 0, lastAt: 0 };
    if ((r.count || 0) >= S.rem.max) { res.maxed++; continue; }
    if (r.lastAt && now - r.lastAt < S.rem.days * DAY) { res.waiting++; continue; }
    const phone = phoneOf(e.phone) || rosterPhone(roster, e.name, e.cls);
    const link = await linkFor(ctx, phone);
    if (!link) { res.noLink++; continue; }
    if (opts.dry) { res.wouldSend++; continue; }
    try {
      let nid = e.tg;
      if (!nid || !seenData.notices[nid]) {
        const nref = ctx.db().collection('notify_log').doc();
        nid = nref.id;
        await nref.set({ phone, name: e.name, cls: e.cls || '', clsKey: normClass(e.cls || ''), date: dmy(e.date), kind, sentBy: 'avto-eslatma', sentAt: now, letterId: e.id || '', qt: e.qt || '', reminder: true });
      }
      const lang = normLang(link.lang), kk = kindKey(kind);
      const who = t(lang, 'child') + ' ' + h(e.name) + (e.cls ? ' (' + t(lang, 'cls_sfx', { c: h(e.cls) }) + ')' : '');
      const reason = e.reason ? t(lang, 'rem_reason', { lb: t(lang, kk + '_reason'), reason: h(e.reason) }) : '';
      const url = e.qt ? ctx.origin + '/platforma#x=' + b64u([e.name, '', '', '', e.date].concat(kind ? [kind] : []).join('\n')) + '&k=' + e.qt : '';
      const text = t(lang, 'rem_text', { who, date: dmy(e.date), kind: t(lang, kk + '_name'), reason, link: url ? t(lang, 'rem_link', { url }) : '' });
      const ok = await sendMsg(ctx, link.chatId, text, { inline_keyboard: [[{ text: t(lang, 'btn_ack'), callback_data: 'ack|' + nid }]] });
      await rref.set({ count: ok ? (r.count || 0) + 1 : (r.count || 0), lastAt: now, firstAt: r.firstAt || now, clsKey: normClass(e.cls || ''), name: e.name, cls: e.cls || '', date: e.date || '', qt: e.qt || '', failed: ok ? 0 : (r.failed || 0) + 1 });
      if (ok) res.sent++; else res.errors++;
    } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
  }
  return res;
}

/* ---------- 3) davomat -> ota-onaga xabar ---------- */
/* ta'til / bayram kunlari (publicinfo/breaks) davomatda dam olish kuni sanaladi; qo'lda yoqilgan kun (off[d] === false) ustun */
async function loadBreaks(ctx) {
  if (ctx._brk) return ctx._brk;
  let out = [];
  try {
    const s = await ctx.db().collection('publicinfo').doc('breaks').get();
    const it = s.exists && s.data() && Array.isArray(s.data().items) ? s.data().items : [];
    out = it.filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.from || '') && /^\d{4}-\d{2}-\d{2}$/.test(b.to || '') && b.from <= b.to);
  } catch (e) { out = []; }
  ctx._brk = out;
  return out;
}
function inBreak(list, ymd) { return (list || []).some((b) => b.from <= ymd && ymd <= b.to); }
function isOffDay(rec, dayNum, dow, brk) {
  const v = rec && rec.off ? rec.off[dayNum] : undefined;
  if (v !== undefined) return !!v;
  if (brk) return true;
  return dow === 0;
}
async function taskAbsence(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx);
  const res = { task: 'absence', on: S.abs.on, sent: 0, wouldSend: 0, noPhone: 0, noLink: 0, muted: 0, already: 0, errors: 0 };
  if (!S.abs.on && !opts.force) { res.skipped = 'off'; return res; }
  const T0 = tz(ctx.now), T1 = tz(ctx.now - DAY);
  const students = await readItems(ctx, 'm28_attst');
  const byId = {}; students.forEach((s) => { if (s && s.id) byId[s.id] = s; });
  const roster = await readRoster(ctx);
  const codes = ['Sz', 'Kas', 'Sb'].concat(S.abs.late ? ['Kch'] : []);
  const brks = await loadBreaks(ctx);
  for (const T of [T1, T0]) {
    const docs = await ctx.listAtt(ctx, 'm28_att_' + T.month + '_');
    for (const dd of docs) {
      const rec = dd.data || {};
      if (rec.kind !== 'att' || !rec.a) continue;
      if (isOffDay(rec, T.day, new Date(T.ymd + 'T00:00:00Z').getUTCDay(), inBreak(brks, T.ymd))) continue;
      for (const sid of Object.keys(rec.a)) {
        const code = rec.a[sid] && rec.a[sid][T.day];
        if (!code || codes.indexOf(code) < 0) continue;
        const st = byId[sid]; if (!st) continue;
        const dkey = T.ymd + '_' + sid;
        const sref = ctx.db().collection('absence_sent').doc(dkey);
        if ((await sref.get()).exists) { res.already++; continue; }
        const phone = rosterPhone(roster, st.name, st.cls || rec.cls);
        if (!phone) { res.noPhone++; continue; }
        const link = await linkFor(ctx, phone);
        if (!link) { res.noLink++; continue; }
        if (link.muteAbsence) { res.muted++; continue; }
        if (opts.dry) { res.wouldSend++; continue; }
        try {
          const lang = normLang(link.lang);
          const who = t(lang, 'child') + ' <b>' + h(st.name) + '</b>' + ((st.cls || rec.cls) ? ' (' + t(lang, 'cls_sfx', { c: h(st.cls || rec.cls) }) + ')' : '');
          const text = code === 'Kch' ? t(lang, 'abs_late', { who, date: dmy(T.ymd) }) : t(lang, 'abs_text', { who, date: dmy(T.ymd), code: t(lang, 'code_' + code) });
          const ok = await sendMsg(ctx, link.chatId, text);
          await sref.set({ phone, code, at: ctx.now, name: st.name, cls: st.cls || rec.cls || '', ok });
          if (ok) res.sent++; else res.errors++;
        } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
      }
    }
  }
  return res;
}

/* ---------- 2) haftalik zaxira ---------- */
async function taskBackup(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx), T = tz(ctx.now);
  const res = { task: 'backup', sent: false };
  if (!opts.force) {
    if (!S.bk.on) { res.skipped = 'off'; return res; }
    if (T.dow !== 1) { res.skipped = 'dushanba emas'; return res; }
  }
  const roster = await readRoster(ctx);
  const phone = phoneOf(roster.reportPhone);
  if (!phone) { res.error = "Hisobot raqami kiritilmagan (Sozlamalar → Baza → Hisobot raqami)"; return res; }
  const link = await linkFor(ctx, phone);
  if (!link) { res.error = "Hisobot raqami botga ulanmagan: shu raqam egasi botga /start yozib, raqamini ulashi kerak"; return res; }
  const [log, tlog, sigs, attst, archIdx] = await Promise.all([readItems(ctx, 'm28_log'), readItems(ctx, 'm28_tlog'), readItems(ctx, 'm28_sigs'), readItems(ctx, 'm28_attst'), readItems(ctx, 'm28_arch_idx')]);
  const arch = {};
  for (const a of archIdx) { if (a && a.y) arch[a.y] = await readItems(ctx, 'm28_arch_' + a.y); }
  const att = {};
  (await ctx.listAtt(ctx, 'm28_att_')).forEach((d) => { att[d.id] = d.data; });
  const rs = await ctx.db().collection('adminonly').doc('roster').get();
  const ss = await ctx.db().collection('publicinfo').doc('settings').get();
  const payload = {
    app: '28-maktab', version: 1, at: new Date(ctx.now).toISOString(), by: 'avtomatik',
    log, tlog, sigs, attst, arch, att,
    roster: rs.exists ? (rs.data().data || {}) : {},
    settings: ss.exists ? (ss.data().data || {}) : {},
  };
  let buf = Buffer.from(JSON.stringify(payload), 'utf8'), name = '28-maktab-zaxira-' + T.ymd + '.json', mime = 'application/json';
  if (buf.length > 45 * 1024 * 1024) { buf = zlib.gzipSync(buf); name += '.gz'; mime = 'application/gzip'; }
  res.letters = log.length; res.teacherLetters = tlog.length; res.students = (payload.roster.students || []).length; res.kb = Math.round(buf.length / 1024);
  if (opts.dry) { res.wouldSend = true; return res; }
  const cap = '💾 28-maktab: zaxira nusxa (' + dmy(T.ymd) + ')\nXatlar: ' + log.length + ' · O\'qituvchi xatlari: ' + tlog.length + ' · O\'quvchilar bazasi: ' + res.students +
    '\n\nTiklash: Platforma → Sozlamalar → Zaxira va arxiv → «Zaxiradan qo\'shib tiklash».';
  try { await ctx.tgDoc(link.chatId, buf, name, cap, mime); res.sent = true; } catch (e) { res.error = 'Telegramga yuborib bo\'lmadi: ' + String((e && e.message) || e).slice(0, 140); }
  return res;
}

/* ---------- 7) rejalashtirilgan yangiliklar ---------- */
async function taskNews(ctx, opts) {
  opts = opts || {};
  const T = tz(ctx.now);
  const res = { task: 'news', due: 0, published: 0, tgSent: 0, errors: 0 };
  const q = await ctx.db().collection('news').where('status', '==', 'scheduled').get();
  const due = []; q.forEach((d) => { const n = d.data(); if (String(n.publishAt || '') <= T.ymd) due.push({ id: d.id, n }); });
  res.due = due.length;
  if (opts.dry) return res;
  let channel;
  for (const it of due) {
    try {
      await ctx.db().collection('news').doc(it.id).update({ status: 'published', publishedAt: ctx.now });
      res.published++;
      if (it.n.tgPlan) {
        if (channel === undefined) {
          const info = await ctx.db().collection('publicinfo').doc('maktab').get();
          const ch = info.exists ? String(info.data().tgChannel || '').trim() : '';
          channel = /^(@[A-Za-z][A-Za-z0-9_]{4,31}|-100\d{5,})$/.test(ch) ? ch : '';
        }
        if (channel) {
          const nt = require('./news-telegram');
          const tg = await nt.postToChannel(ctx.call, channel, Object.assign({}, it.n, { status: 'published' }), it.id);
          await ctx.db().collection('news').doc(it.id).update({ tg, tgAt: tg.at });
          res.tgSent++;
        } else res.tgNoChannel = true;
      }
    } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
  }
  return res;
}

/* ---------- 9) kengash saylovi: muddati tugaganini yopib natijani e'lon qilish, boshlanganda bulletin yuborish, oxirgi kunda eslatish ---------- */
async function taskVotes(ctx, opts) {
  opts = opts || {};
  const VOTE = require('./_vote');
  const roster = await readRoster(ctx);
  const deps = { db: ctx.db(), tgApi: ctx.tgApi, t, normLang };
  const r = await VOTE.cronPolls(deps, roster.students, ctx.now, !!opts.dry);
  return Object.assign({ task: 'votes' }, r);
}

/* ---------- kunlik ishga tushirish ---------- */
/* ---------- 8) chorak oxiri eslatmasi: «eng yaxshilarni e'lon qilish vaqti keldi» ---------- */
/* Taxminiy sanalar (oy-kun, Toshkent): chorak tugashiga ~1 hafta qolganda. Maktab kalendariga qarab o'zgartiring. */
const QUARTER_DAYS = { '10-24': '1-chorak', '12-19': '2-chorak', '03-09': '3-chorak', '05-18': '4-chorak' };
async function taskQuarter(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx), T = tz(ctx.now);
  const res = { task: 'quarter', sent: false };
  const label = QUARTER_DAYS[T.ymd.slice(5)] || (opts.force ? 'chorak' : '');
  if (!opts.force) { if (!S.eng.on) { res.skipped = 'off'; return res; } if (!label) { res.skipped = 'sana emas'; return res; } }
  const roster = await readRoster(ctx);
  const phone = phoneOf(roster.reportPhone);
  if (!phone) { res.error = 'Hisobot raqami kiritilmagan'; return res; }
  const link = await linkFor(ctx, phone);
  if (!link) { res.error = 'Hisobot raqami botga ulanmagan'; return res; }
  const key = 'eng_' + T.ymd.slice(0, 4) + '_' + label;
  const ref = ctx.db().collection('cron_status').doc(key);
  if (!opts.force && (await ref.get()).exists) { res.skipped = 'allaqachon yuborilgan'; return res; }
  const text = '🏅 <b>' + h(label) + ' tugashiga oz qoldi</b>\n\nEng yaxshi o\'qituvchi va o\'quvchilarni e\'lon qilish vaqti keldi.\n\nPlatforma → Xatlar → <b>Eng yaxshilar</b>: g\'oliblar tavsiyasi, sertifikat va e\'lon shu yerda.';
  if (opts.dry) { res.wouldSend = true; return res; }
  res.sent = await sendMsg(ctx, link.chatId, text);
  if (res.sent) { try { await ref.set({ at: ctx.now }); } catch (e) { /* belgi majburiy emas */ } }
  return res;
}

/* ---------- 9) taklifnoma eslatmasi: yig'ilishdan 1 kun oldin (yoki o'sha kuni) ko'rmagan ota-onalarga ---------- */
async function taskInvites(ctx, opts) {
  opts = opts || {};
  const res = { task: 'invites', meetings: 0, sent: 0, wouldSend: 0, noLink: 0, noPhone: 0, seen: 0, already: 0, errors: 0 };
  const today = tz(ctx.now).ymd, tomorrow = tz(ctx.now + DAY).ymd;
  const meets = [];
  (await ctx.db().collection('invite_meets').get()).forEach((d) => { const x = d.data(); if (x && x.remind !== false && (x.date === tomorrow || x.date === today)) meets.push(x); });
  if (!meets.length) return res;
  const roster = await readRoster(ctx);
  for (const m of meets) {
    res.meetings++;
    const docs = [];
    (await ctx.db().collection('invite_tok').where('mid', '==', m.mid).limit(400).get()).forEach((d) => docs.push(d));
    for (const d of docs) {
      const x = d.data();
      if (x.seenAt || x.rsvp) { res.seen++; continue; }
      if (x.remindedAt) { res.already++; continue; }
      const phone = phoneOf(x.sentPhone) || rosterPhone(roster, x.name, x.cls);
      if (!phone) { res.noPhone++; continue; }
      const link = await linkFor(ctx, phone);
      if (!link) { res.noLink++; continue; }
      if (opts.dry) { res.wouldSend++; continue; }
      try {
        const lang = normLang(link.lang), mt = x.meet || {};
        const when = t(lang, m.date === today ? 'ivr_today' : 'ivr_tomorrow');
        let text = '<b>' + t(lang, 'ivr_head', { when }) + '</b>\n\n' + t(lang, 'ivr_line', { c: h(x.name || '') + (x.cls ? ', ' + t(lang, 'cls_sfx', { c: h(x.cls) }) : '') });
        const w = [mt.date, mt.time].filter(Boolean).join(' · ');
        if (w) text += '\n\n' + t(lang, 'ivt_when') + h(w);
        (mt.times || []).forEach((v) => { text += '\n• ' + h(v); });
        if (mt.place) text += '\n' + t(lang, 'ivt_place') + h(mt.place);
        const ok = await sendMsg(ctx, link.chatId, text, L.ivKeyboard(t, lang, d.id, {}));
        await d.ref.update(ok ? { remindedAt: ctx.now, sentPhone: phone } : { remindErr: ctx.now });
        if (ok) res.sent++; else res.errors++;
      } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
    }
  }
  return res;
}


/* ---------- 10) haftalik davomat: ota-onaga (yakshanba) va sinf rahbariga (dushanba) ---------- */
/* Oxirgi 7 kun (endOffset: 0 = bugun bilan tugaydi, -1 = kecha bilan tugaydi), eski sanadan yangisiga */
function weekDays(ctx, endOffset) {
  const out = [];
  for (let i = 6; i >= 0; i--) out.push(tz(ctx.now + ((endOffset || 0) - i) * DAY).ymd);
  return out;
}
/* Har bir o'quvchi uchun hafta davomidagi dars kunlari, kelgan / kelmagan / kechikkan kunlar (ta'til va dam olish kunlari hisobga olinmaydi) */
async function weekAttendance(ctx, days) {
  const students = await readItems(ctx, 'm28_attst');
  const byCls = {};
  students.forEach((s) => { if (s && s.id && s.cls && s.cls !== "O'qituvchilar") (byCls[normClass(s.cls)] = byCls[normClass(s.cls)] || []).push(s); });
  const brks = await loadBreaks(ctx);
  const today = tz(ctx.now).ymd;
  const per = {};
  const months = days.map((d) => d.slice(0, 7)).filter((m, i, a) => a.indexOf(m) === i);
  for (const m of months) {
    const docs = await ctx.listAtt(ctx, 'm28_att_' + m + '_');
    for (const dd of docs) {
      const rec = dd.data || {};
      if (rec.kind !== 'att') continue;
      const list = byCls[normClass(rec.cls)] || [];
      for (const ymd of days) {
        if (ymd.slice(0, 7) !== m || ymd > today) continue;
        const dayNum = +ymd.slice(8, 10);
        if (isOffDay(rec, dayNum, new Date(ymd + 'T00:00:00Z').getUTCDay(), inBreak(brks, ymd))) continue;
        for (const st of list) {
          const p = per[st.id] || (per[st.id] = { id: st.id, name: st.name, cls: st.cls, school: 0, came: 0, abs: 0, late: 0, items: [] });
          p.school++;
          const code = rec.a && rec.a[st.id] && rec.a[st.id][dayNum];
          if (!code) { p.came++; continue; }
          if (code === 'Kch') { p.came++; p.late++; continue; }
          p.abs++; p.items.push({ ymd, code });
        }
      }
    }
  }
  return per;
}
async function taskWeeklyParents(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx);
  const res = { task: 'weeklyParents', on: S.wkp.on, sent: 0, wouldSend: 0, noPhone: 0, noLink: 0, muted: 0, already: 0, errors: 0 };
  if (!S.wkp.on && !opts.force) { res.skipped = 'off'; return res; }
  if (!opts.force && tz(ctx.now).dow !== 0) { res.skipped = 'yakshanba emas'; return res; }
  const days = weekDays(ctx, 0), last = days[6];
  const per = await weekAttendance(ctx, days);
  const roster = await readRoster(ctx);
  for (const sid of Object.keys(per)) {
    const p = per[sid];
    if (!p.school) continue;
    const sref = ctx.db().collection('weekly_sent').doc(last + '_' + sid);
    if ((await sref.get()).exists) { res.already++; continue; }
    const phone = rosterPhone(roster, p.name, p.cls);
    if (!phone) { res.noPhone++; continue; }
    const link = await linkFor(ctx, phone);
    if (!link) { res.noLink++; continue; }
    if (link.muteAbsence) { res.muted++; continue; }
    if (opts.dry) { res.wouldSend++; continue; }
    try {
      const lang = normLang(link.lang);
      const who = t(lang, 'child') + ' <b>' + h(p.name) + '</b>' + (p.cls ? ' (' + t(lang, 'cls_sfx', { c: h(p.cls) }) + ')' : '');
      let text = t(lang, 'wk_head', { who, from: dmy(days[0]), to: dmy(last) }) + '\n\n' + t(lang, 'wk_days', { n: p.school, came: p.came, abs: p.abs });
      if (p.late) text += '\n' + t(lang, 'wk_late', { n: p.late });
      text += '\n\n' + (p.abs ? p.items.map((x) => t(lang, 'wk_item', { date: dmy(x.ymd).slice(0, 5), code: t(lang, 'code_' + x.code) })).join('\n') : t(lang, 'wk_all'));
      text += '\n\n' + t(lang, 'wk_foot');
      const ok = await sendMsg(ctx, link.chatId, text);
      await sref.set({ phone, at: ctx.now, name: p.name, cls: p.cls || '', abs: p.abs, ok });
      if (ok) res.sent++; else res.errors++;
    } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
  }
  return res;
}
/* Sinf rahbariga: kelmaganlar, ko'rilmagan xatlar, keladigan yig'ilish javoblari (admins/<email> da phone va classes bo'lishi kerak) */
async function taskWeeklyTeachers(ctx, opts) {
  opts = opts || {};
  const S = await getSettings(ctx);
  const res = { task: 'weeklyTeachers', on: S.wkt.on, teachers: 0, sent: 0, wouldSend: 0, noPhone: 0, noLink: 0, already: 0, errors: 0 };
  if (!S.wkt.on && !opts.force) { res.skipped = 'off'; return res; }
  const T = tz(ctx.now);
  if (!opts.force && T.dow !== 1) { res.skipped = 'dushanba emas'; return res; }
  const days = weekDays(ctx, -1), last = days[6];
  const admins = [];
  (await ctx.db().collection('admins').get()).forEach((d) => { const x = d.data(); if (x && x.role === 'homeroom' && Array.isArray(x.classes) && x.classes.length) admins.push({ email: d.id, phone: x.phone, classes: x.classes.map(normClass) }); });
  if (!admins.length) return res;
  const per = await weekAttendance(ctx, days);
  const log = await readItems(ctx, 'm28_log');
  const seenData = await loadSeenData(ctx);
  const meets = [];
  (await ctx.db().collection('invite_meets').get()).forEach((d) => { const x = d.data(); if (x && x.date && x.date >= T.ymd) meets.push(x); });
  meets.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const codeName = { Sz: 'sababsiz', Kas: 'kasal', Sb: 'sababli', Tad: 'tadbir' };
  for (const a of admins) {
    res.teachers++;
    const phone = phoneOf(a.phone);
    if (!phone) { res.noPhone++; continue; }
    const link = await linkFor(ctx, phone);
    if (!link) { res.noLink++; continue; }
    const sref = ctx.db().collection('weekly_sent').doc('t_' + last + '_' + a.email);
    if ((await sref.get()).exists) { res.already++; continue; }
    if (opts.dry) { res.wouldSend++; continue; }
    try {
      let text = '📋 <b>Haftalik xulosa</b>\n' + dmy(days[0]) + ' – ' + dmy(last);
      for (const cls of a.classes) {
        text += '\n\n🏫 <b>' + h(cls) + '</b>';
        const miss = Object.keys(per).map((k) => per[k]).filter((p) => normClass(p.cls) === cls && p.abs > 0).sort((x, y) => y.abs - x.abs);
        text += '\n\n<b>Kelmaganlar</b>: ' + (miss.length ? miss.length + ' ta' : 'yo\'q ✅');
        miss.slice(0, 10).forEach((p) => {
          const cnt = {}; p.items.forEach((x) => { cnt[x.code] = (cnt[x.code] || 0) + 1; });
          text += '\n• ' + h(p.name) + ' — ' + p.abs + ' kun (' + Object.keys(cnt).map((c) => (codeName[c] || c) + ' ' + cnt[c]).join(', ') + ')';
        });
        if (miss.length > 10) text += '\n… yana ' + (miss.length - 10) + ' ta';
        const unseen = log.filter((e) => e && e.name && normClass(e.cls) === cls && (e.kind || '') !== 'praise' && (ctx.now - (e.at || Date.parse(e.date) || 0)) / DAY <= 45 && !isSeen(seenData, e));
        text += '\n\n<b>Ota-ona ko\'rmagan xatlar</b>: ' + (unseen.length ? unseen.length + ' ta' : 'yo\'q ✅');
        unseen.slice(0, 8).forEach((e) => { text += '\n• ' + h(e.name) + ' (' + dmy(e.date) + ')'; });
        if (unseen.length > 8) text += '\n… yana ' + (unseen.length - 8) + ' ta';
        for (const m of meets.filter((x) => normClass(x.cls) === cls).slice(0, 3)) {
          let yes = 0, no = 0, none = 0, total = 0;
          (await ctx.db().collection('invite_tok').where('mid', '==', m.mid).limit(400).get()).forEach((d) => { const y = d.data(); total++; if (y.rsvp === 'yes') yes++; else if (y.rsvp === 'no') no++; else none++; });
          const mt = m.meet || {};
          text += '\n\n<b>Yig\'ilish</b>: ' + dmy(m.date) + (mt.time ? ', ' + h(mt.time) : '') + (mt.title ? ' — ' + h(mt.title) : '') + '\n🙋 keladi: ' + yes + ' · 🙅 kelmaydi: ' + no + ' · javobsiz: ' + none + ' (jami ' + total + ')';
        }
      }
      const ok = await sendMsg(ctx, link.chatId, text);
      await sref.set({ at: ctx.now, email: a.email, ok });
      if (ok) res.sent++; else res.errors++;
    } catch (err) { res.errors++; res.lastError = String((err && err.message) || err).slice(0, 160); }
  }
  return res;
}

async function runDaily(ctx, opts) {
  opts = opts || {};
  const results = [];
  const list = [['news', taskNews], ['absence', taskAbsence], ['reminders', taskReminders], ['invites', taskInvites], ['weeklyParents', taskWeeklyParents], ['weeklyTeachers', taskWeeklyTeachers], ['backup', taskBackup], ['quarter', taskQuarter], ['votes', taskVotes]];
  for (const [name, fn] of list) {
    try { results.push(await fn(ctx, opts)); } catch (e) { console.error('vazifa xato (' + name + '):', e); results.push({ task: name, error: String((e && e.message) || e).slice(0, 200) }); }
  }
  try { await ctx.db().collection('cron_status').doc('last').set({ at: ctx.now, results, by: opts.by || 'cron' }); } catch (e) { console.warn('cron_status yozilmadi:', e); }
  return results;
}

module.exports = { loadSeenData, isSeen, loadBreaks, inBreak, isOffDay, makeCtx, runDaily, taskNews, taskAbsence, taskReminders, taskInvites, taskWeeklyParents, taskWeeklyTeachers, weekDays, weekAttendance, taskBackup, taskQuarter, taskVotes, tz, dmy, hash36, normClass, b64u, getSettings };
