'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const VOTE = require('../api/_vote');
const { t, normLang } = require('../api/_i18n');
const seen = require('../api/seen');
const webhook = require('../api/telegram-webhook');

const ROSTER = [
  { name: 'Ali Valiyev', cls: '9-A', phone: '+998 90 111 22 33' },
  { name: 'Vali Aliyev', cls: '9-B', phone: '+998901112244' },   // botga ulanmagan
  { name: 'Hasan Husanov', cls: '10-A', phone: '' },               // raqam yo'q
  { name: 'Sora Karimova', cls: '5-A', phone: '+998901112255' },   // saylovga huquqi yo'q (sinf)
  { name: 'Ali Valiyev', cls: '9-A', phone: '+998901112233' },     // takror qator
];
const CANDS = [{ n: 'Aziza Nurova', c: '10-A' }, { n: 'Bobur Karimov', c: '11-B' }, { n: 'Aziza Nurova', c: '10-A' }];
const seed = () => ({ telegram_links: { '998901112233': { chatId: 111, lang: 'uz' }, '998901112255': { chatId: 555, lang: 'ru' } } });
const deps = () => ({ db: S.state.db, tgApi: require('../api/_lib').tgApi, t, normLang });
async function mkPoll(over) {
  const r = await VOTE.createPoll(S.state.db, 'direktor@maktab.uz', Object.assign({ title: 'Kelajak lideri', dir: 'Kelajak lideri', classes: ['9', '10-A'], cands: CANDS }, over || {}), 1000);
  assert.ok(r.ok, r.error); return r.poll;
}

test('saylov yaratish: tekshiruvlar va takror nomzodlar olib tashlanadi', async () => {
  S.reset();
  assert.equal((await VOTE.createPoll(S.state.db, 'a@b.uz', { title: 'X', cands: [{ n: 'Yagona' }] })).ok, false);
  assert.equal((await VOTE.createPoll(S.state.db, 'a@b.uz', { title: '', cands: CANDS })).ok, false);
  const p = await mkPoll();
  assert.equal(p.cands.length, 2);
  assert.deepEqual(p.classes, ['9', '10-A']);
  assert.equal(p.status, 'open');
});

test('huquqli o\'quvchilar: butun parallel («9») va aniq sinf, takror qator bitta', async () => {
  S.reset();
  const p = await mkPoll();
  const e = VOTE.eligible(ROSTER, p);
  assert.deepEqual(e.map((x) => x.name).sort(), ['Ali Valiyev', 'Hasan Husanov', 'Vali Aliyev']);
});

test('botga yuborish: ulanganlarga bitta bulletin, ulanmagan / raqamsiz alohida sanaladi, qayta yuborilmaydi', async () => {
  S.reset(seed());
  const p = await mkPoll();
  let r = await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  assert.equal(r.eligible, 3); assert.equal(r.sent, 1); assert.equal(r.nolink, 1); assert.equal(r.nophone, 1);
  const msgs = S.state.tg.filter((x) => x.method === 'sendMessage');
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].payload.chat_id, 111);
  assert.match(msgs[0].payload.text, /Ali Valiyev/);
  assert.equal(msgs[0].payload.reply_markup.inline_keyboard.length, 2);
  assert.match(msgs[0].payload.reply_markup.inline_keyboard[0][0].callback_data, /^kv\|p[a-z0-9]+\|0\|[a-f0-9]{8}$/);
  assert.ok(msgs[0].payload.reply_markup.inline_keyboard[0][0].callback_data.length <= 64);
  r = await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  assert.equal(r.sent, 0); assert.equal(r.skipped, 1);
});

test('ovoz: bir o\'quvchi — bir ovoz, boshqa chat ovoz bera olmaydi, yopilgan saylovda ovoz yo\'q', async () => {
  S.reset(seed());
  const p = await mkPoll();
  await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  const vk = VOTE.ballotKey(p.id, 'Ali Valiyev', '9-A');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk, chatId: 999 })).status, 'denied');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 7, vk, chatId: 111 })).status, 'notfound');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk: 'zzzzzzzz', chatId: 111 })).status, 'denied');
  const ok = await VOTE.castVote(S.state.db, { pollId: p.id, idx: 1, vk, chatId: 111 });
  assert.equal(ok.status, 'ok'); assert.equal(ok.cand.n, 'Bobur Karimov');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk, chatId: 111 })).status, 'already', 'ikkinchi ovoz qabul qilinmaydi');
  const tl = await VOTE.tally(S.state.db, p);
  assert.deepEqual(tl.counts, { 0: 0, 1: 1 }); assert.equal(tl.voted, 1); assert.equal(tl.sent, 1);
  await VOTE.setStatus(S.state.db, p.id, 'closed');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk, chatId: 111 })).status, 'closed');
});

