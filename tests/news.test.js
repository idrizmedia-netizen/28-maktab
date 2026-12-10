'use strict';
/* Yangiliklar: haftalik xulosa, botdagi savol-javob, ruscha nusxa va «Savol berish» tugmasi */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const T = require('../api/_tasks');
const NEWS = require('../api/_news');
const webhook = require('../api/telegram-webhook');
const seen = require('../api/seen');
const yangilik = require('../api/yangilik');
const { t, normLang } = require('../api/_i18n');

const H = 3600e3, DAY = 24 * H;
// 2026-12-14 (dushanba) 10:00 Toshkent
const MON = Date.UTC(2026, 11, 14, 5, 0, 0);
const day = (off) => new Date(MON + off * DAY + 5 * H).toISOString().slice(0, 10);
const sent = () => S.state.tg.filter((x) => x.method === 'sendMessage');
const nws = (o) => Object.assign({ title: 'Yangilik', body: 'Matn', cat: 'yangilik', date: day(-2), status: 'published', pinned: false, views: 0 }, o || {});
function seed(extra) {
  return Object.assign({
    news: {
      nws_old: nws({ title: 'Eski', date: day(-20), views: 999 }),
      nws_aaa: nws({ title: 'Oddiy A', date: day(-1), views: 5 }),
      nws_bbb: nws({ title: 'Ko\'p o\'qilgan', date: day(-3), views: 90 }),
      nws_pin: nws({ title: 'Muhim e\'lon', date: day(-6), pinned: true, views: 1 }),
      nws_drf: nws({ title: 'Qoralama', status: 'draft', date: day(-1), views: 500 }),
      nws_fut: nws({ title: 'Kelgusi', date: day(+3), views: 50 }),
    },
    publicinfo: { maktab: { tgChannel: '@maktab28_kanal' }, settings: { data: { auto: { dg: { on: true } } } } },
    adminonly: { roster: { data: { reportPhone: '+998900000001', students: [{ name: 'Ali Valiyev', cls: '9-A', phone: '+998901112233' }] } } },
    telegram_links: { '998901112233': { chatId: 111, lang: 'uz' }, '998900000001': { chatId: 900, lang: 'uz' } },
  }, extra || {});
}
const mkctx = (now, over) => S.taskCtx(now, Object.assign({ call: async (m, p) => { S.state.tg.push({ method: m, payload: p }); return { message_id: 1 }; } }, over || {}));

test('haftalik xulosa: faqat so\'nggi 7 kunning e\'lon qilinganlari; «Muhim» birinchi, keyin ko\'p o\'qilgani', () => {
  S.reset(seed());
  const list = Object.keys(S.state.db.data.news).map((id) => ({ id, n: S.state.db.data.news[id] }));
  const picks = NEWS.digestPick(list, MON);
  assert.deepEqual(picks.map((x) => x.id), ['nws_pin', 'nws_bbb', 'nws_aaa']);
  const txt = NEWS.digestText(picks, MON);
  assert.match(txt, /Haftalik xulosa/); assert.match(txt, /📌 <a href="https:\/\/28maktab\.uz\/yangilik\/nws_pin">/);
  assert.doesNotMatch(txt, /Qoralama|Eski|Kelgusi/);
});

test('haftalik xulosa vazifasi: yoqilmagan bo\'lsa, dushanba emas bo\'lsa va allaqachon yuborilgan bo\'lsa yubormaydi', async () => {
  S.reset(seed({ publicinfo: { maktab: { tgChannel: '@maktab28_kanal' } } }));
  assert.equal((await T.taskDigest(mkctx(MON), {})).skipped, 'off');
  S.reset(seed());
  assert.equal((await T.taskDigest(mkctx(MON + DAY), {})).skipped, 'dushanba emas');
  const dry = await T.taskDigest(mkctx(MON), { dry: true });
  assert.equal(dry.wouldPost, 1); assert.equal(sent().length, 0);
  const r = await T.taskDigest(mkctx(MON), {});
  assert.equal(r.posted, 1);
  assert.equal(sent().length, 1); assert.equal(sent()[0].payload.chat_id, '@maktab28_kanal');
  assert.equal((await T.taskDigest(mkctx(MON + H), {})).skipped, 'bugun yuborilgan');
  assert.equal((await T.taskDigest(mkctx(MON + H), { force: true })).posted, 1, 'qo\'lda yuborish takrorlanadi');
});

