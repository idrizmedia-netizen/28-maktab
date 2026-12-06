'use strict';
/* Xat yuborish: admin «Telegramda ota-onaga xabar berish» tugmasi (api/send-parent-notice.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const notice = require('../api/send-parent-notice');

const seed = () => ({
  admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'] }, 'kuzatuvchi@maktab.uz': { role: 'viewer' }, 'toliq@maktab.uz': { role: 'full' } },
  telegram_links: { '998901112233': { chatId: 111, lang: 'uz' }, '998901112244': { chatId: 222, lang: 'ru' } },
});
const body = (o) => Object.assign({ phone: '+998 90 111 22 33', name: 'Ali Valiyev', cls: '9-A', date: '04.12.2026', reason: 'Darsga kechikdi', kind: '', qt: 'abcd123456' }, o || {});
const H = (email) => ({ authorization: 'Bearer ' + S.login(email) });
const sendNotice = (email, o, h) => S.call(notice, { headers: h || H(email), body: body(o) });

test('xat: kirmagan foydalanuvchi, tasdiqlanmagan email va admin bo\'lmagan rad etiladi', async () => {
  S.reset(seed());
  assert.equal((await S.call(notice, { body: body() })).status, 401);
  assert.equal((await S.call(notice, { headers: { authorization: 'Bearer yolgon' }, body: body() })).status, 401);
  assert.equal((await S.call(notice, { headers: { authorization: 'Bearer ' + S.login('toliq@maktab.uz', false) }, body: body() })).status, 401);
  assert.equal((await sendNotice('begona@gmail.com')).status, 403);
  assert.equal(S.state.tg.length, 0);
});

test('xat: faqat ko\'ruvchi yubora olmaydi, sinf rahbari faqat o\'z sinfiga', async () => {
  S.reset(seed());
  assert.equal((await sendNotice('kuzatuvchi@maktab.uz')).status, 403);
  assert.equal((await sendNotice('rahbar@maktab.uz', { cls: '10-B' })).status, 403);
  assert.equal((await sendNotice('rahbar@maktab.uz', { cls: '9a' })).status, 200, '«9a» = «9-A»');
  assert.equal(S.state.db.count('notify_log'), 1);
});

test('xat: noto\'g\'ri raqam 400; botga ulanmagan ota-ona «not_linked», xabar yozilmaydi', async () => {
  S.reset(seed());
  assert.equal((await sendNotice('toliq@maktab.uz', { phone: '123' })).status, 400);
  const r = await sendNotice('toliq@maktab.uz', { phone: '+998 91 000 00 00' });
  assert.equal(r.body.status, 'not_linked'); assert.equal(S.state.db.count('notify_log'), 0);
});

test('xat: ota-onaga tilida matn + «Tanishdim» tugmasi ketadi va notify_log ga yoziladi', async () => {
  S.reset(seed());
  let r = await sendNotice('toliq@maktab.uz');
  assert.equal(r.body.status, 'sent');
  let m = S.state.tg.filter((x) => x.method === 'sendMessage')[0].payload;
  assert.equal(m.chat_id, 111); assert.match(m.text, /Ali Valiyev/); assert.match(m.text, /Darsga kechikdi/);
  assert.equal(m.reply_markup.inline_keyboard[0][0].callback_data, 'ack|' + r.body.logId);
  const log = S.state.db.peek('notify_log', r.body.logId);
  assert.equal(log.phone, '998901112233'); assert.equal(log.clsKey, '9-A'); assert.equal(log.qt, 'abcd123456'); assert.equal(log.sentBy, 'toliq@maktab.uz');
  S.state.tg.length = 0;
  r = await sendNotice('toliq@maktab.uz', { phone: '998901112244', kind: 'summon', reason: 'Dars' });
  m = S.state.tg.filter((x) => x.method === 'sendMessage')[0].payload;
  assert.match(m.text, /школ/i, 'rus tilidagi ota-onaga rus matni');
});

test('xat: Telegram xato qaytarsa 502 va notify_log yozilmaydi; PDF xatosi asosiy xabarni buzmaydi', async () => {
  S.reset(seed());
  S.state.tgImpl = () => ({ ok: false, description: 'Forbidden: bot was blocked' });
  const r = await sendNotice('toliq@maktab.uz');
  assert.equal(r.status, 502); assert.equal(S.state.db.count('notify_log'), 0);
  S.reset(seed());
  const ok = await sendNotice('toliq@maktab.uz', { pdfBase64: Buffer.from('%PDF-1.4 test').toString('base64') });
  assert.equal(ok.body.status, 'sent'); assert.equal(ok.body.pdfSent, true); assert.equal(S.state.docs.length, 1);
  assert.match(S.state.docs[0].name, /ogohlantirish-xati-04\.12\.2026\.pdf/);
});
