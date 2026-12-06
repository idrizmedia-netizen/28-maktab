'use strict';
/* Oylik hisobot (api/monthly-report.js) va PDF (api/_pdf.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');

const month = new Date().toISOString().slice(0, 7);
const seed = () => ({
  adminonly: { roster: { data: { reportPhone: '+998 90 111 22 99', students: [] } } },
  telegram_links: { '998901112299': { chatId: 999, lang: 'uz' } },
  m28letters: { m28_log: { items: [
    { name: 'Ali Valiyev', cls: '9-A', date: month + '-03', kind: '', reason: 'Kechikdi', qt: 'q1' },
    { name: 'Vali Aliyev', cls: '9-A', date: month + '-04', kind: 'praise', reason: 'Olimpiada' },
    { name: 'Sora Karimova', cls: '10-B', date: month + '-05', kind: '', reason: 'Kechikdi' },
  ] } },
});
let monthly;
try { monthly = require('../api/monthly-report'); } catch (e) { monthly = null; }

test('oylik hisobot: modul yuklanadi (pdfkit va shrift fayli joyida)', { skip: !monthly && 'pdfkit o\'rnatilmagan: npm install' }, () => {
  assert.equal(typeof monthly.run, 'function');
});

test('oylik hisobot: raqam kiritilmagan / botga ulanmagan bo\'lsa o\'tkazib yuboriladi', { skip: !monthly && 'pdfkit yo\'q' }, async () => {
  S.reset({});
  assert.equal((await monthly.run({ current: true })).reason, 'no-report-phone');
  S.reset({ adminonly: { roster: { data: { reportPhone: '998901112299' } } } });
  assert.equal((await monthly.run({ current: true })).reason, 'phone-not-linked');
});

test('oylik hisobot: PDF tuziladi va hisobot raqamiga hujjat sifatida yuboriladi', { skip: !monthly && 'pdfkit yo\'q' }, async () => {
  S.reset(seed());
  const d = await monthly.run({ current: true, dry: true });
  assert.equal(d.status, 'dry'); assert.equal(d.count, 3); assert.ok(d.pdfBytes > 1000, 'PDF bo\'sh');
  assert.equal(S.state.docs.length, 0);
  const r = await monthly.run({ current: true });
  assert.equal(r.status, 'sent'); assert.equal(r.as, 'pdf');
  assert.equal(S.state.docs[0].chatId, 999); assert.match(S.state.docs[0].name, /^oylik-hisobot-\d{4}-\d{2}\.pdf$/);
});

test('oylik hisobot: xat yo\'q bo\'lsa qisqa xabar; cron kalitisiz 401', { skip: !monthly && 'pdfkit yo\'q' }, async () => {
  const empty = seed(); empty.m28letters.m28_log.items = [];
  S.reset(empty);
  const r = await monthly.run({ current: true });
  assert.equal(r.count, 0); assert.match(S.state.tg[0].payload.text, /hech qanday xat berilmagan/);
  process.env.CRON_SECRET = 'cron-sir';
  try {
    assert.equal((await S.call(monthly, { method: 'GET', headers: { authorization: 'Bearer xato' } })).status, 401);
  } finally { delete process.env.CRON_SECRET; }
});