test('haftalik xulosa: yangilik yoki kanal yo\'q bo\'lsa jim o\'tadi', async () => {
  S.reset(seed({ news: { x: nws({ date: day(-30) }) } }));
  assert.equal((await T.taskDigest(mkctx(MON), {})).skipped, 'yangilik yo\'q');
  S.reset(seed({ publicinfo: { maktab: {}, settings: { data: { auto: { dg: { on: true } } } } } }));
  assert.equal((await T.taskDigest(mkctx(MON), {})).skipped, 'kanal sozlanmagan');
});

const msg = (o) => ({ body: { message: Object.assign({ chat: { id: 111 }, from: { id: 111, first_name: 'Vali' } }, o) } });

test('savol-javob: /start q_<yangilik> → savol saqlanadi, xodimga xabar boradi, 3 tadan ortiq bo\'lmaydi', async () => {
  S.reset(seed({ tg_chats: { 111: { lang: 'uz' } } }));
  await S.call(webhook, msg({ text: '/start q_nws_aaa' }));
  assert.equal(S.state.db.peek('tg_chats', '111').pendQ, 'nws_aaa');
  assert.match(sent()[0].payload.text, /Oddiy A/);
  S.state.tg.length = 0;
  await S.call(webhook, msg({ text: 'Bu tadbir qachon bo\'ladi?' }));
  const qs = Object.keys(S.state.db.data.news_q || {});
  assert.equal(qs.length, 1);
  const q = S.state.db.data.news_q[qs[0]];
  assert.equal(q.nid, 'nws_aaa'); assert.equal(q.status, 'new'); assert.equal(q.phone, '998901112233'); assert.equal(q.text, 'Bu tadbir qachon bo\'ladi?');
  assert.equal(S.state.db.peek('tg_chats', '111').pendQ, '');
  const toUser = sent().filter((x) => x.payload.chat_id === 111), toStaff = sent().filter((x) => x.payload.chat_id === 900);
  assert.match(toUser[0].payload.text, /yuborildi/); assert.equal(toStaff.length, 1); assert.match(toStaff[0].payload.text, /Bu tadbir qachon/);
  // oddiy xabar (kutilayotgan savolsiz) savol bo'lib qolmaydi
  S.state.tg.length = 0;
  await S.call(webhook, msg({ text: 'salom' }));
  assert.equal(Object.keys(S.state.db.data.news_q).length, 1);
  // kunlik chegara
  for (let i = 0; i < 3; i++) { await S.call(webhook, msg({ text: '/start q_nws_aaa' })); await S.call(webhook, msg({ text: 'savol ' + i })); }
  assert.equal(Object.keys(S.state.db.data.news_q).length, 3);
  assert.match(sent()[sent().length - 1].payload.text, /3 tadan/);
});

test('savol-javob: e\'lon qilinmagan/yo\'q yangilik, juda uzun savol va /bekor', async () => {
  S.reset(seed({ tg_chats: { 111: { lang: 'uz' } } }));
  await S.call(webhook, msg({ text: '/start q_nws_drf' }));
  assert.match(sent()[0].payload.text, /topilmadi/); assert.ok(!S.state.db.peek('tg_chats', '111').pendQ);
  await S.call(webhook, msg({ text: '/start q_nws_aaa' }));
  S.state.tg.length = 0;
  await S.call(webhook, msg({ text: 'x'.repeat(501) }));
  assert.match(sent()[0].payload.text, /500/); assert.equal(S.state.db.peek('tg_chats', '111').pendQ, 'nws_aaa', 'qayta yozishi mumkin');
  await S.call(webhook, msg({ text: '/bekor' }));
  assert.equal(S.state.db.peek('tg_chats', '111').pendQ, ''); assert.equal(S.state.db.data.news_q, undefined);
});

