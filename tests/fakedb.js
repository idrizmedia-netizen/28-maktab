'use strict';
/* Sinov uchun xotiradagi Firestore (faqat loyihada ishlatiladigan qismi) */
class Snap {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._d = data; this.exists = data !== undefined; }
  data() { return this._d === undefined ? undefined : JSON.parse(JSON.stringify(this._d)); }
}
class Ref {
  constructor(db, col, id) { this._db = db; this.col = col; this.id = id; }
  async get() { return new Snap(this, this._db._store(this.col)[this.id]); }
  async set(obj, opts) {
    const st = this._db._store(this.col);
    const v = JSON.parse(JSON.stringify(obj));
    st[this.id] = opts && opts.merge && st[this.id] ? Object.assign({}, st[this.id], v) : v;
  }
  async update(obj) {
    const st = this._db._store(this.col);
    if (st[this.id] === undefined) throw new Error('NOT_FOUND: ' + this.col + '/' + this.id);
    st[this.id] = Object.assign({}, st[this.id], JSON.parse(JSON.stringify(obj)));
  }
  async delete() { delete this._db._store(this.col)[this.id]; }
}
class Query {
  constructor(db, col, filters, lim) { this._db = db; this.col = col; this.filters = filters || []; this.lim = lim || 0; }
  where(f, op, v) { if (op !== '==') throw new Error('faqat == qo\'llab-quvvatlanadi'); return new Query(this._db, this.col, this.filters.concat([[f, v]]), this.lim); }
  limit(n) { return new Query(this._db, this.col, this.filters, n); }
  async get() {
    const st = this._db._store(this.col);
    let ids = Object.keys(st).filter((id) => this.filters.every(([f, v]) => st[id] && st[id][f] === v));
    if (this.lim) ids = ids.slice(0, this.lim);
    const docs = ids.map((id) => new Snap(new Ref(this._db, this.col, id), st[id]));
    return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
  }
}
class Coll extends Query {
  doc(id) { return new Ref(this._db, this.col, id || ('auto' + (++this._db._n))); }
  add(obj) { const r = this.doc(); return r.set(obj).then(() => r); }
}
class FakeDb {
  constructor(seed) { this.data = {}; this._n = 0; Object.keys(seed || {}).forEach((c) => { this.data[c] = JSON.parse(JSON.stringify(seed[c])); }); }
  _store(c) { return this.data[c] || (this.data[c] = {}); }
  collection(c) { return new Coll(this, c); }
  async runTransaction(fn) {
    const tx = { get: (ref) => ref.get(), update: (ref, o) => ref.update(o), set: (ref, o, opt) => ref.set(o, opt) };
    return fn(tx);
  }
  batch() {
    const ops = [];
    const b = { set: (r, o, opt) => { ops.push(() => r.set(o, opt)); return b; }, update: (r, o) => { ops.push(() => r.update(o)); return b; }, delete: (r) => { ops.push(() => r.delete()); return b; }, commit: async () => { for (const f of ops) await f(); } };
    return b;
  }
  /* sinov uchun qulay: hujjatni to'g'ridan-to'g'ri o'qish */
  peek(c, id) { const s = this.data[c]; return s ? s[id] : undefined; }
  count(c) { return Object.keys(this.data[c] || {}).length; }
}
module.exports = { FakeDb };
