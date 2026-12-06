'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../api/_i18n');
const L = require('../api/_lib');

test('tarjimalar: o\'zbek va rus kalitlari bir xil, o\'zgaruvchilar ({x}) mos', () => {
  const uz = Object.keys(I.D.uz), ru = Object.keys(I.D.ru);
  assert.deepEqual(uz.filter((k) => ru.indexOf(k) < 0), [], 'ruscha tarjimasi yo\'q kalitlar');
  assert.deepEqual(ru.filter((k) => uz.indexOf(k) < 0), [], 'o\'zbekcha matni yo\'q kalitlar');
  const vars = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
  uz.forEach((k) => assert.equal(vars(I.D.ru[k]), vars(I.D.uz[k]), '«' + k + '» da o\'zgaruvchilar mos emas'));
});

test('t(): o\'zgaruvchi o\'rniga qo\'yiladi, noma\'lum til o\'zbekchaga qaytadi, yo\'q kalit nomini qaytaradi', () => {
  assert.equal(I.normLang('en'), 'uz'); assert.equal(I.normLang('ru'), 'ru');
  assert.match(I.t('xx', 'child'), /Farzandingiz/);
  assert.equal(I.t('uz', 'yoq_kalit'), 'yoq_kalit');
  assert.match(I.t('ru', 'cls_sfx', { c: '9-A' }), /9-A класс/);
  assert.equal(I.kindKey('praise'), 'kpraise'); assert.equal(I.kindKey('xyz'), 'k0');
});

test('yangilik matni: HTML va xavfli havolalar zararsizlantiriladi', () => {
  const h = L.fmtBody('<script>alert(1)</script> **qalin** [havola](javascript:alert(1)) [ok](https://28maktab.uz)');
  assert.doesNotMatch(h, /<script/); assert.match(h, /<b>qalin<\/b>/);
  assert.doesNotMatch(h, /href="javascript/); assert.match(h, /href="https:\/\/28maktab\.uz"/);
});
