'use strict';
/* Avtomatik vazifalar: eslatma, davomat xabari, taklifnoma eslatmasi, haftalik xabarlar */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const T = require('../api/_tasks');

const at = (y, m, d, h) => Date.UTC(y, m - 1, d, (h == null ? 10 : h) - 5);   // Toshkent vaqti (UTC+5)
const FRI = at(2026, 12, 4), SUN = at(2026, 12, 6), MON = at(2026, 12, 7);
const sent = () => S.state.tg.filter((x) => x.method === 'sendMessage');

function base(extra) {
  return Object.assign({
    adminonly: { roster: { data: { students: [
      { name: 'Ali Valiyev', cls: '9-A', phone: '+998 90 111 22 33' },
      { name: 'Vali Aliyev', cls: '9-A', phone: '+998901112244' },
    ], reportPhone: '998901112299' } } },
    telegram_links: { '998901112233': { chatId: 111, lang: 'uz' }, '998901112244': { chatId: 222, lang: 'ru' } },
    m28letters: {
      m28_attst: { items: [{ id: 's1', name: 'Ali Valiyev', cls: '9-A' }, { id: 's2', name: 'Vali Aliyev', cls: '9-A' }] },
      'm28_att_2026-12_9-A': { kind: 'att', cls: '9-A', a: { s1: { 1: 'Sz', 2: 'Kch', 3: 'Kas' }, s2: {} }, off: {} },
      m28_log: { items: [] },
    },
    publicinfo: { settings: { data: { auto: { abs: { on: true }, wkp: { on: true }, wkt: { on: true }, rem: { on: true, days: 3, max: 1 } } } } },
  }, extra || {});
}

/* ---------- davomat xabari ---------- */
test('davomat xabari: kecha «Kas» belgilangan o\'quvchining ota-onasiga bir marta ketadi', async () => {
  S.reset(base());
  let r = await T.taskAbsence(S.taskCtx(FRI), {});
  assert.equal(r.sent, 1);
  assert.equal(sent()[0].payload.chat_id, 111);
  assert.match(sent()[0].payload.text, /Ali Valiyev/); assert.match(sent()[0].payload.text, /03\.12\.2026/); assert.match(sent()[0].payload.text, /Kasal/);
  r = await T.taskAbsence(S.taskCtx(FRI), {});
  assert.equal(r.sent, 0); assert.equal(r.already, 1, 'takror xabar yuborilmaydi');
});

test('davomat xabari: o\'chiq bo\'lsa jim; «Kch» faqat yoqilganda; /toxtat bosganga yuborilmaydi; dry hech narsa yubormaydi', async () => {
  S.reset(base({ publicinfo: { settings: { data: { auto: { abs: { on: false } } } } } }));
  assert.equal((await T.taskAbsence(S.taskCtx(FRI), {})).skipped, 'off');
  S.reset(base({ m28letters: Object.assign(base().m28letters, { 'm28_att_2026-12_9-A': { kind: 'att', cls: '9-A', a: { s1: { 3: 'Kch' } }, off: {} } }) }));
  assert.equal((await T.taskAbsence(S.taskCtx(FRI), {})).sent, 0);
  S.reset(base({ m28letters: Object.assign(base().m28letters, { 'm28_att_2026-12_9-A': { kind: 'att', cls: '9-A', a: { s1: { 3: 'Kch' } }, off: {} } }), publicinfo: { settings: { data: { auto: { abs: { on: true, late: true } } } } } }));
  assert.equal((await T.taskAbsence(S.taskCtx(FRI), {})).sent, 1);
  S.reset(base({ telegram_links: { '998901112233': { chatId: 111, lang: 'uz', muteAbsence: true } } }));
  const r = await T.taskAbsence(S.taskCtx(FRI), {});
  assert.equal(r.sent, 0); assert.equal(r.muted, 1);
  S.reset(base());
  const d = await T.taskAbsence(S.taskCtx(FRI), { dry: true });
  assert.equal(d.wouldSend, 1); assert.equal(sent().length, 0); assert.equal(S.state.db.count('absence_sent'), 0);
});

test('davomat xabari: ta\'til kuni dam olish kuni hisoblanadi', async () => {
  S.reset(base({ publicinfo: { settings: { data: { auto: { abs: { on: true } } } }, breaks: { items: [{ from: '2026-12-01', to: '2026-12-31' }] } } }));
  assert.equal((await T.taskAbsence(S.taskCtx(FRI), {})).sent, 0);
});

/* ---------- ko'rilmagan xatlar eslatmasi ---------- */
const LETTER = { id: 'l1', name: 'Ali Valiyev', cls: '9-A', date: '2026-11-25', at: at(2026, 11, 25), kind: '', reason: 'Darsga kechikdi', qt: 'abcd123456' };

