'use strict';
/* Saylov: muddat, natijani e'lon qilish, ishtirok hisoboti, eslatma, kunlik cron */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./setup');
const VOTE = require('../api/_vote');
const T = require('../api/_tasks');
const { t, normLang } = require('../api/_i18n');
const seen = require('../api/seen');

const H = 3600e3;
const ROSTER = [
  { name: 'Ali Valiyev', cls: '9-A', phone: '+998901112233' },
  { name: 'Vali Aliyev', cls: '9-A', phone: '+998901112244' },     // botga ulanmagan
  { name: 'Hasan Husanov', cls: '10-A', phone: '+998901112255' },
];
const CANDS = [{ n: 'Aziza Nurova', c: '10-A' }, { n: 'Bobur Karimov', c: '11-B' }];
const KG = { dirs: [['👑', 'Kelajak lideri'], ['📖', 'Ta‘lim']], schools: [{ n: '28-maktab', e: {} }], cur: 0, u: 1 };
const seed = (extra) => Object.assign({
  telegram_links: { '998901112233': { chatId: 111, lang: 'uz' }, '998901112255': { chatId: 555, lang: 'ru' } },
  adminonly: { roster: { data: { students: ROSTER } }, kengash: { json: JSON.stringify(KG), updatedAt: 1 } },
  publicinfo: { maktab: { tgChannel: '@maktab28_kanal' } },
}, extra || {});
const deps = () => ({ db: S.state.db, tgApi: S.L.tgApi, t, normLang });
const sent = () => S.state.tg.filter((x) => x.method === 'sendMessage');
async function mkPoll(over) {
  const r = await VOTE.createPoll(S.state.db, 'direktor@maktab.uz', Object.assign({ title: 'Kelajak lideri', dir: 'Kelajak lideri', school: '28-maktab', classes: ['9', '10-A'], cands: CANDS }, over || {}));
  assert.ok(r.ok, r.error); return r.poll;
}
async function ballots(id) { const o = []; (await S.state.db.collection('kg_ballots').where('pollId', '==', id).get()).forEach((d) => o.push(d.data())); return o; }
async function voteAll(poll, picks) {   // picks: { '<ism>': nomzod indeksi }
  for (const b of await ballots(poll.id)) if (picks[b.name] != null) assert.equal((await VOTE.castVote(S.state.db, { pollId: poll.id, idx: picks[b.name], vk: b.vk, chatId: b.chatId })).status, 'ok');
}

test('muddat: boshlanishdan oldin va tugagandan keyin ovoz qabul qilinmaydi, ochiq ro\'yxatdan ham yo\'qoladi', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.setWeb(S.state.db, p.id, true);
  await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  const b = (await ballots(p.id))[0], now = Date.now();
  const cast = (at) => VOTE.castVote(S.state.db, { pollId: p.id, idx: 0, vk: b.vk, chatId: b.chatId }, at);
  assert.equal((await VOTE.setCfg(S.state.db, p.id, { openAt: now + 2 * H, closeAt: now + 4 * H })).ok, true);
  assert.equal((await cast(now)).status, 'closed', 'hali boshlanmagan');
  assert.deepEqual(await VOTE.publicOpen(S.state.db), []);
  assert.equal((await VOTE.setCfg(S.state.db, p.id, { openAt: now - H, closeAt: now + H })).ok, true);
  assert.equal((await VOTE.publicOpen(S.state.db)).length, 1);
  assert.equal((await cast(now + 2 * H)).status, 'closed', 'muddat tugagan, cron hali yopmagan bo\'lsa ham');
  assert.equal((await cast(now)).status, 'ok');
});

test('muddat sozlamasi: noto\'g\'ri vaqtlar rad etiladi', async () => {
  S.reset(seed());
  const p = await mkPoll(), now = Date.now();
  assert.equal((await VOTE.setCfg(S.state.db, p.id, { closeAt: now - H })).ok, false);
  assert.equal((await VOTE.setCfg(S.state.db, p.id, { openAt: now + 3 * H, closeAt: now + 2 * H })).ok, false);
  assert.equal((await VOTE.setCfg(S.state.db, 'yoq', { remind: true })).ok, false);
  assert.equal((await VOTE.setCfg(S.state.db, p.id, { remind: true, autoPub: true })).ok, true);
});

