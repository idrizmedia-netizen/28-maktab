/**
 * Vercel Cron funksiyasi: har oyning 1-sanasida (vercel.json'dagi jadval
 * bo'yicha) avtomatik ishga tushadi va o'tgan oy bo'yicha statistikani
 * Sozlamalar → "Oylik avtomatik hisobot"da kiritilgan Telegram raqamiga
 * yuboradi.
 *
 * Xavfsizlik: Vercel'da CRON_SECRET muhit o'zgaruvchisini O'ZINGIZ kiriting
 * (Settings -> Environment Variables, istalgan uzun tasodifiy qator). Shundan
 * keyin Vercel cron so'rovni avtomatik "Authorization: Bearer <CRON_SECRET>"
 * sarlavhasi bilan yuboradi. Shu sarlavha tekshiriladi; CRON_SECRET yo'q bo'lsa
 * yoki mos kelmasa, funksiya 401 qaytaradi va hisobot yuborilmaydi.
 *
 * Hisobot chiroyli PDF (diagramma va jadval bilan) va qisqa matn bilan yuboriladi. PDF tuzilmasa, faqat matn ketadi.
 * Qo'lda (platformadagi tugma): run({ current: true }) shu oyning bugungacha bo'lgan holatini yuboradi.
 */
const { db, normPhone, tgApi, tgSendDocument } = require('./_lib');
const T = require('./_tasks');
const { monthlyPdf } = require('./_pdf');

const MONTHS_UZ = ['yanvar','fevral','mart','aprel','may','iyun','iyul','avgust','sentabr','oktabr','noyabr','dekabr'];