test('eslatma: ko\'rilmagan xatga «Tanishdim» tugmali eslatma bir marta ketadi', async () => {
  S.reset(base({ m28letters: Object.assign(base().m28letters, { m28_log: { items: [LETTER] } }) }));
  let r = await T.taskReminders(S.taskCtx(FRI), {});
  assert.equal(r.sent, 1);
  const m = sent()[0].payload;
  assert.equal(m.chat_id, 111);
  assert.match(m.reply_markup.inline_keyboard[0][0].callback_data, /^ack\|/);
  assert.equal(S.state.db.count('notify_log'), 1);
  r = await T.taskReminders(S.taskCtx(FRI + 5 * 86400000), {});
  assert.equal(r.sent, 0); assert.equal(r.maxed, 1, 'eng ko\'pi bilan belgilangan marta');
});

test('eslatma: ko\'rilgan (QR yoki bot), minnatdorchilik, muddati yetmagan va juda eski xatlarga yuborilmaydi', async () => {
  const items = [
    Object.assign({}, LETTER, { id: 'a', qt: 'seen000001' }),
    Object.assign({}, LETTER, { id: 'b', qt: 'praise0001', kind: 'praise' }),
    Object.assign({}, LETTER, { id: 'c', qt: 'fresh00001', at: FRI - 86400000 }),
    Object.assign({}, LETTER, { id: 'd', qt: 'old0000001', at: FRI - 60 * 86400000 }),
    Object.assign({}, LETTER, { id: 'e', qt: 'deliv00001', deliv: true }),
  ];
  S.reset(base({ m28letters: Object.assign(base().m28letters, { m28_log: { items } }), letter_acks: { seen000001: { at: 1 } } }));
  const r = await T.taskReminders(S.taskCtx(FRI), {});
  assert.equal(r.sent, 0);
  assert.equal(r.seen, 2); assert.equal(r.waiting, 1);
});

/* ---------- taklifnoma eslatmasi ---------- */
test('taklifnoma eslatmasi: ertangi yig\'ilishga ko\'rmagan ota-onaga Kelaman/Kela olmayman tugmalari bilan, bir marta', async () => {
  S.reset(base({
    invite_meets: { m1: { mid: 'm1', cls: '9-A', date: '2026-12-05', remind: true, meet: { title: 'Yig\'ilish' } } },
    invite_tok: {
      tok1: { mid: 'm1', name: 'Ali Valiyev', cls: '9-A', meet: { date: '5-dekabr', time: '15:00', place: '12-xona', times: [] } },
      tok2: { mid: 'm1', name: 'Vali Aliyev', cls: '9-A', meet: {}, rsvp: 'yes' },
    },
  }));
  let r = await T.taskInvites(S.taskCtx(FRI), {});
  assert.equal(r.sent, 1); assert.equal(r.seen, 1);
  const kb = sent()[0].payload.reply_markup.inline_keyboard;
  assert.equal(kb[0][0].callback_data, 'ivy|tok1'); assert.equal(kb[0][1].callback_data, 'ivn|tok1');
  r = await T.taskInvites(S.taskCtx(FRI), {});
  assert.equal(r.sent, 0); assert.equal(r.already, 1);
});

test('taklifnoma eslatmasi: eslatma o\'chirilgan yoki yig\'ilish uzoq bo\'lsa hech narsa yuborilmaydi', async () => {
  S.reset(base({ invite_meets: { m1: { mid: 'm1', cls: '9-A', date: '2026-12-05', remind: false } }, invite_tok: { tok1: { mid: 'm1', name: 'Ali Valiyev', cls: '9-A', meet: {} } } }));
  assert.equal((await T.taskInvites(S.taskCtx(FRI), {})).meetings, 0);
  S.reset(base({ invite_meets: { m1: { mid: 'm1', cls: '9-A', date: '2026-12-20', remind: true } }, invite_tok: { tok1: { mid: 'm1', name: 'Ali Valiyev', cls: '9-A', meet: {} } } }));
  assert.equal((await T.taskInvites(S.taskCtx(FRI), {})).meetings, 0);
});

