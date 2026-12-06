'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const CERT = require('../api/_cert');
const seen = require('../api/seen');

const item = { k: 'cert', n: 'Ali Valiyev', c: '9-A', r: 's', ttl: 'FAXRIY YORLIQ', why: 'A\'lo o\'qishi uchun', lbl: '2026–2027 O\'QUV YILI', d: '04.12.2026' };

test('belgi: bir xil hujjat — bir xil belgi, har qanday o\'zgarish — boshqa belgi', () => {
  S.reset();
  const t1 = CERT.token(item);
  assert.match(t1, /^[a-f0-9]{12}$/);
  assert.equal(CERT.token(Object.assign({}, item, { n: '  ali   VALIYEV ' })), t1, 'bo\'shliq va harf kattaligi hisobga olinmaydi');
  assert.notEqual(CERT.token(Object.assign({}, item, { why: 'Boshqa sabab' })), t1);
  assert.notEqual(CERT.token(Object.assign({}, item, { n: 'Vali Aliyev' })), t1);
  assert.notEqual(CERT.token(Object.assign({}, item, { d: '05.12.2026' })), t1);
});

test('berish: cert_tok ga yoziladi, qayta berilsa belgi va birinchi sana o\'zgarmaydi', async () => {
  S.reset();
  const a = await CERT.issue(S.state.db, 'direktor@maktab.uz', [item], 1000);
  assert.equal(a.length, 1);
  const rec = S.state.db.peek('cert_tok', a[0].t);
  assert.equal(rec.n, 'Ali Valiyev'); assert.equal(rec.issuedAt, 1000); assert.equal(rec.revoked, false);
  const b = await CERT.issue(S.state.db, 'boshqa@maktab.uz', [item], 5000);
  assert.equal(b[0].t, a[0].t);
  assert.equal(S.state.db.peek('cert_tok', a[0].t).issuedAt, 1000);
  assert.equal(S.state.db.peek('cert_tok', a[0].t).issuedBy, 'direktor@maktab.uz');
  assert.equal(S.state.db.count('cert_tok'), 1);
});

test('berish: ismsiz qator tashlab ketiladi, 80 tadan ortig\'i qabul qilinmaydi', async () => {
  S.reset();
  const many = []; for (let i = 0; i < 100; i++) many.push(Object.assign({}, item, { n: 'O\'quvchi ' + i }));
  many.push({ n: '' });
  const r = await CERT.issue(S.state.db, 'x@y.uz', many.concat([{ n: '' }]), 1);
  assert.equal(r.length, 80);
});

test('tekshirish: topildi / topilmadi / bekor qilingan / noto\'g\'ri belgi', async () => {
  S.reset();
  const [{ t }] = await CERT.issue(S.state.db, 'direktor@maktab.uz', [item], 1000);
  let r = await CERT.check(S.state.db, t, 2000);
  assert.equal(r.found, true); assert.equal(r.revoked, false);
  assert.equal(r.doc.n, 'Ali Valiyev'); assert.equal(r.doc.ttl, 'FAXRIY YORLIQ');
  assert.equal(r.doc.issuedBy, undefined, 'berilgan admin emaili ochiq javobda chiqmasligi kerak');
  assert.equal(S.state.db.peek('cert_tok', t).views, 1);
  r = await CERT.check(S.state.db, 'abcdef123456');
  assert.equal(r.found, false);
  r = await CERT.check(S.state.db, 'zzz');
  assert.equal(r.status, 400);
  await CERT.revoke(S.state.db, 'direktor@maktab.uz', t, true, 3000);
  r = await CERT.check(S.state.db, t);
  assert.equal(r.revoked, true);
  await CERT.revoke(S.state.db, 'direktor@maktab.uz', t, false);
  assert.equal((await CERT.check(S.state.db, t)).revoked, false);
});

test('API: cert_issue — kirmagan 401, sinf rahbari beradi, bekor qilish faqat admin; cert_check ochiq', async () => {
  S.reset({ admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'] }, 'kuzatuvchi@maktab.uz': { role: 'viewer' } } });
  let r = await S.call(seen, { body: { act: 'cert_issue', items: [item] } });
  assert.equal(r.status, 401);
  r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('kuzatuvchi@maktab.uz') }, body: { act: 'cert_issue', items: [item] } });
  assert.equal(r.status, 403, 'faqat ko\'ruvchi sertifikat bera olmaydi');
  r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('rahbar@maktab.uz') }, body: { act: 'cert_issue', items: [item] } });
  assert.equal(r.status, 200);
  const t = r.body.items[0].t;
  r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('rahbar@maktab.uz') }, body: { act: 'cert_revoke', t } });
  assert.equal(r.status, 403);
  r = await S.call(seen, { body: { act: 'cert_check', t } });
  assert.equal(r.status, 200); assert.equal(r.body.found, true); assert.equal(r.body.revoked, false);
  r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('idrizmedia@gmail.com') }, body: { act: 'cert_revoke', t } });
  assert.equal(r.status, 200);
  r = await S.call(seen, { body: { act: 'cert_check', t } });
  assert.equal(r.body.revoked, true);
  assert.equal(S.state.db.count('audit_log'), 1);
});

test('API: tasdiqlanmagan email bilan kirish rad etiladi', async () => {
  S.reset();
  const r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('idrizmedia@gmail.com', false) }, body: { act: 'cert_issue', items: [item] } });
  assert.equal(r.status, 403);
});