test('natijani e\'lon qilish: g\'olib sayt va platformadagi «Saylanganlar»ga tushadi, kanalga bir marta xabar ketadi', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.setCfg(S.state.db, p.id, { autoPub: true });
  await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent');
  await voteAll(p, { 'Ali Valiyev': 0, 'Hasan Husanov': 0 });
  S.state.tg.length = 0;
  const r = await VOTE.finalize(deps(), p.id);
  assert.equal(r.result.winner.n, 'Aziza Nurova'); assert.equal(r.result.winner.votes, 2);
  assert.deepEqual(r.published, { site: true, channel: true });
  const pub = S.state.db.peek('publicinfo', 'kengash');
  assert.equal(pub.published, true); assert.equal(pub.items.length, 1);
  assert.equal(pub.items[0].n, 'Aziza Nurova'); assert.equal(pub.items[0].dir, 'Kelajak lideri'); assert.equal(pub.items[0].ic, '👑'); assert.equal(pub.items[0].v, '2');
  const adm = JSON.parse(S.state.db.peek('adminonly', 'kengash').json);
  assert.equal(adm.schools[0].e[0].name, 'Aziza Nurova'); assert.ok(adm.u > 1);
  const ch = sent().filter((x) => x.payload.chat_id === '@maktab28_kanal');
  assert.equal(ch.length, 1); assert.match(ch[0].payload.text, /Aziza Nurova/); assert.doesNotMatch(ch[0].payload.text, /Bobur/);
  assert.equal(S.state.db.peek('kg_polls', p.id).status, 'closed');
  // qayta yopilsa (masalan, qayta ochilib), kanalga ikkinchi marta yuborilmaydi
  await VOTE.setStatus(S.state.db, p.id, 'open'); S.state.tg.length = 0;
  await VOTE.finalize(deps(), p.id);
  assert.equal(sent().filter((x) => x.payload.chat_id === '@maktab28_kanal').length, 0);
});

test('natijani e\'lon qilish: avto-e\'lon o\'chiq, teng ovoz yoki ovoz yo\'q bo\'lsa hech narsa e\'lon qilinmaydi', async () => {
  S.reset(seed());
  const off = await mkPoll(); await VOTE.sendPoll(deps(), off.id, ROSTER, 'unsent'); await voteAll(off, { 'Ali Valiyev': 0 });
  const r1 = await VOTE.finalize(deps(), off.id);
  assert.equal(r1.result.winner.n, 'Aziza Nurova'); assert.deepEqual(r1.published, { site: false, channel: false });
  assert.equal(S.state.db.peek('publicinfo', 'kengash'), undefined);
  const tie = await mkPoll(); await VOTE.setCfg(S.state.db, tie.id, { autoPub: true });
  await VOTE.sendPoll(deps(), tie.id, ROSTER, 'unsent'); await voteAll(tie, { 'Ali Valiyev': 0, 'Hasan Husanov': 1 });
  const r2 = await VOTE.finalize(deps(), tie.id);
  assert.equal(r2.result.tie, true); assert.equal(r2.result.winner, null); assert.equal(r2.published.site, false);
  const none = await mkPoll(); await VOTE.setCfg(S.state.db, none.id, { autoPub: true });
  const r3 = await VOTE.finalize(deps(), none.id);
  assert.equal(r3.result.winner, null); assert.equal(S.state.db.peek('publicinfo', 'kengash'), undefined);
});

test('natijani e\'lon qilish: avvalgi saylangan o\'rniga yangisi qo\'yiladi, surati o\'sha odamda saqlanadi', async () => {
  S.reset(seed({ publicinfo: { maktab: { tgChannel: '@maktab28_kanal' }, kengash: { published: true, school: '28-maktab', year: '2026–2027', items: [{ ic: '📖', dir: 'Ta‘lim', n: 'Boshqa', c: '8-A', v: '9', ph: 'data:x' }, { ic: '👑', dir: 'Kelajak lideri', n: 'Aziza Nurova', c: '10-A', v: '1', ph: 'data:rasm' }] } } }));
  const p = await mkPoll(); await VOTE.setCfg(S.state.db, p.id, { autoPub: true });
  await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent'); await voteAll(p, { 'Ali Valiyev': 0 });
  await VOTE.finalize(deps(), p.id);
  const pub = S.state.db.peek('publicinfo', 'kengash');
  assert.equal(pub.items.length, 2); assert.equal(pub.items.filter((x) => x.dir === 'Ta‘lim')[0].n, 'Boshqa');
  const it = pub.items.filter((x) => x.dir === 'Kelajak lideri')[0]; assert.equal(it.v, '1'); assert.equal(it.ph, 'data:rasm');
  assert.equal(pub.year, '2026–2027');
});

test('ishtirok hisoboti: sinflar bo\'yicha foiz, ovoz bermaganlar ro\'yxati; kim kimga ovoz bergani yo\'q', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent'); await voteAll(p, { 'Ali Valiyev': 1 });
  const r = await VOTE.report(S.state.db, ROSTER, p.id);
  assert.equal(r.ok, true);
  const a = r.classes.filter((c) => c.cls === '9-A')[0], b = r.classes.filter((c) => c.cls === '10-A')[0];
  assert.deepEqual([a.total, a.sent, a.voted, a.pct], [2, 1, 1, 50]);
  assert.deepEqual([b.total, b.sent, b.voted, b.pct], [1, 1, 0, 0]);
  assert.deepEqual(a.missing, [{ n: 'Vali Aliyev', sent: false }]);
  assert.deepEqual(r.totals, { total: 3, sent: 2, voted: 1, pct: 33 });
  assert.doesNotMatch(JSON.stringify(r), /Aziza|Bobur|cand/);
});