/* ---------- haftalik davomat (ota-onaga) ---------- */
test('hafta kunlari: oxirgi 7 kun, eski sanadan yangisiga', () => {
  const ctx = S.taskCtx(SUN);
  assert.deepEqual(T.weekDays(ctx, 0), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(T.weekDays(ctx, -1)[6], '2026-12-05');
});

test('haftalik davomat: hisob to\'g\'ri (dars kunlari, kelgan, kelmagan, kechikkan); yakshanba kuni, rus tilida ham', async () => {
  S.reset(base());
  const per = await T.weekAttendance(S.taskCtx(SUN), T.weekDays(S.taskCtx(SUN), 0));
  assert.deepEqual([per.s1.school, per.s1.came, per.s1.abs, per.s1.late], [5, 3, 2, 1]);
  assert.deepEqual([per.s2.school, per.s2.came, per.s2.abs], [5, 5, 0]);
  const r = await T.taskWeeklyParents(S.taskCtx(SUN), {});
  assert.equal(r.sent, 2);
  const a = sent().filter((x) => x.payload.chat_id === 111)[0].payload.text;
  assert.match(a, /Haftalik davomat/); assert.match(a, /<b>5<\/b>/); assert.match(a, /01\.12: Sababsiz/); assert.match(a, /03\.12: Kasal/); assert.match(a, /Kechikkan: 1/);
  const b = sent().filter((x) => x.payload.chat_id === 222)[0].payload.text;
  assert.match(b, /Посещаемость за неделю/); assert.match(b, /Всю неделю/);
});

test('haftalik davomat: faqat yakshanba; qayta yuborilmaydi; o\'chiq bo\'lsa jim; /toxtat hurmat qilinadi', async () => {
  S.reset(base());
  assert.equal((await T.taskWeeklyParents(S.taskCtx(FRI), {})).skipped, 'yakshanba emas');
  assert.equal((await T.taskWeeklyParents(S.taskCtx(SUN), {})).sent, 2);
  const r = await T.taskWeeklyParents(S.taskCtx(SUN), {});
  assert.equal(r.sent, 0); assert.equal(r.already, 2);
  S.reset(base({ publicinfo: { settings: { data: { auto: {} } } } }));
  assert.equal((await T.taskWeeklyParents(S.taskCtx(SUN), {})).skipped, 'off');
  S.reset(base({ telegram_links: { '998901112233': { chatId: 111, muteAbsence: true }, '998901112244': { chatId: 222 } } }));
  const m = await T.taskWeeklyParents(S.taskCtx(SUN), {});
  assert.equal(m.muted, 1); assert.equal(m.sent, 1);
});

/* ---------- haftalik xulosa (sinf rahbariga) ---------- */
test('sinf rahbariga xulosa: kelmaganlar, ko\'rilmagan xatlar, yig\'ilish javoblari (dushanba)', async () => {
  S.reset(base({
    admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'], phone: '+998 90 777 66 55' }, 'toliq@maktab.uz': { role: 'full' } },
    telegram_links: { '998907776655': { chatId: 777, lang: 'uz' } },
    m28letters: Object.assign(base().m28letters, { m28_log: { items: [LETTER, Object.assign({}, LETTER, { id: 'z', name: 'Boshqa Sinf', cls: '10-B', qt: 'other00001' })] } }),
    invite_meets: { m1: { mid: 'm1', cls: '9-A', date: '2026-12-10', meet: { title: 'Chorak yig\'ilishi', time: '15:00' } } },
    invite_tok: { t1: { mid: 'm1', rsvp: 'yes' }, t2: { mid: 'm1', rsvp: 'no' }, t3: { mid: 'm1' }, t4: { mid: 'm1' } },
  }));
  let r = await T.taskWeeklyTeachers(S.taskCtx(MON), {});
  assert.equal(r.teachers, 1); assert.equal(r.sent, 1);
  const m = sent()[0].payload;
  assert.equal(m.chat_id, 777); assert.equal(m.parse_mode, 'HTML');
  assert.match(m.text, /9-A/); assert.match(m.text, /Kelmaganlar<\/b>: 1 ta/); assert.match(m.text, /Ali Valiyev — 2 kun/);
  assert.match(m.text, /ko'rmagan xatlar<\/b>: 1 ta/); assert.doesNotMatch(m.text, /Boshqa Sinf/, 'boshqa sinf xati ko\'rinmasligi kerak');
  assert.match(m.text, /keladi: 1 · 🙅 kelmaydi: 1 · javobsiz: 2 \(jami 4\)/);
  r = await T.taskWeeklyTeachers(S.taskCtx(MON), {});
  assert.equal(r.already, 1); assert.equal(sent().length, 1);
});

test('sinf rahbariga xulosa: dushanba emas / o\'chiq / telefonsiz / ulanmagan holatlar', async () => {
  const adm = { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'], phone: '998907776655' } };
  S.reset(base({ admins: adm }));
  assert.equal((await T.taskWeeklyTeachers(S.taskCtx(FRI), {})).skipped, 'dushanba emas');
  S.reset(base({ admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'] } } }));
  assert.equal((await T.taskWeeklyTeachers(S.taskCtx(MON), {})).noPhone, 1);
  S.reset(base({ admins: adm }));
  assert.equal((await T.taskWeeklyTeachers(S.taskCtx(MON), {})).noLink, 1);
  S.reset(base({ admins: adm, publicinfo: { settings: { data: { auto: {} } } } }));
  assert.equal((await T.taskWeeklyTeachers(S.taskCtx(MON), {})).skipped, 'off');
});

test('runDaily: bitta vazifa xato bersa, qolganlari bajariladi va natija saqlanadi', async () => {
  S.reset(base());
  const ctx = S.taskCtx(SUN, { listAtt: async () => { throw new Error('qidiruv ishlamadi'); } });
  const res = await T.runDaily(ctx, { by: 'test' });
  const names = res.map((x) => x.task);
  ['news', 'absence', 'reminders', 'invites', 'weeklyParents', 'weeklyTeachers', 'backup', 'quarter'].forEach((n) => assert.ok(names.indexOf(n) >= 0 || res.some((x) => x.task === n), n + ' bajarilmadi'));
  assert.ok(res.some((x) => x.error), 'xato natijada ko\'rinishi kerak');
  assert.ok(S.state.db.peek('cron_status', 'last'));
});