test('ikki aka-uka bitta raqamda: har biri alohida bulletin, alohida ovoz', async () => {
  S.reset(seed());
  const p = await mkPoll({ classes: [] });
  const roster = [{ name: 'Ali Valiyev', cls: '9-A', phone: '998901112233' }, { name: 'Anvar Valiyev', cls: '7-B', phone: '998901112233' }];
  const r = await VOTE.sendPoll(deps(), p.id, roster, 'unsent');
  assert.equal(r.sent, 2);
  const a = VOTE.ballotKey(p.id, 'Ali Valiyev', '9-A'), b = VOTE.ballotKey(p.id, 'Anvar Valiyev', '7-B');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk: a, chatId: 111 })).status, 'ok');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: p.id, idx: 1, vk: b, chatId: 111 })).status, 'ok');
  assert.equal((await VOTE.tally(S.state.db, p)).voted, 2);
});

test('Telegram tugmasi: ovoz qabul qilinadi, xabar yangilanadi, takror bosish rad etiladi', async () => {
  S.reset(seed());
  const p = await mkPoll();
  await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  S.state.tg.length = 0;
  const vk = VOTE.ballotKey(p.id, 'Ali Valiyev', '9-A');
  const cb = (chat) => ({ body: { callback_query: { id: 'q', data: 'kv|' + p.id + '|0|' + vk, message: { message_id: 5, chat: { id: chat } }, from: { id: chat } } } });
  let r = await S.call(webhook, cb(111));
  assert.equal(r.status, 200);
  assert.ok(S.state.tg.some((x) => x.method === 'editMessageText' && /Aziza Nurova/.test(x.payload.text)));
  S.state.tg.length = 0;
  await S.call(webhook, cb(111));
  const ans = S.state.tg.filter((x) => x.method === 'answerCallbackQuery').pop();
  assert.match(ans.payload.text, /allaqachon/);
  S.state.tg.length = 0;
  await S.call(webhook, cb(222));
  assert.equal(S.state.tg.filter((x) => x.method === 'answerCallbackQuery').pop().payload.text, 'Ruxsat yo\'q');
  assert.equal((await VOTE.tally(S.state.db, p)).voted, 1);
});

test('API: faqat owner/full saylov boshqaradi; ro\'yxat jami ovozlarni ko\'rsatadi', async () => {
  S.reset(Object.assign(seed(), { admins: { 'rahbar@maktab.uz': { role: 'homeroom', classes: ['9-A'] }, 'toliq@maktab.uz': { role: 'full' } }, adminonly: { roster: { data: { students: ROSTER } } } }));
  let r = await S.call(seen, { headers: { authorization: 'Bearer ' + S.login('rahbar@maktab.uz') }, body: { act: 'kg_poll_create', title: 'T', cands: CANDS } });
  assert.equal(r.status, 403);
  const H = { authorization: 'Bearer ' + S.login('toliq@maktab.uz') };
  r = await S.call(seen, { headers: H, body: { act: 'kg_poll_create', title: 'Kelajak lideri', classes: ['9'], cands: CANDS } });
  assert.equal(r.status, 200); const id = r.body.poll.id;
  r = await S.call(seen, { headers: H, body: { act: 'kg_poll_send', id } });
  assert.equal(r.body.sent, 1);
  const vk = VOTE.ballotKey(id, 'Ali Valiyev', '9-A');
  await VOTE.castVote(S.state.db, { pollId: id, idx: 0, vk, chatId: 111 });
  r = await S.call(seen, { headers: H, body: { act: 'kg_poll_list' } });
  assert.equal(r.body.polls[0].voted, 1); assert.equal(r.body.polls[0].cands[0].votes, 1);
  assert.equal(JSON.stringify(r.body).includes('chatId'), false, 'ro\'yxatda shaxsiy ma\'lumot yo\'q');
  r = await S.call(seen, { headers: H, body: { act: 'kg_poll_close', id } });
  assert.equal(r.status, 200);
  r = await S.call(seen, { headers: H, body: { act: 'kg_poll_delete', id } });
  assert.equal(S.state.db.count('kg_polls'), 0); assert.equal(S.state.db.count('kg_ballots'), 0);
});