test('savol-javob API: ro\'yxat (o\'quvchi ismi bilan), javob botga ketadi, yopish; admin bo\'lmaganga yopiq', async () => {
  S.reset(seed({ tg_chats: { 111: { lang: 'uz' } } }));
  await S.call(webhook, msg({ text: '/start q_nws_bbb' })); await S.call(webhook, msg({ text: 'Savolim bor' }));
  const tok = S.login('idrizmedia@gmail.com'), h = { authorization: 'Bearer ' + tok };
  for (const act of ['nq_list', 'nq_reply', 'nq_done']) assert.equal((await S.call(seen, { body: { act, id: 'x' } })).status, 401, act);
  const l = await S.call(seen, { headers: h, body: { act: 'nq_list' } });
  assert.equal(l.status, 200); assert.equal(l.body.items.length, 1);
  const q = l.body.items[0];
  assert.deepEqual(q.kids, ['Ali Valiyev (9-A)']); assert.equal(q.status, 'new'); assert.equal(q.chatId, undefined, 'chat raqami xodimga ko\'rsatilmaydi');
  S.state.tg.length = 0;
  assert.equal((await S.call(seen, { headers: h, body: { act: 'nq_reply', id: q.id, text: '   ' } })).status, 400);
  const rp = await S.call(seen, { headers: h, body: { act: 'nq_reply', id: q.id, text: 'Ertaga soat 10:00 da.' } });
  assert.equal(rp.status, 200);
  assert.equal(sent()[0].payload.chat_id, 111); assert.match(sent()[0].payload.text, /Ertaga soat 10:00/); assert.match(sent()[0].payload.text, /Ko&#39;p o&#39;qilgan/);
  assert.equal((await S.call(seen, { headers: h, body: { act: 'nq_list', status: 'answered' } })).body.items.length, 1);
  assert.equal((await S.call(seen, { headers: h, body: { act: 'nq_list', status: 'new' } })).body.items.length, 0);
  S.state.tgImpl = () => ({ ok: false });
  const q2 = await NEWS.saveQuestion(S.state.db, { nid: 'nws_aaa', chatId: 111, name: 'V', text: 'yana', now: Date.now() + 2 * DAY });
  assert.equal((await S.call(seen, { headers: h, body: { act: 'nq_reply', id: q2.id, text: 'javob' } })).status, 502, 'bot bloklangan bo\'lsa xato qaytadi');
  assert.equal((await S.call(seen, { headers: h, body: { act: 'nq_done', id: q2.id } })).status, 200);
  assert.equal(S.state.db.peek('news_q', q2.id).status, 'closed');
});

test('sayt sahifasi: «Savol berish» tugmasi va ruscha nusxa (?lang=ru)', async () => {
  const L = require('../api/_lib');
  const store = { nws_rus: { title: 'Sarlavha', body: 'Matn **qalin**', status: 'published', cat: 'yutuq', date: '2026-12-01', ni: 0, ru: { title: 'Заголовок', body: 'Текст новости' } }, nws_uzb: { title: 'Faqat uz', body: 'Matn', status: 'published', cat: 'yangilik', date: '2026-12-02', ni: 0 } };
  const keep = { getDoc: L.getDoc, publishedNews: L.publishedNews, botName: L.botName };
  L.getDoc = async (p) => (p.indexOf('news/') === 0 ? (store[p.slice(5)] || null) : {});
  L.publishedNews = async () => []; L.botName = async () => 'maktab28_bot';
  try {
    const get = (id, lang) => S.call(yangilik, { method: 'GET', query: { id, lang } });
    const uz = await get('nws_rus');
    assert.match(uz.body, /<html lang="uz">/); assert.match(uz.body, /Sarlavha/);
    assert.match(uz.body, /t\.me\/maktab28_bot\?start=q_nws_rus/); assert.match(uz.body, /🇷🇺 Русский/); assert.match(uz.body, /hreflang="ru"/);
    const ru = await get('nws_rus', 'ru');
    assert.match(ru.body, /<html lang="ru">/); assert.match(ru.body, /Заголовок/); assert.match(ru.body, /Текст новости/); assert.doesNotMatch(ru.body, /<h1>Sarlavha/);
    assert.match(ru.body, /Задать вопрос/); assert.match(ru.body, /🇺🇿 O&#39;zbekcha|🇺🇿 O'zbekcha/); assert.match(ru.body, /01\.12\.2026/);
    const only = await get('nws_uzb', 'ru');
    assert.match(only.body, /<html lang="uz">/); assert.doesNotMatch(only.body, /Русский/, 'ruscha nusxa yo\'q yangilikda til tugmasi chiqmaydi');
    L.botName = async () => '';
    assert.doesNotMatch((await get('nws_uzb')).body, /Savol berish/, 'bot nomi bo\'lmasa tugma chiqmaydi');
  } finally { Object.assign(L, keep); }
});