// "9-a", "9 A" -> "9-A"
function normClass(c) {
  c = String(c || '').trim();
  if (!c) return c;
  const m = /^(\d{1,2})\s*-?\s*([A-Za-zА-Яа-яЎўЎғҚқҒғҲҳ']+)$/.exec(c);
  return m ? (m[1] + '-' + m[2].toUpperCase()) : c;
}
// bir nechta sabab tartibidan qat'i nazar bitta guruh sifatida hisoblash uchun
function canonReason(r) {
  const parts = String(r || '').split(/;\s*/).map((s) => s.trim()).filter(Boolean);
  parts.sort((a, b) => a.localeCompare(b, 'uz'));
  return parts.join('; ');
}
function topEntries(obj, n) {
  return Object.keys(obj)
    .map((k) => ({ k, n: obj[k] }))
    .sort((a, b) => b.n - a.n)
    .slice(0, n || 1e9);
}
function prevMonthRange() {
  const now = new Date();
  const y = now.getUTCFullYear(), m = now.getUTCMonth(); // 0-based, joriy oy
  const prevM = m === 0 ? 11 : m - 1;
  const prevY = m === 0 ? y - 1 : y;
  const prefix = prevY + '-' + String(prevM + 1).padStart(2, '0');
  return { prefix, label: MONTHS_UZ[prevM] + ' ' + prevY };
}

const KIND_LABEL = { '': 'Ogohlantirish xati', praise: 'Minnatdorchilik xati', invite: 'Taklifnoma (eski xat)', summon: 'Maktabga chaqiruv xati' };
function monthRange(current) {
  const now = new Date(), y = now.getUTCFullYear(), m = now.getUTCMonth();
  let yy = y, mm = current ? m : (m === 0 ? 11 : m - 1);
  if (!current && m === 0) yy = y - 1;
  const prevM = mm === 0 ? 11 : mm - 1, prevY = mm === 0 ? yy - 1 : yy;
  return {
    prefix: yy + '-' + String(mm + 1).padStart(2, '0'), prevPrefix: prevY + '-' + String(prevM + 1).padStart(2, '0'),
    label: MONTHS_UZ[mm] + ' ' + yy + (current ? ' (bugungacha)' : ''), days: new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate(),
  };
}

async function run(opts) {
  opts = opts || {};
  const rosterDoc = await db().collection('adminonly').doc('roster').get();
  const reportPhone = normPhone(rosterDoc.exists && rosterDoc.data().data && rosterDoc.data().data.reportPhone);
  if (reportPhone.length !== 12) return { status: 'skipped', reason: 'no-report-phone' };
  const linkDoc = await db().collection('telegram_links').doc(reportPhone).get();
  if (!linkDoc.exists) return { status: 'skipped', reason: 'phone-not-linked' };
  const chatId = linkDoc.data().chatId;

  const R = monthRange(!!opts.current);
  const logDoc = await db().collection('m28letters').doc('m28_log').get();
  const items = (logDoc.exists && logDoc.data().items) || [];
  const monthItems = items.filter((it) => (it.date || '').indexOf(R.prefix) === 0);
  const prevTotal = items.filter((it) => (it.date || '').indexOf(R.prevPrefix) === 0).length;
  const label = R.label;

  if (!monthItems.length) {
    if (!opts.dry) await tgApi('sendMessage', { chat_id: chatId, text: '📊 ' + label + ": bu oyda hech qanday xat berilmagan." });
    return { status: opts.dry ? 'dry' : 'sent', count: 0 };
  }

  const byClass = {}, byReason = {}, byKind = {}, byDay = new Array(R.days).fill(0);
  monthItems.forEach((it) => {
    const k = normClass(it.cls) || '(sinfsiz)'; byClass[k] = (byClass[k] || 0) + 1;
    const r = canonReason(it.reason); if (r) byReason[r] = (byReason[r] || 0) + 1;
    const kl = KIND_LABEL[it.kind || ''] || 'Boshqa'; byKind[kl] = (byKind[kl] || 0) + 1;
    const d = parseInt(String(it.date).slice(8, 10), 10); if (d >= 1 && d <= R.days) byDay[d - 1]++;
  });
  let seen = 0;
  try { const ctx = T.makeCtx(), S = await T.loadSeenData(ctx); monthItems.forEach((e) => { if (T.isSeen(S, e)) seen++; }); } catch (e) { console.warn('ko\'rilganlar hisoblanmadi:', e); }

  const topClasses = topEntries(byClass, 8), topReasons = topEntries(byReason, 8);
  let text = '📊 ' + label + " statistikasi\n\n";
  text += 'Jami: ' + monthItems.length + " ta xat (ko'rilgan: " + seen + " ta)\n\n";
  text += 'Eng ko\'p xat olgan sinflar:\n';
  topClasses.slice(0, 5).forEach((e) => { text += '• ' + e.k + ': ' + e.n + " ta\n"; });
  text += "\nEng ko'p uchragan sabablar:\n";
  topReasons.slice(0, 5).forEach((e) => { const short = e.k.length > 60 ? e.k.slice(0, 58) + '…' : e.k; text += '• ' + short + ': ' + e.n + " ta\n"; });
  text = text.trim();

  let pdf = null;
  try {
    pdf = await monthlyPdf({ label, school: '28-maktab', total: monthItems.length, seen, prevTotal: opts.current ? 0 : prevTotal,
      byKind: topEntries(byKind, 5), byClass: topClasses, byReason: topReasons, byDay, footer: 'Avtomatik hisobot · 28maktab.uz' });
  } catch (e) { console.error('PDF tuzib bo\'lmadi:', e); }
  if (opts.dry) return { status: 'dry', count: monthItems.length, seen, pdfBytes: pdf ? pdf.length : 0 };

  let how = 'text';
  if (pdf) {
    try { await tgSendDocument(chatId, pdf.toString('base64'), 'oylik-hisobot-' + R.prefix + '.pdf', text.length > 1000 ? text.slice(0, 997) + '…' : text); how = 'pdf'; }
    catch (e) { console.error('PDF yuborilmadi:', e); }
  }
  if (how === 'text') await tgApi('sendMessage', { chat_id: chatId, text });
  return { status: 'sent', count: monthItems.length, seen, as: how };
}

module.exports = async (req, res) => {
  const auth = req.headers.authorization || '';
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    res.status(401).send('unauthorized');
    return;
  }
  try {
    res.status(200).json(await run({}));
  } catch (e) {
    console.error('monthly-report xato:', e);
    res.status(500).json({ error: 'internal', message: e.message });
  }
};
module.exports.run = run;