/* ===== Saytdan onlayn ovoz berish ===== */
const WEB_ROSTER = [
  { name: 'Ali Valiyev', cls: '9-A', phone: '+998901112233' },
  { name: 'Laylo Valiyeva', cls: '10-A', phone: '+998901112233' },     // aka-uka: bitta raqam, ikki o'quvchi
  { name: 'Sora Karimova', cls: '5-A', phone: '+998901112233' },       // saylovga huquqi yo'q sinf
  { name: 'Begona Odam', cls: '9-A', phone: '+998909999999' },
];

test('saytdan ovoz: ruxsat berilmaguncha ochiq ro\'yxatda chiqmaydi, ruxsatdan keyin faqat umumiy ma\'lumot chiqadi', async () => {
  S.reset(seed());
  const p = await mkPoll();
  assert.equal(p.web, false);
  assert.deepEqual(await VOTE.publicOpen(S.state.db), []);
  assert.equal((await VOTE.setWeb(S.state.db, 'yoq', true)).ok, false);
  await VOTE.setWeb(S.state.db, p.id, true);
  const pub = await VOTE.publicOpen(S.state.db);
  assert.equal(pub.length, 1);
  assert.deepEqual(Object.keys(pub[0]).sort(), ['dir', 'id', 'n', 'school', 'title']);
  await VOTE.setStatus(S.state.db, p.id, 'closed');
  assert.deepEqual(await VOTE.publicOpen(S.state.db), [], 'yopilgan saylov ko\'rinmaydi');
});

test('webStart: ruxsatsiz saylovda bulletin berilmaydi', async () => {
  S.reset(seed());
  const p = await mkPoll();
  const r = await VOTE.webStart(deps(), p.id, 111, WEB_ROSTER, 'uz');
  assert.equal(r.status, 'closed');
  assert.equal(S.state.tg.length, 0);
});

test('webStart: raqamga tegishli huquqli o\'quvchilarga bittadan bulletin, huquqsiz sinf va begona o\'quvchi kirmaydi', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.setWeb(S.state.db, p.id, true);
  const r = await VOTE.webStart(deps(), p.id, 111, WEB_ROSTER, 'uz');
  assert.equal(r.status, 'ok'); assert.equal(r.sent, 2);
  const txt = S.state.tg.filter((x) => x.method === 'sendMessage').map((x) => x.payload.text).join('|');
  assert.match(txt, /Ali Valiyev/); assert.match(txt, /Laylo Valiyeva/);
  assert.doesNotMatch(txt, /Sora Karimova|Begona/);
  // ovoz beramiz, keyin qayta kirsa: bulletin qayta berilmaydi
  const tgm = S.state.tg.filter((x) => x.method === 'sendMessage')[0].payload;
  const [, pid, idx, vk] = tgm.reply_markup.inline_keyboard[0][0].callback_data.split('|');
  assert.equal((await VOTE.castVote(S.state.db, { pollId: pid, idx, vk, chatId: 111 })).status, 'ok');
  S.state.tg.length = 0;
  const r2 = await VOTE.webStart(deps(), p.id, 111, WEB_ROSTER, 'uz');
  assert.equal(r2.sent, 1); assert.equal(r2.already, 1);
});

test('webStart: raqam bazada yo\'q yoki sinf mos emas bo\'lsa aniq holat qaytadi; ulanmagan chat rad etiladi', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.setWeb(S.state.db, p.id, true);
  assert.equal((await VOTE.webStart(deps(), p.id, 999, WEB_ROSTER, 'uz')).status, 'nolink');
  assert.equal((await VOTE.webStart(deps(), p.id, 111, [{ name: 'Boshqa', cls: '9-A', phone: '+998900000000' }], 'uz')).status, 'nostudent');
  assert.equal((await VOTE.webStart(deps(), p.id, 555, WEB_ROSTER.concat([{ name: 'Sora Karimova', cls: '5-A', phone: '+998901112255' }]), 'ru')).status, 'noclass');
});

