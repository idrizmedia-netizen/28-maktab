'use strict';
/* QR orqali «Ko'rdim» tasdig'i va sinf bo'yicha taklifnomalar (api/seen.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const seen = require('../api/seen');

const LOG = { items: [
  { name: 'Ali Valiyev', cls: '9-A', date: '2026-12-01', kind: '', qt: 'abcd123456', reason: 'Sir sabab' },
  { name: 'Vali Aliyev', cls: '9-B', date: '2026-12-02', kind: 'summon', qt: 'summ123456' },
] };
const post = (b, ip) => S.call(seen, { headers: { 'x-forwarded-for': ip || '1.1.1.1' }, body: b });

test('QR: noto\'g\'ri belgi 400, noma\'lum belgi 404; xat haqida shaxsiy ma\'lumot qaytarilmaydi', async () => {
  S.reset({ m28letters: { m28_log: LOG } });
  assert.equal((await post({ t: '!!', act: 'check' })).status, 400);
  assert.equal((await post({ t: 'yoqyoqyoq1', act: 'check' })).status, 404);
  const r = await post({ t: 'abcd123456', act: 'check' });
  assert.equal(r.status, 200); assert.equal(r.body.state, 'none');
  assert.equal(JSON.stringify(r.body).includes('Sir sabab'), false);
  assert.equal(JSON.stringify(r.body).includes('Ali'), false);
});

test('QR: «Ko\'rdim» yoziladi, takror bosish sanaydi, jurnalga tushadi', async () => {
  S.reset({ m28letters: { m28_log: LOG } });
  let r = await post({ t: 'abcd123456', act: 'ack' });
  assert.equal(r.body.state, 'seen');
  const ack = S.state.db.peek('letter_acks', 'abcd123456');
  assert.equal(ack.name, 'Ali Valiyev'); assert.equal(ack.clsKey, '9-A'); assert.equal(ack.via, 'qr');
  await post({ t: 'abcd123456', act: 'ack' });
  assert.equal(S.state.db.peek('letter_acks', 'abcd123456').count, 2);
  r = await post({ t: 'abcd123456', act: 'check' });
  assert.equal(r.body.state, 'seen');
  assert.equal(S.state.db.count('audit_log'), 1);
});

test('QR: «Kelaman / Kela olmayman» faqat chaqiruv va taklifnoma xatlarida', async () => {
  S.reset({ m28letters: { m28_log: LOG } });
  assert.equal((await post({ t: 'abcd123456', act: 'rsvp', v: 'yes' })).status, 400, 'ogohlantirish xatida javob yo\'q');
  assert.equal((await post({ t: 'summ123456', act: 'rsvp' })).status, 400, 'javob ko\'rsatilmagan');
  const r = await post({ t: 'summ123456', act: 'rsvp', v: 'no', note: 'Ishda bo\'laman' });
  assert.equal(r.body.rsvp, 'no');
  assert.equal(S.state.db.peek('letter_acks', 'summ123456').rsvpNote, 'Ishda bo\'laman');
  assert.equal((await post({ t: 'summ123456', act: 'check' })).body.rsvp, 'no');
});

test('QR: bitta IP dan 10 daqiqada 40 tadan ortiq so\'rov rad etiladi', async () => {
  S.reset({ m28letters: { m28_log: LOG } });
  let last;
  for (let i = 0; i < 41; i++) last = await post({ t: 'abcd123456', act: 'check' }, '9.9.9.9');
  assert.equal(last.status, 429);
  assert.equal((await post({ t: 'abcd123456', act: 'check' }, '8.8.8.8')).status, 200, 'boshqa IP ta\'sirlanmaydi');
});

test('taklifnoma: belgi barqaror, ochiq sahifa ism va yig\'ilishni ko\'rsatadi, Kelaman saqlanadi; sinf rahbari boshqa sinfga bera olmaydi', async () => {
  S.reset({ admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'] } } });
  const H = { authorization: 'Bearer ' + S.login('rahbar@maktab.uz') };
  const issue = (items) => S.call(seen, { headers: H, body: { act: 'iv_issue', mid: 'm1', iso: '2026-12-10', meet: { title: 'Chorak yig\'ilishi', time: '15:00' }, items } });
  let r = await issue([{ n: 'Ali Valiyev', c: '9-A' }]);
  assert.equal(r.status, 200); const t1 = r.body.items[0].t;
  assert.equal((await issue([{ n: 'Ali Valiyev', c: '9-A' }])).body.items[0].t, t1, 'chop etilgan karta qayta bosilganda ham ishlaydi');
  assert.equal((await issue([{ n: 'Vali Aliyev', c: '10-B' }])).status, 403);
  r = await post({ act: 'iv_check', t: t1 });
  assert.equal(r.body.name, 'Ali Valiyev'); assert.equal(r.body.meet.time, '15:00'); assert.equal(r.body.seen, false);
  r = await post({ act: 'iv_rsvp', t: t1, v: 'yes' });
  assert.equal(r.body.rsvp, 'yes'); assert.equal(r.body.seen, true);
  const st = await S.call(seen, { headers: H, body: { act: 'iv_status', mid: 'm1' } });
  assert.equal(st.body.items[0].rsvp, 'yes');
  const came = await S.call(seen, { headers: H, body: { act: 'iv_came', mid: 'm1', t: t1, came: true } });
  assert.equal(came.body.came, true);
});

test('taklifnoma: botga yuborish — ulangan ota-onaga ketadi, ulanmagan va raqamsiz alohida sanaladi', async () => {
  S.reset({
    admins: { 'toliq@maktab.uz': { role: 'full' } },
    adminonly: { roster: { data: { students: [{ name: 'Ali Valiyev', cls: '9-A', phone: '998901112233' }, { name: 'Vali Aliyev', cls: '9-A', phone: '998901112244' }, { name: 'Sora Karimova', cls: '9-A', phone: '' }] } } },
    telegram_links: { '998901112233': { chatId: 111, lang: 'uz' } },
  });
  const H = { authorization: 'Bearer ' + S.login('toliq@maktab.uz') };
  await S.call(seen, { headers: H, body: { act: 'iv_issue', mid: 'm1', iso: '2026-12-10', meet: {}, items: [{ n: 'Ali Valiyev', c: '9-A' }, { n: 'Vali Aliyev', c: '9-A' }, { n: 'Sora Karimova', c: '9-A' }] } });
  const r = await S.call(seen, { headers: H, body: { act: 'iv_send', mid: 'm1', only: 'unsent' } });
  assert.equal(r.body.sent, 1); assert.equal(r.body.nolink, 1); assert.equal(r.body.nophone, 1);
  assert.equal(S.state.tg.filter((x) => x.method === 'sendMessage').length, 1);
});