test('eslatma: ovoz bermaganlarga bulletin bilan, avto bir marta; admin tugmasi 6 soatda bir marta', async () => {
  S.reset(seed());
  const p = await mkPoll(); await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent'); await voteAll(p, { 'Ali Valiyev': 0 });
  S.state.tg.length = 0; const now = Date.now();
  const r1 = await VOTE.remind(deps(), p.id, { now });
  assert.equal(r1.sent, 1);
  assert.equal(sent()[0].payload.chat_id, 555); assert.match(sent()[0].payload.text, /Hasan Husanov/); assert.ok(sent()[0].payload.reply_markup.inline_keyboard.length === 2);
  assert.equal((await VOTE.remind(deps(), p.id, { now: now + H })).sent, 0, 'avto: ikkinchi marta yuborilmaydi');
  assert.equal((await VOTE.remind(deps(), p.id, { now: now + 2 * H, force: true })).sent, 0, 'tugma: 6 soat o\'tmagan');
  assert.equal((await VOTE.remind(deps(), p.id, { now: now + 7 * H, force: true })).sent, 1);
  await VOTE.setStatus(S.state.db, p.id, 'closed');
  assert.equal((await VOTE.remind(deps(), p.id, { now: now + 30 * H, force: true })).ok, false, 'yopilgan saylovga eslatma yo\'q');
});

test('kunlik cron: muddati tugagan saylov yopilib e\'lon qilinadi, boshlanganda bulletin ketadi, oxirgi kunda bir marta eslatiladi', async () => {
  S.reset(seed());
  const now = Date.now();
  const a = await mkPoll({ title: 'Boshlanadigan' }); await VOTE.setCfg(S.state.db, a.id, { openAt: now - H, closeAt: now + 30 * H, sendOnOpen: true, remind: true });
  const e = await mkPoll({ title: 'Tugagan', dir: 'Ta‘lim' }); await VOTE.sendPoll(deps(), e.id, ROSTER, 'unsent'); await voteAll(e, { 'Ali Valiyev': 1 });
  await VOTE.setCfg(S.state.db, e.id, { autoPub: true }); await S.state.db.collection('kg_polls').doc(e.id).update({ closeAt: now - H });
  S.state.tg.length = 0;
  const dry = await VOTE.cronPolls(deps(), ROSTER, now, true);
  assert.deepEqual([dry.closed, dry.sentOnOpen, dry.reminded], [1, 1, 1]); assert.equal(sent().length, 0, 'dry: hech narsa yuborilmaydi');
  const r = await VOTE.cronPolls(deps(), ROSTER, now);
  assert.deepEqual([r.closed, r.sentOnOpen, r.reminded, r.errors], [1, 1, 1, 0]);
  assert.equal(S.state.db.peek('kg_polls', e.id).status, 'closed');
  assert.equal(S.state.db.peek('publicinfo', 'kengash').items[0].n, 'Bobur Karimov');
  assert.equal((await ballots(a.id)).length, 2, 'ulangan ikki o\'quvchiga bulletin');
  const again = await VOTE.cronPolls(deps(), ROSTER, now + 24 * H);
  assert.deepEqual([again.closed, again.sentOnOpen, again.reminded], [0, 0, 0], 'ikkinchi kun takrorlanmaydi');
});

test('runDaily: «votes» vazifasi ishlaydi', async () => {
  S.reset(seed());
  const now = Date.now();
  const p = await mkPoll(); await S.state.db.collection('kg_polls').doc(p.id).update({ closeAt: now - H });
  const r = await T.taskVotes(S.taskCtx(now), {});
  assert.equal(r.task, 'votes'); assert.equal(r.closed, 1);
});

test('API: yopish natijani qaytaradi; muddat/hisobot/eslatma faqat admin uchun', async () => {
  S.reset(seed());
  S.state.tgImpl = () => ({ ok: true, result: { message_id: 1 } });
  const tok = S.login('idrizmedia@gmail.com'), h = { authorization: 'Bearer ' + tok };
  const p = await mkPoll(); await VOTE.sendPoll(deps(), p.id, ROSTER, 'unsent'); await voteAll(p, { 'Ali Valiyev': 0 });
  for (const act of ['kg_poll_cfg', 'kg_poll_report', 'kg_poll_remind', 'kg_poll_close']) assert.equal((await S.call(seen, { body: { act, id: p.id } })).status, 401, act);
  assert.equal((await S.call(seen, { headers: h, body: { act: 'kg_poll_cfg', id: p.id, closeAt: Date.now() + 5 * H, remind: true } })).status, 200);
  const rep = await S.call(seen, { headers: h, body: { act: 'kg_poll_report', id: p.id } });
  assert.equal(rep.status, 200); assert.equal(rep.body.totals.voted, 1);
  const cl = await S.call(seen, { headers: h, body: { act: 'kg_poll_close', id: p.id } });
  assert.equal(cl.status, 200); assert.equal(cl.body.result.winner.n, 'Aziza Nurova'); assert.equal(cl.body.published.site, false);
  const list = await S.call(seen, { headers: h, body: { act: 'kg_poll_list' } });
  assert.equal(list.body.polls[0].status, 'closed'); assert.equal(list.body.polls[0].result.voted, 1);
});