test('saytdan ovoz: admin yoqadi/o\'chiradi, ochiq GET faqat ruxsat berilgan saylovni ko\'rsatadi', async () => {
  S.reset(seed());
  S.state.tgImpl = (m) => (m === 'getMe' ? { ok: true, result: { username: 'maktab28_bot' } } : { ok: true, result: { message_id: 1 } });
  const tok = S.login('idrizmedia@gmail.com');
  const p = await mkPoll();
  const open = () => S.call(seen, { method: 'GET', query: { open: '1' } });
  assert.deepEqual((await open()).body.polls, []);
  const on = await S.call(seen, { headers: { authorization: 'Bearer ' + tok }, body: { act: 'kg_poll_web', id: p.id, on: true } });
  assert.equal(on.status, 200);
  const o = await open();
  assert.equal(o.body.polls.length, 1); assert.equal(o.body.bot, 'maktab28_bot');
  // oddiy foydalanuvchi (admin emas) yoqa olmaydi
  const bad = await S.call(seen, { body: { act: 'kg_poll_web', id: p.id, on: false } });
  assert.equal(bad.status, 401);
  await S.call(seen, { headers: { authorization: 'Bearer ' + tok }, body: { act: 'kg_poll_web', id: p.id, on: false } });
  assert.deepEqual((await open()).body.polls, []);
});

test('bot: /start ov_<saylov> — til, raqam ulash bosqichlaridan keyin bulletin keladi (saytdan ovoz)', async () => {
  S.reset({ adminonly: { roster: { data: { students: WEB_ROSTER } } } });
  const p = await mkPoll(); await VOTE.setWeb(S.state.db, p.id, true);
  const msg = (o) => ({ body: { message: Object.assign({ chat: { id: 111 }, from: { id: 111 } }, o) } });
  await S.call(webhook, msg({ text: '/start ov_' + p.id }));
  assert.equal(S.state.db.peek('tg_chats', '111').pendPoll, p.id);
  await S.call(webhook, { body: { callback_query: { id: 'q', data: 'lang|uz', from: { id: 111 }, message: { message_id: 9, chat: { id: 111 } } } } });
  assert.equal(S.state.db.peek('tg_chats', '111').pendPoll, p.id, 'til tanlash kutilayotgan saylovni o\'chirmaydi');
  S.state.tg.length = 0;
  await S.call(webhook, msg({ contact: { phone_number: '+998 90 111 22 33', user_id: 111 } }));
  const ballots = S.state.tg.filter((x) => x.method === 'sendMessage' && x.payload.reply_markup && x.payload.reply_markup.inline_keyboard);
  assert.equal(ballots.length, 2);
  assert.equal(S.state.db.peek('tg_chats', '111').pendPoll, '');
});

test('bot: ulangan foydalanuvchi /start ov_<saylov> bosganda darrov bulletin oladi; yopiq saylovda xabar', async () => {
  S.reset({ telegram_links: { '998901112233': { chatId: 111, lang: 'uz' } }, tg_chats: { 111: { lang: 'uz' } }, adminonly: { roster: { data: { students: WEB_ROSTER } } } });
  const p = await mkPoll();
  const msg = (o) => ({ body: { message: Object.assign({ chat: { id: 111 }, from: { id: 111 } }, o) } });
  await S.call(webhook, msg({ text: '/start ov_' + p.id }));
  assert.equal(S.state.tg.filter((x) => x.payload.reply_markup && x.payload.reply_markup.inline_keyboard).length, 0, 'ruxsat berilmagan: bulletin yo\'q');
  assert.match(S.state.tg[S.state.tg.length - 1].payload.text, /yopiq/);
  await VOTE.setWeb(S.state.db, p.id, true);
  S.state.tg.length = 0;
  await S.call(webhook, msg({ text: '/start ov_' + p.id }));
  assert.equal(S.state.tg.filter((x) => x.payload.reply_markup && x.payload.reply_markup.inline_keyboard).length, 2);
});
