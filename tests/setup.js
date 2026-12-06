'use strict';
/* Umumiy sinov muhiti: api/_lib.js dagi tashqi dunyoga chiqadigan funksiyalar (Firestore, Telegram, kirish tokeni)
   almashtiriladi. Bu fayl api/* modullaridan OLDIN require qilinishi kerak (ular _lib funksiyalarini yuklashda oladi). */
const { FakeDb } = require('./fakedb');
const L = require('../api/_lib');

process.env.PARENT_SECRET = process.env.PARENT_SECRET || 'test-secret';
process.env.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'test-token';

const state = { db: new FakeDb(), tg: [], docs: [], users: {}, tgImpl: null };
L.db = () => state.db;
L.tgApi = async (method, payload) => { state.tg.push({ method, payload }); return state.tgImpl ? state.tgImpl(method, payload) : { ok: true, result: { message_id: 1 } }; };
L.tgSendDocument = async (chatId, b64, name, cap) => { state.docs.push({ chatId, name, cap, bytes: Buffer.from(b64, 'base64').length }); return { ok: true }; };
L.adminAuth = () => ({ verifyIdToken: async (tok) => { const u = state.users[tok]; if (!u) throw Object.assign(new Error('bad token'), { code: 'auth/invalid-token' }); return u; } });
L.isAdminEmail = async (email) => { email = String(email || '').toLowerCase(); return email === L.OWNER || (await state.db.collection('admins').doc(email).get()).exists; };

function reset(seed) { state.db = new FakeDb(seed); state.tg = []; state.docs = []; state.users = {}; state.tgImpl = null; }
function login(email, verified) { const tok = 'tok-' + email; state.users[tok] = { email, email_verified: verified !== false }; return tok; }
/* Vercel funksiyasi uchun soxta so'rov/javob */
function call(handler, req) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, headers: {}, body: undefined };
    const res = {
      status(c) { out.status = c; return this; },
      setHeader(k, v) { out.headers[k] = v; return this; },
      json(o) { out.body = o; resolve(out); return this; },
      send(b) { try { out.body = typeof b === 'string' ? JSON.parse(b) : b; } catch (e) { out.body = b; } resolve(out); return this; },
      end() { resolve(out); return this; },
    };
    Promise.resolve(handler(Object.assign({ method: 'POST', headers: {}, query: {} }, req), res)).catch(reject);
  });
}
/* _tasks.js uchun: firebase-admin kerak bo'lmasligi uchun m28_att_* hujjatlarini oddiy qidirish */
function taskCtx(now, over) {
  const T = require('../api/_tasks');
  return T.makeCtx(Object.assign({
    db: () => state.db, tgApi: L.tgApi, now,
    listAtt: async (ctx, prefix) => { const st = state.db.data.m28letters || {}; return Object.keys(st).filter((id) => id.indexOf(prefix) === 0).map((id) => ({ id, data: st[id] })); },
    tgDoc: async () => ({ ok: true }),
  }, over || {}));
}
module.exports = { state, reset, login, call, taskCtx, L };
