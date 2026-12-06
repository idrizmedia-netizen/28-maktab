'use strict';
/* Telegram bot: /start, telefon ulash, «Tanishdim», taklifnoma tugmalari, /toxtat (api/telegram-webhook.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const webhook = require('../api/telegram-webhook');

const answers = () => S.state.tg.filter((x) => x.method === 'answerCallbackQuery').map((x) => x.payload.text);
const cb = (data, chat) => ({ body: { callback_query: { id: 'q1', data, from: { id: chat }, message: { message_id: 9, chat: { id: chat } } } } });
const msg = (o, chat) => ({ body: { message: Object.assign({ chat: { id: chat || 111 }, from: { id: chat || 111 } }, o) } });

test('webhook: yashirin kalit sozlangan bo\'lsa, noto\'g\'ri sarlavha rad etiladi', async () => {
  S.reset();
  process.env.TELEGRAM_WEBHOOK_SECRET = 'sir';
  try {
    assert.equal((await S.call(webhook, Object.assign(msg({ text: '/start' }), { headers: { 'x-telegram-bot-api-secret-token': 'xato' } }))).status, 401);
    assert.equal((await S.call(webhook, Object.assign(msg({ text: '/start' }), { headers: { 'x-telegram-bot-api-secret-token': 'sir' } }))).status, 200);
  } finally { delete process.env.TELEGRAM_WEBHOOK_SECRET; }
});

test('webhook: /start tilni so\'raydi; til tanlangach raqam ulash tugmasi chiqadi', async () => {
  S.reset();
  await S.call(webhook, msg({ text: '/start' }));
  assert.match(S.state.tg[0].payload.text, /Tilni tanlang/);
  S.state.tg.length = 0;
  await S.call(webhook, cb('lang|ru', 111));
  assert.equal(S.state.db.peek('tg_chats', '111').lang, 'ru');
  assert.ok(S.state.tg.some((x) => x.method === 'sendMessage' && x.payload.reply_markup && x.payload.reply_markup.keyboard));
});

test('webhook: faqat o\'z raqamini ulash mumkin; telefon telegram_links ga yoziladi', async () => {
  S.reset({ tg_chats: { 111: { lang: 'uz' } } });
  await S.call(webhook, msg({ contact: { phone_number: '+998 90 111 22 33', user_id: 999 } }));
  assert.equal(S.state.db.count('telegram_links'), 0, 'boshqa odamning kontakti qabul qilinmaydi');
  await S.call(webhook, msg({ contact: { phone_number: '+998 90 111 22 33', user_id: 111 } }));
  const l = S.state.db.peek('telegram_links', '998901112233');
  assert.equal(l.chatId, 111); assert.equal(l.lang, 'uz');
});

test('webhook: /toxtat va /yoqish davomat xabarlarini boshqaradi', async () => {
  S.reset({ tg_chats: { 111: { lang: 'uz' } }, telegram_links: { '998901112233': { chatId: 111, lang: 'uz' } } });
  await S.call(webhook, msg({ text: '/toxtat' }));
  assert.equal(S.state.db.peek('telegram_links', '998901112233').muteAbsence, true);
  await S.call(webhook, msg({ text: '/yoqish' }));
  assert.equal(S.state.db.peek('telegram_links', '998901112233').muteAbsence, false);
});

test('«Tanishdim»: faqat shu raqamga ulangan hisob tasdiqlay oladi, bir marta yoziladi, jurnalga tushadi', async () => {
  S.reset({ tg_chats: { 111: { lang: 'uz' } }, telegram_links: { '998901112233': { chatId: 111, lang: 'uz' } }, notify_log: { n1: { phone: '998901112233', name: 'Ali Valiyev', cls: '9-A', date: '04.12.2026' } } });
  await S.call(webhook, cb('ack|n1', 222));
  assert.equal(S.state.db.peek('notify_log', 'n1').ackAt, undefined, 'begona hisob tasdiqlay olmaydi');
  await S.call(webhook, cb('ack|n1', 111));
  assert.ok(S.state.db.peek('notify_log', 'n1').ackAt);
  assert.equal(S.state.db.count('audit_log'), 1);
  S.state.tg.length = 0;
  await S.call(webhook, cb('ack|n1', 111));
  assert.match(answers().pop(), /allaqachon/);
  assert.equal(S.state.db.count('audit_log'), 1);
  S.state.tg.length = 0;
  await S.call(webhook, cb('ack|yoq', 111));
  assert.match(answers().pop(), /topilmadi/);
});

test('taklifnoma tugmalari: Kelaman va Ko\'rdim saqlanadi, javob o\'zgartirilishi mumkin', async () => {
  S.reset({ tg_chats: { 111: { lang: 'uz' } }, telegram_links: { '998901112233': { chatId: 111, lang: 'uz' } }, invite_tok: { tk1: { mid: 'm1', name: 'Ali Valiyev', cls: '9-A', sentPhone: '998901112233', meet: { date: '5-dekabr' } } } });
  await S.call(webhook, cb('ivy|tk1', 111));
  let r = S.state.db.peek('invite_tok', 'tk1');
  assert.equal(r.rsvp, 'yes'); assert.ok(r.seenAt, 'javob ham «ko\'rdi» hisoblanadi'); assert.equal(r.via, 'bot');
  await S.call(webhook, cb('ivn|tk1', 111));
  assert.equal(S.state.db.peek('invite_tok', 'tk1').rsvp, 'no');
  await S.call(webhook, cb('ivy|tk1', 333));
  assert.equal(S.state.db.peek('invite_tok', 'tk1').rsvp, 'no', 'begona hisob o\'zgartira olmaydi');
});
