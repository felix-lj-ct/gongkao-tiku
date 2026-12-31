/* 行测真题库 · 本地离线刷题站
   数据: data/*.json   状态: localStorage */
'use strict';

const MODS = [['01','政治理论'],['02','常识判断'],['03','言语理解与表达'],['04','数量关系'],['05','判断推理'],['06','资料分析']];
const MNAME = Object.fromEntries(MODS);
const MCOLOR = {'01':'#7c5cff','02':'#0ea5a5','03':'#3b6cf6','04':'#e08b1a','05':'#c2410c','06':'#16a34a'};
const SHARD = 600;
const LETTERS = 'ABCDEFGH';
const MAX_Q_SEC = 600;
const WRONG_REASONS = ['审题马虎', '二选一纠结', '知识点盲区', '计算失误', '时间不够蒙的'];
const WRONG_CLEAR = 2;           // 错题连续做对几次才移出错题本
const PAPER_LIMIT = 7200;        // 套卷倒计时，秒
const AUTO_SYNC_BATCH = 10;
const AUTO_SYNC_COOLDOWN_MS = 15000;
const AUTO_SYNC_DEBOUNCE_MS = 350;

/* ---------------- 小工具 ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = n => n.toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 1700);
}
const hhmmss = ms => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0');
};
const dayKey = d => (d || new Date()).toLocaleDateString('sv');
const todayKey = () => dayKey();

/* ---------------- 数据层 ---------------- */
const _cache = new Map();
function J(url) {
  if (_cache.has(url)) return _cache.get(url);
  const p = fetch(url).then(r => { if (!r.ok) throw new Error('加载失败: ' + url); return r.json(); });
  _cache.set(url, p);
  // 失败的请求不能留在缓存里，否则网络恢复后也永远打不开
  p.catch(() => { if (_cache.get(url) === p) _cache.delete(url); });
  return p;
}
const D = {
  meta: () => J('data/meta.json'),
  papers: () => J('data/papers.json'),
  buckets: () => J('data/buckets.json'),
  index: () => J('data/index.json'),
  mat: () => J('data/mat.json'),
  shard: k => J('data/qs/' + k + '.json'),
};
async function getQs(locs) {
  const need = [...new Set(locs.map(l => Math.floor(l / SHARD)))];
  const shards = await Promise.all(need.map(k => D.shard(k)));
  const map = new Map(need.map((k, i) => [k, shards[i]]));
  return locs.map(l => map.get(Math.floor(l / SHARD))[l % SHARD]);
}
const getQ = async loc => (await getQs([loc]))[0];
// 错题/收藏按题号取题。旧版网慢时可能把题号配上别的题的位置（loc），这里核对并改正
async function getSavedQs(kind) {
  const map = Store[kind]();
  const ids = Object.keys(map).sort((a, b) => (map[b].t || 0) - (map[a].t || 0));
  const qs = await getQs(ids.map(id => (map[id].loc >= 0 ? map[id].loc : 0)));
  const bad = ids.map((id, i) => i).filter(i => !qs[i] || String(qs[i].id) !== ids[i]);
  if (bad.length) {
    const idx = await D.index(), fixed = [];
    for (const i of bad) {
      const pos = idx.qids.indexOf(Number(ids[i]));
      if (pos >= 0) fixed.push([i, idx.locs[pos]]);
    }
    const right = await getQs(fixed.map(x => x[1]));
    const cur = Store[kind]();
    fixed.forEach(([i, loc], j) => {
      qs[i] = right[j];
      map[ids[i]].loc = loc;
      if (cur[ids[i]]) cur[ids[i]].loc = loc;
    });
    LS.set(kind, cur);
  }
  return ids.map((id, i) => ({ id, rec: map[id], q: qs[i] })).filter(x => x.q && String(x.q.id) === x.id);
}
async function getMat(q) {
  if (!q || q.g == null || !Number.isInteger(q.g) || q.g < 0) return '';
  const m = await D.mat();
  const g = m[q.p] && m[q.p][q.m];
  return (Array.isArray(g) && g[q.g]) || '';
}

/* ---------------- 本地存储（按账号隔离） ----------------
   写入规则（本地、跨标签页、云端都按这套来）：
   1. 不写旧快照。每次写入都是同步地「读最新 → 改或合并 → 写」，中间不 await。
   2. 外来的数据（云端、导入、转存的、别的标签页的）一律经 mergeKind 或 mergeLogs 合并，不整份替换。
   3. localStorage 写不进去的值留在 Held 里并转存 IndexedDB，腾出空间后再合并写回；两边都存不下就一直提示。 */
const NS = { cur: '' };   // '' = 未登录/本地模式；'.u<用户名>' = 某个账号
const rawGet = key => { try { return localStorage.getItem(key); } catch (e) { return null; } };
const rawSet = (key, text) => { try { localStorage.setItem(key, text); return true; } catch (e) { return false; } };
const parseJson = (text, d) => { try { return text ? JSON.parse(text) : d; } catch (e) { return d; } };
const LS = {
  key(k) { return 'xc' + NS.cur + '.' + k; },
  get(k, d) { return parseJson(Held.text(LS.key(k)), d); },
  set(k, v) { return LS.setText(k, JSON.stringify(v)); },
  setText(k, text) {
    const key = LS.key(k);
    text = Tabs.keep(k, key, text);
    if (rawSet(key, text)) { Held.map.delete(key); Tabs.wrote(k, key, text); return true; }
    Held.add(k, key, text);
    return false;
  },
  del(k) { Held.map.delete(LS.key(k)); Tabs.recent.delete(LS.key(k)); try { localStorage.removeItem(LS.key(k)); } catch (e) {} },
  getRaw(ns, k) { return parseJson(rawGet('xc' + ns + '.' + k), null); },
  delRaw(ns, k) { try { localStorage.removeItem('xc' + ns + '.' + k); } catch (e) {} },
};
function setNs(name) { NS.cur = name ? '.u' + name : ''; }
const resetAt = () => Number(LS.get('resetAt', 0)) || 0;

// 键的顺序不影响结果，用来判断两份数据是否相同
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x));
// 同一类数据的两份怎么合并；分不出先后时以 a 为准
const MERGE = {
  wrong: (a, b) => mergeMap(a, b, Store.deleted().wrong),
  star: (a, b) => mergeMap(a, b, Store.deleted().star),
  deleted: (a, b) => mergeDeleted(a, b),
  paper: (a, b) => mergePaper(a, b),
  paperHistory: (a, b) => mergePaperHistory(a, b),
  drillHistory: (a, b) => mergeDrillHistory(a, b),
  prefs: (a, b) => mergePrefs(a, b),
  runs: (a, b) => mergeRuns(a, b),
  runsGone: (a, b) => mergeGone(a, b),
  resetAt: (a, b) => Math.max(a || 0, b || 0),
};
const mergeKind = (kind, a, b) => (a == null ? b : b == null ? a : MERGE[kind] ? MERGE[kind](a, b) : a);

const Archive = {
  get ok() { return typeof indexedDB !== 'undefined' && !!indexedDB; },
  _db: null,
  open() {
    if (this._db) return this._db;
    this._db = new Promise((res, rej) => {
      const q = indexedDB.open('xingce', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('kv');
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    this._db.catch(() => { this._db = null; });
    return this._db;
  },
  // 等事务真正提交才算成功；浏览器迟迟不回应时按失败处理，不能一直卡住
  async tx(mode, fn) {
    if (!this.ok) throw new Error('IndexedDB 不可用');
    let timer;
    const late = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('IndexedDB 没有响应')), 15000); });
    const run = async again => {
      const db = await this.open();
      let t;
      try { t = db.transaction('kv', mode); }
      catch (e) { this._db = null; if (again) return run(false); throw e; }   // 连接被系统断开过，重连一次
      return new Promise((res, rej) => {
        const out = {};
        t.oncomplete = () => res(out.v);
        t.onerror = t.onabort = () => rej(t.error || new Error('IndexedDB 写入失败'));
        fn(t.objectStore('kv'), out);
      });
    };
    try { return await Promise.race([run(true), late]); } finally { clearTimeout(timer); }
  },
  get(k) { return this.tx('readonly', (s, o) => { const q = s.get(k); q.onsuccess = () => { o.v = q.result; }; }); },
  // 在同一个事务里读出、改、写回，避免两个标签页互相覆盖
  update(k, fn) {
    return this.tx('readwrite', s => {
      const q = s.get(k);
      q.onsuccess = () => { const v = fn(q.result); if (v == null) s.delete(k); else s.put(v, k); };
    });
  },
  del(k) { return this.tx('readwrite', s => { s.delete(k); }); },
};

/* 没写进 localStorage 的值：读取时以它为准，先存一份到 IndexedDB，再腾空间写回 */
const Held = {
  map: new Map(),   // 完整键名 -> { kind, ns, text, base, t }，base 是写失败时 localStorage 里的原文
  saved: true,      // 当前这些值是否都已在 IndexedDB 里
  busy: null, again: false, after: [],
  text(key) {
    const h = this.map.get(key), raw = rawGet(key);
    if (!h) return raw;
    if (raw !== h.base) {        // 这期间别的标签页改过
      if (raw === null && Number(rawGet('xc' + h.ns + '.resetAt')) > h.t) { this.map.delete(key); return null; }
      if (raw !== null) h.text = JSON.stringify(mergeKind(h.kind, parseJson(h.text, null), parseJson(raw, null)));
      h.base = raw;
    }
    return h.text;
  },
  add(kind, key, text) {
    this.map.set(key, { kind, ns: NS.cur, text, base: rawGet(key), t: Date.now() });
    this.saved = false;
    this.rescue();
  },
  flush() {
    const done = [];
    for (const [key, h] of [...this.map]) {
      if (h.ns !== NS.cur) continue;
      const text = this.text(key);
      if (!this.map.has(key)) { done.push(key); continue; }
      if (rawSet(key, text)) { this.map.delete(key); Tabs.wrote(h.kind, key, text); done.push(key); }
    }
    return done;
  },
  rescue() {
    if (this.busy) { this.again = true; return this.busy; }
    this.busy = (async () => {
      do {
        this.again = false;
        const mine = Object.fromEntries([...this.map].map(([key, h]) => [key, { kind: h.kind, ns: h.ns, text: h.text, t: h.t }]));
        try {
          await Archive.update('held', old => {
            const all = { ...old };
            for (const [key, x] of Object.entries(mine)) {
              const o = all[key];
              all[key] = o ? { ...x, text: JSON.stringify(mergeKind(x.kind, parseJson(x.text, null), parseJson(o.text, null))) } : x;
            }
            return all;
          });
          this.saved = !this.again;
        } catch (e) { this.saved = false; console.warn('转存失败', e); }
        await LogBook.archive();
        const done = this.flush();
        if (done.length && this.saved) await this.forget(done).catch(() => {});
      } while (this.again && this.map.size);
      if (!this.map.size) this.saved = true;
    })().finally(() => { this.busy = null; storageChanged(); });
    return this.busy;
  },
  forget(keys) {
    return Archive.update('held', old => {
      const all = { ...old };
      keys.forEach(k => { delete all[k]; });
      return Object.keys(all).length ? all : null;
    });
  },
  // 上次没来得及写回的值
  async load() {
    if (!Archive.ok) return;
    let all;
    try { all = await Archive.get('held'); } catch (e) { return; }
    for (const [key, x] of Object.entries(all || {})) {
      if (x.ns !== NS.cur) continue;
      if (Number(rawGet('xc' + x.ns + '.resetAt')) > x.t) continue;
      this.map.set(key, { ...x, base: undefined });
    }
    const done = this.flush();
    if (done.length) await this.forget(done).catch(() => {});
    if (this.map.size) this.rescue();
  },
  clear() { this.map.clear(); this.after = []; if (Archive.ok) return Archive.del('held').catch(() => {}); },
};
// 刚写下的内容都已存进 localStorage 或 IndexedDB 才返回 true
const storageSafe = () => !LogBook.extra.length && (!Held.map.size || (Held.saved && !Held.busy));
async function settled() {
  while (LogBook.putting || Held.busy) await (LogBook.putting || Held.busy);
  return storageSafe();
}
// 存不下时一直显示提示，直到真的存下为止
function storageChanged() {
  const bad = !storageSafe() && !LogBook.putting && !Held.busy;
  if (storageSafe()) { const f = Held.after; Held.after = []; f.forEach(x => x()); }
  let el = $('#storeWarn');
  if (!bad) { if (el && storageSafe()) { el.remove(); document.body.classList.remove('store-bad'); } return; }
  if (el || !document.body) return;
  el = document.createElement('div');
  el.id = 'storeWarn'; el.className = 'store-warn';
  el.setAttribute('role', 'alert');
  el.innerHTML = '<span>本机空间不足，最近的记录还没有存进这台设备，关掉页面就会丢。请先导出备份。</span><button class="btn sm primary" data-export>导出备份</button><button class="btn sm" data-retry>重试保存</button>';
  $('[data-export]', el).onclick = () => { GhSync.exportJson(); toast('已导出备份'); };
  $('[data-retry]', el).onclick = async () => { LogBook.retry(); await Held.rescue(); toast(await settled() ? '已保存到本机' : '还是存不下，请先导出备份'); };
  document.body.appendChild(el);
  document.body.classList.add('store-bad');
}

/* 两个标签页几乎同时写同一个键时，后写的可能没看到先写的。
   收到对方的写入通知后核对：自己刚写的内容若不见了，就合并后补回去。 */
const Tabs = {
  recent: new Map(),
  onChange: null,       // 做题页在这里接收其他标签页的进度
  wrote(kind, key, text) { if (MERGE[kind]) this.recent.set(key, { kind, text, t: Date.now() }); },
  // 上次写完后别的标签页又写过：我上次写的可能被它盖掉了，这次写入时一起补回
  keep(kind, key, text) {
    const r = this.recent.get(key), raw = r && rawGet(key);
    if (!r || raw === null || raw === r.text || Date.now() - r.t > 5000 || resetAt() > r.t) return text;
    const v = parseJson(text, null), m = mergeKind(kind, v, parseJson(r.text, null));
    return canon(m) === canon(v) ? text : JSON.stringify(m);
  },
  onStorage(e) {
    if (e.key === LS.key('log')) { LogBook.onStorage(); return; }
    if (e.key === LS.key('logOver')) { LogBook.load(); return; }
    const r = e.key && this.recent.get(e.key);
    if (r && e.key === LS.key(r.kind) && e.newValue !== null && e.newValue !== r.text && Date.now() - r.t < 5000 && resetAt() <= r.t) {
      const now = LS.get(r.kind, null);
      if (now != null) { const m = mergeKind(r.kind, now, parseJson(r.text, null)); if (canon(m) !== canon(now)) LS.set(r.kind, m); }
    }
    if (this.onChange && ['runs', 'runsGone', 'paper', 'resetAt'].some(k => e.key === LS.key(k))) this.onChange();
  },
};

/* 作答日志：平时整份放 localStorage；太长或写不下时，完整日志转存 IndexedDB，
   localStorage 只留最近 LOG_TAIL 条和还没转存的。条数不设上限。对外读写的格式不变。 */
const LOG_INLINE_MAX = 1800000;   // 字符数；Safari 的上限约 250 万字符，要给其他数据留空间
const LOG_TAIL = 1000;
const logKey = r => String(r.id != null ? r.id : r.qid) + '|' + String(r.t ?? r.ts ?? 0);
const LogBook = {
  cache: null,      // { ns, raw, local, arr }：local 是 localStorage 里的那段，arr 是完整的
  putting: null, pending: false, epoch: 0,
  extra: [],        // 只在内存里、还没存进任何地方的
  recent: [],
  raw() { return rawGet(LS.key('log')); },
  over() { return !!LS.get('logOver', 0); },
  overlap(a, b) { const set = new Set(b.map(logKey)); return a.some(r => set.has(logKey(r))); },
  sync() {
    const ns = NS.cur, raw = this.raw(), c = this.cache;
    if (c && c.ns === ns && c.raw === raw) return c;
    let local = parseJson(raw, []);
    local = Array.isArray(local) ? local.filter(r => r && typeof r === 'object') : [];
    let arr = local;
    if (c && c.ns === ns) {       // 别的标签页改过：和手上的对得上就合并，对不上说明那边清空了
      const same = raw !== null && this.overlap(local, c.arr);
      if (!same) { const at = resetAt(); this.extra = this.extra.filter(r => (r.t || 0) > at); }
      const keep = same ? c.arr : this.extra;
      if (keep.length) arr = mergeLogs(local, keep);
    } else this.extra = [];
    this.cache = { ns, raw, local, arr };
    return this.cache;
  },
  read() { return this.sync().arr; },
  put(local, arr) {
    const text = JSON.stringify(local);
    if (!rawSet(LS.key('log'), text)) return false;
    this.cache = { ns: NS.cur, raw: text, local, arr };
    return true;
  },
  append(recs) {
    const c = this.sync(), have = new Set(c.arr.map(logKey));
    recs = recs.filter(r => !have.has(logKey(r)));
    if (!recs.length) return;
    const now = Date.now();
    this.recent = this.recent.filter(x => now - x.at < 5000).concat(recs.map(r => ({ r, at: now })));
    const local = c.local.concat(recs), arr = c.arr.concat(recs);
    if (this.put(local, arr)) {
      if (this.cache.raw.length > LOG_INLINE_MAX || (this.over() && local.length > 2 * LOG_TAIL)) this.archive();
    } else {
      c.arr = arr;
      this.extra = this.extra.concat(recs);
      this.archive();
    }
  },
  // 并入一批外来的记录，只增不减
  merge(list) {
    const c = this.sync(), have = new Map(c.arr.map(r => [logKey(r), Object.keys(r).length]));
    const add = (Array.isArray(list) ? list : []).filter(r => r && typeof r === 'object' && !((have.get(logKey(r)) || 0) >= Object.keys(r).length));
    if (!add.length) return;
    const arr = mergeLogs(c.arr, add);
    if (!this.over() && c.local.length === c.arr.length && (!Archive.ok || JSON.stringify(arr).length <= LOG_INLINE_MAX) && this.put(arr, arr)) return;
    c.arr = arr;
    this.extra = this.extra.concat(add);
    this.archive();
  },
  archive() {
    if (this.putting) { this.pending = true; return this.putting; }
    const ns = NS.cur, epoch = this.epoch, at = resetAt(), arr = this.sync().arr.slice(), extra = new Set(this.extra);
    this.putting = (async () => {
      await Archive.update('log' + ns, old => (Array.isArray(old) ? mergeLogs(arr, old) : arr));
      if (this.epoch !== epoch || NS.cur !== ns) return;
      if (resetAt() !== at) { await Archive.del('log' + ns); return; }      // 转存途中别的标签页清空了
      this.extra = this.extra.filter(r => !extra.has(r));
      const c = this.sync(), n = c.arr.length;
      if (n <= LOG_TAIL) return;
      // 确认存好后才截短；转存期间新增的还没进归档，要留下
      const done = new Set(arr.map(logKey));
      if (this.put(c.arr.filter((r, i) => i >= n - LOG_TAIL || !done.has(logKey(r))), c.arr)) {
        this.extra = [];
        rawSet(LS.key('logOver'), String(Date.now()));
      }
    })().catch(e => { console.warn('日志转存失败', e); }).then(() => {
      this.putting = null;
      if (this.pending) { this.pending = false; return this.archive(); }
      storageChanged();
    });
    return this.putting;
  },
  // 有内容还只在内存里：先试着直接写进 localStorage
  retry() {
    if (!this.extra.length) return;
    const c = this.sync();
    if (this.put(mergeLogs(c.local, this.extra), c.arr)) this.extra = [];
    else this.archive();
  },
  onStorage() {
    const c = this.sync(), now = Date.now(), at = resetAt();
    this.recent = this.recent.filter(x => now - x.at < 5000 && x.at > at);
    if (!this.recent.length || c.raw === null) return;
    const have = new Set(c.local.map(logKey)), miss = this.recent.map(x => x.r).filter(r => !have.has(logKey(r)));
    if (miss.length) this.put(c.local.concat(miss), mergeLogs(c.arr, miss));
  },
  async load() {
    if (!Archive.ok) return;
    const ns = NS.cur, epoch = this.epoch;
    try {
      const old = await Archive.get('log' + ns);
      if (NS.cur !== ns || this.epoch !== epoch || !Array.isArray(old) || !old.length) return;
      const c = this.sync();
      // 截短后留下的那段一定和归档有重合。标记还在却毫无重合，说明是不认识归档的旧版清空过：
      // 归档不再并入，但改名留底，不删
      if (this.over() && !this.overlap(c.local, old)) {
        await Archive.update('logbak' + ns, b => (Array.isArray(b) ? mergeLogs(b, old) : old));
        await Archive.del('log' + ns);
        LS.del('logOver');
        return;
      }
      c.arr = mergeLogs(c.arr, old);
    } catch (e) { console.warn('读取日志归档失败', e); }
  },
  async clear(ns = NS.cur) {
    this.epoch++;
    LS.delRaw(ns, 'log'); LS.delRaw(ns, 'logOver');
    if (this.cache && this.cache.ns === ns) this.cache = null;
    if (ns === NS.cur) { this.extra = []; this.recent = []; }
    while (this.putting) await this.putting;
    if (!Archive.ok) return;
    try { await Archive.del('log' + ns); await Archive.del('logbak' + ns); } catch (e) {}
  },
};
// 打开页面时：取回归档和上次没写进去的值；空间快满就先把日志转存走，再开始用
async function openStore() {
  await LogBook.load();
  await Held.load();
  const key = LS.key('probe'), room = rawSet(key, '0'.repeat(200000));
  try { localStorage.removeItem(key); } catch (e) {}
  if (!room || (LogBook.sync().raw || '').length > LOG_INLINE_MAX) await LogBook.archive();
}

// 首次登录时，把登录前攒在本机的记录迁移到该账号名下（仅当账号里还没有数据）
function migrateGuestToUser(name) {
  const ns = '.u' + name;
  for (const k of ['wrong', 'star', 'paper', 'paperHistory', 'drillHistory', 'prefs', 'lastPaper', 'deleted', 'runs']) {
    const g = LS.getRaw('', k);
    if (g == null) continue;
    const cur = LS.getRaw(ns, k);
    const empty = cur == null || (Array.isArray(cur) ? cur.length === 0 : (typeof cur === 'object' ? Object.keys(cur).length === 0 : false));
    if (!empty) continue;
    if (rawSet('xc' + ns + '.' + k, JSON.stringify(g))) LS.delRaw('', k);   // 没写成就留在原处
  }
}
// 日志可能已转存 IndexedDB，不能直接搬 localStorage 里的那一段
async function enterUser(name) {
  await settled();
  const guest = NS.cur === '' ? Store.log() : [];
  migrateGuestToUser(name);
  setNs(name);
  await openStore();
  if (!guest.length || Store.log().length) return;
  Store.setLog(guest);
  if (await settled() && Store.log().length >= guest.length) await LogBook.clear('');
}
function buildLogEntry(q, loc, pick, ok, sec, mode, pid, ts = Date.now()) {
  const safeSec = Math.max(0, Math.min(MAX_Q_SEC, Math.round(Number(sec) || 0)));
  const kp = [];
  if (q && q.k && q.k !== 'none') kp.push(q.k);
  const rec = {
    id: q.id,
    qid: q.id,
    loc,
    pick: pick || '',
    ans: q.a || '',
    ok: !!ok,
    sec: safeSec,
    m: q.m,
    tp: q.t || '',
    kp,
    mode: mode || 'drill',
    d: dayKey(new Date(ts)),
    t: ts,
    ts,
  };
  if (pid != null) rec.pid = pid;
  return rec;
}
const Store = {
  wrong: () => LS.get('wrong', {}),
  star: () => LS.get('star', {}),
  log: () => LogBook.read(),
  setLog: arr => LogBook.merge(arr),
  paperP: () => LS.get('paper', {}),
  paperHistory: () => {
    const h = LS.get('paperHistory', []);
    return Array.isArray(h) ? h : [];
  },
  drillHistory: () => {
    const h = LS.get('drillHistory', []);
    return Array.isArray(h) ? h : [];
  },
  prefs: () => normalizePrefs(LS.get('prefs', null), LS.get('lastPaper', null)),
  setPref(section, val) {
    const p = Store.prefs();
    const ts = Date.now();
    if (section === 'lastPaper') {
      if (p.lastPaper && p.lastPaper.pid === val) return;
      p.lastPaper = { pid: val, ts };
      LS.set('lastPaper', val);
    } else if (section === 'drill' && val && typeof val === 'object') {
      p.drill = { ...val, ts };
    } else if (section === 'autoScratch') {
      p.autoScratch = { on: !!val, ts };
    }
    LS.set('prefs', p);
    Sync.touch();
  },
  deleted: () => normalizeDeleted(LS.get('deleted', null)),
  markDeleted(kind, id, ts = Date.now()) {
    if (kind !== 'wrong' && kind !== 'star') return;
    if (id == null || id === '') return;
    const d = Store.deleted();
    const k = String(id);
    d[kind][k] = Math.max(Number(d[kind][k] || 0), ts);
    LS.set('deleted', d);
  },
  clearDeleted(kind, id) {
    if (kind !== 'wrong' && kind !== 'star') return;
    if (id == null || id === '') return;
    const d = Store.deleted();
    const k = String(id);
    if (k in d[kind]) {
      delete d[kind][k];
      LS.set('deleted', d);
    }
  },
  addLog(rec) { Store.addLogs([rec]); },
  addLogs(recs) {
    if (!recs.length) return;
    LogBook.append(recs);
    Sync.touch();
  },
  addPaperHistory(entry) {
    if (!entry || typeof entry !== 'object') return;
    const h = Store.paperHistory();
    h.push(entry);
    LS.set('paperHistory', h);
    Sync.touch();
  },
  addDrillHistory(entry) {
    if (!entry || typeof entry !== 'object') return;
    const h = Store.drillHistory();
    h.push(entry);
    LS.set('drillHistory', h);
    Sync.touch();
  },
  markWrong(q, loc, ok) {
    const w = Store.wrong();
    if (!ok) {
      const prev = w[q.id] || {};
      w[q.id] = { ...prev, n: (prev.n || 0) + 1, t: Date.now(), loc, m: q.m, streak: 0 };
      LS.set('wrong', w);
      Store.clearDeleted('wrong', q.id);
      Sync.touch();
      return false;
    }
    if (w[q.id]) {
      const streak = (Number(w[q.id].streak) || 0) + 1;   // 旧记录没有这个字段，从 0 算起
      if (streak < WRONG_CLEAR) {
        w[q.id] = { ...w[q.id], streak, t: Date.now() };
        LS.set('wrong', w);
        Sync.touch();
        return false;
      }
      Store.markDeleted('wrong', q.id, Date.now());   // 先留删除凭证再删，别的标签页才不会补回来
      delete w[q.id];
      LS.set('wrong', w);
      Sync.touch();
      return true;
    }
    return false;
  },
  setWrongReason(qid, reason, note) {
    const w = Store.wrong();
    const k = String(qid);
    if (!w[k]) return false;
    const next = { ...w[k], t: Date.now() };
    if (reason) next.reason = String(reason);
    else if (next.reason) next.reason = '';    // 留空串而不是删掉，合并时旧的错因才不会又补回来
    if (note !== undefined) {
      if (note) next.note = String(note);
      else if (next.note) next.note = '';
    }
    w[k] = next;
    LS.set('wrong', w);
    Sync.touch();
    return true;
  },
  toggleStar(q, loc) {
    const s = Store.star();
    if (s[q.id]) {
      Store.markDeleted('star', q.id, Date.now());
      delete s[q.id];
      LS.set('star', s);
      Sync.touch();
      return false;
    }
    s[q.id] = { t: Date.now(), loc, m: q.m };
    LS.set('star', s);
    Store.clearDeleted('star', q.id);
    Sync.touch();
    return true;
  },
};

/* ---------------- 账号（用户名 + 密码） ---------------- */
const Auth = {
  user: null,        // {name}
  server: null,      // null 未知 / true 可用 / false 本地版无账号服务
  redirect: null,    // 被门禁拦下前的目标地址
  busy: false,

  async init() {
    try {
      const r = await fetch('api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) { this.server = false; setNs(''); return; }
      const d = await r.json();
      this.server = true;
      this.user = (d && d.user) || null;
      setNs(this.user ? this.user.name : '');
      if (this.user) { await openStore(); await Sync.afterLogin(true); }
    } catch (e) { this.server = false; setNs(''); }
  },

  async post(url, body) {
    const r = await fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    let d = {};
    try { d = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, data: d };
  },

  async login(username, password) {
    const r = await this.post('api/auth/login', { username, password });
    if (!r.ok) return { ok: false, error: r.data.error || '登录失败，请重试' };
    this.user = r.data.user;
    await enterUser(this.user.name);
    await Sync.afterLogin(false);
    return { ok: true };
  },

  async register(username, password) {
    const r = await this.post('api/auth/register', { username, password });
    if (!r.ok) return { ok: false, error: r.data.error || '注册失败，请重试' };
    this.user = r.data.user;
    await enterUser(this.user.name);
    await Sync.afterLogin(false);
    return { ok: true };
  },

  async changePwd(oldPw, newPw) {
    const r = await this.post('api/auth/password', { old: oldPw, new: newPw });
    if (!r.ok) return { ok: false, error: r.data.error || '修改失败，请重试' };
    return { ok: true };
  },

  async logout() {
    try { await this.post('api/auth/logout', {}); } catch (e) {}
    this.user = null;
    clearRun();
    setNs('');
    Sync.reset();
  },
};

/* ---------------- 云端同步 ---------------- */
const Sync = {
  timer: null, state: 'idle', at: 0,

  reset() { clearTimeout(this.timer); this.timer = null; this.state = 'idle'; },

  touch() {
    if (Auth.server === false) {
      GhSync.markDirty();
      syncNav();
      return;
    }
    if (!Auth.user) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(), 3000);
  },

  async pull() {
    try {
      const r = await fetch('api/sync', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return null;
      const d = await r.json();
      return (d && d.data) || {};
    } catch (e) { return null; }
  },

  async push() {
    if (!Auth.user) return;
    this.state = 'saving';
    const payload = { data: { wrong: Store.wrong(), star: Store.star(), log: Store.log() } };
    try {
      const r = await fetch('api/sync', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      this.state = r.ok ? 'ok' : 'error';
      this.at = Date.now();
    } catch (e) { this.state = 'error'; }
    syncNav();
  },

  // 登录后：把云端数据与本机数据合并，再回写
  async afterLogin(silent) {
    const remote = await this.pull();
    if (remote && (remote.wrong || remote.star || remote.log)) {
      LS.set('wrong', mergeKind('wrong', Store.wrong(), remote.wrong));
      LS.set('star', mergeKind('star', Store.star(), remote.star));
      Store.setLog(remote.log);
    }
    await this.push();
    syncNav();
    if (!silent) toast('已登录，学习记录已同步');
  },
};

function normalizeDeleted(raw) {
  const out = { wrong: {}, star: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of ['wrong', 'star']) {
    const src = raw[kind];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    for (const [k, ts] of Object.entries(src)) {
      const n = Number(ts);
      if (Number.isFinite(n) && n > 0) out[kind][String(k)] = n;
    }
  }
  return out;
}

function mergeDeleted(localDel, remoteDel) {
  const l = normalizeDeleted(localDel);
  const r = normalizeDeleted(remoteDel);
  const out = { wrong: { ...l.wrong }, star: { ...l.star } };
  for (const kind of ['wrong', 'star']) {
    for (const [k, ts] of Object.entries(r[kind])) {
      if (!out[kind][k] || ts > out[kind][k]) out[kind][k] = ts;
    }
  }
  return out;
}

function mergeMap(local, remote, deletedMap) {
  const out = {};
  for (const [k, v] of Object.entries(local || {})) {
    if (v && typeof v === 'object') out[k] = { ...v };
  }
  for (const [k, v] of Object.entries(remote || {})) {
    if (!v || typeof v !== 'object') continue;
    const cur = out[k];
    if (!cur) { out[k] = { ...v }; continue; }
    const newer = (v.t || 0) > (cur.t || 0) ? v : cur;
    const older = newer === v ? cur : v;
    const merged = { ...newer };
    if (!('reason' in merged) && older.reason) merged.reason = older.reason;
    if (!('note' in merged) && older.note) merged.note = older.note;
    if ('n' in cur || 'n' in v) merged.n = Math.max(v.n || 1, cur.n || 1);
    out[k] = merged;
  }
  // 仅当存在明确删除时间戳（tombstone）且删除时间晚于条目修改时间时才移除，绝不把本地缺失当成删除
  if (deletedMap && typeof deletedMap === 'object') {
    for (const [k, delTs] of Object.entries(deletedMap)) {
      const ts = Number(delTs);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      if (out[k] && ts > (out[k].t || 0)) delete out[k];
    }
  }
  return out;
}

function pruneDeleted(deletedMap, liveMap) {
  const out = {};
  for (const [k, delTs] of Object.entries(deletedMap || {})) {
    const ts = Number(delTs);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const live = liveMap && liveMap[k];
    if (live && (live.t || 0) >= ts) continue;
    out[k] = ts;
  }
  return out;
}

function mergeLogs(local, remote) {
  const idxMap = new Map(), out = [];
  const rArr = Array.isArray(remote) ? remote : [];
  const lArr = Array.isArray(local) ? local : [];
  for (const r of [...lArr, ...rArr]) {
    if (!r || typeof r !== 'object') continue;
    const qid = r.id != null ? r.id : r.qid;
    if (qid == null) continue;
    const ts = r.t != null ? r.t : (r.ts != null ? r.ts : 0);
    const key = String(qid) + '|' + String(ts);
    if (idxMap.has(key)) {
      const pos = idxMap.get(key);
      if (Object.keys(r).length > Object.keys(out[pos]).length) out[pos] = r;
      continue;
    }
    idxMap.set(key, out.length);
    out.push(r);
  }
  out.sort((a, b) => (a.t ?? a.ts ?? 0) - (b.t ?? b.ts ?? 0));
  return out;
}

function normalizePrefs(raw, legacyLastPaper) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.lastPaper && typeof raw.lastPaper === 'object' && raw.lastPaper.pid != null) {
      out.lastPaper = { pid: raw.lastPaper.pid, ts: Number(raw.lastPaper.ts) || 0 };
    }
    if (raw.drill && typeof raw.drill === 'object') {
      out.drill = { ...raw.drill, ts: Number(raw.drill.ts) || 0 };
    }
    if (raw.autoScratch && typeof raw.autoScratch === 'object') {
      out.autoScratch = { on: !!raw.autoScratch.on, ts: Number(raw.autoScratch.ts) || 0 };
    }
  }
  if (!out.lastPaper && legacyLastPaper != null) {
    out.lastPaper = { pid: legacyLastPaper, ts: 0 };
  }
  return out;
}

function mergePrefs(localPrefs, remotePrefs) {
  const l = normalizePrefs(localPrefs, null);
  const r = normalizePrefs(remotePrefs, null);
  const out = {};
  for (const key of ['lastPaper', 'drill', 'autoScratch']) {
    const lv = l[key], rv = r[key];
    if (lv && !rv) out[key] = { ...lv };
    else if (!lv && rv) out[key] = { ...rv };
    else if (lv && rv) out[key] = (rv.ts || 0) > (lv.ts || 0) ? { ...rv } : { ...lv };
  }
  return out;
}

function mergeDrillHistory(local, remote) {
  const idxMap = new Map(), out = [];
  const lArr = Array.isArray(local) ? local : [];
  const rArr = Array.isArray(remote) ? remote : [];
  for (const r of [...lArr, ...rArr]) {
    if (!r || typeof r !== 'object') continue;
    const ts = Number(r.ts) || 0;
    const key = r.rid ? 'rid|' + r.rid : String(r.mode || 'drill') + '|' + String(r.title || '') + '|' + String(ts);
    if (idxMap.has(key)) {
      const pos = idxMap.get(key);
      if (Object.keys(r).length > Object.keys(out[pos]).length) out[pos] = r;
      continue;
    }
    idxMap.set(key, out.length);
    out.push(r);
  }
  out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return out;
}

function mergePaperHistory(local, remote) {
  const idxMap = new Map(), out = [];
  const lArr = Array.isArray(local) ? local : [];
  const rArr = Array.isArray(remote) ? remote : [];
  for (const r of [...lArr, ...rArr]) {
    if (!r || typeof r !== 'object') continue;
    if (r.pid == null && !r.title) continue;
    const ts = Number(r.ts) || 0;
    const key = String(r.pid ?? '') + '|' + String(ts);
    if (idxMap.has(key)) {
      const pos = idxMap.get(key);
      if (Object.keys(r).length > Object.keys(out[pos]).length) out[pos] = r;
      continue;
    }
    idxMap.set(key, out.length);
    out.push(r);
  }
  out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return out;
}

function buildSummary(snap) {
  const log = Array.isArray(snap && snap.log) ? snap.log : [];
  const wrong = snap && snap.wrong && typeof snap.wrong === 'object' ? snap.wrong : {};
  const paperHistory = Array.isArray(snap && snap.paperHistory) ? snap.paperHistory : [];
  const drillHistory = Array.isArray(snap && snap.drillHistory) ? snap.drillHistory : [];
  const total = log.length;
  const correct = log.filter(x => x && x.ok).length;
  const cutoff7d = Date.now() - 7 * 24 * 3600 * 1000;

  let secSum = 0, secCnt = 0;
  let recent7dTotal = 0, recent7dOk = 0;
  const allMod = {};
  const recent7dMod = {};
  const dayMap = {};

  for (const r of log) {
    if (!r || typeof r !== 'object') continue;
    const ts = Number(r.ts != null ? r.ts : r.t) || 0;
    const dKey = r.d || (ts ? dayKey(new Date(ts)) : '');
    const m = r.m;
    const ok = !!r.ok;
    const hasSec = typeof r.sec === 'number' && Number.isFinite(r.sec) && r.sec >= 0;
    if (dKey) {
      if (!dayMap[dKey]) dayMap[dKey] = { total: 0, correct: 0, sec: 0 };
      dayMap[dKey].total++;
      if (ok) dayMap[dKey].correct++;
      if (hasSec) dayMap[dKey].sec += r.sec;
    }
    if (hasSec) {
      secSum += r.sec;
      secCnt++;
    }
    if (m) {
      if (!allMod[m]) allMod[m] = { name: MNAME[m] || m, total: 0, correct: 0, secSum: 0, secCnt: 0 };
      allMod[m].total++;
      if (ok) allMod[m].correct++;
      if (hasSec) {
        allMod[m].secSum += r.sec;
        allMod[m].secCnt++;
      }
    }
    if (ts >= cutoff7d) {
      recent7dTotal++;
      if (ok) recent7dOk++;
      if (m) {
        if (!recent7dMod[m]) recent7dMod[m] = { name: MNAME[m] || m, total: 0, correct: 0 };
        recent7dMod[m].total++;
        if (ok) recent7dMod[m].correct++;
      }
    }
  }

  let streak = 0;
  for (let i = 0; i < 400; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    if (dayMap[dayKey(d)]) streak++;
    else if (i > 0) break;
  }

  const byModule = {};
  for (const [m, st] of Object.entries(allMod)) {
    byModule[m] = {
      name: st.name,
      total: st.total,
      correct: st.correct,
      accuracy: pct(st.correct, st.total),
      avgSec: st.secCnt ? Math.round(st.secSum / st.secCnt) : null,
    };
  }
  const recent7dByModule = {};
  for (const [m, st] of Object.entries(recent7dMod)) {
    recent7dByModule[m] = {
      name: st.name,
      total: st.total,
      correct: st.correct,
      accuracy: pct(st.correct, st.total),
    };
  }

  return {
    totalAnswered: total,
    totalCorrect: correct,
    accuracy: pct(correct, total),
    avgSec: secCnt ? Math.round(secSum / secCnt) : null,
    streakDays: streak,
    activeDays: Object.keys(dayMap).length,
    unmasteredWrong: Object.keys(wrong).length,
    papersCompleted: paperHistory.length,
    drillsCompleted: drillHistory.length,
    recent7d: {
      totalAnswered: recent7dTotal,
      totalCorrect: recent7dOk,
      accuracy: pct(recent7dOk, recent7dTotal),
      byModule: recent7dByModule,
    },
    byModule,
  };
}

/* 一次作答（专项或套卷）的两份进度怎么合并。
   at[题序] 是该题最后一次改答案的时间，at['m'+题序] 是存疑标记的；nav 是最后翻页的时间；
   ts 只在作答、标记、交卷时变；rs 是点「重新开始」的时间。旧记录没有这些字段，按 ts 算。 */
const cellAt = (r, k, has) => Number(r.at && r.at[k]) || (has ? Number(r.ts) || 0 : 0);
function mergeAttempt(a, b) {
  const [old, nw] = (b.ts || 0) > (a.ts || 0) ? [a, b] : [b, a];
  const out = { ...old, ...nw, ans: {}, judged: {}, res: {}, qSec: {}, mark: {}, at: {} };
  const keys = f => new Set([...Object.keys(a[f] || {}), ...Object.keys(b[f] || {})]);
  for (const i of new Set([...keys('ans'), ...keys('judged')])) {
    const side = r => { const v = (r.ans || {})[i] || ''; return { r, v, j: !!(r.judged || {})[i], t: cellAt(r, i, v) }; };
    const x = side(a), y = side(b);
    const win = x.j !== y.j ? (x.j ? x : y) : x.t !== y.t ? (x.t > y.t ? x : y) : x.v || !y.v ? x : y;
    if (win.v || win.t) out.ans[i] = win.v;
    if (win.j) { out.judged[i] = win.r.judged[i]; if (win.r.res && i in win.r.res) out.res[i] = win.r.res[i]; }
    if (win.t) out.at[i] = win.t;
  }
  for (const i of new Set([...keys('mark'), ...[...keys('at')].filter(k => k[0] === 'm').map(k => k.slice(1))])) {
    const [x, y] = [a, b].map(r => { const v = (r.mark || {})[i]; return { v, t: cellAt(r, 'm' + i, v) }; });
    const win = x.t !== y.t ? (x.t > y.t ? x : y) : x.v ? x : y;
    if (win.v) out.mark[i] = win.v;
    if (win.t) out.at['m' + i] = win.t;
  }
  for (const i of keys('qSec')) out.qSec[i] = Math.max(Number((a.qSec || {})[i]) || 0, Number((b.qSec || {})[i]) || 0);
  const pos = r => Number(r.nav) || Number(r.ts) || 0, pa = pos(a), pb = pos(b);
  out.idx = pa !== pb ? (pa > pb ? a : b).idx || 0 : Math.max(a.idx || 0, b.idx || 0);
  if (a.nav || b.nav) out.nav = Math.max(a.nav || 0, b.nav || 0);
  out.t0 = Math.min(a.t0 || b.t0 || 0, b.t0 || a.t0 || 0);
  if (a.over || b.over) out.over = true;
  return out;
}
const recEmpty = r => !r.done && !r.rs && !Object.values(r.ans || {}).some(Boolean) && !Object.keys(r.mark || {}).length && !Object.keys(r.at || {}).length;
// 只留重新开始之后作答的题
function sinceRestart(r, G) {
  const keep = (k, has) => (Number(r.at && r.at[k]) || (has ? Number(r.t0) || 0 : 0)) >= G;
  const out = { ...r, t0: Math.max(G, r.t0 || 0), at: {}, mark: {} };
  const ids = Object.keys(r.ans || {}).filter(i => keep(i, true));
  for (const f of ['ans', 'judged', 'res', 'qSec']) out[f] = Object.fromEntries(ids.filter(i => i in (r[f] || {})).map(i => [i, r[f][i]]));
  for (const i of Object.keys(r.mark || {})) if (keep('m' + i, true)) out.mark[i] = r.mark[i];
  for (const [k, t] of Object.entries(r.at || {})) if (t >= G) out.at[k] = t;
  return out;
}
/* 套卷进度：
   - 没作答也没标记的空记录，不会盖掉有内容的。
   - 一边已交卷、一边没交：保持已交卷。例外是没交的那份是交卷之后新开的一轮，或「重新开始」晚于已交那一轮的开始。
   - 都没交：以较晚一次「重新开始」为界，之前的答案不再并入；其余逐题取最后一次作答。 */
function mergePaperRec(a, b) {
  if (!a || !b) return a || b;
  if (recEmpty(a) !== recEmpty(b)) return recEmpty(a) ? b : a;
  if (a.done && b.done) {
    const d = (b.ts || 0) - (a.ts || 0), n = r => Object.values(r.ans || {}).filter(Boolean).length;
    return d > 0 || (!d && n(b) > n(a)) ? b : a;
  }
  if (a.done || b.done) {
    const [D, U] = a.done ? [a, b] : [b, a], began = Math.max(U.t0 || 0, U.rs || 0);
    const newRound = began > (D.ts || 0) || (U.rs && (D.rs || 0) < U.rs && (D.t0 || 0) < U.rs);
    return newRound ? U : D;
  }
  if (canon(a) === canon(b)) return a;
  const G = Math.max(a.rs || 0, b.rs || 0);
  if (!G) return mergeAttempt(a, b);
  const x = (a.rs || 0) < G ? sinceRestart(a, G) : a, y = (b.rs || 0) < G ? sinceRestart(b, G) : b;
  const out = mergeAttempt(x, y);
  out.rs = G; out.t0 = Math.max(out.t0, G);
  if ((a.rs || 0) !== (b.rs || 0)) {      // 倒计时设置跟着新一轮走
    const lead = a.rs === G ? a : b;
    delete out.limit; delete out.over;
    if (lead.limit) { out.limit = lead.limit; out.over = !!lead.over; }
  }
  return out;
}
function mergePaper(local, remote) {
  const out = {};
  for (const [k, v] of [...Object.entries(local || {}), ...Object.entries(remote || {})]) {
    if (v && typeof v === 'object') out[k] = out[k] ? mergePaperRec(out[k], v) : v;
  }
  return out;
}
const mergeGone = (a, b) => {
  const out = { ...a };
  for (const [k, t] of Object.entries(b || {})) out[k] = Math.max(t || 0, out[k] || 0);
  return Object.fromEntries(Object.entries(out).sort((x, y) => y[1] - x[1]).slice(0, 300));
};
function mergeRuns(a, b) {
  const gone = LS.get('runsGone', {}), out = {};
  for (const [k, v] of [...Object.entries(a || {}), ...Object.entries(b || {})]) {
    if (v && typeof v === 'object' && !gone[k]) out[k] = out[k] ? mergeAttempt(out[k], v) : v;
  }
  return out;
}

function isRecordSetEmpty(snap) {
  if (!snap || typeof snap !== 'object') return true;
  const logLen = Array.isArray(snap.log) ? snap.log.length : 0;
  const wLen = snap.wrong && typeof snap.wrong === 'object' ? Object.keys(snap.wrong).length : 0;
  const sLen = snap.star && typeof snap.star === 'object' ? Object.keys(snap.star).length : 0;
  const pLen = snap.paper && typeof snap.paper === 'object' ? Object.keys(snap.paper).length : 0;
  const phLen = Array.isArray(snap.paperHistory) ? snap.paperHistory.length : 0;
  const dhLen = Array.isArray(snap.drillHistory) ? snap.drillHistory.length : 0;
  return logLen === 0 && wLen === 0 && sLen === 0 && pLen === 0 && phLen === 0 && dhLen === 0;
}

function validateMergeSafety(remote, merged) {
  if (!merged || !Array.isArray(merged.log) || !merged.wrong || !merged.star || !merged.paper) {
    return { ok: false, message: '安全校验失败：合并结果数据结构异常，已中止写入以保护云端数据。' };
  }
  if (!remote) return { ok: true };
  const rLogLen = Array.isArray(remote.log) ? remote.log.length : 0;
  if (merged.log.length < rLogLen) {
    return {
      ok: false,
      message: `安全校验拦截：合并后作答日志条数（${merged.log.length}）少于云端（${rLogLen}），已中止推送，未覆盖云端历史。`,
    };
  }
  const rPaperKeys = Object.keys(remote.paper || {});
  const mPaperKeys = Object.keys(merged.paper || {});
  if (mPaperKeys.length < rPaperKeys.length) {
    return {
      ok: false,
      message: `安全校验拦截：合并后套卷进度数量（${mPaperKeys.length}）少于云端（${rPaperKeys.length}），已中止推送，未覆盖云端历史。`,
    };
  }
  const rHistLen = Array.isArray(remote.paperHistory) ? remote.paperHistory.length : 0;
  const mHistLen = Array.isArray(merged.paperHistory) ? merged.paperHistory.length : 0;
  if (mHistLen < rHistLen) {
    return {
      ok: false,
      message: `安全校验拦截：合并后套卷交卷汇总条数（${mHistLen}）少于云端（${rHistLen}），已中止推送，未覆盖云端历史。`,
    };
  }
  const rDrillLen = Array.isArray(remote.drillHistory) ? remote.drillHistory.length : 0;
  const mDrillLen = Array.isArray(merged.drillHistory) ? merged.drillHistory.length : 0;
  if (mDrillLen < rDrillLen) {
    return {
      ok: false,
      message: `安全校验拦截：合并后专项练习批次记录条数（${mDrillLen}）少于云端（${rDrillLen}），已中止推送，未覆盖云端历史。`,
    };
  }
  const del = normalizeDeleted(merged.deleted);
  for (const kind of ['wrong', 'star']) {
    const rMap = remote[kind] || {};
    const mMap = merged[kind] || {};
    for (const [k, rv] of Object.entries(rMap)) {
      if (k in mMap) continue;
      const delTs = del[kind][k] || 0;
      const rTs = (rv && rv.t) || 0;
      if (!(delTs > rTs)) {
        return {
          ok: false,
          message: `安全校验拦截：检测到云端 ${kind === 'wrong' ? '错题本' : '收藏'} 记录缺失且无有效删除凭证，已中止推送，未覆盖云端历史。`,
        };
      }
    }
  }
  return { ok: true };
}

/* ---------------- GitHub 私有库同步（纯静态本地模式） ---------------- */
const GH_CFG_KEY = 'xc_gh_sync_cfg';
const GH_DEFAULTS = {
  repo: 'felix-lj-ct/gongkao-records',
  path: 'records/progress.json',
  token: '',
  autoSync: true,
  lastSyncAt: 0,
  lastAction: '',
  dirty: 0,
  verified: false,
};

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function b64ToUtf8(b64) {
  const bin = atob(String(b64 || '').replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function fmtDateTime(ts) {
  if (!ts) return '尚未同步';
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const GhSync = {
  busy: false,
  autoState: 'idle', // 'idle' | 'syncing' | 'ok' | 'err'
  autoTimer: null,
  lastAutoAt: 0,
  batchCount: 0,
  pendingAuto: false,
  pendingNow: false,    // 上传期间交了卷，这次传完要马上再传
  unsaved: null,        // 没写进 localStorage 的配置
  freeing: false,

  cfg() {
    try {
      const parsed = this.unsaved || parseJson(localStorage.getItem(GH_CFG_KEY), {});
      return { ...GH_DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    } catch (e) {
      return { ...GH_DEFAULTS };
    }
  },

  save(patch) {
    const next = { ...this.cfg(), ...patch };
    // 空间不足时先在内存里用着（Token 只放 localStorage，不转存别处），腾出空间后再写
    this.unsaved = rawSet(GH_CFG_KEY, JSON.stringify(next)) ? null : next;
    if (this.unsaved && !this.freeing) {
      this.freeing = true;
      LogBook.archive().then(() => { this.freeing = false; if (this.unsaved && rawSet(GH_CFG_KEY, JSON.stringify(this.unsaved))) this.unsaved = null; });
    }
    return next;
  },

  clearToken() {
    return this.save({ token: '', verified: false });
  },

  markDirty() {
    const c = this.cfg();
    this.save({ dirty: (c.dirty || 0) + 1 });
  },

  hasToken() {
    return !!this.cfg().token.trim();
  },

  canAutoSync() {
    if (Auth.server !== false) return false;
    const c = this.cfg();
    if (c.autoSync === false) return false;
    return this.parseTarget(c).ok;
  },

  noteAnswered(isBatchDone) {
    this.batchCount++;
    if (isBatchDone || this.batchCount >= AUTO_SYNC_BATCH) {
      this.batchCount = 0;
      this.scheduleAutoSync(isBatchDone ? 'batch_done' : 'batch_10', { immediate: !!isBatchDone });
    }
  },

  scheduleAutoSync(reason, opts = {}) {
    if (!this.canAutoSync()) return false;
    const immediate = !!opts.immediate;
    if (immediate) this.pendingNow = true;
    const now = Date.now();
    const waitCooldown = immediate ? 0 : Math.max(0, AUTO_SYNC_COOLDOWN_MS - (now - this.lastAutoAt));
    const delay = Math.max(AUTO_SYNC_DEBOUNCE_MS, waitCooldown);
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = setTimeout(() => {
      this.autoTimer = null;
      this.runAutoSync(reason);
    }, delay);
    return true;
  },

  async runAutoSync(reason) {
    if (!this.canAutoSync()) return { ok: false, skipped: true };
    if (this.busy) {
      this.pendingAuto = true;
      return { ok: false, skipped: true, busy: true };
    }
    this.busy = true;
    this.autoState = 'syncing';
    this.lastAutoAt = Date.now();
    syncNav();
    let res;
    try {
      res = await this.pushSync({ auto: true, reason });
    } catch (e) {
      res = { ok: false, message: '自动同步异常：' + (e && e.message ? e.message : String(e)) };
    } finally {
      this.busy = false;
    }
    this.autoState = res && res.ok ? 'ok' : 'err';
    syncNav();
    if (res && res.ok) {
      toast(res.restored ? '已从云端恢复记录' : '已自动安全同步到云端');
    } else if (res && !res.skipped) {
      toast('云同步暂未成功，记录已安全保存在本地');
    }
    if (this.pendingAuto) {
      this.pendingAuto = false;
      if (this.cfg().dirty > 0 && !this.autoTimer) this.scheduleAutoSync('pending', { immediate: this.pendingNow });
    }
    return res;
  },

  parseTarget(c) {
    const cfg = c || this.cfg();
    const repo = String(cfg.repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    const parts = repo.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { ok: false, error: '仓库格式应为 owner/repo，例如 felix-lj-ct/gongkao-records' };
    }
    const path = String(cfg.path || '').trim().replace(/^\/+/, '');
    if (!path) return { ok: false, error: '请填写文件路径，例如 records/progress.json' };
    const token = String(cfg.token || '').trim();
    if (!token) return { ok: false, error: '请先填写并保存 GitHub Fine-grained Token' };
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    return {
      ok: true,
      owner: parts[0],
      repoName: parts[1],
      repo,
      path,
      encodedPath,
      token,
    };
  },

  headers(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    };
  },

  explainHttp(status, data, context) {
    const msg = data && data.message ? `（${data.message}）` : '';
    if (status === 401) return 'Token 无效或已过期，请检查后重新输入。';
    if (status === 403) return '权限不足：请确认 Token 已授予该仓库 Contents 的「Read and write」权限' + msg;
    if (status === 404) return context === 'file'
      ? '远端尚未创建进度文件，可先点击「推送同步」自动创建。'
      : '找不到该仓库或当前 Token 无访问权限，请核对仓库名（owner/repo）与 Token 授权仓库。';
    if (status === 409) return '远端文件在本次同步期间已被其他设备修改（409 Conflict），为防覆盖已中止写入，请重新点击同步。';
    if (status === 422) return '提交参数无效，请检查文件路径是否正确' + msg;
    return `GitHub API 请求失败（HTTP ${status}）${msg}`;
  },

  async apiJson(url, opts) {
    let r;
    try {
      r = await fetch(url, opts);
    } catch (e) {
      return { ok: false, status: 0, data: null, error: '网络请求失败，请检查网络连接或浏览器代理设置。' };
    }
    let data = null;
    try { data = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, data };
  },

  async testConnection(override) {
    const t = this.parseTarget(override ? { ...this.cfg(), ...override } : null);
    if (!t.ok) return { ok: false, message: t.error };

    const repoUrl = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repoName)}`;
    const r = await this.apiJson(repoUrl, { headers: this.headers(t.token), cache: 'no-store' });
    if (!r.ok) {
      this.save({ verified: false });
      return { ok: false, message: r.error || this.explainHttp(r.status, r.data, 'repo') };
    }
    const perms = r.data && r.data.permissions;
    if (perms && perms.push === false) {
      this.save({ verified: false });
      return { ok: false, message: '仓库可访问，但当前 Token 只有只读权限，请在 GitHub 开启 Contents 的「Read and write」权限。' };
    }

    const fileUrl = `${repoUrl}/contents/${t.encodedPath}`;
    const fr = await this.apiJson(fileUrl, { headers: this.headers(t.token), cache: 'no-store' });
    if (fr.ok) {
      this.save({ verified: true });
      const kb = fr.data && typeof fr.data.size === 'number' ? (fr.data.size / 1024).toFixed(1) + ' KB' : '';
      return {
        ok: true,
        message: `连接成功！仓库 ${t.repo}${r.data && r.data.private ? '（私有）' : ''} 可读写，已找到远端文件 ${t.path}${kb ? `（${kb}）` : ''}。`,
      };
    }
    if (fr.status === 404) {
      this.save({ verified: true });
      return {
        ok: true,
        message: `连接成功！仓库 ${t.repo}${r.data && r.data.private ? '（私有）' : ''} 可读写，远端尚无 ${t.path}，首次推送将自动创建。`,
      };
    }
    this.save({ verified: false });
    return { ok: false, message: fr.error || this.explainHttp(fr.status, fr.data, 'file') };
  },

  parsePayload(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const src = (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : raw;
    const hasAny = ('wrong' in src) || ('star' in src) || ('log' in src) || ('paper' in src) || ('paperHistory' in src) || ('drillHistory' in src) || ('runs' in src);
    if (!hasAny) return null;
    const out = {
      wrong: src.wrong && typeof src.wrong === 'object' && !Array.isArray(src.wrong) ? src.wrong : {},
      star: src.star && typeof src.star === 'object' && !Array.isArray(src.star) ? src.star : {},
      log: Array.isArray(src.log) ? src.log : [],
      paper: src.paper && typeof src.paper === 'object' && !Array.isArray(src.paper) ? src.paper : {},
      paperHistory: Array.isArray(src.paperHistory) ? src.paperHistory : [],
      drillHistory: Array.isArray(src.drillHistory) ? src.drillHistory : [],
      prefs: normalizePrefs(src.prefs, src.lastPaper ?? null),
      deleted: normalizeDeleted(src.deleted),
    };
    if (src.runs && typeof src.runs === 'object' && !Array.isArray(src.runs)) out.runs = src.runs;
    return out;
  },

  localSnapshot() {
    const base = {
      schemaVersion: 2,
      updatedAt: new Date().toISOString(),
      wrong: Store.wrong(),
      star: Store.star(),
      log: Store.log(),
      paper: Store.paperP(),
      paperHistory: Store.paperHistory(),
      drillHistory: Store.drillHistory(),
      prefs: Store.prefs(),
      deleted: Store.deleted(),
    };
    base.summary = buildSummary(base);
    return base;
  },

  // 本机现在的数据与外来数据合并
  computeMerged(remote) {
    const local = this.localSnapshot();
    if (!remote) return local;
    const mergedDel = mergeDeleted(local.deleted, remote.deleted);
    const nw = mergeMap(local.wrong, remote.wrong, mergedDel.wrong);
    const ns = mergeMap(local.star, remote.star, mergedDel.star);
    const out = {
      schemaVersion: 2,
      updatedAt: new Date().toISOString(),
      wrong: nw,
      star: ns,
      log: mergeLogs(local.log, remote.log),
      paper: mergePaper(local.paper, remote.paper),
      paperHistory: mergePaperHistory(local.paperHistory, remote.paperHistory),
      drillHistory: mergeDrillHistory(local.drillHistory, remote.drillHistory),
      prefs: mergePrefs(local.prefs, remote.prefs),
      deleted: {
        wrong: pruneDeleted(mergedDel.wrong, nw),
        star: pruneDeleted(mergedDel.star, ns),
      },
    };
    out.summary = buildSummary(out);
    return out;
  },

  // 把外来数据并入本机。并的是此刻的本机数据，不是当初读的快照，所以上传期间新增的内容不会丢。
  // 小的先写、日志最后写：日志大时会转存，不占其他数据的空间
  mergeIntoLocal(remote) {
    const m = this.computeMerged(remote);
    const put = (k, v) => { if (JSON.stringify(v) !== Held.text(LS.key(k))) LS.set(k, v); };
    put('deleted', m.deleted);
    put('wrong', m.wrong);
    put('star', m.star);
    put('paper', m.paper);
    put('paperHistory', m.paperHistory);
    put('drillHistory', m.drillHistory);
    put('prefs', m.prefs);
    if (m.prefs.lastPaper && m.prefs.lastPaper.pid != null) put('lastPaper', m.prefs.lastPaper.pid);
    Store.setLog(m.log);
    return m;
  },

  async fetchRemoteFile(t) {
    const url = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repoName)}/contents/${t.encodedPath}`;
    const r = await this.apiJson(url, { headers: this.headers(t.token), cache: 'no-store' });
    if (r.status === 404) return { ok: true, exists: false, sha: null, data: null };
    if (!r.ok) return { ok: false, message: r.error || this.explainHttp(r.status, r.data, 'file') };
    if (!r.data || !r.data.sha) return { ok: false, message: '远端返回格式异常，缺少文件 sha，已中止同步。' };

    let contentStr = '';
    if (r.data.content && r.data.encoding !== 'none') {
      try { contentStr = b64ToUtf8(r.data.content); }
      catch (e) { return { ok: false, message: '远端文件 Base64 解码失败，已中止同步以防覆盖。' }; }
    } else if (r.data.encoding === 'none' || r.data.download_url || r.data.size > 0) {
      let dr;
      try {
        dr = await fetch(url, {
          headers: { ...this.headers(t.token), Accept: 'application/vnd.github.raw+json' },
          cache: 'no-store',
        });
      } catch (e) {
        return { ok: false, message: '读取远端大文件网络失败，已中止同步以防覆盖。' };
      }
      if (!dr.ok) return { ok: false, message: `读取远端大文件失败（HTTP ${dr.status}），已中止同步。` };
      contentStr = await dr.text();
    } else {
      return { ok: false, message: '无法读取远端文件内容，已中止同步以防覆盖。' };
    }

    if (!contentStr.trim()) {
      return { ok: false, message: '远端文件内容为空，已中止同步以防误覆盖。' };
    }

    let parsed = null;
    try { parsed = JSON.parse(contentStr); }
    catch (e) { return { ok: false, message: '远端文件内容不是合法 JSON，已中止同步以防覆盖。' }; }

    const norm = this.parsePayload(parsed);
    if (!norm) {
      return { ok: false, message: '远端文件缺少有效学习记录字段（wrong / star / log / paper），已中止同步以防覆盖。' };
    }
    return { ok: true, exists: true, sha: r.data.sha, data: norm };
  },

  async pushSync(opts = {}) {
    const t = this.parseTarget();
    if (!t.ok) return { ok: false, message: t.error };
    const url = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repoName)}/contents/${t.encodedPath}`;

    // 1. 写前强制先 GET 拉取远端文件；仅明确返回 404 时才允许新建，任何其他错误立即中止
    const rf = await this.fetchRemoteFile(t);
    if (!rf.ok) return rf;

    const localSnap = this.localSnapshot();
    const dirtyAt = this.cfg().dirty || 0, wiped = resetAt(), ns = NS.cur;   // 快照这一刻的状态

    // 2. 空缓存 / 远端非空安全保护：本地记录为空且远端已有记录时，直接拦截推送并恢复云端到本地
    if (rf.exists && rf.data && isRecordSetEmpty(localSnap) && !isRecordSetEmpty(rf.data)) {
      const restored = this.mergeIntoLocal(rf.data);
      if (!await settled()) return { ok: false, message: '云端记录已读到，但本机空间不足、没有全部存下，云端未改动。' };
      this.save({ lastSyncAt: Date.now(), lastAction: 'restore', dirty: Math.max(0, (this.cfg().dirty || 0) - dirtyAt), verified: true });
      syncNav();
      return {
        ok: true,
        restored: true,
        message: `检测到本地记录为空，已自动为你从云端恢复记录，未覆盖云端（作答 ${fmt(restored.log.length)} 条，错题 ${Object.keys(restored.wrong).length} 题，收藏 ${Object.keys(restored.star).length} 题，套卷 ${Object.keys(restored.paper).length} 套）。`,
      };
    }

    // 3. 并集合并 + 写前断言熔断校验
    if (rf.exists && !rf.sha) {
      return { ok: false, message: '缺少远端文件 sha，已中止写入以防覆盖。' };
    }
    const merged = rf.exists && rf.data ? this.computeMerged(rf.data) : localSnap;
    const safety = validateMergeSafety(rf.data, merged);
    if (!safety.ok) return safety;

    const now = Date.now();
    const body = {
      message: `${opts && opts.auto ? '自动' : ''}同步刷题进度 ${fmtDateTime(now)}`,
      content: utf8ToB64(JSON.stringify(merged, null, 2)),
    };
    if (rf.exists) body.sha = rf.sha;

    // 4. 携带 sha 乐观锁写入，遇 409 Conflict 立即中止并提示重新同步，绝不强覆
    const pr = await this.apiJson(url, {
      method: 'PUT',
      headers: { ...this.headers(t.token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!pr.ok) return { ok: false, message: pr.error || this.explainHttp(pr.status, pr.data, 'file') };

    // 5. 推送成功后与此刻的本机数据合并；上传期间新增的仍算待同步，接着再传。
    //    上传期间清空过本机记录的，不再写回来
    const same = NS.cur === ns && resetAt() === wiped;
    if (same) { this.mergeIntoLocal(merged); await settled(); }
    const left = Math.max(0, (this.cfg().dirty || 0) - dirtyAt), soon = this.pendingNow;
    this.save({ lastSyncAt: now, lastAction: opts && opts.auto ? 'auto-push' : 'push', dirty: left, verified: true });
    this.pendingNow = false;
    if (same && left) this.scheduleAutoSync('during_push', { immediate: soon });
    syncNav();
    return {
      ok: true,
      message: `推送成功！已${rf.exists ? '先合并远端再写入' : '创建'} ${t.repo}/${t.path}（作答 ${fmt(merged.log.length)} 条，错题 ${Object.keys(merged.wrong).length} 题，收藏 ${Object.keys(merged.star).length} 题，套卷 ${Object.keys(merged.paper).length} 套）。`,
    };
  },

  async pullSync() {
    const t = this.parseTarget();
    if (!t.ok) return { ok: false, message: t.error };
    const rf = await this.fetchRemoteFile(t);
    if (!rf.ok) return rf;
    if (!rf.exists) {
      return { ok: false, message: `远端仓库中还没有 ${t.path}，可先点击「推送同步」上传当前记录。` };
    }
    if (!rf.data) {
      return { ok: false, message: '远端文件缺少有效学习记录字段（wrong / star / log / paper）。' };
    }
    const merged = this.mergeIntoLocal(rf.data);
    if (!await settled()) return { ok: false, message: '云端记录已读到，但本机空间不足、没有全部存下。请先导出备份再重试。' };
    // 本机还有云端没有的内容时，仍算待同步
    const extra = this.snapshotFingerprint(merged) !== this.snapshotFingerprint(rf.data);
    this.save({ lastSyncAt: Date.now(), lastAction: 'pull', dirty: extra ? this.cfg().dirty || 0 : 0, verified: true });
    syncNav();
    return {
      ok: true,
      message: `拉取并合并成功！当前本地共 ${fmt(merged.log.length)} 条作答记录、${Object.keys(merged.wrong).length} 道错题、${Object.keys(merged.star).length} 道收藏、${Object.keys(merged.paper).length} 套卷进度。`,
    };
  },

  snapshotFingerprint(snap) {
    if (!snap || typeof snap !== 'object') return '';
    return canon({
      wrong: snap.wrong || {},
      star: snap.star || {},
      log: Array.isArray(snap.log) ? snap.log : [],
      paper: snap.paper || {},
      paperHistory: Array.isArray(snap.paperHistory) ? snap.paperHistory : [],
      drillHistory: Array.isArray(snap.drillHistory) ? snap.drillHistory : [],
      prefs: snap.prefs || {},
      deleted: snap.deleted || {},
    });
  },

  shouldRedrawAfterSilentPull() {
    const curPath = (location.hash.slice(1) || '/home').split('?')[0];
    if (curPath === '/run' || curPath === '/drill') return false;
    return curPath === '/home'
      || curPath === '/papers'
      || curPath === '/wrong'
      || curPath === '/star'
      || curPath === '/stats'
      || curPath === '/history'
      || curPath === '/kp'
      || curPath === '/account'
      || /^\/paper\/\d+$/.test(curPath);
  },

  async silentStartupPull() {
    if (!this.canAutoSync()) return { ok: false, skipped: true, silent: true };
    if (this.busy) return { ok: false, skipped: true, busy: true, silent: true };
    this.busy = true;
    try {
      const t = this.parseTarget();
      if (!t.ok) return { ok: false, skipped: true, silent: true };
      const rf = await this.fetchRemoteFile(t);
      if (!rf.ok || !rf.exists || !rf.data) {
        return { ok: false, skipped: true, silent: true, status: rf.exists === false ? 404 : 0 };
      }
      const before = this.localSnapshot();
      const merged = this.computeMerged(rf.data);
      const safety = validateMergeSafety(rf.data, merged);
      if (!safety.ok) return { ok: false, skipped: true, silent: true };
      const changed = this.snapshotFingerprint(before) !== this.snapshotFingerprint(merged);
      if (changed) { this.mergeIntoLocal(rf.data); await settled(); }
      this.save({ lastSyncAt: Date.now(), lastAction: 'auto-pull', verified: true });
      syncNav();
      if (changed && this.shouldRedrawAfterSilentPull()) {
        nav();
      }
      return { ok: true, changed, silent: true };
    } catch (e) {
      return { ok: false, skipped: true, silent: true };
    } finally {
      this.busy = false;
    }
  },

  exportJson() {
    const snap = this.localSnapshot();
    const runs = backupRuns();
    if (Object.keys(runs).length) snap.runs = runs;
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'xingce-progress-' + todayKey() + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return snap;
  },

  importJsonText(text) {
    let raw;
    try { raw = JSON.parse(text); }
    catch (e) { return { ok: false, message: '导入失败：文件内容不是合法的 JSON 格式。' }; }
    const parsed = this.parsePayload(raw);
    if (!parsed) {
      return { ok: false, message: '导入失败：未找到有效的记录字段（wrong / star / log / paper）。' };
    }
    const merged = this.mergeIntoLocal(parsed);
    let runCount = 0;
    if (parsed.runs) {
      const doneIds = new Set((merged.drillHistory || []).map(x => x && x.rid).filter(Boolean));
      const clean = {};
      for (const [k, v] of Object.entries(parsed.runs)) {
        if (!v || typeof v !== 'object' || !Array.isArray(v.locs) || !v.locs.length || v.done) continue;
        const r = normalizeRun({ ...v, id: v.id || k, from: undefined });
        if (r && r.id && !doneIds.has(r.id) && countAns(r.ans)) clean[r.id] = r;
      }
      if (Object.keys(clean).length) {
        const nextRuns = mergeRuns(Runs.all(), clean);
        if (JSON.stringify(nextRuns) !== Held.text(LS.key('runs'))) LS.set('runs', nextRuns);
        runCount = Object.keys(nextRuns).length;
      }
    }
    this.markDirty();
    syncNav();
    return {
      ok: true,
      message: `导入并合并成功！当前共 ${fmt(merged.log.length)} 条作答、${Object.keys(merged.wrong).length} 道错题、${Object.keys(merged.star).length} 道收藏、${Object.keys(merged.paper).length} 套卷进度${runCount ? `、${runCount} 份未完专项` : ''}。`,
    };
  },
};

/* ---------------- 会话 ---------------- */
let RUN = null, TIMER = null, LEAVE = null;
/* 没做完的专项存在本机 runs 里（不参与云同步），退出或关掉标签页后可以接着做。
   sessionStorage 的 xc.run 只表示「这个标签页正在做哪一份」。
   做完或删掉的记在 runsGone 里，别的标签页手上的旧进度就不会把它带回来。 */
const Runs = {
  all() { const r = LS.get('runs', {}); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; },
  gone(id) { return !!LS.get('runsGone', {})[id]; },
  // 没作答的不存；有作答的不限份数，不会被挤掉
  put(run) {
    const all = Runs.all();
    all[run.id] = run;
    for (const [id, x] of Object.entries(all)) if (!x || !countAns(x.ans)) delete all[id];
    LS.set('runs', all);
  },
  drop(id) {
    LS.set('runsGone', mergeGone(LS.get('runsGone', {}), { [id]: Date.now() }));
    const all = Runs.all();
    if (id in all) { delete all[id]; LS.set('runs', all); }
  },
};
const isDrill = run => run.kind !== 'paper' && run.kind !== 'review';
// 导出本地备份时收集未交专项：优先读 Runs.all()（含写满时暂存在内存/Held 的），再补当前内存或 sessionStorage 里的活动专项
function backupRuns() {
  const out = {};
  for (const [id, x] of Object.entries(Runs.all())) {
    if (x && typeof x === 'object' && Array.isArray(x.locs) && x.locs.length && !x.done && countAns(x.ans)) out[id] = x;
  }
  const extra = [];
  if (RUN && isDrill(RUN) && !RUN.done && countAns(RUN.ans)) extra.push(RUN);
  try {
    const ss = normalizeRun(JSON.parse(sessionStorage.getItem('xc.run') || 'null'));
    if (ss && isDrill(ss) && !ss.done && countAns(ss.ans)) extra.push(ss);
  } catch (e) {}
  for (const r of extra) {
    if (!r.id || Runs.gone(r.id) || !Array.isArray(r.locs) || !r.locs.length) continue;
    const clean = { ...r, from: undefined };
    out[r.id] = out[r.id] ? mergeAttempt(out[r.id], clean) : clean;
  }
  return out;
}
function nextRestartTs(old) {
  let t = Date.now();
  if (!old || typeof old !== 'object') return t;
  for (const v of [old.ts, old.t0, old.rs, old.nav, ...Object.values(old.at || {})]) {
    const n = Number(v) || 0;
    if (n >= t) t = n + 1;
  }
  return t;
}
const paperRec = run => ({ ans: run.ans, judged: run.judged, res: run.res, qSec: run.qSec, mark: run.mark, t0: run.t0, idx: run.idx, done: !!run.done, ts: run.ts,
  ...(run.limit ? { limit: run.limit, over: !!run.over } : {}), ...(run.rs ? { rs: run.rs } : {}), ...(run.done ? {} : { at: run.at, nav: run.nav }) });
let GONE = null;     // 这份练习已在别处结束时：{ to, msg }
/* 保存当前练习：先与已存的进度逐题合并，再写回，并把别处的新进度接到 RUN 上（各标签页的当前题号互不影响）。
   touch 表示有作答、标记这类真正的改动；翻页和记时不算，不会让这份进度显得更新，也不触发同步。
   返回 false 表示这份练习已在别处交卷、删除或清空，原因在 GONE 里，这时什么都不写。 */
function saveRun(touch, theirs) {
  const run = RUN;
  if (!run) return true;
  if (run.kind !== 'review' && !run.done) {
    if (touch) run.ts = Math.max(Date.now(), (run.ts || 0) + 1);
    const paper = run.kind === 'paper', old = paper ? Store.paperP()[run.paper] : Runs.all()[run.id], mine = paper ? paperRec(run) : run;
    GONE = null;
    if (!paper && Runs.gone(run.id)) {
      const e = Store.drillHistory().find(x => x.rid === run.id);
      GONE = e ? { to: reportHash({ ts: e.ts }), msg: '这份练习已在别处交卷' } : { to: '#/history', msg: '这份练习已在别处删除' };
    } else if (!old && run.t0 < resetAt()) GONE = { to: '#/home', msg: '本机记录已在别处清空' };
    if (GONE) return false;
    const m = !old ? mine : paper ? (theirs ? mergePaperRec(old, mine) : mergePaperRec(mine, old)) : theirs ? mergeAttempt(old, mine) : mergeAttempt(mine, old);
    if (m.done) {
      const e = Store.paperHistory().find(x => String(x.pid) === String(run.paper) && Number(x.ts) === Number(m.ts));
      GONE = { to: e ? reportHash({ pid: run.paper, ts: m.ts }) : `#/report?h=prog&pid=${run.paper}`, msg: '这套卷已在别处交卷' };
      return false;
    }
    if (m !== mine) {
      if ((m.rs || 0) !== (run.rs || 0)) { run.limit = m.limit || 0; run.over = false; run.rs = m.rs; }
      for (const f of ['ans', 'judged', 'res', 'qSec', 'mark', 'at']) run[f] = { ...m[f] };
      run.t0 = m.t0; run.ts = m.ts; run.over = !!m.over || !!run.over;
    }
    if (!old || canon(m) !== canon(old)) {
      if (paper) { if (!recEmpty(m)) LS.set('paper', { ...Store.paperP(), [run.paper]: m }); }
      else if (old || countAns(m.ans)) Runs.put({ ...run, ...m, from: undefined });
    }
    if (paper && touch) Sync.touch();
  }
  try { sessionStorage.setItem('xc.run', JSON.stringify(run)); } catch (e) {}
  return true;
}
// 记下某题（'m'+题序 为存疑）的改动时间。设备时钟回拨时也保证比上一次晚、且不早于本轮重新开始时间
function stamp(run, k) {
  const floor = run.rs || 0;
  run.at[k] = Math.max(Date.now(), floor, (run.at[k] || 0) + 1);
  run.nav = Math.max(Date.now(), floor, (run.nav || 0) + 1);
}
function clearRun() { RUN = null; try { sessionStorage.removeItem('xc.run'); } catch (e) {} }
// 旧版会话缺字段时补齐
function normalizeRun(run) {
  if (!run || !Array.isArray(run.locs) || !run.locs.length) return null;
  for (const k of ['ans', 'judged', 'res', 'qSec', 'mark', 'at']) if (!run[k] || typeof run[k] !== 'object') run[k] = {};
  run.id = run.id || 'r' + (run.t0 || Date.now());
  run.idx = Math.max(0, Math.min(run.locs.length - 1, Number(run.idx) || 0));
  run.mode = run.mode || (run.kind === 'paper' ? 'paper' : 'drill');
  run.judge = run.kind === 'paper' ? 'end' : run.judge === 'end' ? 'end' : 'each';
  if (isDrill(run) && run.batchRecorded) run.done = true;
  if (run.kind === 'review' || run.done) return run;
  // 旧记录没有逐题时间，按整份的时间补上，之后新做的题才分得出先后
  run.t0 = run.t0 || Date.now();
  run.ts = run.ts || run.savedTs || run.t0;
  for (const i of Object.keys(run.ans)) if (run.ans[i] && !run.at[i]) run.at[i] = run.ts;
  for (const i of Object.keys(run.mark)) if (run.mark[i] && !run.at['m' + i]) run.at['m' + i] = run.ts;
  return run;
}
function loadRun() {
  try { RUN = normalizeRun(JSON.parse(sessionStorage.getItem('xc.run') || 'null')); } catch (e) { RUN = null; }
  if (!RUN || RUN.kind === 'review' || RUN.done) return;
  const old = RUN.kind === 'paper' ? Store.paperP()[RUN.paper] : Runs.all()[RUN.id];
  const newer = old && old.t0 > RUN.ts;                 // 已经是之后新开的一轮
  if (newer && !old.done) RUN = normalizeRun({ ...RUN, ...progFields(old) });
  const pos = r => Number(r.nav) || Number(r.ts) || 0;  // 别处做到了更后面，接着那里做
  if (old && !old.done && pos(old) >= pos(RUN)) { RUN.idx = Math.min(RUN.locs.length - 1, old.idx || 0); RUN.nav = pos(old); }
  if ((newer && old.done) || !saveRun()) {
    const to = GONE ? GONE.to : '#/paper/' + RUN.paper;
    clearRun();
    if (location.hash === '#/run') location.replace(to);
  }
}
function startRun(kind, title, locs, opt = {}) {
  const now = Math.max(Date.now(), opt.rs || 0);
  RUN = normalizeRun({
    id: 'r' + now + Math.random().toString(36).slice(2, 6),
    kind,
    mode: opt.mode || (kind === 'paper' ? 'paper' : 'drill'),
    title,
    locs,
    idx: 0,
    judge: opt.judge || 'each',
    limit: opt.limit || 0,
    t0: now, ts: now, nav: now,
    rs: opt.rs || undefined,
    paper: opt.paper ?? null,
    filter: opt.filter ?? null,
    from: opt.from || location.hash || '#/home',   // 退出后回到哪里
    done: false,
  });
  saveRun(!!opt.rs); openRun(opt.replace);
}
function resumeRun(id) {
  const run = normalizeRun(Runs.all()[id]);
  if (!run) { toast('这份练习已不在本机'); return; }
  RUN = { ...run, from: location.hash || '#/home' };
  saveRun(); openRun();
}
function openRun(replace) {
  if (location.hash === '#/run') nav();
  else if (replace) location.replace('#/run');   // 随机练习这类中转地址不留在返回栈里
  else location.hash = '#/run';
}
const progFields = rec => ({
  idx: rec.idx, ans: { ...rec.ans }, judged: { ...rec.judged }, res: { ...rec.res }, qSec: { ...rec.qSec }, mark: { ...rec.mark }, at: { ...rec.at },
  t0: rec.t0 || Date.now(), limit: rec.limit || 0, over: !!rec.over, done: !!rec.done, ts: rec.ts || 0, nav: rec.nav, rs: rec.rs,
});
async function openPaper(pid, fresh, limit = 0, rs = 0) {
  const p = (await D.papers()).papers[pid];
  if (!p) return;
  const locs = Object.values(p.m).flatMap(([st, n]) => Array.from({ length: n }, (_, i) => st + i));
  const prog = fresh ? null : Store.paperP()[pid];
  if (!prog) { startRun('paper', p.t, locs, { paper: pid, mode: 'paper', limit, rs }); return; }
  RUN = normalizeRun({
    kind: 'paper', mode: 'paper', title: p.t, locs, ...progFields(prog),
    paper: pid, filter: null, from: '#/paper/' + pid,
  });
  saveRun(); openRun();
}
// 判题方式：each 每题立即看答案（背题），end 做完统一对答案（做题）
const judgePref = () => ((Store.prefs().drill || {}).judge === 'end' ? 'end' : 'each');
const autoScratchPref = () => !!(Store.prefs().autoScratch && Store.prefs().autoScratch.on);
const judgeSeg = () => `<div class="jseg" role="group" aria-label="练习方式">
  ${[['each', '背题模式', '每题立即看答案'], ['end', '做题模式', '做完统一对答案']].map(([k, t, d]) => `<button data-judge="${k}" aria-pressed="${judgePref() === k}"><b>${t}</b><span>${d}</span></button>`).join('')}</div>`;
function bindJudgeSeg(root) {
  const btns = $$('[data-judge]', root);
  btns.forEach(b => b.onclick = () => {
    if (b.dataset.judge !== judgePref()) Store.setPref('drill', { ...(Store.prefs().drill || {}), judge: b.dataset.judge });
    btns.forEach(x => x.setAttribute('aria-pressed', x === b));
  });
}
const countAns = ans => Object.values(ans || {}).filter(Boolean).length;
const sumSec = qSec => Object.values(qSec || {}).reduce((a, b) => a + (Number(b) || 0), 0);
const usedSec = run => Math.round(sumSec(run.qSec));
// 没做完的专项和套卷，最近的在前
async function unfinished() {
  const { papers } = await D.papers();
  const list = Object.values(Runs.all()).filter(x => x && Array.isArray(x.locs) && !x.done && countAns(x.ans)).map(x => (
    { type: 'drill', id: x.id, title: x.title, idx: x.idx || 0, total: x.locs.length, answered: countAns(x.ans), ts: x.ts || 0 }));
  for (const [pid, x] of Object.entries(Store.paperP())) {
    if (!x || x.done || !papers[pid] || !countAns(x.ans)) continue;
    list.push({ type: 'paper', id: pid, title: papers[pid].t, idx: x.idx || 0, total: papers[pid].n, answered: countAns(x.ans), ts: x.ts || 0 });
  }
  return list.sort((a, b) => b.ts - a.ts);
}
const resumeAny = (type, id) => (type === 'paper' ? openPaper(+id) : resumeRun(id));

/* ---------------- 成绩 ---------------- */
// 一次练习的成绩。前几个字段沿用旧格式；逐题数据用紧凑字符串附在后面，旧版本会忽略它们
function resultOf(run, mods, ts) {
  const N = run.locs.length, all = run.locs.map((_, i) => i);
  const byModule = {};
  all.forEach(i => {
    const m = mods[i] || '00';
    const b = byModule[m] = byModule[m] || { name: MNAME[m] || '其他', total: 0, answered: 0, correct: 0, accuracy: 0, sec: 0 };
    b.total++;
    if (run.ans[i]) b.answered++;
    if (run.ans[i] && run.res[i] === 1) b.correct++;
    b.sec += Math.round(Number(run.qSec[i]) || 0);
  });
  for (const b of Object.values(byModule)) b.accuracy = pct(b.correct, b.total);
  const answered = all.filter(i => run.ans[i]).length, correct = all.filter(i => run.ans[i] && run.res[i] === 1).length;
  const e = { title: run.title || '', total: N, answered, correct, accuracy: pct(correct, N), sec: usedSec(run), byModule, ts };
  e.act = e.sec;              // 有这个字段说明用时只算有效作答时间
  e.ans = all.map(i => run.ans[i] || '').join(',');
  e.res = all.map(i => (run.ans[i] ? (run.res[i] === 1 ? 1 : 0) : '-')).join('');
  e.secs = all.map(i => Math.round(Number(run.qSec[i]) || 0)).join(',');
  const mk = all.filter(i => run.mark[i]);
  if (mk.length) e.mark = mk.join(',');
  return e;
}
const reportHash = e => (e.pid != null ? `#/report?h=paper&pid=${e.pid}&ts=${e.ts}` : `#/report?h=drill&ts=${e.ts}`);
// 套卷进度记录里也有逐题结果，旧版交卷的历史靠它补全
function detailFromProg(rec, total) {
  const all = Array.from({ length: total }, (_, i) => i), ans = rec.ans || {}, res = rec.res || {}, qSec = rec.qSec || {};
  return {
    ans: all.map(i => ans[i] || '').join(','),
    res: all.map(i => (ans[i] ? (res[i] === 1 ? 1 : 0) : '-')).join(''),
    secs: all.map(i => Math.round(Number(qSec[i]) || 0)).join(','),
    mark: Object.keys(rec.mark || {}).join(','),
  };
}
async function findResult(q) {
  const ts = Number(q.get('ts')), pid = q.get('pid');
  if (q.get('h') === 'drill') {
    const e = Store.drillHistory().find(x => Number(x.ts) === ts);
    return e ? { ...e } : null;
  }
  const { papers } = await D.papers(), p = papers[pid];
  if (!p) return null;
  const locs = Object.values(p.m).flatMap(([st, n]) => Array.from({ length: n }, (_, i) => st + i));
  const rec = Store.paperP()[pid];
  const e = Store.paperHistory().find(x => String(x.pid) === pid && Number(x.ts) === ts);
  if (e) {
    const same = rec && rec.done && Math.abs((rec.ts || 0) - ts) < 300000;
    return { ...e, locs, ...(e.ans == null && same ? detailFromProg(rec, p.n) : {}) };
  }
  if (!rec || !rec.done) return null;
  const mods = await modsOf(locs);
  const run = normalizeRun({ kind: 'paper', title: p.t, locs, ans: { ...rec.ans }, res: { ...rec.res }, qSec: { ...rec.qSec }, mark: { ...rec.mark } });
  return { ...resultOf(run, mods, rec.ts || 0), pid: +pid, locs };
}
// 旧版套卷的 sec 含离开时间，改用各题用时之和
const resultSec = e => (e.act != null ? e.act : (e.byModule ? Object.values(e.byModule).reduce((a, b) => a + (Number(b.sec) || 0), 0) : Number(e.sec) || 0));
const answeredOf = e => (e.answered != null ? e.answered : e.total);
const secText = s => (s >= 3600 ? Math.floor(s / 3600) + ' 小时 ' : '') + (s >= 60 ? Math.floor(s % 3600 / 60) + ' 分 ' : '') + Math.round(s % 60) + ' 秒';
const dateText = ts => (ts ? new Date(ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, ...(new Date(ts).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : '时间未知');

/* ---------------- iPad 页面直接画布 + 白纸草稿 ---------------- */
const Scratchpad = {
  COLORS: [
    { key: 'black', hex: '#1c2333', label: '黑' },
    { key: 'red', hex: '#d93025', label: '红' },
    { key: 'blue', hex: '#2563eb', label: '蓝' },
  ],
  WIDTHS: { thin: 1.8, med: 3.4 },
  MAX_HISTORY: 40,

  // 会话内存存储：按 qid 独立保存笔迹，不写入 localStorage 或云同步 JSON
  store: new Map(), // qid -> { strokes: [], history: [] }

  // 工具状态（跨题保持）
  expanded: false,
  opened: false,
  penAt: 0,
  paperMode: 'transparent', // 'transparent' | 'translucent' | 'white'
  inputMode: 'pen',         // 'pen' (仅 Pencil 直写) | 'all' (手+笔/鼠标)
  drawActive: true,         // inputMode === 'all' 时生效：true=书写, false=点选
  tool: 'pen',              // 'pen' | 'eraser'
  color: '#1c2333',
  widthKey: 'thin',         // 'thin' | 'med'
  hidden: false,
  barPos: null,             // { left, top }

  // 当前挂载上下文
  // 一题最多两层：q = 题目区，mat = 材料区（同组题共用一份材料笔迹）
  layers: {},
  curLayer: null,
  seq: 0,
  host: null,               // 以下四项始终指向题目层
  bgEl: null,
  canvas: null,
  ctx: null,
  barEl: null,
  qid: null,
  activePointerId: null,
  drawingStroke: null,
  erasedInGesture: false,
  _bound: null,

  getRecord(qid) {
    const key = String(qid);
    let rec = this.store.get(key);
    if (!rec) {
      rec = { strokes: [], history: [] };
      this.store.set(key, rec);
    }
    return rec;
  },

  pushHistory(rec) {
    rec.history.push(rec.strokes.map(s => ({ ...s, points: s.points.map(p => ({ x: p.x, y: p.y, p: p.p })) })));
    (rec.at = rec.at || []).push(++this.seq);
    if (rec.history.length > this.MAX_HISTORY) { rec.history.shift(); rec.at.shift(); }
  },

  layerList() { return Object.values(this.layers); },

  // 正在写、刚写完，或处于手指书写状态：这时的横向滑动不能当成切题
  busyWriting() {
    return this.activePointerId != null || Date.now() - this.penAt < 800
      || (this.inputMode === 'all' && this.drawActive && !this.hidden);
  },

  // 底栏「草稿」按钮：展开/收起工具条。收起后手指恢复点选和滚动
  toggle(on = !this.expanded, opts = {}) {
    this.expanded = on;
    if (on && !this.opened) {
      this.opened = true;
      if (!opts.auto && window.innerWidth <= 600) this.inputMode = 'all';   // 手机手动开启时默认用手写
    }
    if (this.inputMode === 'all') this.drawActive = opts.auto ? false : on;
    this.applyLayerState();
    this.renderBar();
  },

  mount(host, qid) {
    if (!host || qid == null) return;
    this.dropLayer('q');
    this.addLayer('q', host, String(qid));
    this.ensureBar();
    this.applyLayerState();
    this.syncCanvasSize();
    this.renderBar();
  },

  // 材料层：换题但材料没换时原样保留
  mountMat(host, key) {
    const cur = this.layers.mat;
    if (cur && cur.host === host && cur.key === key) return;
    this.dropLayer('mat');
    if (!host) return;
    this.addLayer('mat', host, key);
    this.applyLayerState();
    this.syncCanvasSize();
    this.renderBar();
  },

  addLayer(name, host, key) {
    host.classList.add('sp-host');
    const bg = document.createElement('div');
    bg.className = 'sp-bg';
    const canvas = document.createElement('canvas');
    canvas.className = 'sp-canvas';
    host.appendChild(bg);
    host.appendChild(canvas);
    const L = { name, host, key, bg, canvas, ctx: canvas.getContext('2d'), dpr: 1, ro: null };
    L.down = e => { if (e.pointerType === 'pen') this.penAt = Date.now(); this.onPointerDown(e, L); };
    L.stylus = e => {
      if (this.hidden) return;
      const touches = e.touches || e.changedTouches;
      if (!touches) return;
      for (let i = 0; i < touches.length; i++) {
        if (touches[i] && touches[i].touchType === 'stylus') { e.preventDefault(); return; }
      }
    };
    L.click = e => {
      // 正在用笔书写时，手掌带出的点击一律不算
      if (this.activePointerId != null || (this._suppressClickUntil && Date.now() < this._suppressClickUntil)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    host.addEventListener('pointerdown', L.down, true);
    host.addEventListener('touchstart', L.stylus, { passive: false });
    host.addEventListener('touchmove', L.stylus, { passive: false });
    host.addEventListener('click', L.click, true);
    if (typeof ResizeObserver !== 'undefined') {
      L.ro = new ResizeObserver(() => this.syncCanvasSize());
      L.ro.observe(host);
    }
    this.layers[name] = L;
    if (name === 'q') { this.host = host; this.bgEl = bg; this.canvas = canvas; this.ctx = L.ctx; this.qid = key; }
    if (!this._bound) {
      this._bound = {
        winMove: e => this.onPointerMove(e),
        winUp: e => this.onPointerUp(e),
        winResize: () => { this.syncCanvasSize(); this.keepBarInView(); },
      };
      window.addEventListener('pointermove', this._bound.winMove, { passive: false });
      window.addEventListener('pointerup', this._bound.winUp);
      window.addEventListener('pointercancel', this._bound.winUp);
      window.addEventListener('resize', this._bound.winResize);
    }
  },

  dropLayer(name) {
    const L = this.layers[name];
    if (!L) return;
    if (this.curLayer === L) {
      this.activePointerId = null;
      this.drawingStroke = null;
      this.erasedInGesture = false;
      this.curLayer = null;
    }
    if (L.ro) { try { L.ro.disconnect(); } catch (e) {} }
    L.host.removeEventListener('pointerdown', L.down, true);
    L.host.removeEventListener('touchstart', L.stylus);
    L.host.removeEventListener('touchmove', L.stylus);
    L.host.removeEventListener('click', L.click, true);
    L.host.classList.remove('sp-host', 'sp-paper-translucent', 'sp-paper-white', 'sp-drawing');
    for (const el of [L.bg, L.canvas]) if (el.parentNode) el.parentNode.removeChild(el);
    delete this.layers[name];
    if (name === 'q') { this.host = this.bgEl = this.canvas = this.ctx = this.qid = null; }
  },

  unmountHost() {
    this.dropLayer('q');
    this.dropLayer('mat');
    this.activePointerId = null;
    if (this._bound) {
      window.removeEventListener('pointermove', this._bound.winMove);
      window.removeEventListener('pointerup', this._bound.winUp);
      window.removeEventListener('pointercancel', this._bound.winUp);
      window.removeEventListener('resize', this._bound.winResize);
      this._bound = null;
    }
  },

  unmount() {
    this.unmountHost();
    if (this.barEl && this.barEl.parentNode) this.barEl.parentNode.removeChild(this.barEl);
    this.barEl = null;
  },

  applyLayerState() {
    const allDrawing = !this.hidden && this.inputMode === 'all' && this.drawActive;
    for (const L of this.layerList()) {
      const paper = L.name === 'mat' ? 'transparent' : this.paperMode;   // 白纸只盖题目，材料始终看得见
      L.bg.dataset.paper = paper;
      L.bg.classList.toggle('sp-hidden', this.hidden);
      L.canvas.classList.toggle('sp-hidden', this.hidden);
      L.host.classList.toggle('sp-paper-translucent', !this.hidden && paper === 'translucent');
      L.host.classList.toggle('sp-paper-white', !this.hidden && paper === 'white');
      L.canvas.classList.toggle('sp-active', allDrawing);
      L.canvas.classList.toggle('sp-eraser', allDrawing && this.tool === 'eraser');
    }
  },

  /* 笔迹跟着文字走：落笔时记下离得最近的那个字，排版变化（转屏、拖分屏、出解析）后
     按这个字的新位置整体平移，而不是停在原来的像素上。 */
  charRect(node, off) {
    const len = (node.data || '').length;
    if (!len) return null;
    const g = document.createRange(), i = Math.min(off, len - 1);
    g.setStart(node, i); g.setEnd(node, i + 1);
    return g.getClientRects()[0] || null;
  },
  makeAnchor(L, pt) {
    if (!document.createRange || !L.host.querySelectorAll) return null;
    const hr = L.host.getBoundingClientRect();
    const cx = hr.left + pt.x, cy = hr.top + pt.y;
    let block = null, best = Infinity;
    for (const el of L.host.querySelectorAll('[data-sp]')) {
      const b = el.getBoundingClientRect();
      const d = Math.hypot(Math.max(b.left - cx, 0, cx - b.right), Math.max(b.top - cy, 0, cy - b.bottom));
      if (d < best) { best = d; block = el; }
    }
    if (!block) return null;
    const a = { b: block.dataset.sp, path: null, off: 0 };
    let near = null; best = Infinity;
    const walk = document.createTreeWalker(block, 4);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const len = n.data.length;
      if (!n.data.trim()) continue;
      const g = document.createRange(); g.selectNodeContents(n);
      const box = g.getBoundingClientRect();
      if (Math.max(box.top - cy, 0, cy - box.bottom) > best) continue;
      for (let i = 0; i < len; i++) {
        const c = this.charRect(n, i);
        if (!c) continue;
        const d = Math.hypot(Math.max(c.left - cx, 0, cx - c.right), 3 * Math.max(c.top - cy, 0, cy - c.bottom));
        if (d < best) { best = d; near = n; a.off = i; }
      }
    }
    if (near) {
      a.path = [];
      for (let n = near; n !== block; n = n.parentNode) a.path.unshift([...n.parentNode.childNodes].indexOf(n));
    }
    const pos = this.anchorPos(L, a);
    return pos ? { ...a, x: pos.x, y: pos.y } : null;
  },
  anchorPos(L, a) {
    const block = [...L.host.querySelectorAll('[data-sp]')].find(el => el.dataset.sp === a.b);
    if (!block) return null;
    const hr = L.host.getBoundingClientRect();
    let r = null;
    if (a.path) {
      let n = block;
      for (const i of a.path) n = n && n.childNodes[i];
      if (n && n.nodeType === 3) r = this.charRect(n, a.off);
    }
    r = r || block.getBoundingClientRect();
    return { x: r.left - hr.left, y: r.top - hr.top };
  },
  placeStrokes(L) {
    const w = L.host.getBoundingClientRect().width;
    for (const s of this.getRecord(L.key).strokes) {
      if (!s.a) continue;
      const pos = this.anchorPos(L, s.a);
      if (!pos) continue;
      let ox = pos.x - s.a.x;
      const oy = pos.y - s.a.y;
      if (ox || oy) {            // 平移后别跑出可见范围
        const xs = s.points.map(p => p.x), lo = Math.min(...xs), hi = Math.max(...xs);
        if (hi + ox > w) ox = w - hi;
        if (lo + ox < 0) ox = -lo;
      }
      s.o = { x: ox, y: oy };
    }
  },

  syncCanvasSize() {
    for (const L of this.layerList()) {
      const rect = L.host.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || L.host.clientWidth || 1));
      const h = Math.max(1, Math.round(rect.height || L.host.clientHeight || 1));
      // iOS 单张画布有像素上限，超长解析时降低清晰度，保证还能画
      const dpr = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(16000000 / (w * h)));
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (L.canvas.width !== pw || L.canvas.height !== ph || L.dpr !== dpr) {
        L.dpr = dpr;
        L.canvas.width = pw;
        L.canvas.height = ph;
      }
      this.placeStrokes(L);
      this.redraw(L);
    }
  },

  canDrawEvent(e) {
    if (this.hidden || !this.host) return false;
    if (e.button != null && e.button !== 0 && e.pointerType === 'mouse') return false;
    if (this.inputMode === 'pen') {
      return e.pointerType === 'pen';
    }
    return this.drawActive;
  },

  pointFromEvent(e, L) {
    const rect = L.host.getBoundingClientRect();
    const rawP = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      p: Math.max(0.1, Math.min(1, rawP)),
    };
  },

  onPointerDown(e, L = this.layers.q) {
    if (!L || !this.canDrawEvent(e)) return;
    if (this.activePointerId != null) return;
    e.preventDefault();
    e.stopPropagation();
    this.activePointerId = e.pointerId != null ? e.pointerId : 1;
    this.curLayer = L;
    L.host.classList.add('sp-drawing');
    if (e.pointerType === 'pen') this._suppressClickUntil = Date.now() + 400;
    try {
      if (L.canvas.setPointerCapture && e.pointerId != null) {
        L.canvas.setPointerCapture(e.pointerId);
      }
    } catch (err) {}

    const pt = this.pointFromEvent(e, this.curLayer);
    if (this.tool === 'eraser') {
      this.erasedInGesture = false;
      this.eraseAt(pt);
      return;
    }
    const baseW = this.WIDTHS[this.widthKey] || this.WIDTHS.thin;
    this.drawingStroke = {
      color: this.color,
      width: baseW,
      isPen: e.pointerType === 'pen',
      points: [pt],
    };
    this.redraw(L);
  },

  onPointerMove(e) {
    if (this.activePointerId == null) return;
    const pid = e.pointerId != null ? e.pointerId : 1;
    if (pid !== this.activePointerId) return;
    e.preventDefault();
    const pt = this.pointFromEvent(e, this.curLayer);
    if (this.tool === 'eraser') {
      this.eraseAt(pt);
      return;
    }
    if (!this.drawingStroke) return;
    const pts = this.drawingStroke.points;
    const last = pts[pts.length - 1];
    const dx = pt.x - last.x, dy = pt.y - last.y;
    if (dx * dx + dy * dy < 1.5) return;
    pts.push(pt);
    this.redraw(this.curLayer);
  },

  onPointerUp(e) {
    if (this.activePointerId == null) return;
    const pid = e.pointerId != null ? e.pointerId : 1;
    if (pid !== this.activePointerId) return;
    this.activePointerId = null;
    if (e.pointerType === 'pen') this.penAt = Date.now();
    const L = this.curLayer;
    this.curLayer = null;
    if (!L) return;
    L.host.classList.remove('sp-drawing');
    if (e.pointerType === 'pen') this._suppressClickUntil = Date.now() + 260;
    try {
      if (L.canvas.releasePointerCapture && e.pointerId != null) {
        L.canvas.releasePointerCapture(e.pointerId);
      }
    } catch (err) {}

    if (this.drawingStroke) {
      const rec = this.getRecord(L.key), stroke = this.drawingStroke;
      this.pushHistory(rec);
      try { stroke.a = this.makeAnchor(L, stroke.points[0]); } catch (err) {}
      rec.strokes.push(stroke);
      this.drawingStroke = null;
      this.redraw(L);
      this.renderBar();
    } else if (this.erasedInGesture) {
      this.erasedInGesture = false;
      this.renderBar();
    }
  },

  distToSegment(pt, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const wx = pt.x - a.x, wy = pt.y - a.y;
    const c1 = vx * wx + vy * wy;
    if (c1 <= 0) return Math.hypot(pt.x - a.x, pt.y - a.y);
    const c2 = vx * vx + vy * vy;
    if (c2 <= c1) return Math.hypot(pt.x - b.x, pt.y - b.y);
    const t = c1 / c2;
    return Math.hypot(pt.x - (a.x + t * vx), pt.y - (a.y + t * vy));
  },

  eraseAt(p0) {
    const L = this.curLayer;
    if (!L) return;
    const rec = this.getRecord(L.key);
    const radius = 16;
    const hitIdx = [];
    rec.strokes.forEach((s, idx) => {
      const pts = s.points || [];
      if (!pts.length) return;
      const pt = s.o ? { x: p0.x - s.o.x, y: p0.y - s.o.y } : p0;
      if (pts.length === 1) {
        if (Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y) <= radius + (s.width || 2)) hitIdx.push(idx);
        return;
      }
      for (let i = 1; i < pts.length; i++) {
        if (this.distToSegment(pt, pts[i - 1], pts[i]) <= radius + (s.width || 2) * 0.6) {
          hitIdx.push(idx);
          break;
        }
      }
    });
    if (!hitIdx.length) return;
    if (!this.erasedInGesture) {
      this.pushHistory(rec);
      this.erasedInGesture = true;
    }
    const hitSet = new Set(hitIdx);
    rec.strokes = rec.strokes.filter((_, idx) => !hitSet.has(idx));
    this.redraw(L);
  },

  strokeWidthAt(stroke, p) {
    const base = stroke.width || 2;
    if (!stroke.isPen) return base;
    const pr = typeof p === 'number' ? p : 0.5;
    return Math.max(0.8, base * (0.65 + 0.7 * pr));
  },

  drawStroke(ctx, stroke) {
    const pts = stroke.points;
    if (!pts || !pts.length) return;
    ctx.strokeStyle = stroke.color || '#1c2333';
    ctx.fillStyle = stroke.color || '#1c2333';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      const r = this.strokeWidthAt(stroke, pts[0].p) * 0.55;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (!stroke.isPen) {
      ctx.lineWidth = stroke.width || 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
      return;
    }
    // Apple Pencil 压感分段贝塞尔平滑插值
    let prevMidX = pts[0].x, prevMidY = pts[0].y;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      const midX = i === pts.length - 1 ? p1.x : (p0.x + p1.x) * 0.5;
      const midY = i === pts.length - 1 ? p1.y : (p0.y + p1.y) * 0.5;
      ctx.beginPath();
      ctx.lineWidth = this.strokeWidthAt(stroke, (p0.p + p1.p) * 0.5);
      ctx.moveTo(prevMidX, prevMidY);
      ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
      ctx.stroke();
      prevMidX = midX;
      prevMidY = midY;
    }
  },

  redraw(L) {
    const { ctx, canvas, dpr } = L;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of this.getRecord(L.key).strokes) {
      const o = s.o || { x: 0, y: 0 };
      ctx.setTransform(dpr, 0, 0, dpr, o.x * dpr, o.y * dpr);
      this.drawStroke(ctx, s);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.drawingStroke && this.curLayer === L) this.drawStroke(ctx, this.drawingStroke);
  },

  // 两层共用一个撤销键：撤掉最近的那一步
  undo() {
    const last = r => (r.at && r.at.length ? r.at[r.at.length - 1] : 0);
    const recs = this.layerList().map(L => this.getRecord(L.key)).filter(r => r.history.length);
    if (!recs.length) return;
    const rec = recs.reduce((a, b) => (last(b) > last(a) ? b : a));
    rec.strokes = rec.history.pop();
    rec.at.pop();
    this.syncCanvasSize();
    this.renderBar();
  },

  clearCurrent() {
    for (const L of this.layerList()) {
      const rec = this.getRecord(L.key);
      if (!rec.strokes.length) continue;
      this.pushHistory(rec);
      rec.strokes = [];
      this.redraw(L);
    }
    this.renderBar();
  },

  setPaperMode(mode) {
    if (!['transparent', 'translucent', 'white'].includes(mode)) return;
    this.paperMode = mode;
    if (this.hidden) this.hidden = false;
    this.applyLayerState();
    this.syncCanvasSize();
    this.renderBar();
  },

  setInputMode(mode) {
    if (mode !== 'pen' && mode !== 'all') return;
    this.inputMode = mode;
    if (mode === 'all') this.drawActive = true;
    this.applyLayerState();
    this.renderBar();
  },

  ensureBar() {
    if (this.barEl && document.body.contains(this.barEl)) return;
    const bar = document.createElement('div');
    bar.id = 'spBar';
    bar.className = 'sp-bar';
    document.body.appendChild(bar);
    this.barEl = bar;
    if (this.barPos) {
      bar.style.left = this.barPos.left + 'px';
      bar.style.top = this.barPos.top + 'px';
      bar.style.right = 'auto';
      bar.style.bottom = 'auto';
    }
  },

  bindDrag(handle) {
    if (!handle || !this.barEl) return;
    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      const bar = this.barEl;
      const rect = bar.getBoundingClientRect();
      const startX = e.clientX, startY = e.clientY;
      const origL = rect.left, origT = rect.top;
      bar.classList.add('sp-dragging');
      const onMove = mv => {
        mv.preventDefault();
        const maxL = Math.max(8, window.innerWidth - bar.offsetWidth - 8);
        const maxT = Math.max(8, window.innerHeight - bar.offsetHeight - 8);
        const left = Math.max(8, Math.min(maxL, origL + (mv.clientX - startX)));
        const top = Math.max(8, Math.min(maxT, origT + (mv.clientY - startY)));
        this.barPos = { left, top };
        bar.style.left = left + 'px';
        bar.style.top = top + 'px';
        bar.style.right = 'auto';
        bar.style.bottom = 'auto';
      };
      const onUp = () => {
        bar.classList.remove('sp-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  },

  keepBarInView() {
    if (!this.barEl || !this.barPos) return;
    const left = Math.max(8, Math.min(this.barPos.left, window.innerWidth - this.barEl.offsetWidth - 8));
    const top = Math.max(8, Math.min(this.barPos.top, window.innerHeight - this.barEl.offsetHeight - 8));
    this.barEl.style.left = left + 'px';
    this.barEl.style.top = top + 'px';
  },

  renderBar() {
    if (!this.barEl) return;
    const recs = this.layerList().map(L => this.getRecord(L.key));
    const hasStrokes = recs.some(x => x.strokes.length > 0);
    const canUndo = recs.some(x => x.history.length > 0);
    const hasActiveState = hasStrokes || this.paperMode !== 'transparent' || (this.inputMode === 'all' && this.drawActive);

    const pad = $('#pad');
    if (pad) {
      pad.classList.toggle('has-state', hasActiveState);
      pad.setAttribute('aria-pressed', this.expanded);
    }
    if (!this.expanded) { this.barEl.innerHTML = ''; return; }

    const autoOn = autoScratchPref();
    this.barEl.innerHTML = `<div class="sp-pill">
      <span class="sp-handle" id="spDrag" title="拖动位置">⋮⋮</span>
      <div class="sp-seg" role="group" aria-label="画布底色">
        <button type="button" class="sp-btn ${this.paperMode === 'transparent' ? 'on' : ''}" data-paper="transparent">原题</button>
        <button type="button" class="sp-btn ${this.paperMode === 'translucent' ? 'on' : ''}" data-paper="translucent">半透</button>
        <button type="button" class="sp-btn ${this.paperMode === 'white' ? 'on' : ''}" data-paper="white">白纸</button>
      </div>
      <span class="sp-sep"></span>
      <div class="sp-colors" role="group" aria-label="画笔颜色">
        ${this.COLORS.map(c => `<button type="button" class="sp-color ${this.tool === 'pen' && this.color === c.hex ? 'on' : ''}" data-color="${c.hex}" title="${c.label}色" style="background:${c.hex}"></button>`).join('')}
      </div>
      <div class="sp-seg" role="group" aria-label="笔迹粗细">
        <button type="button" class="sp-btn ${this.tool === 'pen' && this.widthKey === 'thin' ? 'on' : ''}" data-width="thin">细</button>
        <button type="button" class="sp-btn ${this.tool === 'pen' && this.widthKey === 'med' ? 'on' : ''}" data-width="med">中</button>
      </div>
      <button type="button" class="sp-btn ${this.tool === 'eraser' ? 'on' : ''}" id="spEraser">橡皮</button>
      <button type="button" class="sp-btn" id="spUndo" ${canUndo ? '' : 'disabled'}>撤销</button>
      <button type="button" class="sp-btn" id="spClear" ${hasStrokes ? '' : 'disabled'}>清空</button>
      <button type="button" class="sp-btn ${this.hidden ? 'warn-on' : ''}" id="spHide" title="${this.hidden ? '显示笔迹与草稿' : '临时隐藏笔迹看原题'}">${this.hidden ? '已隐' : '显/隐'}</button>
      <span class="sp-sep"></span>
      <div class="sp-seg" role="group" aria-label="书写方式">
        <button type="button" class="sp-btn ${this.inputMode === 'pen' ? 'on' : ''}" data-imode="pen" title="仅 Apple Pencil 落笔直写，手指照常滚动点选项">仅Pencil</button>
        <button type="button" class="sp-btn ${this.inputMode === 'all' ? 'on' : ''}" data-imode="all" title="手指、鼠标、触控笔均可画">手+笔</button>
      </div>
      ${this.inputMode === 'all' ? `<button type="button" class="sp-btn ${this.drawActive ? 'accent-on' : ''}" id="spToggleDraw">${this.drawActive ? '书写中' : '点选中'}</button>` : ''}
      <button type="button" class="sp-btn ${autoOn ? 'on' : ''}" id="spAuto" aria-pressed="${autoOn}" title="进入做题页及切题时默认开启草稿板">默认开</button>
      <button type="button" class="sp-btn sp-close" id="spClose" title="收起工具条">×</button>
    </div>`;

    this.bindDrag($('#spDrag', this.barEl));
    $$('[data-paper]', this.barEl).forEach(b => b.onclick = () => this.setPaperMode(b.dataset.paper));
    $$('[data-color]', this.barEl).forEach(b => b.onclick = () => {
      this.color = b.dataset.color;
      this.tool = 'pen';
      if (this.inputMode === 'all') this.drawActive = true;
      this.applyLayerState();
      this.renderBar();
    });
    $$('[data-width]', this.barEl).forEach(b => b.onclick = () => {
      this.widthKey = b.dataset.width;
      this.tool = 'pen';
      this.applyLayerState();
      this.renderBar();
    });
    $('#spEraser', this.barEl).onclick = () => {
      this.tool = this.tool === 'eraser' ? 'pen' : 'eraser';
      if (this.inputMode === 'all') this.drawActive = true;
      this.applyLayerState();
      this.renderBar();
    };
    $('#spUndo', this.barEl).onclick = () => this.undo();
    $('#spClear', this.barEl).onclick = () => this.clearCurrent();
    $('#spHide', this.barEl).onclick = () => {
      this.hidden = !this.hidden;
      this.applyLayerState();
      this.renderBar();
    };
    $$('[data-imode]', this.barEl).forEach(b => b.onclick = () => this.setInputMode(b.dataset.imode));
    const td = $('#spToggleDraw', this.barEl);
    if (td) td.onclick = () => {
      this.drawActive = !this.drawActive;
      this.applyLayerState();
      this.renderBar();
    };
    $('#spAuto', this.barEl).onclick = () => {
      const next = !autoScratchPref();
      Store.setPref('autoScratch', next);
      toast(next ? '已开启：进题默认打开草稿板' : '已关闭：不再默认打开草稿板');
      this.renderBar();
    };
    $('#spClose', this.barEl).onclick = () => this.toggle(false);
    this.keepBarInView();
  },
};

/* ---------------- 路由 ---------------- */
const routes = [];
const route = (re, fn) => routes.push({ re, fn });
function nav() {
  const h = location.hash.slice(1) || '/home';
  const [path, qs] = h.split('?');
  const query = new URLSearchParams(qs || '');
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) { render(r.fn, m, query); return; }
  }
  location.hash = '#/home';
}
async function render(fn, m, query) {
  if (TIMER) { clearInterval(TIMER); TIMER = null; }
  document.onkeydown = null;
  const path = (location.hash.slice(1) || '/home').split('?')[0];
  if (LEAVE) { const f = LEAVE; LEAVE = null; f(true); }   // 离开做题页前存好进度
  closeLayers();
  Scratchpad.unmount();
  document.body.classList.toggle('run-mode', path === '/run');
  // 登录门禁：线上版必须登录才能做题；本地离线版（无账号服务）不拦
  if (Auth.server === true && !Auth.user && path !== '/account') {
    Auth.redirect = location.hash;
    location.hash = '#/account';
    return;
  }
  const view = $('#view');
  syncNav();
  view.innerHTML = '<div class="empty"><p>加载中…</p></div>';
  try { await fn(view, m, query); }
  catch (e) {
    console.error(e);
    view.innerHTML = `<div class="empty"><div class="big">!</div><p>出错了：${esc(e.message)}</p><a class="btn" href="#/home">返回首页</a></div>`;
  }
  window.scrollTo(0, 0); syncNav();
}
function syncNav() {
  const p = (location.hash.slice(1) || '/home').split('?')[0];
  $$('#nav a').forEach(a => {
    const r = a.dataset.r;
    a.classList.toggle('on', p === '/' + r || (r === 'papers' && p.startsWith('/paper')) || (r === 'history' && p === '/report'));
  });
  const w = Object.keys(Store.wrong()).length, s = Object.keys(Store.star()).length;
  $('#nWrong').textContent = w || ''; $('#nStar').textContent = s || '';
  const lg = Store.log();
  if (lg.length) {
    const ok = lg.filter(x => x.ok).length;
    $('#sideProg').innerHTML = `<div class="mini-prog"><span>累计 ${fmt(lg.length)} 题</span><span>正确率 ${pct(ok, lg.length)}%</span></div>
      <div class="mini-bar"><i style="width:${pct(ok, lg.length)}%"></i></div>`;
  } else $('#sideProg').innerHTML = '';
  drawAcct();
}

function drawAcct() {
  const el = $('#acct');
  const full = $('#navAcctFull'), mini = $('#navAcctMini'), badge = $('#nSync');
  if (Auth.server === false) {
    if (full) full.textContent = '云同步';
    if (mini) mini.textContent = '同步';
    const cfg = GhSync.cfg();
    const hasTok = !!cfg.token.trim();
    const dirty = cfg.dirty || 0;
    if (badge) badge.textContent = hasTok && dirty ? dirty : '';
    if (el) {
      let sub = '未配置 Token';
      let dot = '';
      if (hasTok) {
        if (GhSync.autoState === 'syncing') {
          sub = '自动同步中…';
          dot = '<span class="dot-warn"></span>';
        } else if (dirty > 0) {
          sub = GhSync.autoState === 'err' ? `同步失败 · ${dirty} 项待同步` : `${dirty} 项待同步`;
          dot = '<span class="dot-warn"></span>';
        } else if (cfg.lastSyncAt) {
          sub = `已同步 ${fmtShortTime(cfg.lastSyncAt)}`;
          dot = '<span class="dot-on"></span>';
        } else {
          sub = cfg.verified ? '已连接' : '已配置 Token';
          dot = cfg.verified ? '<span class="dot-on"></span>' : '';
        }
      }
      el.innerHTML = `<div class="acct" id="acctBtn">
        <span class="av ${hasTok ? '' : 'guest'}">云</span>
        <span class="nm"><b>云同步</b><span>${esc(sub)}</span></span>
        ${dot}</div>`;
      const b = $('#acctBtn');
      if (b) b.onclick = () => location.hash = '#/account';
    }
    const h = $('#sideHint');
    if (h) h.textContent = hasTok ? '本地存储 · GitHub 私有库同步' : '数据全部本地，可配置云同步';
    return;
  }
  if (full) full.textContent = '我的';
  if (mini) mini.textContent = '我的';
  if (badge) badge.textContent = '';
  if (!el) return;
  if (Auth.user) {
    const st = Sync.state === 'saving' ? '同步中…' : (Sync.state === 'error' ? '同步失败' : '已同步');
    el.innerHTML = `<div class="acct" id="acctBtn">
      <span class="av">${esc(Auth.user.name.slice(0, 1).toUpperCase())}</span>
      <span class="nm"><b>${esc(Auth.user.name)}</b><span>${st}</span></span>
      <span class="dot-on"></span></div>`;
    const h = $('#sideHint'); if (h) h.textContent = '学习记录已按账号保存';
  } else {
    el.innerHTML = `<div class="acct" id="acctBtn">
      <span class="av guest">?</span>
      <span class="nm"><b>未登录</b><span>登录后跨设备同步</span></span></div>`;
    const h = $('#sideHint'); if (h) h.textContent = '数据全部本地，断网可用';
  }
  const b = $('#acctBtn');
  if (b) b.onclick = () => location.hash = '#/account';
}
function streakDays() {
  const days = new Set(Store.log().map(x => x.d));
  let s = 0;
  for (let i = 0; i < 400; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    if (days.has(dayKey(d))) s++;
    else if (i > 0) break;
  }
  return s;
}

/* ---------------- 首页 ---------------- */
route(/^\/home$/, async v => {
  const [meta, papers, lg] = await Promise.all([D.meta(), D.papers(), Store.log()]);
  const ok = lg.filter(x => x.ok).length;
  const w = Object.keys(Store.wrong()).length;
  const maxQ = Math.max(...meta.mods.map(x => x.q));
  const last = (await unfinished())[0];

  v.innerHTML = `
  <div class="hero">
    <h2>行测真题库 · 2016–2026</h2>
    <p>${fmt(meta.papers)} 套卷 · ${fmt(meta.total)} 题 · ${fmt(meta.kps.length)} 个考点 · 全离线可用</p>
    <div class="stats">
      <div><b>${fmt(meta.total)}</b><span>题库总量</span></div>
      <div><b>${fmt(lg.length)}</b><span>累计作答</span></div>
      <div><b>${lg.length ? pct(ok, lg.length) + '%' : '—'}</b><span>总正确率</span></div>
      <div><b>${streakDays()}</b><span>连续打卡（天）</span></div>
    </div>
    <div class="cta">
      <a class="btn" href="#/random?n=10">随机 10 题</a>
      <a class="btn solid" href="#/drill">开始专项练习</a>
    </div>
  </div>

  <div class="card last-card">
    ${last ? `<div class="lc-t"><span>继续上次 · ${dateText(last.ts)}</span><b>${esc(last.title)}</b>
      <em>做到第 ${last.idx + 1} 题，已答 ${last.answered}/${last.total}</em></div>
      <button class="btn primary" id="resumeLast">继续做题</button>` : '<div class="lc-t"><span>没有未完成的练习</span></div>'}
    <a class="btn" href="#/history">练习历史</a>
  </div>

  <div class="sec-title"><h3>六大模块</h3><span>点开按模块抽题</span></div>
  <div class="grid g3">
    ${meta.mods.map(m => {
      const sub = meta.subs.filter(s => s.m === m.c);
      const ml = lg.filter(x => x.m === m.c);
      return `<div class="card mod-card" data-mod="${m.c}">
        <div class="top"><span class="dot" style="background:${MCOLOR[m.c]}"></span><h4>${m.n}</h4><span class="n">${fmt(m.q)} 题</span></div>
        <div class="bar"><i style="width:${(m.q / maxQ * 100).toFixed(1)}%;background:${MCOLOR[m.c]}"></i></div>
        <div class="foot"><span>${sub.length} 个题型</span><span>${ml.length ? '正确率 ' + pct(ml.filter(x => x.ok).length, ml.length) + '%' : '未练习'}</span></div>
      </div>`;
    }).join('')}
  </div>

  <div class="sec-title"><h3>三种刷题方式</h3><span>对应三种复习目标</span></div>
  <div class="grid g3">
    ${wayCard('套卷模考', '按真实试卷顺序做，交卷后统一判分并给出分模块成绩，最接近考场状态。', '#/papers', '选择试卷')}
    ${wayCard('专项突破', '锁定模块 / 题型 / 考点，可以每题看答案，也可以做完统一对。', '#/drill', '配置练习')}
    ${wayCard('错题复盘', w ? `当前有 ${w} 道错题待消灭，连续做对 ${WRONG_CLEAR} 次才移出。` : `做错的题自动进错题本，连续做对 ${WRONG_CLEAR} 次才移出。`, '#/wrong', '打开错题本')}
  </div>

  <div class="sec-title"><h3>高频考点 TOP 12</h3><span>按题量排序 · 复习性价比最高的部分</span></div>
  <div class="kplist">
    ${meta.kps.slice(0, 12).map(k => `<div class="kpitem" data-kp="${k.m}|${esc(k.k)}">
      <div class="r1"><b>${esc(k.k)}</b><em>${fmt(k.n)}</em></div>
      <div class="bar"><i style="width:${(k.n / meta.kps[0].n * 100).toFixed(0)}%;background:${MCOLOR[k.m]}"></i></div>
    </div>`).join('')}
  </div>`;

  if (last) $('#resumeLast').onclick = () => resumeAny(last.type, last.id);
  $$('.mod-card', v).forEach(el => el.onclick = () => location.hash = '#/drill?m=' + el.dataset.mod);
  $$('.kpitem', v).forEach(el => el.onclick = () => {
    const [m, k] = el.dataset.kp.split('|');
    location.hash = '#/drill?m=' + m + '&k=' + encodeURIComponent(k);
  });
});
const wayCard = (t, d, href, btn) => `<div class="card" style="padding:18px">
  <h4 style="margin:0 0 6px;font-size:15px">${t}</h4>
  <p style="margin:0 0 14px;font-size:12.5px;color:var(--ink2);line-height:1.7;min-height:42px">${d}</p>
  <a class="btn sm" href="${href}">${btn} →</a></div>`;

/* ---------------- 多选筛选工具 ---------------- */
function toFilterArr(val, { numeric = false } = {}) {
  if (val == null || val === '' || val === 'all') return [];
  const raw = Array.isArray(val) ? val : String(val).split(',');
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (item == null) continue;
    const s = String(item).trim();
    if (!s || s === 'all') continue;
    const v = numeric ? Number(s) : s;
    if (numeric && !Number.isFinite(v)) continue;
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}
function toggleFilterArr(arr, val, { numeric = false } = {}) {
  if (val === 'all' || val == null || val === '') return [];
  const v = numeric ? Number(val) : String(val);
  if (numeric && !Number.isFinite(v)) return arr.slice();
  return arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
}
function fmtMultiLabel(vals, unit, mapFn) {
  if (!vals || !vals.length) return '';
  const labels = vals.map(v => (mapFn ? mapFn(v) : String(v))).filter(Boolean);
  if (!labels.length) return '';
  if (labels.length <= 2) return labels.join('、');
  return `${labels.slice(0, 2).join('、')}等${labels.length}${unit}`;
}
function renderFilterBar(parts, clearId = 'fclear') {
  const active = parts.filter(x => x && x.text);
  if (!active.length) return '';
  return `<div class="fbar">
    <div class="fsum">${active.map(x => `<span class="ftag"><b>${esc(x.label)}</b><span>${esc(x.text)}</span></span>`).join('')}</div>
    <button type="button" class="btn ghost sm fclear" id="${clearId}">清空筛选</button>
  </div>`;
}
function renderMultiChips(group, items, selected, { allLabel = '全部', limit = 0, expanded = false, id = '' } = {}) {
  const selSet = new Set(selected);
  const canFold = limit > 0 && items.length > limit;
  const hiddenCount = canFold && !expanded
    ? items.reduce((acc, it, idx) => acc + (idx >= limit && !selSet.has(it.v) ? 1 : 0), 0)
    : 0;
  const chipsHtml = [
    `<button type="button" class="chip ${selSet.size === 0 ? 'on' : ''}" data-g="${group}" data-v="all">${esc(allLabel)}</button>`,
    ...items.map((it, idx) => {
      const on = selSet.has(it.v);
      const extra = canFold && idx >= limit ? ' extra' : '';
      return `<button type="button" class="chip${on ? ' on' : ''}${extra}" data-g="${group}" data-v="${esc(it.v)}">${esc(it.label)}${it.cnt != null ? `<span class="c">${fmt(it.cnt)}</span>` : ''}</button>`;
    }),
  ];
  if (canFold && (expanded || hiddenCount > 0)) {
    chipsHtml.push(`<button type="button" class="chip-more" data-expand="${group}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? '收起' : `展开全部（+${hiddenCount}）`}</button>`);
  }
  return `<div class="chips${canFold && !expanded ? ' collapsed' : ''}"${id ? ` id="${id}"` : ''}>${chipsHtml.join('')}</div>`;
}
const filterLabel = (text, count) => `<label>${esc(text)}${count ? `<i class="fcnt">${count}</i>` : ''}</label>`;

/* ---------------- 套卷列表 ---------------- */
route(/^\/papers$/, async (v, m, q) => {
  const [data, meta] = await Promise.all([D.papers(), D.meta()]);
  const P = data.papers, prog = Store.paperP();
  let fy = toFilterArr(q.get('y'), { numeric: true });
  let fr = toFilterArr(q.get('r'));
  const expanded = { r: false };
  const years = [...new Set(P.map(p => p.y))].sort((a, b) => b - a);
  const yearItems = years.map(y => ({ v: y, label: String(y) }));
  const regionItems = meta.regions.map(r => ({ v: r.r, label: r.r, cnt: r.n }));

  function syncUrl() {
    const next = (fy.length || fr.length)
      ? `#/papers?y=${encodeURIComponent(fy.length ? fy.join(',') : 'all')}&r=${encodeURIComponent(fr.length ? fr.join(',') : 'all')}`
      : '#/papers';
    if (location.hash !== next) history.replaceState(null, '', next);
  }

  function drawFilters() {
    const bar = renderFilterBar([
      { label: '年份', text: fmtMultiLabel(fy, '年') },
      { label: '地区', text: fmtMultiLabel(fr, '地') },
    ]);
    $('#pfilters').innerHTML = `
      ${bar}
      <div class="frow">${filterLabel('年份', fy.length)}${renderMultiChips('y', yearItems, fy, { id: 'fy' })}</div>
      <div class="frow">${filterLabel('地区', fr.length)}${renderMultiChips('r', regionItems, fr, { id: 'fr', limit: 10, expanded: expanded.r })}</div>`;
  }

  function draw() {
    const ySet = new Set(fy), rSet = new Set(fr);
    const arr = P.filter(p => (!ySet.size || ySet.has(p.y)) && (!rSet.size || rSet.has(p.r)));
    $('#plist').innerHTML = arr.length ? arr.map(p => {
      const pr = prog[p.i], done = pr && pr.done;
      const dn = pr ? countAns(pr.ans) : 0;
      const right = pr ? Object.values(pr.res || {}).filter(x => x === 1).length : 0;
      return `<div class="pitem ${done ? 'done' : ''}" data-i="${p.i}">
        <div class="yr">${p.y}</div>
        <div class="tt"><b>${esc(p.t)}</b><span>${esc(p.r)} · ${p.n} 题 · ${Object.keys(p.m).length} 个模块</span></div>
        <div class="mods">${Object.keys(p.m).map(c => `<i>${MNAME[c].slice(0, 2)}</i>`).join('')}</div>
        <div class="go">${done ? `已交卷 · 答对 ${right}/${p.n}` : dn ? `进度 ${dn}/${p.n}` : '开始 →'}</div>
      </div>`;
    }).join('') : '<div class="empty"><p>这个筛选下没有试卷</p></div>';
    $('#cnt').textContent = `共 ${arr.length} 套`;
    $$('.pitem', v).forEach(el => el.onclick = () => location.hash = '#/paper/' + el.dataset.i);
  }

  v.innerHTML = `
    <h1 class="pg">套卷练习</h1>
    <p class="sub">按真实试卷做题：可选整卷模考（交卷后统一判分），也可只做某一模块。年份和地区支持多选。</p>
    <div class="card filters" id="pfilters"></div>
    <div class="sec-title" style="margin:0 0 10px"><h3 style="font-size:14px" id="cnt"></h3></div>
    <div class="plist" id="plist"></div>`;

  $('#pfilters').onclick = e => {
    const clearBtn = e.target.closest('#fclear');
    if (clearBtn) {
      fy = []; fr = [];
      syncUrl(); drawFilters(); draw();
      return;
    }
    const more = e.target.closest('.chip-more');
    if (more) {
      const g = more.dataset.expand;
      expanded[g] = !expanded[g];
      drawFilters();
      return;
    }
    const b = e.target.closest('.chip');
    if (!b) return;
    if (b.dataset.g === 'y') fy = toggleFilterArr(fy, b.dataset.v, { numeric: true });
    else if (b.dataset.g === 'r') fr = toggleFilterArr(fr, b.dataset.v);
    syncUrl(); drawFilters(); draw();
  };
  drawFilters();
  draw();
});

/* ---------------- 单卷 ---------------- */
route(/^\/paper\/(\d+)$/, async (v, m) => {
  const idx = +m[1];
  const data = await D.papers();
  const p = data.papers[idx];
  if (!p) { location.hash = '#/papers'; return; }
  Store.setPref('lastPaper', idx);
  const prog = Store.paperP()[idx];
  const answered = prog ? countAns(prog.ans) : 0;
  const right = prog ? Object.values(prog.res || {}).filter(x => x === 1).length : 0;
  const past = Store.paperHistory().filter(x => String(x.pid) === String(idx)).sort((a, b) => b.ts - a.ts);

  v.innerHTML = `
  <div class="pbar"><a class="btn ghost sm" href="#/papers">← 返回</a>
    <div class="ttl">${esc(p.t)}</div><div class="spacer"></div>
    <div class="meta p-meta">${p.y} · ${esc(p.r)} · ${p.n} 题</div></div>

  ${prog && (answered || prog.done) ? `<div class="card result">
    ${prog.done ? `<div class="big-res"><b>${right}</b><span>/ ${p.n} 题答对</span></div>
    <div class="cells">
      <div><b>${answered ? pct(right, answered) + '%' : '—'}</b><span>已答题正确率</span></div>
      <div><b>${answered}/${p.n}</b><span>已作答</span></div>
      <div><b>${dateText(prog.ts)}</b><span>交卷时间</span></div>
    </div>` : `<div class="big-res"><b>${answered}</b><span>/ ${p.n} 题已作答，还没交卷</span></div>
    <div class="cells"><div><b>${dateText(prog.ts)}</b><span>最近作答</span></div></div>`}
    <div class="spacer"></div>
    <div class="row">
      ${prog.done ? '<button class="btn primary" id="report">查看报告</button>' : '<button class="btn primary" id="resume">继续做题</button>'}
      <button class="btn" id="restart">重新开始</button>
    </div>
  </div>` : ''}

  <div class="sec-title"><h3>选择范围</h3><span>整卷按真实顺序：政治理论 → 常识 → 言语 → 数量 → 判断 → 资料</span></div>
  <div class="rows">
    <div class="card" style="padding:16px 18px;display:flex;align-items:center;gap:14px;cursor:pointer" id="all">
      <div style="flex:0 0 30px;height:30px;border-radius:9px;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-weight:700">整</div>
      <div style="flex:1"><b style="font-size:14.5px">整卷练习</b><div class="muted" style="font-size:12px">全部 ${p.n} 题，交卷后统一判分，可选 ${PAPER_LIMIT / 60} 分钟倒计时</div></div>
      <span class="btn sm primary">${prog && prog.done ? '再做一次' : answered ? '继续' : '开始'}</span>
    </div>
    <div class="part-h"><b>只练一个模块</b>${judgeSeg()}</div>
    ${Object.entries(p.m).map(([c, [st, n]]) => `<div class="card" style="padding:14px 18px;display:flex;align-items:center;gap:14px;cursor:pointer" data-c="${c}">
      <div style="flex:0 0 30px;height:30px;border-radius:9px;background:${MCOLOR[c]}1a;color:${MCOLOR[c]};display:grid;place-items:center;font-weight:700">${MNAME[c].slice(0, 1)}</div>
      <div style="flex:1"><b style="font-size:14px">${MNAME[c]}</b><div class="muted" style="font-size:12px">${n} 题</div></div>
      <span class="btn sm">练习</span>
    </div>`).join('')}
  </div>
  ${past.length ? `<div class="sec-title"><h3>历次成绩</h3><span>共 ${past.length} 次</span></div><div class="hlist">${past.map(histRow).join('')}</div>` : ''}`;

  const restart = async () => {
    const r = await ask('重新做这套卷？', prog.done ? '之前的成绩会保留在练习历史里。' : `已答的 ${answered} 题会清空，错题本和作答记录不受影响。`,
      [['', '取消'], ['ok', '重新开始', 'primary']]);
    if (r !== 'ok') return;
    begin(true);
  };
  // 选好计时方式才真正重新开始；这时写下带重新开始时间的新进度，其他设备的旧答案不会再并进来
  const begin = async again => {
    const r = await ask('这次怎么计时？', '只计算你停在题目上的时间，切到后台或暂停时不走。', [['free', '不限时'], ['limit', `${PAPER_LIMIT / 60} 分钟倒计时`, 'primary']]);
    if (r) openPaper(idx, true, r === 'limit' ? PAPER_LIMIT : 0, again ? nextRestartTs(Store.paperP()[idx]) : 0);
  };
  $('#all').onclick = () => (prog && prog.done ? restart() : answered ? openPaper(idx) : begin());
  $$('[data-c]', v).forEach(el => el.onclick = () => {
    const c = el.dataset.c, [st, n] = p.m[c];
    const locs = []; for (let i = 0; i < n; i++) locs.push(st + i);
    startRun('part', p.t + ' · ' + MNAME[c], locs, { paper: idx, mode: 'drill', judge: judgePref() });
  });
  bindJudgeSeg(v);
  if ($('#resume')) $('#resume').onclick = () => openPaper(idx);
  if ($('#report')) $('#report').onclick = () => { location.hash = past[0] && Math.abs(past[0].ts - prog.ts) < 300000 ? reportHash(past[0]) : `#/report?h=prog&pid=${idx}`; };
  if ($('#restart')) $('#restart').onclick = restart;
});

/* ---------------- 专项练习 ---------------- */
route(/^\/drill$/, async (v, m, q) => {
  const [meta, bk] = await Promise.all([D.meta(), D.buckets()]);
  const N = meta.total;
  const savedDrill = Store.prefs().drill || {};
  const st = {
    m: toFilterArr(q.get('m')),
    t: toFilterArr(q.get('t')),
    k: toFilterArr(q.get('k')),
    y: q.has('y') ? toFilterArr(q.get('y'), { numeric: true }) : toFilterArr(savedDrill.y, { numeric: true }),
    r: q.has('r') ? toFilterArr(q.get('r')) : toFilterArr(savedDrill.r),
    n: ([10, 20, 30, 50, 100].includes(Number(q.get('n'))) ? Number(q.get('n')) : (Number(savedDrill.n) || 20)),
    dedupe: savedDrill.dedupe !== undefined ? !!savedDrill.dedupe : true,
    order: savedDrill.order === 'seq' ? 'seq' : 'rand',
  };
  const expanded = { t: false, k: false, r: false };
  const uniqSet = new Set(bk.uniq);

  const qm = new Array(N), qt = new Array(N), qk = new Array(N), qy = new Array(N), qr = new Array(N);
  for (const [c, arr] of Object.entries(bk.mod)) for (const l of arr) qm[l] = c;
  for (const [key, arr] of Object.entries(bk.sub)) { const t = key.split('|')[1]; for (const l of arr) qt[l] = t; }
  for (const [key, arr] of Object.entries(bk.kp)) { const k = key.split('|')[1]; for (const l of arr) qk[l] = k; }
  for (const [y, arr] of Object.entries(bk.year)) for (const l of arr) qy[l] = +y;
  for (const [r, arr] of Object.entries(bk.region)) for (const l of arr) qr[l] = r;

  const years = meta.years.map(x => x.y).sort((a, b) => b - a);
  const modItems = MODS.map(([c, n]) => ({ v: c, label: n, cnt: (meta.mods.find(x => x.c === c) || {}).q }));
  const yearItems = years.map(y => ({ v: y, label: String(y) }));
  const regionItems = meta.regions.map(r => ({ v: r.r, label: r.r }));

  function visibleSubs() {
    const mSet = new Set(st.m);
    const list = meta.subs.filter(s => !mSet.size || mSet.has(s.m));
    const map = new Map();
    for (const s of list) map.set(s.t, (map.get(s.t) || 0) + s.n);
    return [...map.entries()].map(([t, n]) => ({ v: t, label: t, cnt: n }));
  }

  function eligibleKpMap() {
    const mSet = new Set(st.m), tSet = new Set(st.t);
    const map = new Map();
    for (const k of meta.kps) {
      if (mSet.size && !mSet.has(k.m)) continue;
      if (tSet.size && !tSet.has(k.t)) continue;
      map.set(k.k, (map.get(k.k) || 0) + k.n);
    }
    return map;
  }

  function visibleKps() {
    const mSet = new Set(st.m), tSet = new Set(st.t);
    const map = new Map();
    for (const k of meta.kps) {
      if (mSet.size && !mSet.has(k.m)) continue;
      if (tSet.size && !tSet.has(k.t)) continue;
      if (k.k === k.t) continue;
      map.set(k.k, (map.get(k.k) || 0) + k.n);
    }
    let items = [...map.entries()].map(([k, n]) => ({ v: k, label: k, cnt: n }));
    if (!mSet.size) items = items.slice(0, 30);
    // 仅补充归属合法但排在 Top 30 之外或同名（k === t）的已选考点
    const eligible = eligibleKpMap();
    for (const selK of st.k) {
      if (eligible.has(selK) && !items.some(x => x.v === selK)) {
        items.unshift({ v: selK, label: selK, cnt: eligible.get(selK) });
      }
    }
    return items;
  }

  function match() {
    const tSet = new Set(st.t), kSet = new Set(st.k), ySet = new Set(st.y), rSet = new Set(st.r);
    const out = [];
    const check = l => {
      if (tSet.size && !tSet.has(qt[l])) return;
      if (kSet.size && !kSet.has(qk[l])) return;
      if (ySet.size && !ySet.has(qy[l])) return;
      if (rSet.size && !rSet.has(qr[l])) return;
      if (st.dedupe && !uniqSet.has(l)) return;
      out.push(l);
    };
    if (st.m.length) {
      for (const c of st.m) {
        const pool = bk.mod[c];
        if (!pool) continue;
        for (const l of pool) check(l);
      }
    } else {
      for (let l = 0; l < N; l++) check(l);
    }
    return out;
  }

  const chip = (g, val, label, on, cnt) =>
    `<button type="button" class="chip ${on ? 'on' : ''}" data-g="${g}" data-v="${esc(val)}">${label}${cnt != null ? `<span class="c">${fmt(cnt)}</span>` : ''}</button>`;

  function drawFilters() {
    const subItems = visibleSubs();
    const kpItems = visibleKps();
    const bar = renderFilterBar([
      { label: '模块', text: fmtMultiLabel(st.m, '模块', c => MNAME[c] || c) },
      { label: '题型', text: fmtMultiLabel(st.t, '题型') },
      { label: '考点', text: fmtMultiLabel(st.k, '考点') },
      { label: '年份', text: fmtMultiLabel(st.y, '年') },
      { label: '地区', text: fmtMultiLabel(st.r, '地') },
    ]);

    $('#filters').innerHTML = `
      ${bar}
      <div class="frow">${filterLabel('模块', st.m.length)}${renderMultiChips('m', modItems, st.m)}</div>
      <div class="frow">${filterLabel('题型', st.t.length)}${renderMultiChips('t', subItems, st.t, { limit: 12, expanded: expanded.t })}</div>
      <div class="frow">${filterLabel('考点', st.k.length)}${renderMultiChips('k', kpItems, st.k, { limit: 12, expanded: expanded.k })}</div>
      <div class="frow">${filterLabel('年份', st.y.length)}${renderMultiChips('y', yearItems, st.y, { allLabel: '全部' })}</div>
      <div class="frow">${filterLabel('地区', st.r.length)}${renderMultiChips('r', regionItems, st.r, { allLabel: '全部', limit: 10, expanded: expanded.r })}</div>
      <div class="frow"><label>题量</label><div class="chips">
        ${[10, 20, 30, 50, 100].map(n => chip('n', n, n + ' 题', st.n === n)).join('')}
      </div></div>
      <div class="frow"><label>其他</label><div class="chips">
        ${chip('dedupe', 1, '去掉跨省重复题', st.dedupe)}
        ${chip('order', 1, st.order === 'rand' ? '随机顺序' : '按年份顺序', true)}
      </div></div>`;
  }

  function drawCount() {
    const n = match().length;
    $('#cnt').textContent = fmt(n);
    $('#start').disabled = n === 0;
    $('#start').textContent = n ? `开始练习（${Math.min(n, st.n)} 题）` : '没有符合条件的题';
  }

  v.innerHTML = `
  <h1 class="pg">专项练习</h1>
  <p class="sub">按「模块 → 题型 → 考点」叠加年份与地区自由组合，所有筛选维度均支持多选（同维并集、跨维交集）。</p>
  <div class="card filters" id="filters"></div>
  ${judgeSeg()}
  <div class="card" style="padding:16px 20px;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
    <div><b style="font-size:26px;font-variant-numeric:tabular-nums" id="cnt">0</b><span class="muted" style="font-size:12px;margin-left:6px">题符合条件</span></div>
    <div class="spacer"></div>
    <a class="btn ghost sm" href="#/kp">看考点地图</a>
    <button class="btn primary" id="start">开始练习</button>
  </div>`;

  $('#filters').onclick = e => {
    const clearBtn = e.target.closest('#fclear');
    if (clearBtn) {
      st.m = []; st.t = []; st.k = []; st.y = []; st.r = [];
      drawFilters(); drawCount();
      return;
    }
    const more = e.target.closest('.chip-more');
    if (more) {
      const g = more.dataset.expand;
      expanded[g] = !expanded[g];
      drawFilters();
      return;
    }
    const b = e.target.closest('.chip'); if (!b) return;
    const g = b.dataset.g, val = b.dataset.v;
    if (g === 'm') {
      st.m = toggleFilterArr(st.m, val);
      if (!st.m.length) { st.t = []; st.k = []; }
      else {
        const validT = new Set(visibleSubs().map(x => x.v));
        st.t = st.t.filter(x => validT.has(x));
        const validK = eligibleKpMap();
        st.k = st.k.filter(x => validK.has(x));
      }
    } else if (g === 't') {
      st.t = toggleFilterArr(st.t, val);
      if (!st.t.length) st.k = [];
      else {
        const validK = eligibleKpMap();
        st.k = st.k.filter(x => validK.has(x));
      }
    } else if (g === 'k') st.k = toggleFilterArr(st.k, val);
    else if (g === 'y') st.y = toggleFilterArr(st.y, val, { numeric: true });
    else if (g === 'r') st.r = toggleFilterArr(st.r, val);
    else if (g === 'n') st.n = +val;
    else if (g === 'dedupe') st.dedupe = !st.dedupe;
    else if (g === 'order') st.order = st.order === 'rand' ? 'seq' : 'rand';
    drawFilters(); drawCount();
  };

  drawFilters(); drawCount();
  bindJudgeSeg(v);

  $('#start').onclick = () => {
    const filterSnap = { m: st.m.slice(), t: st.t.slice(), k: st.k.slice(), y: st.y.slice(), r: st.r.slice(), n: st.n, dedupe: st.dedupe, order: st.order };
    Store.setPref('drill', { ...filterSnap, judge: judgePref() });
    let locs = match();
    if (st.order === 'rand') for (let i = locs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [locs[i], locs[j]] = [locs[j], locs[i]]; }
    locs = locs.slice(0, st.n);
    const name = [
      st.m.length ? fmtMultiLabel(st.m, '模块', c => MNAME[c] || c) : '全模块',
      fmtMultiLabel(st.t, '题型'),
      fmtMultiLabel(st.k, '考点'),
      fmtMultiLabel(st.y, '年'),
      fmtMultiLabel(st.r, '地'),
    ].filter(Boolean).join(' · ');
    startRun('drill', '专项：' + name, locs, { mode: 'drill', filter: filterSnap, judge: judgePref() });
  };
});

/* ---------------- 考点地图 ---------------- */
route(/^\/kp$/, async v => {
  const meta = await D.meta();
  const max = meta.kps[0].n;
  v.innerHTML = `<h1 class="pg">考点地图</h1>
  <p class="sub">${meta.kps.length} 个考点按模块聚合。题量越大，说明该考点在真题中出现越多，复习性价比越高。点任意考点直接开练。</p>
  ${MODS.map(([c, n]) => {
    const ks = meta.kps.filter(k => k.m === c);
    if (!ks.length) return '';
    return `<div class="kpgroup">
      <h4><i style="background:${MCOLOR[c]}"></i>${n}<span class="muted" style="font-weight:400">· ${ks.length} 个考点 · ${fmt(ks.reduce((a, b) => a + b.n, 0))} 题</span></h4>
      <div class="kplist">
        ${ks.map(k => `<div class="kpitem" data-m="${c}" data-k="${esc(k.k)}">
          <div class="r1"><b>${esc(k.k)}</b><em>${fmt(k.n)}</em></div>
          <div class="bar"><i style="width:${(k.n / max * 100).toFixed(1)}%;background:${MCOLOR[c]}"></i></div>
        </div>`).join('')}
      </div></div>`;
  }).join('')}`;
  $$('.kpitem', v).forEach(el => el.onclick = () => location.hash = `#/drill?m=${el.dataset.m}&k=${encodeURIComponent(el.dataset.k)}`);
});

/* ---------------- 错题本 / 收藏 ---------------- */
route(/^\/wrong$/, async (v, m, q) => {
  const [items, pData] = await Promise.all([getSavedQs('wrong'), D.papers()]);
  const P = pData.papers;
  const enriched = items.map(x => {
    const paper = P[x.q.p];
    return {
      ...x,
      m: x.q.m,
      y: paper ? paper.y : null,
      r: paper ? paper.r : '',
    };
  });
  const st = {
    m: toFilterArr(q && q.get('m')),
    reason: toFilterArr(q && q.get('reason')),
    y: toFilterArr(q && q.get('y'), { numeric: true }),
    r: toFilterArr(q && q.get('r')),
  };
  const expanded = { r: false };
  const reasonOf = rec => (rec && rec.reason ? rec.reason : '未标记');

  v.innerHTML = `<h1 class="pg">错题本</h1>
  <p class="sub">做错的题自动进来，连续做对 ${WRONG_CLEAR} 次才移出，中间做错就重新计。可按模块、错因、年份、地区多选筛选。当前 ${enriched.length} 题。</p>
  ${enriched.length ? '<div class="card filters" id="wfilters"></div>' : ''}
  ${enriched.length > 1 ? judgeSeg() : ''}
  <div class="row" style="margin-bottom:16px">
    <button class="btn primary" id="redo" ${enriched.length ? '' : 'disabled'}>重做全部错题</button>
    <button class="btn" id="clear" ${enriched.length ? '' : 'disabled'}>清空</button>
  </div>
  <div id="list"></div>`;

  bindJudgeSeg(v);
  $('#clear').onclick = () => {
    if (!confirm('确定清空错题本？')) return;
    const now = Date.now();
    Object.keys(Store.wrong()).forEach(id => Store.markDeleted('wrong', id, now));
    LS.set('wrong', {});
    Sync.touch();
    nav();
  };
  if (!enriched.length) { $('#list').innerHTML = '<div class="empty"><div class="big">○</div><p>还没有错题，去做几道题吧</p><a class="btn primary" href="#/drill">开始练习</a></div>'; return; }

  const hasActiveFilter = () => !!(st.m.length || st.reason.length || st.y.length || st.r.length);

  function filtered() {
    const w = Store.wrong();
    const mSet = new Set(st.m), rsSet = new Set(st.reason), ySet = new Set(st.y), rSet = new Set(st.r);
    return enriched.filter(x => {
      const rec = w[x.id] || x.rec || {};
      if (mSet.size && !mSet.has(x.m)) return false;
      if (rsSet.size && !rsSet.has(reasonOf(rec))) return false;
      if (ySet.size && !ySet.has(x.y)) return false;
      if (rSet.size && !rSet.has(x.r)) return false;
      return true;
    });
  }

  function drawFilters() {
    const w = Store.wrong();
    const mCnt = new Map(), rsCnt = new Map(), yCnt = new Map(), rCnt = new Map();
    for (const x of enriched) {
      const rec = w[x.id] || x.rec || {};
      mCnt.set(x.m, (mCnt.get(x.m) || 0) + 1);
      const rs = reasonOf(rec);
      rsCnt.set(rs, (rsCnt.get(rs) || 0) + 1);
      if (x.y != null) yCnt.set(x.y, (yCnt.get(x.y) || 0) + 1);
      if (x.r) rCnt.set(x.r, (rCnt.get(x.r) || 0) + 1);
    }
    const modItems = MODS.filter(([c]) => mCnt.has(c)).map(([c, n]) => ({ v: c, label: n, cnt: mCnt.get(c) }));
    const reasonOrder = [...WRONG_REASONS, '未标记'];
    const reasonItems = reasonOrder.filter(r => rsCnt.has(r) || st.reason.includes(r)).map(r => ({ v: r, label: r, cnt: rsCnt.get(r) || 0 }));
    const yearItems = [...yCnt.keys()].sort((a, b) => b - a).map(y => ({ v: y, label: String(y), cnt: yCnt.get(y) }));
    const regionItems = [...rCnt.entries()].sort((a, b) => b[1] - a[1]).map(([r, c]) => ({ v: r, label: r, cnt: c }));

    const bar = renderFilterBar([
      { label: '模块', text: fmtMultiLabel(st.m, '模块', c => MNAME[c] || c) },
      { label: '错因', text: fmtMultiLabel(st.reason, '项') },
      { label: '年份', text: fmtMultiLabel(st.y, '年') },
      { label: '地区', text: fmtMultiLabel(st.r, '地') },
    ]);
    $('#wfilters').innerHTML = `
      ${bar}
      ${modItems.length ? `<div class="frow">${filterLabel('模块', st.m.length)}${renderMultiChips('m', modItems, st.m)}</div>` : ''}
      ${reasonItems.length ? `<div class="frow">${filterLabel('错因', st.reason.length)}${renderMultiChips('reason', reasonItems, st.reason)}</div>` : ''}
      ${yearItems.length ? `<div class="frow">${filterLabel('年份', st.y.length)}${renderMultiChips('y', yearItems, st.y)}</div>` : ''}
      ${regionItems.length ? `<div class="frow">${filterLabel('地区', st.r.length)}${renderMultiChips('r', regionItems, st.r, { limit: 10, expanded: expanded.r })}</div>` : ''}`;
  }

  function drawList() {
    const w = Store.wrong();
    const arr = filtered();
    const active = hasActiveFilter();
    $('#redo').disabled = !arr.length;
    $('#redo').textContent = active ? `重做筛选错题（${arr.length} 题）` : `重做全部错题（${arr.length} 题）`;
    if (!arr.length) {
      $('#list').innerHTML = '<div class="empty"><div class="big">○</div><p>当前筛选下没有错题</p></div>';
      return;
    }
    $('#list').innerHTML = `<div class="rows">${arr.map((x, i) => {
      const q = x.q, rec = w[x.id] || x.rec || {};
      const metaTag = [MNAME[q.m] || '', x.y ? `${x.y}` : '', x.r || ''].filter(Boolean).join(' · ');
      return `<div class="qrow">
      <div class="idx">${i + 1}</div>
      <div class="txt-wrap">
        <div class="txt">${q.s.replace(/\n/g, ' ')}</div>
        <div class="reason-bar" data-qid="${q.id}">
          <span class="rlbl">错因</span>
          ${WRONG_REASONS.map(r => `<button type="button" class="rchip ${rec.reason === r ? 'on' : ''}" data-reason="${esc(r)}" data-qid="${q.id}">${esc(r)}</button>`).join('')}
        </div>
      </div>
      <div class="r">${metaTag ? `<span class="tag">${esc(metaTag)}</span>` : ''}<span class="tag red">错 ${rec.n || 1} 次</span>${rec.streak ? `<span class="tag green">再对 ${WRONG_CLEAR - rec.streak} 次移出</span>` : ''}
        <div class="row" style="gap:6px">
          <button class="btn sm" data-do="${rec.loc}">重做</button>
          <button class="btn sm ghost" data-del="${q.id}">移除</button>
        </div></div></div>`;
    }).join('')}</div>`;
  }

  $('#redo').onclick = () => {
    const w = Store.wrong();
    const arr = filtered();
    const locs = arr.map(x => (w[x.id] || x.rec).loc).filter(x => x != null);
    if (!locs.length) return;
    const summary = [
      fmtMultiLabel(st.m, '模块', c => MNAME[c] || c),
      fmtMultiLabel(st.reason, '项'),
      fmtMultiLabel(st.y, '年'),
      fmtMultiLabel(st.r, '地'),
    ].filter(Boolean).join(' · ');
    startRun('drill', summary ? `错题重做 · ${summary}` : '错题重做', locs, { mode: 'wrong', judge: judgePref() });
  };

  $('#wfilters').onclick = e => {
    if (e.target.closest('#fclear')) {
      st.m = []; st.reason = []; st.y = []; st.r = [];
      drawFilters(); drawList();
      return;
    }
    const more = e.target.closest('.chip-more');
    if (more) {
      expanded[more.dataset.expand] = !expanded[more.dataset.expand];
      drawFilters();
      return;
    }
    const b = e.target.closest('.chip'); if (!b) return;
    const g = b.dataset.g, val = b.dataset.v;
    if (g === 'm') st.m = toggleFilterArr(st.m, val);
    else if (g === 'reason') st.reason = toggleFilterArr(st.reason, val);
    else if (g === 'y') st.y = toggleFilterArr(st.y, val, { numeric: true });
    else if (g === 'r') st.r = toggleFilterArr(st.r, val);
    drawFilters(); drawList();
  };

  $('#list').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.reason && b.dataset.qid) {
      const qid = b.dataset.qid;
      const cur = (Store.wrong()[qid] || {}).reason || '';
      const next = cur === b.dataset.reason ? '' : b.dataset.reason;
      Store.setWrongReason(qid, next);
      toast(next ? `已标记错因：${next}` : '已取消错因标签');
      drawFilters(); drawList();
      return;
    }
    if (b.dataset.do != null) startRun('drill', '错题重做', [+b.dataset.do], { mode: 'wrong' });
    if (b.dataset.del) {
      const ww = Store.wrong();
      delete ww[b.dataset.del];
      Store.markDeleted('wrong', b.dataset.del, Date.now());
      LS.set('wrong', ww);
      Sync.touch();
      nav();
    }
  };

  drawFilters();
  drawList();
});

route(/^\/star$/, async (v, m, q) => {
  const [items, pData] = await Promise.all([getSavedQs('star'), D.papers()]);
  const P = pData.papers;
  const enriched = items.map(x => {
    const paper = P[x.q.p];
    return {
      ...x,
      m: x.q.m,
      y: paper ? paper.y : null,
      r: paper ? paper.r : '',
    };
  });
  const st = {
    m: toFilterArr(q && q.get('m')),
    y: toFilterArr(q && q.get('y'), { numeric: true }),
    r: toFilterArr(q && q.get('r')),
  };
  const expanded = { r: false };

  v.innerHTML = `<h1 class="pg">收藏</h1>
  <p class="sub">共 ${enriched.length} 题。做题时点「收藏」即可加入，支持按模块、年份、地区多选筛选。</p>
  ${enriched.length ? '<div class="card filters" id="sfilters"></div>' : ''}
  ${enriched.length ? '<div class="row" style="margin-bottom:16px"><button class="btn primary" id="redoStar">重做全部收藏</button></div>' : ''}
  <div id="list"></div>`;
  if (!enriched.length) { $('#list').innerHTML = '<div class="empty"><div class="big">○</div><p>还没有收藏的题</p></div>'; return; }

  const hasActiveFilter = () => !!(st.m.length || st.y.length || st.r.length);

  function filtered() {
    const mSet = new Set(st.m), ySet = new Set(st.y), rSet = new Set(st.r);
    return enriched.filter(x => (!mSet.size || mSet.has(x.m)) && (!ySet.size || ySet.has(x.y)) && (!rSet.size || rSet.has(x.r)));
  }

  function drawFilters() {
    const mCnt = new Map(), yCnt = new Map(), rCnt = new Map();
    for (const x of enriched) {
      mCnt.set(x.m, (mCnt.get(x.m) || 0) + 1);
      if (x.y != null) yCnt.set(x.y, (yCnt.get(x.y) || 0) + 1);
      if (x.r) rCnt.set(x.r, (rCnt.get(x.r) || 0) + 1);
    }
    const modItems = MODS.filter(([c]) => mCnt.has(c)).map(([c, n]) => ({ v: c, label: n, cnt: mCnt.get(c) }));
    const yearItems = [...yCnt.keys()].sort((a, b) => b - a).map(y => ({ v: y, label: String(y), cnt: yCnt.get(y) }));
    const regionItems = [...rCnt.entries()].sort((a, b) => b[1] - a[1]).map(([r, c]) => ({ v: r, label: r, cnt: c }));

    const bar = renderFilterBar([
      { label: '模块', text: fmtMultiLabel(st.m, '模块', c => MNAME[c] || c) },
      { label: '年份', text: fmtMultiLabel(st.y, '年') },
      { label: '地区', text: fmtMultiLabel(st.r, '地') },
    ]);
    $('#sfilters').innerHTML = `
      ${bar}
      ${modItems.length ? `<div class="frow">${filterLabel('模块', st.m.length)}${renderMultiChips('m', modItems, st.m)}</div>` : ''}
      ${yearItems.length ? `<div class="frow">${filterLabel('年份', st.y.length)}${renderMultiChips('y', yearItems, st.y)}</div>` : ''}
      ${regionItems.length ? `<div class="frow">${filterLabel('地区', st.r.length)}${renderMultiChips('r', regionItems, st.r, { limit: 10, expanded: expanded.r })}</div>` : ''}`;
  }

  function drawList() {
    const s = Store.star();
    const arr = filtered();
    const active = hasActiveFilter();
    $('#redoStar').disabled = !arr.length;
    $('#redoStar').textContent = active ? `重做筛选收藏（${arr.length} 题）` : `重做全部收藏（${arr.length} 题）`;
    if (!arr.length) {
      $('#list').innerHTML = '<div class="empty"><div class="big">○</div><p>当前筛选下没有收藏题目</p></div>';
      return;
    }
    $('#list').innerHTML = `<div class="rows">${arr.map((x, i) => {
      const q = x.q, rec = s[x.id] || x.rec;
      const metaTag = [MNAME[q.m] || '', q.t || '', x.y ? `${x.y}` : '', x.r || ''].filter(Boolean).join(' · ');
      return `<div class="qrow">
      <div class="idx">${i + 1}</div><div class="txt">${q.s.replace(/\n/g, ' ')}</div>
      <div class="r"><span class="tag">${esc(metaTag)}</span>
        <div class="row" style="gap:6px"><button class="btn sm" data-do="${rec.loc}">重做</button>
        <button class="btn sm ghost" data-del="${q.id}">移除</button></div></div></div>`;
    }).join('')}</div>`;
  }

  $('#redoStar').onclick = () => {
    const s = Store.star();
    const arr = filtered();
    const locs = arr.map(x => (s[x.id] || x.rec).loc).filter(x => x != null);
    if (!locs.length) return;
    const summary = [
      fmtMultiLabel(st.m, '模块', c => MNAME[c] || c),
      fmtMultiLabel(st.y, '年'),
      fmtMultiLabel(st.r, '地'),
    ].filter(Boolean).join(' · ');
    startRun('drill', summary ? `收藏重做 · ${summary}` : '收藏重做', locs, { mode: 'star', judge: judgePref() });
  };

  $('#sfilters').onclick = e => {
    if (e.target.closest('#fclear')) {
      st.m = []; st.y = []; st.r = [];
      drawFilters(); drawList();
      return;
    }
    const more = e.target.closest('.chip-more');
    if (more) {
      expanded[more.dataset.expand] = !expanded[more.dataset.expand];
      drawFilters();
      return;
    }
    const b = e.target.closest('.chip'); if (!b) return;
    const g = b.dataset.g, val = b.dataset.v;
    if (g === 'm') st.m = toggleFilterArr(st.m, val);
    else if (g === 'y') st.y = toggleFilterArr(st.y, val, { numeric: true });
    else if (g === 'r') st.r = toggleFilterArr(st.r, val);
    drawFilters(); drawList();
  };

  $('#list').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.do != null) startRun('drill', '收藏重做', [+b.dataset.do], { mode: 'star' });
    if (b.dataset.del) {
      const ss = Store.star();
      delete ss[b.dataset.del];
      Store.markDeleted('star', b.dataset.del, Date.now());
      LS.set('star', ss);
      Sync.touch();
      nav();
    }
  };

  drawFilters();
  drawList();
});

/* ---------------- 我的 / 账号 ---------------- */
const UNAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5]{2,20}$/;

route(/^\/account$/, async v => {
  if (Auth.server === false) {
    renderGhSync(v);
    return;
  }

  if (Auth.user) return renderProfile(v);
  return renderAuth(v);
});

function renderGhSync(v) {
  let feedback = null; // { kind: 'ok'|'err'|'info', text: string }
  let showToken = false;

  const draw = () => {
    const cfg = GhSync.cfg();
    const hasTok = !!cfg.token.trim();
    const dirty = cfg.dirty || 0;
    const lg = Store.log();
    const w = Object.keys(Store.wrong()).length;
    const s = Object.keys(Store.star()).length;
    const p = Object.keys(Store.paperP()).length;

    let pillText = '未配置 Token';
    let pillCls = 'off';
    let headSub = '仅本地保存，配置 GitHub 私有库 Token 后可跨设备同步';
    if (hasTok) {
      if (cfg.verified || cfg.lastSyncAt) {
        pillText = dirty > 0 ? `已连接 · ${dirty} 项待同步` : '已连接';
        pillCls = dirty > 0 ? 'warn' : '';
        headSub = `目标：${cfg.repo} · ${cfg.path}`;
      } else {
        pillText = '已保存 · 待测试';
        pillCls = 'warn';
        headSub = `目标：${cfg.repo} · ${cfg.path}`;
      }
    }

    v.innerHTML = `
    <h1 class="pg">云同步</h1>
    <p class="sub">当前为纯静态本地模式，可通过你的 GitHub 私有仓库同步刷题记录，也支持离线导出 / 导入 JSON 备份。</p>

    <div class="gh-wrap">
      <div class="card gh-card">
        <div class="gh-head">
          <div class="av-big ${hasTok ? '' : 'off'}">云</div>
          <div style="flex:1;min-width:0">
            <h2>GitHub 私有库同步</h2>
            <p>${esc(headSub)}</p>
          </div>
          <span class="pill ${pillCls}">${esc(pillText)}</span>
        </div>
        <div class="gh-meta">
          <div><span>连接状态</span><b>${hasTok ? (cfg.verified || cfg.lastSyncAt ? '已连接' : '已配置 Token') : '未配置 Token'}</b></div>
          <div><span>最近同步</span><b>${esc(fmtDateTime(cfg.lastSyncAt))}</b></div>
          <div><span>本地未同步变更</span><b>${dirty} 项</b></div>
          <div><span>本地记录</span><b>${fmt(lg.length)} 题 · 错 ${w} · 藏 ${s} · 卷 ${p}</b></div>
        </div>
      </div>

      <div class="card gh-card">
        <div class="sec-title" style="margin:0 0 14px">
          <h3>仓库与 Token 配置</h3>
          <span>仅保存在本机浏览器 localStorage</span>
        </div>
        <form id="ghForm" autocomplete="off">
          <div class="gh-fields">
            <div class="field">
              <label for="ghRepo">私有仓库（owner/repo）</label>
              <input id="ghRepo" type="text" value="${esc(cfg.repo)}" placeholder="felix-lj-ct/gongkao-records" spellcheck="false" />
            </div>
            <div class="field">
              <label for="ghPath">文件路径</label>
              <input id="ghPath" type="text" value="${esc(cfg.path)}" placeholder="records/progress.json" spellcheck="false" />
            </div>
          </div>
          <div class="field">
            <label for="ghToken">GitHub Token（Fine-grained PAT）</label>
            <div class="gh-pwd">
              <input id="ghToken" type="${showToken ? 'text' : 'password'}" value="${esc(cfg.token)}" placeholder="github_pat_..." autocomplete="off" spellcheck="false" />
              <button class="eye" type="button" id="ghEye">${showToken ? '隐藏' : '显示'}</button>
            </div>
          </div>
          <label class="gh-toggle" for="ghAutoSync">
            <input id="ghAutoSync" type="checkbox" ${cfg.autoSync !== false ? 'checked' : ''} />
            <span><b>自动安全云同步</b><i>套卷交卷后、或每做满 10 题 / 本批题做完后静默触发合并同步（仅在已配置 Token 时生效）</i></span>
          </label>
          <div class="row" style="margin-top:10px">
            <button class="btn primary" type="submit" id="ghSave">保存配置</button>
            <button class="btn" type="button" id="ghTest">测试连接</button>
            <button class="btn danger" type="button" id="ghClear" ${hasTok ? '' : 'disabled'}>清除 Token</button>
          </div>
        </form>
        <p class="gh-note">安全说明：Token 仅存在当前浏览器的 <code>localStorage</code>（键 <code>${GH_CFG_KEY}</code>），请求直接发往 <code>api.github.com</code>，绝不写入本仓库或经过任何第三方中转。</p>
      </div>

      <div class="card gh-card">
        <div class="sec-title" style="margin:0 0 12px">
          <h3>同步操作</h3>
          <span>推送前自动先拉取远端做合并，避免多设备互相覆盖</span>
        </div>
        <div class="row">
          <button class="btn primary" type="button" id="ghPush">推送同步（本地 → GitHub）</button>
          <button class="btn" type="button" id="ghPull">拉取同步（GitHub → 本地）</button>
        </div>
        <p class="gh-note">采用安全合并同步，本地清空缓存后点击推送也不会覆盖云端历史（会自动从云端恢复）；且每次同步在 GitHub 私有库均保留完整 commit 历史可随时回滚。</p>
        <p class="gh-note">合并规则：作答日志（log）严格只增不减并集去重合并；错题本（wrong）、收藏（star）、套卷进度（paper）默认并集保留云端历史，仅明确记录的移除/取消收藏操作才按时间戳同步删除。</p>
        <div id="ghMsg" class="gh-msg ${feedback ? 'on ' + feedback.kind : ''}">${feedback ? esc(feedback.text) : ''}</div>
      </div>

      <div class="card gh-card">
        <div class="sec-title" style="margin:0 0 12px">
          <h3>做题偏好</h3>
          <span>本机保存，随备份与云同步一起漫游</span>
        </div>
        <label class="gh-toggle" for="prefAutoScratch">
          <input id="prefAutoScratch" type="checkbox" ${autoScratchPref() ? 'checked' : ''} />
          <span><b>进入题目默认开启草稿板</b><i>进入套卷、专项、错题重练及切题时自动展开草稿板（仅 Pencil 直写，手指点选与滚动不受阻挡）；也可在草稿工具条随时开关</i></span>
        </label>
      </div>

      <div class="card gh-card">
        <div class="sec-title" style="margin:0 0 12px">
          <h3>离线备份（无需 Token）</h3>
          <span>导入时会与当前本地记录合并</span>
        </div>
        <div class="row">
          <button class="btn" type="button" id="ghExport">导出本地记录 (.json)</button>
          <button class="btn" type="button" id="ghImportBtn">导入记录 (.json)</button>
          <input id="ghImportFile" type="file" accept=".json,application/json" style="display:none" />
        </div>
      </div>

      <details class="gh-guide">
        <summary>如何生成仅限单仓库权限的 Fine-grained Token</summary>
        <div class="gbody">
          <ol>
            <li>打开 GitHub → 右上角头像 → <b>Settings</b> → 左侧最下方 <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → 点击 <b>Generate new token</b>。</li>
            <li><b>Token name</b> 填一个便于识别的名字（如 <code>gongkao-sync</code>），<b>Expiration</b> 选择合适的有效期（如 90 天或 1 年）。</li>
            <li><b>Repository access</b> 选择 <b>Only select repositories</b>，只勾选你的私有记录仓库（例如 <code>felix-lj-ct/gongkao-records</code>）。</li>
            <li>展开 <b>Permissions → Repository permissions</b>，找到 <b>Contents</b>，将权限改为 <b>Read and write</b>（其余权限全部保持 No access）。</li>
            <li>点击底部 <b>Generate token</b>，复制生成的 <code>github_pat_...</code> 粘贴到上方输入框并点击「保存配置」→「测试连接」。</li>
          </ol>
        </div>
      </details>
    </div>`;

    const setMsg = (kind, text) => {
      feedback = { kind, text };
      const box = $('#ghMsg', v);
      if (box) {
        box.className = 'gh-msg on ' + kind;
        box.textContent = text;
      }
    };

    const readInputs = () => ({
      repo: ($('#ghRepo', v).value || '').trim() || GH_DEFAULTS.repo,
      path: ($('#ghPath', v).value || '').trim() || GH_DEFAULTS.path,
      token: ($('#ghToken', v).value || '').trim(),
      autoSync: $('#ghAutoSync', v) ? !!$('#ghAutoSync', v).checked : true,
    });

    const persistInputs = () => {
      const prev = GhSync.cfg();
      const inp = readInputs();
      const changed = inp.repo !== prev.repo || inp.path !== prev.path || inp.token !== prev.token;
      GhSync.save({ ...inp, verified: changed ? false : prev.verified });
      syncNav();
      return inp;
    };

    const setBusy = (on, activeId, activeLabel) => {
      GhSync.busy = on;
      ['#ghSave', '#ghTest', '#ghClear', '#ghPush', '#ghPull', '#ghExport', '#ghImportBtn'].forEach(sel => {
        const b = $(sel, v);
        if (!b) return;
        if (on) {
          b.dataset.orig = b.textContent;
          b.disabled = true;
          if (sel === activeId && activeLabel) b.textContent = activeLabel;
        } else {
          if (b.dataset.orig) b.textContent = b.dataset.orig;
          b.disabled = sel === '#ghClear' ? !GhSync.hasToken() : false;
        }
      });
    };

    $('#ghEye', v).onclick = () => {
      const inp = $('#ghToken', v);
      showToken = !showToken;
      inp.type = showToken ? 'text' : 'password';
      $('#ghEye', v).textContent = showToken ? '隐藏' : '显示';
    };

    const autoChk = $('#ghAutoSync', v);
    if (autoChk) autoChk.onchange = () => {
      GhSync.save({ autoSync: !!autoChk.checked });
      toast(autoChk.checked ? '已开启自动安全云同步' : '已关闭自动云同步');
    };
    const autoSpChk = $('#prefAutoScratch', v);
    if (autoSpChk) autoSpChk.onchange = () => {
      Store.setPref('autoScratch', !!autoSpChk.checked);
      toast(autoSpChk.checked ? '已开启：进题默认打开草稿板' : '已关闭：不再默认打开草稿板');
    };

    $('#ghForm', v).onsubmit = e => {
      e.preventDefault();
      const inp = persistInputs();
      feedback = { kind: 'ok', text: inp.token ? '配置已保存到本机浏览器 localStorage。' : '仓库与路径已保存（当前未填写 Token）。' };
      toast('配置已保存');
      draw();
    };

    $('#ghClear', v).onclick = () => {
      if (!confirm('确定清除本机保存的 GitHub Token？不会影响你的本地做题记录和远端仓库文件。')) return;
      GhSync.clearToken();
      syncNav();
      feedback = { kind: 'info', text: '已清除本机保存的 Token。' };
      toast('Token 已清除');
      draw();
    };

    $('#ghTest', v).onclick = async () => {
      if (GhSync.busy) return;
      persistInputs();
      setBusy(true, '#ghTest', '测试中…');
      setMsg('info', '正在连接 GitHub API 检查仓库读写权限…');
      const res = await GhSync.testConnection();
      setBusy(false);
      feedback = { kind: res.ok ? 'ok' : 'err', text: res.message };
      toast(res.ok ? '连接成功' : '连接失败');
      syncNav();
      draw();
    };

    $('#ghPush', v).onclick = async () => {
      if (GhSync.busy) return;
      persistInputs();
      setBusy(true, '#ghPush', '推送同步中…');
      setMsg('info', '正在拉取远端最新记录并合并推送到 GitHub…');
      const res = await GhSync.pushSync();
      setBusy(false);
      feedback = { kind: res.ok ? (res.restored ? 'info' : 'ok') : 'err', text: res.message };
      toast(res.ok ? (res.restored ? '已从云端自动恢复记录' : '推送同步完成') : '推送已中止');
      draw();
    };

    $('#ghPull', v).onclick = async () => {
      if (GhSync.busy) return;
      persistInputs();
      setBusy(true, '#ghPull', '拉取同步中…');
      setMsg('info', '正在从 GitHub 私有库读取进度并合并到本地…');
      const res = await GhSync.pullSync();
      setBusy(false);
      feedback = { kind: res.ok ? 'ok' : 'err', text: res.message };
      toast(res.ok ? '拉取合并完成' : '拉取失败');
      draw();
    };

    $('#ghExport', v).onclick = () => {
      const snap = GhSync.exportJson();
      const rn = snap.runs ? Object.keys(snap.runs).length : 0;
      feedback = {
        kind: 'ok',
        text: `已导出本地记录（作答 ${fmt(snap.log.length)} 条，错题 ${Object.keys(snap.wrong).length} 题，收藏 ${Object.keys(snap.star).length} 题，套卷进度 ${Object.keys(snap.paper).length} 套${rn ? `，未完专项 ${rn} 份` : ''}）。`,
      };
      toast('已导出 JSON 文件');
      draw();
    };

    $('#ghImportBtn', v).onclick = () => $('#ghImportFile', v).click();
    $('#ghImportFile', v).onchange = e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        let res = GhSync.importJsonText(String(reader.result || ''));
        if (res.ok && !await settled()) res = { ok: false, message: '文件已读到，但本机空间不足、没有全部存下，请先腾出空间再导入。' };
        feedback = { kind: res.ok ? 'ok' : 'err', text: res.message };
        toast(res.ok ? '导入成功' : '导入失败');
        draw();
      };
      reader.onerror = () => {
        feedback = { kind: 'err', text: '读取本地文件失败，请重试。' };
        draw();
      };
      reader.readAsText(file, 'utf-8');
    };
  };

  draw();
}

function renderAuth(v, mode) {
  let tab = mode || 'login';
  const draw = () => {
    v.innerHTML = `
    <h1 class="pg">我的</h1>
    <p class="sub">登录后即可开始做题。错题本、收藏和学习统计都保存到账号里，换设备也能接着做。</p>
    ${Auth.redirect ? `<div class="card" style="padding:11px 16px;margin-bottom:16px;background:#fff8ec;border-color:#f4e3c4;font-size:12.5px;color:#8a5a12">
      需要先登录才能做题，登录后会自动回到你刚才的页面。</div>` : ''}
    <div class="auth-wrap">
      <div class="auth-card">
        <h2>${tab === 'login' ? '登录' : '注册新账号'}</h2>
        <p class="lead">${tab === 'login' ? '用用户名和密码登录。' : '取一个用户名，设置密码即可，不需要手机号或邮箱。'}</p>
        <div class="auth-tabs">
          <button data-t="login" class="${tab === 'login' ? 'on' : ''}">登录</button>
          <button data-t="reg" class="${tab === 'reg' ? 'on' : ''}">注册</button>
        </div>
        <form id="af" autocomplete="on">
          <div class="field">
            <label for="u">用户名</label>
            <input id="u" name="username" type="text" autocomplete="username" placeholder="2–20 位，中文/字母/数字/下划线" maxlength="20" />
          </div>
          <div class="field">
            <label for="p">密码</label>
            <input id="p" name="password" type="password" autocomplete="${tab === 'login' ? 'current-password' : 'new-password'}" placeholder="6–64 位" maxlength="64" />
            <div class="ferr" id="err"></div>
          </div>
          <button class="auth-btn" id="go" type="submit">${tab === 'login' ? '登录' : '注册并登录'}</button>
        </form>
        <div class="auth-note">
          ${tab === 'login'
            ? '还没有账号？点上面的「注册」，几秒钟就好。'
            : '注册即登录。用户名注册后不可修改，请记牢密码——目前没有找回密码功能。'}
        </div>
      </div>
    </div>`;

    $$('.auth-tabs button', v).forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
    const form = $('#af', v), err = $('#err', v), u = $('#u', v), p = $('#p', v), go = $('#go', v);
    u.oninput = () => { err.textContent = ''; u.classList.remove('bad'); };
    p.oninput = () => { err.textContent = ''; p.classList.remove('bad'); };

    form.onsubmit = async e => {
      e.preventDefault();
      const name = u.value.trim(), pw = p.value;
      if (!UNAME_RE.test(name)) {
        err.textContent = '用户名需 2–20 位，只能用中文、字母、数字或下划线';
        u.classList.add('bad'); u.focus(); return;
      }
      if (pw.length < 6 || pw.length > 64) {
        err.textContent = '密码长度需 6–64 位';
        p.classList.add('bad'); p.focus(); return;
      }
      go.disabled = true; go.textContent = tab === 'login' ? '登录中…' : '注册中…';
      const r = tab === 'login' ? await Auth.login(name, pw) : await Auth.register(name, pw);
      if (!r.ok) {
        err.textContent = r.error;
        go.disabled = false;
        go.textContent = tab === 'login' ? '登录' : '注册并登录';
        return;
      }
      syncNav();
      const to = Auth.redirect;
      Auth.redirect = null;
      if (to && to !== '#/account') location.hash = to;
      else nav();
    };
    u.focus();
  };
  draw();
}

function renderProfile(v) {
  const lg = Store.log(), ok = lg.filter(x => x.ok).length;
  const w = Object.keys(Store.wrong()).length, s = Object.keys(Store.star()).length;
  const stMap = {
    ok: ['已同步', ''], saving: ['同步中…', 'warn'], error: ['同步失败', 'warn'], idle: ['待同步', 'off'],
  };
  const st = stMap[Sync.state] || stMap.idle;
  const when = Sync.at ? new Date(Sync.at).toLocaleTimeString('zh-CN') : '—';

  v.innerHTML = `
  <h1 class="pg">我的</h1>
  <p class="sub">学习记录已绑定到账号，换设备登录同一账号即可继续。</p>

  <div class="card acct-head">
    <div class="av-big">${esc(Auth.user.name.slice(0, 1).toUpperCase())}</div>
    <div style="flex:1">
      <h2>${esc(Auth.user.name)}</h2>
      <p>已登录 · 记录自动同步</p>
    </div>
    <span class="pill ${st[1]}">${st[0]}</span>
  </div>

  <div class="sec-title"><h3>云端数据</h3><span>每次做题后自动保存</span></div>
  <div class="card" style="padding:6px 22px 12px">
    <div class="sync-row"><span class="k">累计作答</span><span class="v">${fmt(lg.length)} 题</span><span class="muted" style="font-size:11.5px">正确率 ${lg.length ? pct(ok, lg.length) + '%' : '—'}</span></div>
    <div class="sync-row"><span class="k">错题本</span><span class="v">${w} 题</span></div>
    <div class="sync-row"><span class="k">收藏</span><span class="v">${s} 题</span></div>
    <div class="sync-row"><span class="k">最近同步</span><span class="v">${when}</span></div>
  </div>

  <div class="row" style="margin-top:20px">
    <button class="btn primary" id="now">立即同步</button>
    <button class="btn" id="out">退出登录</button>
  </div>

  <div class="sec-title"><h3>账号安全</h3><span>修改密码后，其他设备上的登录会被退出</span></div>
  <div class="card" style="padding:16px 22px">
    <button class="btn" id="pwdToggle">修改密码</button>
    <form id="pwdForm" style="display:none;margin-top:16px;max-width:360px">
      <div class="field">
        <label for="po">原密码</label>
        <input id="po" type="password" autocomplete="current-password" maxlength="64" placeholder="当前使用的密码" />
      </div>
      <div class="field">
        <label for="pn">新密码</label>
        <input id="pn" type="password" autocomplete="new-password" maxlength="64" placeholder="6–64 位" />
      </div>
      <div class="field">
        <label for="pn2">确认新密码</label>
        <input id="pn2" type="password" autocomplete="new-password" maxlength="64" placeholder="再输一次" />
        <div class="ferr" id="perr"></div>
      </div>
      <div class="row">
        <button class="btn primary" id="pwdGo" type="submit">确认修改</button>
        <button class="btn ghost" id="pwdCancel" type="button">取消</button>
      </div>
    </form>
  </div>

  <div class="auth-note" style="max-width:620px;margin-top:22px">
    退出登录后本机不再保留该账号的记录（记录都在云端，重新登录即恢复）。目前没有找回密码功能，请记牢密码。
  </div>`;

  $('#pwdToggle').onclick = () => {
    const f = $('#pwdForm');
    f.style.display = f.style.display === 'none' ? 'block' : 'none';
    if (f.style.display === 'block') $('#po').focus();
  };
  $('#pwdCancel').onclick = () => {
    $('#pwdForm').style.display = 'none';
    ['#po', '#pn', '#pn2'].forEach(s => { $(s).value = ''; });
    $('#perr').textContent = '';
  };
  $('#pwdForm').onsubmit = async e => {
    e.preventDefault();
    const po = $('#po').value, pn = $('#pn').value, pn2 = $('#pn2').value;
    const perr = $('#perr'), go = $('#pwdGo');
    if (!po) { perr.textContent = '请输入原密码'; $('#po').focus(); return; }
    if (pn.length < 6 || pn.length > 64) { perr.textContent = '新密码长度需 6–64 位'; $('#pn').focus(); return; }
    if (pn !== pn2) { perr.textContent = '两次输入的新密码不一致'; $('#pn2').focus(); return; }
    if (pn === po) { perr.textContent = '新密码不能与原密码相同'; $('#pn').focus(); return; }
    perr.textContent = '';
    go.disabled = true; go.textContent = '提交中…';
    const r = await Auth.changePwd(po, pn);
    go.disabled = false; go.textContent = '确认修改';
    if (!r.ok) { perr.textContent = r.error; return; }
    toast('密码已修改');
    $('#pwdForm').style.display = 'none';
    ['#po', '#pn', '#pn2'].forEach(s => { $(s).value = ''; });
  };

  $('#now').onclick = async () => {
    const b = $('#now'); b.disabled = true; b.textContent = '同步中…';
    await Sync.afterLogin(true);
    b.disabled = false; b.textContent = '立即同步';
    toast('已同步');
    nav();
  };
  $('#out').onclick = async () => {
    if (!confirm('退出登录？本机将不再显示该账号的记录（云端已保存，重新登录即可恢复）。')) return;
    await Auth.logout();
    toast('已退出');
    nav();
  };
}

/* ---------------- 统计 ---------------- */
route(/^\/stats$/, async v => {
  const lg = Store.log();
  const ok = lg.filter(x => x.ok).length;
  const td = lg.filter(x => x.d === todayKey());
  const last14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = dayKey(d);
    last14.push({ n: lg.filter(x => x.d === key).length, label: (d.getMonth() + 1) + '/' + d.getDate() });
  }
  const mx = Math.max(1, ...last14.map(x => x.n));
  const byMod = MODS.map(([c, n]) => {
    const a = lg.filter(x => x.m === c);
    return { c, n, t: a.length, ok: a.filter(x => x.ok).length };
  });

  v.innerHTML = `<h1 class="pg">学习统计</h1>
  <p class="sub">数据保存在本机浏览器；配置云同步后，只会同步到你自己的 GitHub 私有库。</p>
  <div class="statgrid">
    <div class="statbox"><span>累计作答</span><b>${fmt(lg.length)}</b></div>
    <div class="statbox"><span>总正确率</span><b>${lg.length ? pct(ok, lg.length) + '%' : '—'}</b></div>
    <div class="statbox"><span>今日作答</span><b>${td.length}</b></div>
    <div class="statbox"><span>连续打卡</span><b>${streakDays()} 天</b></div>
  </div>
  <div class="sec-title"><h3>最近 14 天</h3><span>每天作答题数</span></div>
  <div class="card" style="padding:16px 20px">
    <div class="bars">${last14.map(x => `<div class="b"><i style="height:${x.n ? Math.max(6, x.n / mx * 100) : 0}%"></i><em>${x.label}</em></div>`).join('')}</div>
  </div>
  <div class="sec-title"><h3>分模块正确率</h3><span>找出真正拖后腿的模块</span></div>
  <div class="card" style="padding:8px 20px">
    ${byMod.map(m => {
      const p = m.t ? pct(m.ok, m.t) : 0;
      return `<div class="mrow"><div class="nm">${m.n}</div>
        <div class="track">${m.t ? `<i style="width:${p}%;background:${MCOLOR[m.c]}"></i>` : ''}</div>
        <div class="pct">${m.t ? `${m.ok}/${m.t} · ${p}%` : '未练习'}</div></div>`;
    }).join('')}
  </div>
  <div class="row" style="margin-top:20px">
    <a class="btn" href="#/history">练习历史</a>
    <button class="btn" id="exp">导出学习记录</button>
    <button class="btn ghost" id="reset">清空全部记录</button>
  </div>`;

  $('#exp').onclick = () => {
    GhSync.exportJson();
    toast('已导出学习记录');
  };
  $('#reset').onclick = async () => {
    if (!confirm('将清空本机作答记录、错题本、收藏，确定？（不会删除 GitHub 云端历史）')) return;
    LS.set('resetAt', Date.now());      // 别的标签页、正在进行的上传据此不再写回旧数据
    ['wrong', 'star', 'paper', 'paperHistory', 'drillHistory', 'prefs', 'lastPaper', 'deleted', 'runs'].forEach(k => LS.del(k));
    await Promise.all([LogBook.clear(), Held.clear()]);
    clearRun();
    Sync.touch();
    nav();
  };
});

/* ---------------- 弹层 ---------------- */
let _layerSeq = 0;
function openLayer(cls, html, onClose) {
  const el = document.createElement('div');
  el.className = 'layer ' + cls;
  el.id = 'layer' + (++_layerSeq);
  el.innerHTML = `<div class="layer-box" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  const back = document.activeElement;
  el.close = val => {
    if (!el.isConnected) return;
    el.remove();
    if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
    if (onClose) onClose(val);
  };
  el.addEventListener('click', e => { if (e.target === el) el.close(); });
  el.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { el.close(); return; }
    if (e.key !== 'Tab') return;
    const f = $$('button:not(:disabled)', el), i = f.indexOf(document.activeElement);
    if (!f.length) return;
    if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  });
  document.body.appendChild(el);
  $('.layer-box', el).focus({ preventScroll: true });
  return el;
}
const closeLayers = () => $$('.layer').forEach(el => el.close());
// 页内确认框：返回所点按钮的值，点空白处或按 Esc 返回 undefined
function ask(title, body, btns) {
  return new Promise(res => {
    const el = openLayer('dlg', `<h4>${esc(title)}</h4>${body ? `<p>${esc(body)}</p>` : ''}
      <div class="dlg-btns">${btns.map(([v, t, c]) => `<button class="btn ${c || ''}" data-v="${v}">${esc(t)}</button>`).join('')}</div>`, res);
    $$('.dlg-btns button', el).forEach(b => b.onclick = () => el.close(b.dataset.v));
    $('.dlg-btns .primary, .dlg-btns .danger', el)?.focus({ preventScroll: true });
  });
}

/* ---------------- 做题 ---------------- */
// 题目位置 -> 模块。各卷的模块区间就在 papers.json 里，不用为了分组去下载全部题目
let _spans = null;
async function modsOf(locs) {
  if (!_spans) {
    const { papers } = await D.papers();
    _spans = papers.flatMap(p => Object.entries(p.m).map(([c, [st, n]]) => [st, st + n, c])).sort((a, b) => a[0] - b[0]);
  }
  return locs.map(l => {
    let lo = 0, hi = _spans.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (_spans[mid][0] <= l) lo = mid; else hi = mid - 1; }
    const s = _spans[lo];
    return s && l >= s[0] && l < s[1] ? s[2] : '';
  });
}
const uiPref = () => LS.get('ui', {}) || {};
const wideRow = () => window.matchMedia('(orientation: landscape) and (min-width: 700px)').matches;
// 宽表格图在窄屏上不再压缩到看不清，改为在自己的框里横向滚动
function wrapWide(root) {
  $$('img', root).forEach(im => {
    const w = parseInt(im.getAttribute('width'), 10) || 0;
    if (w < 480 || im.closest('.opt, .xs')) return;
    const box = document.createElement('span');
    box.className = 'xs';
    im.replaceWith(box);
    box.appendChild(im);
    im.style.minWidth = Math.round(w * 0.72) + 'px';
  });
}

route(/^\/run$/, async v => {
  if (!RUN) loadRun();
  else if (!saveRun()) { toast(GONE.msg); const to = GONE.to; clearRun(); location.replace(to); return; }
  if (!RUN) {      // 新标签页直接打开做题地址：接着做最近那份
    const last = (await unfinished())[0];
    if (!last) { location.replace('#/home'); return; }
    if (last.type === 'paper') { await openPaper(+last.id); return; }
    RUN = normalizeRun(Runs.all()[last.id]);
    saveRun();
  }
  const total = RUN.locs.length;
  const isPaper = RUN.kind === 'paper';
  const runMode = RUN.mode || (isPaper ? 'paper' : 'drill');
  const isReview = RUN.kind === 'review';
  const instant = RUN.judge === 'each';   // 套卷和做题模式，交卷前不判分
  const no = i => (RUN.nos ? RUN.nos[i] : i + 1);   // 只看错题时仍显示原题号
  v.innerHTML = `
  <div class="run">
    <header class="rtop">
      <button class="rbtn" id="quit" aria-label="退出练习">← 退出</button>
      <div class="rtitle"><b>${esc(RUN.title)}</b><span id="pos">1/${total}</span></div>
      ${isReview ? '<span class="timer">解析</span>' : '<button class="rbtn timer" id="timer" aria-label="暂停计时"></button>'}
      <button class="rbtn" id="star">☆ 收藏</button>
    </header>
    <div class="rprog"><i id="pbar"></i></div>
    <div class="rmain" id="rmain">
      <section class="rmat" id="rmat" aria-label="材料" tabindex="-1"></section>
      <div class="rsplit" id="rsplit" role="separator" tabindex="0" aria-label="拖动调整材料和题目的大小"><i></i></div>
      <section class="rq" id="rq" aria-label="题目" tabindex="-1"><div id="qbox"></div></section>
    </div>
    <footer class="rfoot">
      <button id="prev"><i>‹</i>上一题</button>
      <button id="mark" aria-pressed="false"><i>⚑</i><span>存疑</span></button>
      <button id="card"><i>▦</i><span id="cardn">答题卡</span></button>
      <button id="pad" aria-pressed="false"><i>✎</i>草稿</button>
      <button id="next"><i>›</i><span id="nextt">下一题</span></button>
    </footer>
    <div class="rpause" id="rpause" hidden><b>已暂停</b><span id="pausedAt"></span><button class="btn primary" id="unpause">继续做题</button></div>
  </div>`;
  const pane = $('#rq'), matPane = $('#rmat'), main = $('#rmain'), box = $('#qbox');

  let cur = null;          // 屏幕上这道题 { i, q }；新题到位前为 null，旧题不能再作答

  /* ---- 计时：只算页面可见、没暂停、题目已显示且还没判分的时间 ---- */
  let last = performance.now(), savedAt = last, paused = false, asking = false;
  function showTime() {
    const t = $('#timer');
    if (!t) return;
    const used = sumSec(RUN.qSec), left = RUN.limit - used;
    const text = !RUN.limit ? hhmmss(used * 1000) : left > 0 ? '剩 ' + hhmmss(Math.ceil(left) * 1000) : '超时 ' + hhmmss(-left * 1000);
    if (t.textContent !== text) t.textContent = text;
    t.classList.toggle('low', !!RUN.limit && left <= 300);
    t.disabled = !!RUN.done;
  }
  function tick() {
    const now = performance.now(), d = now - last;
    last = now;
    if (!RUN || RUN.done || isReview) return;
    // 间隔异常大说明设备休眠过，这段不算
    if (!document.hidden && !paused && cur && !RUN.judged[cur.i] && d < 3000) {
      RUN.qSec[cur.i] = Math.round(((Number(RUN.qSec[cur.i]) || 0) + d / 1000) * 1000) / 1000;
    }
    showTime();
    if (now - savedAt > 10000) { savedAt = now; if (!keepTime()) return; }
    if (RUN.limit && !RUN.over && !asking && sumSec(RUN.qSec) >= RUN.limit) timeUp();
  }
  async function timeUp() {
    asking = true;
    closeLayers();
    const r = await ask(`${RUN.limit / 60} 分钟到了`, `已答 ${countAns(RUN.ans)}/${total} 题。可以现在交卷，也可以继续做，超出的时间会单独显示。`, [['go', '继续做'], ['ok', '交卷', 'primary']]);
    if (!RUN) return;
    RUN.over = true; asking = false;
    if (r === 'ok') { if (await finish()) showReport(); } else keepTime();
  }
  const keepTime = () => fresh();
  // 这份练习已在别处交卷或删除：不再写任何东西，带去看结果
  function leaveGone() {
    document.removeEventListener('visibilitychange', onHide);
    LEAVE = null; Tabs.onChange = null; closeLayers(); clearRun();
    toast(GONE.msg); location.replace(GONE.to);
  }
  // 保存并接上其他标签页的新进度，每次作答、翻页、交卷前都先过这里。返回 false 表示已经离开本页
  function fresh(touch, theirs) {
    if (!RUN || RUN.done || isReview) return true;
    const i = RUN.idx, sig = () => [RUN.ans[i] || '', !!RUN.judged[i]].join(), was = sig(), rs = RUN.rs;
    if (!saveRun(touch, theirs)) { leaveGone(); return false; }
    if (RUN.rs !== rs) toast('这套卷已在别处重新开始');
    if (cur && sig() !== was) draw(); else drawBars();
    return true;
  }
  function setPaused(on) {
    if (RUN.done || paused === on) return;
    tick();
    paused = on;
    if (on) { Scratchpad.toggle(false); $('#pausedAt').textContent = `第 ${RUN.idx + 1}/${total} 题 · 已用 ${hhmmss(sumSec(RUN.qSec) * 1000)}`; }
    $('#rpause').hidden = !on;
    $('.rmain').inert = on; $('.rfoot').inert = on;
    $('#timer').classList.toggle('on', on);
    $('#timer').setAttribute('aria-label', on ? '继续计时' : '暂停计时');
    (on ? $('#unpause') : pane).focus({ preventScroll: true });
    keepTime();
  }
  if (!isReview) {
    $('#timer').onclick = () => setPaused(!paused);
    $('#unpause').onclick = () => setPaused(false);
    showTime(); TIMER = setInterval(tick, 500);
  }
  const onHide = () => { last = performance.now(); if (!document.hidden) fresh(); else if (LEAVE) LEAVE(); };
  document.addEventListener('visibilitychange', onHide);

  // 返回、关闭标签页、切到别的页面，都先存进度
  LEAVE = gone => {
    if (RUN && !isReview && !RUN.done) { if (!document.hidden) tick(); saveRun(); }
    if (gone) { document.removeEventListener('visibilitychange', onHide); Tabs.onChange = null; }
  };
  Tabs.onChange = () => fresh(false, true);
  $('#quit').onclick = () => {
    const back = RUN.from && RUN.from !== '#/run' ? RUN.from : '#/home', keep = !RUN.done && countAns(RUN.ans) > 0;
    const leave = LEAVE; LEAVE = null; leave(true);
    clearRun(); location.hash = back;
    if (keep) toast('进度已保存，可从首页继续');
  };
  const verb = instant ? '结束练习' : '交卷';
  async function submit() {
    if (RUN.done) { showReport(); return; }
    const un = RUN.locs.filter((_, i) => !RUN.ans[i]).length;
    const r = await ask(un ? `还有 ${un} 题没做，确定${verb}？` : `确定${verb}？`, un ? '没做的题不计入错题本，之后可在解析里查看。' : '',
      [['', '继续做题'], ['ok', verb, 'primary']]);
    if (r !== 'ok' || !RUN) return;
    if (await finish()) showReport();
  }
  const showReport = () => {
    const to = RUN.report || '#/history';
    document.removeEventListener('visibilitychange', onHide);
    LEAVE = null; Tabs.onChange = null; clearRun(); location.replace(to);
  };

  /* ---- 画题 ---- */
  let shown = -1, drawSeq = 0, matKey = '';
  async function draw() {
    const seq = ++drawSeq, run = RUN, i = run.idx, turned = shown !== i;
    tick();
    cur = null;
    drawBars();
    if (turned) box.classList.add('loading');
    const wait = turned ? setTimeout(() => { if (seq === drawSeq) box.innerHTML = '<div class="qcard skel"><i></i><i></i><i></i><i></i></div>'; }, 150) : 0;
    let q, mat;
    try { q = await getQ(run.locs[i]); mat = (await getMat(q)).trim(); }
    catch (e) { q = null; }
    clearTimeout(wait);
    if (seq !== drawSeq || RUN !== run || !box.isConnected) return;
    box.classList.remove('loading');
    if (!q) {
      shown = -1;
      matKey = ''; matPane.innerHTML = ''; main.classList.remove('has-mat');   // 别留着上一题的材料
      Scratchpad.unmountHost();
      box.innerHTML = `<div class="empty"><p>第 ${no(i)} 题加载失败，请检查网络</p><button class="btn primary" id="retry">重试</button></div>`;
      $('#retry').onclick = () => draw();
      return;
    }
    paint(i, q, mat);
    if (turned) {
      pane.scrollTop = 0;
      if (autoScratchPref() && !paused) Scratchpad.toggle(true, { auto: true });
    }
    shown = i;
    if (turned) getQs(run.locs.slice(i + 1, i + 4)).catch(() => {});   // 预取后面几题
  }

  function useTwoColOpts(q, hasMat) {
    if (!q || !Array.isArray(q.o) || q.o.length !== 4) return false;
    const anyImg = q.o.some(o => /<img\b/i.test(o || ''));
    const limit = anyImg ? (hasMat ? 12 : 24) : (hasMat ? 16 : 28);
    return q.o.every(o => {
      if (!o || /<table\b/i.test(o)) return false;
      const trimmed = o.replace(/(?:<br\s*\/?>|\s|&nbsp;)+(?=<\/p>\s*$|$)/gi, '');
      const brCount = (trimmed.match(/<br\b/gi) || []).length;
      const pCount = (trimmed.match(/<p\b/gi) || []).length;
      if (!anyImg && brCount > 0) return false;
      if (brCount > 1 || pCount > 2) return false;
      const plain = o.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
      const hasImg = /<img\b/i.test(o);
      if (!hasImg && plain.length === 0) return false;
      if (plain.length > limit) return false;
      if (hasImg) {
        const wide = [...o.matchAll(/<img\b[^>]*>/gi)].some(m => {
          const wm = m[0].match(/\bwidth\s*=\s*["']?(\d+)/i);
          const hm = m[0].match(/\bheight\s*=\s*["']?(\d+)/i);
          if (!wm || !hm) return false;
          const w = parseInt(wm[1], 10), h = parseInt(hm[1], 10);
          return w > 420 && h > 0 && w / h > 2.5;
        });
        if (wide) return false;
      }
      return true;
    });
  }

  function paint(i, q, mat) {
    tick();
    cur = { i, q };
    const sel = RUN.ans[i] || '', judged = !!RUN.judged[i], multi = q.a.length > 1;
    const key = mat ? [q.p, q.m, q.g].join('|') : '';
    if (key !== matKey) {            // 同一份材料原样保留，阅读位置和笔迹都不动
      matKey = key;
      matPane.innerHTML = mat ? `<div class="matbox"><div class="mbody" data-sp="mat">${mat}</div></div>` : '';
      wrapWide(matPane);
      main.classList.toggle('has-mat', !!mat);
      matPane.scrollTop = 0;
      Scratchpad.mountMat($('.matbox', matPane), 'mat:' + key);
    }
    const twoCol = useTwoColOpts(q, !!mat);
    box.innerHTML = `<div class="qcard">
      <div class="qhead">
        <span class="no">第 ${no(i)} 题</span>
        <span class="tag blue">${MNAME[q.m]}</span>
        <span class="tag">${esc(q.t)}</span>
        ${q.k && q.k !== q.t ? `<span class="tag">${esc(q.k)}</span>` : ''}
        ${multi ? '<span class="tag">多选</span>' : ''}
      </div>
      <div class="stem" data-sp="stem">${q.s.replace(/\n/g, '<br>')}</div>
      <div class="opts${twoCol ? ' two-col' : ''}" id="opts">
        ${q.o.map((o, k) => {
          const L = q.L[k] || LETTERS[k];
          let cls = 'opt';
          if (judged) {
            cls += ' locked';
            if (q.a.includes(L)) cls += ' right';
            else if (sel.includes(L)) cls += ' wrong';
          } else if (sel.includes(L)) cls += ' sel';
          const mark = judged ? (q.a.includes(L) ? '正确答案' : (sel.includes(L) ? '你选的' : '')) : '';
          const plain = !o || o.replace(/<[^>]+>/g, '').trim() === L;
          return `<button class="${cls}" data-l="${L}" data-sp="opt-${L}"><span class="k">${L}</span><span class="v">${plain ? '<i class="muted">（见图）</i>' : o}</span>${mark ? `<span class="mark">${mark}</span>` : ''}</button>`;
        }).join('')}
      </div>
      ${multi && !judged ? `<div class="row" style="margin-top:14px"><button class="btn primary" id="ok"></button><span class="muted" style="font-size:12px">多选题：选完点确认</span></div>` : ''}
      ${judged ? expHtml(i, q, sel) : ''}
      <div class="kbd">快捷键：A–H 选择 · ← → 翻页 · 空格下一题</div>
    </div>`;
    wrapWide(box);
    const optsEl = $('#opts', box);
    if (twoCol && optsEl) {
      const imgs = $$('img', optsEl);
      if (imgs.length) {
        const checkWide = () => {
          if (!optsEl.isConnected || !optsEl.classList.contains('two-col')) return;
          const colW = optsEl.clientWidth > 0 ? (optsEl.clientWidth - 10) / 2 - 58 : 0;
          const tooWide = imgs.some(im => {
            const nw = im.naturalWidth, nh = im.naturalHeight;
            if (!nw || !nh) return false;
            if (nw > 420 && nw / nh > 2.5) return true;
            if (colW > 120 && nw > colW * 1.85 && nw / nh > 2.0) return true;
            return false;
          });
          if (tooWide) optsEl.classList.remove('two-col');
        };
        imgs.forEach(im => {
          if (!im.complete) im.addEventListener('load', checkWide, { once: true });
        });
        checkWide();
      }
    }
    const syncOk = () => { const b = $('#ok'); if (b) { const s = RUN.ans[i] || ''; b.textContent = s ? `确认答案（${s}）` : '确认答案'; b.disabled = !s; } };
    syncOk();
    drawBars();

    $$('.opt', box).forEach(b => b.onclick = () => choose(i, q, b.dataset.l));
    const okb = $('#ok'); if (okb) okb.onclick = () => { if (instant) judge(i, q); else go(i + 1); };
    $$('.rchip', box).forEach(b => b.onclick = () => {
      const qid = b.dataset.qid;
      const old = (Store.wrong()[qid] || {}).reason || '';
      const next = old === b.dataset.reason ? '' : b.dataset.reason;
      Store.setWrongReason(qid, next);
      $$('.rchip', box).forEach(el => el.classList.toggle('on', el.dataset.reason === next));
      toast(next ? `已标记错因：${next}` : '已取消错因标签');
    });
    const rnote = $('#rnote', box);
    if (rnote) {
      const saveNote = () => {
        const qid = rnote.dataset.qid;
        const val = rnote.value.trim();
        const rec = Store.wrong()[qid] || {};
        if (val === (rec.note || '')) return;
        Store.setWrongReason(qid, rec.reason || '', val);
        toast(val ? '错题备注已保存' : '已清空错题备注');
      };
      rnote.onblur = saveNote;
      rnote.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); rnote.blur(); } };
    }
    Scratchpad.mount($('.qcard', box), q.id);
  }

  const expHtml = (i, q, sel) => {
    const right = sel === q.a;
    const wRec = !right && sel ? Store.wrong()[q.id] : null;
    const reasonHtml = wRec ? `<div class="reason-box">
      <div class="reason-bar" data-qid="${q.id}">
        <span class="rlbl">错因标签（可选）</span>
        ${WRONG_REASONS.map(r => `<button type="button" class="rchip ${wRec.reason === r ? 'on' : ''}" data-reason="${esc(r)}" data-qid="${q.id}">${esc(r)}</button>`).join('')}
      </div>
      <input id="rnote" class="rnote" type="text" maxlength="120" data-qid="${q.id}" value="${esc(wRec.note || '')}" placeholder="补充一句错题备注（可选，回车或失焦自动保存）" />
    </div>` : '';
    return `<div class="exp">
      <div class="eh"><b>${right ? '✓ 回答正确' : (sel ? '✗ 回答错误' : '○ 未作答')}</b>
        <span class="ans">正确答案 <b class="${right ? '' : 'no'}">${q.a}</b>${sel && !right ? ` · 你的答案 <b class="no">${sel}</b>` : ''}</span>
        ${RUN.qSec[i] >= 0.5 ? `<span class="spent">本题用时 ${hhmmss(Math.round(RUN.qSec[i]) * 1000)}</span>` : ''}</div>
      ${reasonHtml}
      <div class="body" data-sp="exp">${q.e ? q.e.replace(/\n/g, '<br>') : '<i class="muted">（本题无解析）</i>'}</div>
    </div>`;
  };
  // 判分后把解析标题带进视野，题目本身不跳走
  function revealExp() {
    const eh = $('.exp .eh', box);
    if (!eh) return;
    const p = pane.getBoundingClientRect();
    const over = eh.getBoundingClientRect().bottom - p.bottom + Math.min(150, p.height * 0.35);
    if (over > 0) pane.scrollTop += over;
  }

  /* ---- 作答 ---- */
  // i、q 是选项所在的那道题，不读当前题号，避免切题瞬间记错
  function choose(i, q, L) {
    if (!cur || cur.i !== i || !fresh() || RUN.judged[i]) return;
    const multi = q.a.length > 1;
    if (multi) {
      const set = new Set((RUN.ans[i] || '').split('').filter(Boolean));
      set.has(L) ? set.delete(L) : set.add(L);
      RUN.ans[i] = [...set].sort().join('');
    } else RUN.ans[i] = L;
    stamp(RUN, i);
    if (!saveRun(true)) { leaveGone(); return; }
    if (!multi && instant) { judge(i, q); return; }
    $$('.opt', box).forEach(b => b.classList.toggle('sel', RUN.ans[i].includes(b.dataset.l)));
    const okb = $('#ok');
    if (okb) { okb.textContent = RUN.ans[i] ? `确认答案（${RUN.ans[i]}）` : '确认答案'; okb.disabled = !RUN.ans[i]; }
    drawBars();
  }

  function judge(i, q) {
    const sel = RUN.ans[i] || '';
    if (!sel) { toast('请先选择答案'); return; }
    tick();
    if (!fresh() || RUN.judged[i]) return;
    const ok = sel === q.a;
    RUN.judged[i] = true;
    RUN.res[i] = ok ? 1 : 0;
    Store.addLog(buildLogEntry(q, RUN.locs[i], sel, ok, RUN.qSec[i], runMode, RUN.paper, Date.now()));
    if (Store.markWrong(q, RUN.locs[i], ok)) toast(`连续做对 ${WRONG_CLEAR} 次，已移出错题本`);
    else if (ok && Store.wrong()[q.id]) toast('答对了，再对 1 次移出错题本');
    const allJudged = RUN.locs.every((_, idx) => !!RUN.judged[idx]);
    saveRun(true); syncNav(); draw().then(revealExp);
    GhSync.noteAnswered(false);
    if (allJudged) finish().then(done => { if (done && RUN) { drawBars(); toast('全部做完，可以查看报告了'); } });
  }

  // 交卷 / 结束：判掉还没判的、写作答记录和错题本、记入历史。成功返回 true；重复调用无副作用
  let finishing = false;
  async function finish() {
    const run = RUN;
    if (run.done || finishing) return false;
    finishing = true;
    try {
      tick();
      if (!fresh()) return false;
      const need = () => run.locs.map((_, i) => i).filter(i => !run.judged[i] && run.ans[i]), got = new Map();
      const mods = await modsOf(run.locs);
      let todo = need();
      while (todo.some(i => !got.has(i))) {      // 取题时别处可能又做了几题，取齐为止
        const miss = todo.filter(i => !got.has(i));
        (await getQs(miss.map(i => run.locs[i]))).forEach((q, k) => got.set(miss[k], q));
        if (RUN !== run || !fresh()) return false;
        todo = need();
      }
      // 从这里到写完不再等待，别的标签页插不进来
      const now = Math.max(Date.now(), (run.ts || 0) + 1, (run.rs || 0) + 1, (run.t0 || 0) + 1);
      Store.addLogs(todo.map((i, k) => {
        const q = got.get(i), ok = run.ans[i] === q.a;
        run.res[i] = ok ? 1 : 0;
        // 记作答那一刻的时间：同一份答案即使被交了两次，合并后也只算一条
        return buildLogEntry(q, run.locs[i], run.ans[i], ok, run.qSec[i], runMode, run.paper, Math.min(run.at[i] || now, now + k));
      }));
      todo.forEach(i => Store.markWrong(got.get(i), run.locs[i], run.res[i] === 1));
      run.locs.forEach((_, i) => { run.judged[i] = true; });
      const e = resultOf(run, mods, now);
      run.done = true; run.ts = now;
      run.report = reportHash(isPaper ? { pid: run.paper, ts: now } : { ts: now });
      if (isPaper) {
        Store.addPaperHistory({ pid: run.paper, ...e });
        const pp = Store.paperP();
        LS.set('paper', { ...pp, [run.paper]: mergePaperRec(paperRec(run), pp[run.paper]) });
        Sync.touch();
      } else {
        Store.addDrillHistory({ mode: runMode, filter: run.filter || null, rid: run.id, ...e, locs: run.locs });
        // 成绩没存稳之前，未完成的那份先留着
        if (storageSafe()) Runs.drop(run.id); else Held.after.push(() => Runs.drop(run.id));
      }
      saveRun(); syncNav();
      if (isPaper) GhSync.scheduleAutoSync('paper_submit', { immediate: true });
      else GhSync.noteAnswered(true);
      if (!storageSafe() && !await settled()) toast('成绩还没存进这台设备，请先导出备份');
      return true;
    } catch (e) {
      console.error(e);
      toast(`${verb}失败，请检查网络后再试，作答已保存`);
      return false;
    } finally { finishing = false; }
  }

  /* ---- 顶栏、底栏、答题卡 ---- */
  function drawBars() {
    const i = RUN.idx, answered = RUN.locs.filter((_, k) => RUN.ans[k]).length;
    $('#pos').textContent = `${i + 1}/${total}`;
    $('#pbar').style.width = (answered / total * 100).toFixed(1) + '%';
    $('#cardn').textContent = `答题卡 ${answered}/${total}`;
    $('#prev').disabled = i === 0;
    const last = i === total - 1;
    $('#next').disabled = last && isReview;
    $('#next').classList.toggle('strong', last && !isReview);
    $('#nextt').textContent = !last || isReview ? '下一题' : RUN.done ? '看报告' : verb;
    $('#mark').setAttribute('aria-pressed', !!RUN.mark[i]);
    $('#mark span').textContent = RUN.mark[i] ? '已存疑' : '存疑';
    const on = !!(cur && Store.star()[cur.q.id]);
    $('#star').textContent = on ? '★ 已收藏' : '☆ 收藏';
    $('#star').classList.toggle('on', on);
    $('#star').disabled = !cur;
  }

  async function openSheet(filter = 'all') {
    const mods = await modsOf(RUN.locs).catch(() => RUN.locs.map(() => ''));
    if (!RUN || !box.isConnected) return;
    const isBad = i => RUN.res[i] === 0;
    const F = { all: ['全部', () => true], un: ['未答', i => !RUN.ans[i]], mark: ['存疑', i => !!RUN.mark[i]] };
    if (Object.values(RUN.res).includes(0)) F.bad = ['答错', isBad];
    const el = openLayer('sheet', '');
    const body = $('.layer-box', el);
    body.setAttribute('aria-label', '答题卡');
    const render = () => {
      const idx = RUN.locs.map((_, i) => i), pass = idx.filter(F[filter][1]);
      const groups = [];
      for (const i of idx) {      // 保持做题顺序，模块变了就另起一组
        const g = groups.find(x => x.m === mods[i]);
        g ? g.all.push(i) : groups.push({ m: mods[i], all: [i] });
      }
      body.innerHTML = `
        <div class="sh-head"><b>答题卡</b><span>已答 ${idx.filter(i => RUN.ans[i]).length}/${total}</span><button class="rbtn" data-x aria-label="关闭答题卡">✕</button></div>
        <div class="chips sh-f">${Object.entries(F).map(([k, [t, fn]]) => `<button class="chip ${k === filter ? 'on' : ''}" data-f="${k}">${t}<span class="c">${idx.filter(fn).length}</span></button>`).join('')}</div>
        <div class="sh-body">
          ${pass.length ? groups.map(g => {
            const show = g.all.filter(F[filter][1]);
            return show.length ? `<h5>${esc(MNAME[g.m] || '题目')}<span>已答 ${g.all.filter(i => RUN.ans[i]).length}/${g.all.length}</span></h5>
            <div class="nums">${show.map(i => {
              const st = RUN.res[i] === 1 ? 'ok' : isBad(i) ? 'no' : RUN.ans[i] ? 'done' : '';
              const lbl = { ok: '答对', no: '答错', done: '已答', '': '未答' }[st];
              return `<button class="${st} ${i === RUN.idx ? 'cur' : ''} ${RUN.mark[i] ? 'mk' : ''}" data-i="${i}" aria-label="第 ${no(i)} 题，${lbl}${RUN.mark[i] ? '，存疑' : ''}">${no(i)}</button>`;
            }).join('')}</div>` : '';
          }).join('') : `<p class="muted sh-none">${filter === 'mark' ? '没有标记存疑的题' : filter === 'un' ? '全部做完了' : '没有答错的题'}</p>`}
        </div>
        <div class="sh-foot">
          <span class="legend"><i class="done"></i>已答<i class="ok"></i>答对<i class="no"></i>答错<i class="mk"></i>存疑</span>
          ${isReview ? '' : `<button class="btn primary" data-submit>${RUN.done ? '查看报告' : verb}</button>`}
        </div>`;
    };
    render();
    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.f) { filter = b.dataset.f; render(); }
      else if (b.dataset.i != null) { el.close(); go(+b.dataset.i); }
      else if ('submit' in b.dataset) { el.close(); submit(); }
      else if ('x' in b.dataset) el.close();
    });
    $('.nums .cur', body)?.scrollIntoView({ block: 'center' });
  }

  function go(i) {
    if (i < 0 || i >= total || i === RUN.idx) return;
    tick();
    if (!fresh()) return;
    RUN.idx = i; RUN.nav = Date.now();
    saveRun();
    draw();
    retryImgs(matPane);
  }
  const next = () => { if (RUN.idx < total - 1) go(RUN.idx + 1); else if (!isReview) submit(); };

  $('#prev').onclick = () => go(RUN.idx - 1);
  $('#next').onclick = next;
  $('#card').onclick = () => openSheet();
  $('#pad').onclick = () => Scratchpad.toggle();
  $('#mark').onclick = () => {
    if (!fresh()) return;
    const i = RUN.idx;
    RUN.mark[i] ? delete RUN.mark[i] : RUN.mark[i] = 1;
    stamp(RUN, 'm' + i);
    fresh(true);
  };
  $('#star').onclick = () => {
    if (!cur) return;
    const on = Store.toggleStar(cur.q, RUN.locs[cur.i]);
    toast(on ? '已收藏' : '已取消收藏'); syncNav(); drawBars();
  };

  /* ---- 分屏拖动 ---- */
  const bar = $('#rsplit');
  const setRatio = (r, save) => {
    const key = wideRow() ? 'splitRow' : 'splitCol';
    r = Math.max(20, Math.min(75, r));
    main.style.setProperty(wideRow() ? '--mat-w' : '--mat-h', r + '%');
    bar.setAttribute('aria-valuenow', Math.round(r));
    bar.dataset.r = r;
    if (save) LS.set('ui', { ...uiPref(), [key]: Math.round(r * 10) / 10 });
  };
  const ui = uiPref();
  if (ui.splitRow) main.style.setProperty('--mat-w', ui.splitRow + '%');
  if (ui.splitCol) main.style.setProperty('--mat-h', ui.splitCol + '%');
  const ratioNow = () => { const p = uiPref(); return wideRow() ? p.splitRow || 50 : p.splitCol || 42; };
  bar.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { bar.setPointerCapture(e.pointerId); } catch (err) {}
    bar.classList.add('on');
    const move = ev => {
      const r = main.getBoundingClientRect();
      setRatio(wideRow() ? (ev.clientX - r.left) / r.width * 100 : (ev.clientY - r.top) / r.height * 100);
    };
    const up = () => {
      bar.classList.remove('on');
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      if (bar.dataset.r) setRatio(+bar.dataset.r, true);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
  bar.addEventListener('keydown', e => {
    const d = { ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    setRatio(ratioNow() + d, true);
  });

  /* ---- 双击题面/材料空白区快速启停草稿板（仅手指/鼠标，排除笔写与交互控件） ---- */
  const NO_DBL = 'button, a, input, textarea, select, label, summary, .opt, .rchip, .rsplit, .sp-bar, .layer';
  let tapDown = null, lastTap = null;
  const resetTap = () => { tapDown = null; };
  main.addEventListener('pointerdown', e => {
    if (paused || e.isPrimary === false || e.pointerType === 'pen') { resetTap(); lastTap = null; return; }
    if (e.pointerType === 'mouse' && e.button !== 0) { resetTap(); return; }
    if (Scratchpad.activePointerId != null || Date.now() - Scratchpad.penAt < 500) { resetTap(); lastTap = null; return; }
    if (e.target && e.target.closest && e.target.closest(NO_DBL)) { resetTap(); lastTap = null; return; }
    tapDown = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, type: e.pointerType || 'mouse' };
  });
  main.addEventListener('pointercancel', resetTap);
  pane.addEventListener('scroll', resetTap, { passive: true });
  matPane.addEventListener('scroll', resetTap, { passive: true });
  main.addEventListener('pointerup', e => {
    const d = tapDown;
    tapDown = null;
    if (!d || paused || e.pointerType === 'pen' || e.pointerId !== d.id) return;
    if (Scratchpad.activePointerId != null || Date.now() - Scratchpad.penAt < 500) { lastTap = null; return; }
    if (e.target && e.target.closest && e.target.closest(NO_DBL)) { lastTap = null; return; }
    const now = Date.now();
    if (now - d.t > 280 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 18) { lastTap = null; return; }
    if (lastTap && lastTap.type === d.type && (now - lastTap.t) >= 35 && (now - lastTap.t) <= 360
        && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) <= 28) {
      lastTap = null;
      try { const sel = getSelection(); if (sel && !sel.isCollapsed) sel.removeAllRanges(); } catch (err) {}
      Scratchpad.toggle();
    } else {
      lastTap = { x: e.clientX, y: e.clientY, t: now, type: d.type };
    }
  });

  /* ---- 左右滑动切题：让开书写、横向滚动、系统边缘返回和文字选择 ---- */
  let sw = null;
  const canScrollX = el => {
    for (; el && el !== main; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  };
  main.addEventListener('touchstart', e => {
    sw = null;
    const t = e.touches[0];
    if (e.touches.length !== 1 || t.touchType === 'stylus' || Scratchpad.busyWriting()) return;
    if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
    if (e.target.closest('input, textarea, .rsplit') || canScrollX(e.target)) return;
    sw = { x: t.clientX, y: t.clientY, t: Date.now() };
  }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (!sw) return;
    const t = e.touches[0], dx = Math.abs(t.clientX - sw.x), dy = Math.abs(t.clientY - sw.y);
    if (e.touches.length !== 1 || (dy > 14 && dy > dx)) sw = null;
  }, { passive: true });
  main.addEventListener('touchcancel', () => { sw = null; }, { passive: true });
  main.addEventListener('touchend', e => {
    const s = sw; sw = null;
    if (!s || Scratchpad.busyWriting() || !getSelection().isCollapsed) return;
    const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Date.now() - s.t > 700 || Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    go(RUN.idx + (dx < 0 ? 1 : -1));
  }, { passive: true });

  document.onkeydown = e => {
    const tag = (e.target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || $('.layer') || paused) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;   // 复制、浏览器快捷键不能当成作答
    const k = e.key.toUpperCase();
    if (k.length === 1 && LETTERS.includes(k)) {
      if (!cur || cur.q.L.indexOf(k) < 0) return;
      e.preventDefault(); choose(cur.i, cur.q, k);
      return;
    }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(RUN.idx - 1); }
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); go(RUN.idx + 1); }
    if (e.key === 'Enter' && tag !== 'BUTTON') { const b = $('#ok'); if (b) b.click(); }
  };

  await draw();
});

/* ---------------- 成绩报告 ---------------- */
function openReview(e, idxs, at) {
  const ans = e.ans.split(','), secs = (e.secs || '').split(','), mk = new Set((e.mark || '').split(',').filter(Boolean).map(Number));
  const pick = fn => Object.fromEntries(idxs.map((i, k) => [k, fn(i)]).filter(x => x[1] != null && x[1] !== ''));
  RUN = normalizeRun({
    kind: 'review', mode: 'review', title: e.title, locs: idxs.map(i => e.locs[i]), nos: idxs.map(i => i + 1),
    idx: Math.max(0, idxs.indexOf(at)), done: true, from: location.hash,
    ans: pick(i => ans[i]), res: pick(i => (e.res[i] === '-' ? null : Number(e.res[i]))), judged: pick(() => true),
    qSec: pick(i => Number(secs[i]) || null), mark: pick(i => (mk.has(i) ? 1 : null)),
  });
  saveRun(); openRun();
}
route(/^\/report$/, async (v, m, q) => {
  const e = await findResult(q);
  if (!e) { v.innerHTML = '<div class="empty"><p>没有找到这次练习的成绩</p><a class="btn primary" href="#/history">练习历史</a></div>'; return; }
  const full = !!(e.locs && e.ans != null && e.res), all = full ? e.locs.map((_, i) => i) : [];
  const bad = all.filter(i => e.res[i] === '0'), un = all.filter(i => e.res[i] === '-');
  const answered = answeredOf(e), left = e.total - answered, sec = resultSec(e);
  const mods = Object.entries(e.byModule || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const gm = full ? await modsOf(e.locs) : [];
  const back = e.pid != null ? '#/paper/' + e.pid : e.mode === 'wrong' ? '#/wrong' : '#/history';
  v.innerHTML = `
  <div class="pbar"><a class="btn ghost sm" href="${back}">← ${e.pid != null ? '返回试卷' : e.mode === 'wrong' ? '返回错题本' : '练习历史'}</a>
    <div class="ttl">${esc(e.title)}</div><div class="spacer"></div><div class="meta">${dateText(e.ts)}</div></div>
  <div class="card rep-top">
    <div class="big-res"><b>${e.correct}</b><span>/ ${e.total} 题答对</span></div>
    <div class="cells">
      <div><b id="repAcc">${answered ? pct(e.correct, answered) + '%' : '—'}</b><span>正确率（只算已答的 ${answered} 题）</span></div>
      <div><b>${left}</b><span>未答</span></div>
      <div><b>${sec ? secText(sec) : '—'}</b><span>用时</span></div>
      <div><b>${sec && answered ? Math.round(sec / answered) + ' 秒' : '—'}</b><span>平均每题</span></div>
    </div>
    ${full ? `<div class="row rep-acts">
      <button class="btn primary" id="vBad" ${bad.length ? '' : 'disabled'}>只看错题（${bad.length}）</button>
      <button class="btn" id="vAll">全部解析</button>
      ${un.length ? `<button class="btn" id="vUn">未答题（${un.length}）</button>` : ''}
    </div>` : ''}
  </div>
  ${mods.length ? `<div class="sec-title"><h3>分模块成绩</h3><span>正确率按已答的题计算</span></div>
  <div class="card tbl"><table>
    <thead><tr><th>模块</th><th>答对/题数</th><th>未答</th><th>正确率</th><th>用时</th></tr></thead>
    <tbody>${mods.map(([c, b]) => {
      const a = b.answered ?? b.total;
      return `<tr><td><i style="background:${MCOLOR[c] || '#8d97a6'}"></i>${esc(b.name || MNAME[c] || c)}</td><td>${b.correct}/${b.total}</td><td>${b.total - a || '—'}</td><td>${a ? pct(b.correct, a) + '%' : '—'}</td><td>${b.sec ? hhmmss(b.sec * 1000) : '—'}</td></tr>`;
    }).join('')}</tbody>
  </table></div>` : ''}
  ${full ? `<div class="sec-title"><h3>逐题结果</h3><span class="legend"><i class="ok"></i>答对<i class="no"></i>答错<i class="un"></i>未答</span></div>
  <div class="card rep-nums">${[...new Set(gm)].map(c => `<h5>${esc(MNAME[c] || '题目')}</h5><div class="nums">${all.filter(i => gm[i] === c).map(i => {
    const st = { 1: ['ok', '答对'], 0: ['no', '答错'], '-': ['', '未答'] }[e.res[i]];
    return `<button class="${st[0]}" data-i="${i}" aria-label="第 ${i + 1} 题，${st[1]}">${i + 1}</button>`;
  }).join('')}</div>`).join('')}</div>`
    : '<div class="card rep-none">这是旧版本留下的记录，当时没有保存逐题答案，所以只能看总成绩。</div>'}`;
  if (!full) return;
  $('#vBad').onclick = () => openReview(e, bad);
  $('#vAll').onclick = () => openReview(e, all);
  if ($('#vUn')) $('#vUn').onclick = () => openReview(e, un);
  $('.rep-nums', v).onclick = ev => { const b = ev.target.closest('button'); if (b) openReview(e, all, +b.dataset.i); };
});

/* ---------------- 练习历史 ---------------- */
function histRow(e) {
  const a = answeredOf(e), sec = resultSec(e);
  return `<a class="hitem" href="${reportHash(e)}">
    <div class="ht"><b>${esc(e.title || '练习')}</b><span>${dateText(e.ts)}${sec ? ' · 用时 ' + secText(sec) : ''}${a < e.total ? ` · 未答 ${e.total - a}` : ''}</span></div>
    <div class="hr"><b>答对 ${e.correct}/${e.total}</b><span>${a ? '正确率 ' + pct(e.correct, a) + '%' : '未作答'}</span></div></a>`;
}
route(/^\/history$/, async v => {
  const doing = await unfinished();
  const done = [...Store.paperHistory(), ...Store.drillHistory().map(x => ({ ...x, pid: undefined }))].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  let shown = 50;
  v.innerHTML = `<h1 class="pg">练习历史</h1>
  <p class="sub">没做完的可以接着做；做完的点开看报告和解析。</p>
  <div class="sec-title"><h3>进行中</h3><span>${doing.length ? '没做完的专项只存在这台设备上，套卷进度会随云同步' : ''}</span></div>
  ${doing.length ? `<div class="hlist">${doing.map(x => `<div class="hitem">
    <div class="ht"><b>${esc(x.title)}</b><span>${dateText(x.ts)} · 做到第 ${x.idx + 1} 题，已答 ${x.answered}/${x.total}</span></div>
    <div class="row">${x.type === 'drill' ? `<button class="btn ghost" data-del="${esc(x.id)}">删除</button>` : ''}<button class="btn primary" data-go="${esc(x.id)}" data-type="${x.type}">继续</button></div></div>`).join('')}</div>`
    : '<div class="card rep-none">没有未完成的练习</div>'}
  <div class="sec-title"><h3>已完成</h3><span>${done.length} 次</span></div>
  <div id="doneList"></div>`;
  const drawDone = () => {
    $('#doneList').innerHTML = done.length ? `<div class="hlist">${done.slice(0, shown).map(histRow).join('')}</div>
      ${done.length > shown ? '<button class="btn" id="more" style="margin:14px auto 0;display:flex">显示更多</button>' : ''}` : '<div class="card rep-none">还没有完成过练习</div>';
    if ($('#more')) $('#more').onclick = () => { shown += 50; drawDone(); };
  };
  drawDone();
  $$('[data-go]', v).forEach(b => b.onclick = () => resumeAny(b.dataset.type, b.dataset.go));
  $$('[data-del]', v).forEach(b => b.onclick = async () => {
    const r = await ask('删除这份未完成的练习？', '已判过的题仍保留在作答记录和错题本里。', [['', '取消'], ['ok', '删除', 'danger']]);
    if (r === 'ok') { Runs.drop(b.dataset.del); nav(); }
  });
});

/* ---------------- AI分析（每日 / 每周 / 每月） ---------------- */
route(/^\/ai$/, async (v, m, q) => {
  const AI = window.AIAnalysis;
  if (!AI) {
    v.innerHTML = '<div class="empty"><p>AI分析模块未加载，请刷新页面重试。</p></div>';
    return;
  }

  const allEntries = AI.collectAllEntries({
    log: Store.log(),
    drillHistory: Store.drillHistory(),
    paperHistory: Store.paperHistory(),
    wrong: Store.wrong(),
  });
  const wrongMap = Store.wrong();

  const initMode = ['day', 'week', 'month'].includes(q.get('mode')) ? q.get('mode') : 'day';
  const state = {
    mode: initMode,
    periodKey: q.get('p') || '',
    report: null,
    detailIdx: -1,
    savedScrollY: 0,
    detailEl: null,
    keyHandler: null,
    drawSeq: 0,
    detailSeq: 0,
    alive: true,
    shardDegraded: false,
  };

  function defaultPeriodFor(mode) {
    const list = AI.listAvailablePeriods(allEntries, mode);
    if (list.length) return list[0];
    return AI.periodKeyOf(todayKey(), mode);
  }

  if (!state.periodKey) state.periodKey = defaultPeriodFor(state.mode);

  // 为当前周期内的记录补齐 loc 并按分片级容错加载题库分片
  async function loadPeriodQuestions(entries, mode, periodKey) {
    const sub = entries.filter(e => AI.periodKeyOf(e.d, mode) === periodKey);
    let degraded = false;
    const needLookupIds = sub.filter(e => e.loc == null && e.id != null);
    if (needLookupIds.length) {
      try {
        const idx = await D.index();
        const idToLoc = new Map();
        for (const e of needLookupIds) {
          if (!idToLoc.has(e.id)) {
            const pos = idx.qids.indexOf(Number(e.id));
            if (pos >= 0) idToLoc.set(e.id, idx.locs[pos]);
          }
        }
        for (const e of needLookupIds) {
          if (idToLoc.has(e.id)) e.loc = idToLoc.get(e.id);
        }
      } catch (err) {
        degraded = true;
      }
    }
    const locs = [...new Set(sub.map(e => e.loc).filter(l => l != null && Number.isInteger(l) && l >= 0))];
    const qByLoc = new Map();
    if (locs.length) {
      const shardIds = [...new Set(locs.map(l => Math.floor(l / SHARD)))];
      const settled = await Promise.allSettled(shardIds.map(k => D.shard(k)));
      const shardMap = new Map();
      settled.forEach((res, i) => {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          shardMap.set(shardIds[i], res.value);
        } else {
          degraded = true;
        }
      });
      for (const loc of locs) {
        const arr = shardMap.get(Math.floor(loc / SHARD));
        const qObj = arr && arr[loc % SHARD];
        if (qObj) qByLoc.set(loc, qObj);
      }
    }
    return { qByLoc, degraded };
  }

  function deltaBadge(cur, prev, unit, invertGood) {
    if (prev == null) return '<span class="ai-delta flat">首期</span>';
    if (cur == null) return '';
    const diff = cur - prev;
    if (diff === 0) return '<span class="ai-delta flat">较上期持平</span>';
    const good = invertGood ? diff < 0 : diff > 0;
    const cls = good ? 'up' : 'down';
    const sign = diff > 0 ? '+' : '';
    if (invertGood) {
      return `<span class="ai-delta ${cls}">较上期${diff < 0 ? '快' : '慢'} ${Math.abs(diff)} ${unit}</span>`;
    }
    return `<span class="ai-delta ${cls}">较上期 ${sign}${diff}${unit}</span>`;
  }

  function renderRhythmCard(rhythm) {
    const bars = rhythm.bars || [];
    const maxTotal = Math.max(1, ...bars.map(b => b.total));
    if (rhythm.kind === 'mod') {
      return `<div class="card ai-card">
        <div class="ai-card-head"><h3>${esc(rhythm.title)}</h3><span>${esc(rhythm.subtitle)}</span></div>
        <div class="ai-mod-bars">
          ${bars.map(b => {
            const acc = b.answered ? pct(b.correct, b.answered) : 0;
            const w = Math.max(4, Math.round((b.total / maxTotal) * 100));
            const color = MCOLOR[b.key] || '#3b6cf6';
            return `<div class="ai-mod-row">
              <div class="ai-mod-name"><i style="background:${color}"></i>${esc(b.label)}</div>
              <div class="ai-mod-track"><b style="width:${w}%;background:${color}"></b></div>
              <div class="ai-mod-val">${b.total} 题 · ${b.answered ? acc + '%' : '仅跳过'}</div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
    }
    return `<div class="card ai-card">
      <div class="ai-card-head"><h3>${esc(rhythm.title)}</h3><span>${esc(rhythm.subtitle)}</span></div>
      <div class="ai-bars">
        ${bars.map(b => {
          const h = b.total ? Math.max(10, Math.round((b.total / maxTotal) * 100)) : 0;
          const acc = b.answered ? pct(b.correct, b.answered) : null;
          const tone = !b.total ? 'empty' : (acc == null ? 'skip' : (acc >= 75 ? 'ok' : acc >= 55 ? 'mid' : 'low'));
          return `<div class="ai-bar-col" title="${esc(b.label)}${b.sub ? ' ' + esc(b.sub) : ''}：${b.total} 题${acc != null ? '，正确率 ' + acc + '%' : (b.total ? '（仅跳过）' : '')}">
            <div class="ai-bar-num">${b.total || ''}</div>
            <div class="ai-bar-track"><i class="${tone}" style="height:${h}%"></i></div>
            <div class="ai-bar-lbl">${esc(b.label)}</div>
            ${b.sub ? `<div class="ai-bar-sub">${esc(b.sub)}</div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderWeaknessSection(weaknesses) {
    if (!weaknesses.length) return '';
    return `<div class="sec-title"><h3>薄弱点排行</h3><span>按子题型汇总，综合错误率、耗时与反复出错排序</span></div>
    <div class="card tbl ai-weak-tbl">
      <table>
        <thead>
          <tr>
            <th>子题型</th>
            <th>题量</th>
            <th>答对/已答</th>
            <th>跳过</th>
            <th>正确率</th>
            <th>单题均时</th>
            <th>状态</th>
          </tr>
        </thead>
        <tbody>
          ${weaknesses.map(w => {
            const accCls = w.answered ? (w.accuracy < 60 ? 'bad' : w.accuracy < 75 ? 'warn' : 'ok') : 'muted';
            return `<tr>
              <td>
                <div class="ai-wk-title"><i style="background:${MCOLOR[w.mod] || '#8d97a6'}"></i><b>${esc(w.type)}</b></div>
                <div class="ai-wk-sub">${esc(w.modName)}</div>
              </td>
              <td>${w.total}</td>
              <td>${w.correct}/${w.answered}</td>
              <td>${w.skipped || '—'}</td>
              <td><span class="ai-acc ${accCls}">${w.answered ? w.accuracy + '%' : '—'}</span></td>
              <td>${w.avgSec != null ? w.avgSec + ' 秒' : '—'}</td>
              <td>${w.flags.length ? w.flags.map(f => `<span class="tag ${f.includes('低') || f.includes('反复') ? 'red' : ''}">${esc(f)}</span>`).join(' ') : '<span class="tag green">稳定</span>'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderSuggestionsSection(suggestions) {
    if (!suggestions.length) {
      return `<div class="sec-title"><h3>针对性练习建议</h3><span>依据本周期客观数据生成</span></div>
      <div class="card ai-card ai-ok-note">本周期已答题型均未触发低正确率、跳过或明显超时预警，可继续保持现有节奏并做套卷限时训练。</div>`;
    }
    return `<div class="sec-title"><h3>针对性练习建议</h3><span>聚焦本周期薄弱题型，点击可直接进入对应专项</span></div>
    <div class="grid g2 ai-sugg-grid">
      ${suggestions.map(s => `<div class="card ai-sugg">
        <div class="ai-sugg-top">
          <span class="tag blue">${esc(s.modName)}</span>
          <h4>${esc(s.type)}</h4>
        </div>
        <div class="ai-sugg-ev">${esc(s.evidence)}</div>
        <div class="ai-sugg-plan">${esc(s.plan)}</div>
        <div class="ai-sugg-steps"><b>方法要点：</b>${esc(s.steps)}</div>
        <div class="ai-sugg-foot">
          <span class="ai-src">${esc(s.source)}</span>
          <a class="btn sm primary" href="${esc(s.drillHref)}">去专项练习</a>
        </div>
      </div>`).join('')}
    </div>`;
  }

  function renderReviewList(reviewItems) {
    if (!reviewItems.length) {
      return `<div class="sec-title"><h3>错题与跳过题复盘</h3><span>0 题</span></div>
      <div class="card ai-card ai-ok-note">本周期没有错题或跳过题。</div>`;
    }
    return `<div class="sec-title"><h3>错题与跳过题复盘</h3><span>共 ${reviewItems.length} 题，点击任意行查看原题与完整方法论</span></div>
    <div class="ai-rlist" id="aiRlist">
      ${reviewItems.map((item, i) => {
        const mColor = MCOLOR[item.m] || '#8d97a6';
        const statusTag = item.skipped
          ? '<span class="tag">已跳过</span>'
          : `<span class="tag red">选 ${esc(item.pick || '—')} / 正解 ${esc(item.ans || '—')}</span>`;
        const secStr = item.sec != null ? `${item.sec} 秒` : '—';
        const qidStr = item.id != null ? `#${item.id}` : (item.loc != null ? `位 ${item.loc}` : '—');
        const stemBrief = item.q ? AI.stripHtml(item.q.s).slice(0, 72) : '';
        return `<div class="card ai-rrow" data-ridx="${i}" tabindex="0" role="button">
          <div class="ai-rrow-head">
            <span class="ai-rno">${i + 1}</span>
            <span class="ai-rqid">${esc(qidStr)}</span>
            <span class="ai-rmod"><i style="background:${mColor}"></i>${esc(MNAME[item.m] || '其他')}</span>
            <span class="tag blue">${esc(item.det.label)}</span>
            ${item.det.corrected ? `<span class="ai-corr" title="已按题干特征校正，原标签：${esc(item.det.rawLabel)}">原标:${esc(item.det.rawLabel)}</span>` : ''}
            ${statusTag}
            <span class="ai-rsec">用时 ${esc(secStr)}</span>
            <button type="button" class="btn sm ai-view-btn" data-ridx="${i}">看原题</button>
          </div>
          ${stemBrief ? `<div class="ai-rstem">${esc(stemBrief)}${item.q && AI.stripHtml(item.q.s).length > 72 ? '…' : ''}</div>` : ''}
          <div class="ai-rmeta">
            <div><b>3 秒判型：</b>${esc(item.det.method.signal)}</div>
            <div><b>解法摘要：</b>${esc(item.det.method.steps)}</div>
            <div class="ai-rsrc">出处：${esc(item.det.method.source)}</div>
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }

  function closeDetail() {
    if (state.detailEl) {
      state.detailEl.remove();
      state.detailEl = null;
    }
    if (state.keyHandler) {
      document.removeEventListener('keydown', state.keyHandler, true);
      state.keyHandler = null;
    }
    state.detailIdx = -1;
    document.body.classList.remove('ai-detail-open');
    window.scrollTo(0, state.savedScrollY || 0);
  }

  async function openDetail(idx) {
    const report = state.report;
    if (!report || !report.reviewItems.length) return;
    const clamped = Math.max(0, Math.min(report.reviewItems.length - 1, idx));
    if (!state.detailEl) {
      state.savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
      const overlay = document.createElement('div');
      overlay.className = 'ai-detail-overlay';
      overlay.id = 'aiDetailOverlay';
      document.body.appendChild(overlay);
      document.body.classList.add('ai-detail-open');
      state.detailEl = overlay;
      state.keyHandler = e => {
        if (!state.detailEl || !state.detailEl.isConnected) return;
        const tag = (e.target && e.target.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeDetail();
        } else if (e.key === 'ArrowLeft' && state.detailIdx > 0) {
          e.preventDefault();
          openDetail(state.detailIdx - 1);
        } else if (e.key === 'ArrowRight' && state.detailIdx < report.reviewItems.length - 1) {
          e.preventDefault();
          openDetail(state.detailIdx + 1);
        }
      };
      document.addEventListener('keydown', state.keyHandler, true);
    }

    state.detailIdx = clamped;
    const reqDetailSeq = ++state.detailSeq;
    const item = report.reviewItems[clamped];
    const total = report.reviewItems.length;
    const overlay = state.detailEl;

    let q = item.q;
    let loadFailed = false;
    if (!q && item.loc != null) {
      try {
        q = await getQ(item.loc);
        item.q = q;
      } catch (err) {
        loadFailed = true;
      }
    }
    let mat = '';
    if (q) {
      try { mat = await getMat(q); } catch (err) { mat = ''; }
    }
    if (!state.alive || reqDetailSeq !== state.detailSeq || !state.detailEl || !state.detailEl.isConnected) return;
    const det = item.det;
    const method = det.method;
    const ans = item.ans || (q ? q.a : '');
    const pick = item.skipped ? '' : (item.pick || '');

    overlay.innerHTML = `<div class="ai-detail-shell" role="dialog" aria-modal="true" aria-label="原题与方法论复盘">
      <div class="ai-detail-bar">
        <button type="button" class="btn sm" id="aiBackBtn">← 返回AI分析</button>
        <div class="ai-detail-ttl">
          <b>${esc(det.label)}</b>
          <span>第 ${clamped + 1} / ${total} 题${item.id != null ? ' · #' + item.id : ''}</span>
        </div>
        <div class="spacer"></div>
        <div class="ai-detail-nav">
          <button type="button" class="btn sm" id="aiPrevBtn" ${clamped <= 0 ? 'disabled' : ''}>上一题</button>
          <button type="button" class="btn sm" id="aiNextBtn" ${clamped >= total - 1 ? 'disabled' : ''}>下一题</button>
        </div>
      </div>
      <div class="ai-detail-body" id="aiDetailBody">
        <div class="ai-detail-inner">
          <section class="card ai-method-box">
            <div class="ai-method-head">
              <span class="tag blue">${esc(MNAME[item.m] || '行测')}</span>
              <h4>${esc(det.label)}</h4>
              ${det.corrected ? `<span class="ai-corr">原标签：${esc(det.rawLabel)}</span>` : ''}
              <span class="spacer"></span>
              ${item.skipped ? '<span class="tag">已跳过</span>' : `<span class="tag red">所选 ${esc(pick || '—')} · 正解 ${esc(ans || '—')}</span>`}
              ${item.sec != null ? `<span class="tag">用时 ${item.sec} 秒</span>` : ''}
            </div>
            <div class="ai-method-grid">
              <div><b>3 秒判型信号</b><p>${esc(method.signal)}</p></div>
              <div><b>标准解法步骤</b><p>${esc(method.steps)}</p></div>
              <div><b>方法论出处</b><p>${esc(method.source)}</p></div>
            </div>
            <details class="ai-method-details">
              <summary>展开方法论详情（排查清单与步骤）</summary>
              <ul>${(method.details || []).map(d => `<li>${esc(d)}</li>`).join('')}</ul>
            </details>
          </section>

          <section class="card ai-qbox">
            <div class="ai-sec-lbl">原题与选项</div>
            ${q ? `
              ${mat ? `<div class="ai-mat">${mat}</div>` : ''}
              <div class="stem">${q.s.replace(/\n/g, '<br>')}</div>
              <div class="opts">
                ${q.o.map((o, k) => {
                  const L = (q.L && q.L[k]) || LETTERS[k];
                  const isAns = ans && ans.includes(L);
                  const isPick = pick && pick.includes(L);
                  let cls = 'opt locked';
                  if (isAns) cls += ' right';
                  else if (isPick) cls += ' wrong';
                  const mark = isAns && isPick ? '正解 / 所选' : isAns ? '正解' : isPick ? '所选' : '';
                  const plain = !o || o.replace(/<[^>]+>/g, '').trim() === L;
                  return `<div class="${cls}"><span class="k">${L}</span><span class="v">${plain ? '<i class="muted">（见图）</i>' : o}</span>${mark ? `<span class="mark">${mark}</span>` : ''}</div>`;
                }).join('')}
              </div>
            ` : `<p class="muted">${loadFailed ? '原题分片加载失败，请稍后重试。' : '未定位到该题的本地题库分片数据。'}</p>`}
          </section>

          <section class="card ai-expbox">
            <div class="ai-sec-lbl">原题解析</div>
            <div class="ai-exp-body">${q && q.e ? q.e.replace(/\n/g, '<br>') : `<i class="muted">${loadFailed ? '（原题分片加载失败，暂无法显示解析）' : '（本题无官方解析）'}</i>`}</div>
          </section>
        </div>
      </div>
    </div>`;

    const bodyEl = $('#aiDetailBody', overlay);
    wrapWide(bodyEl);
    retryImgs(bodyEl);
    bodyEl.scrollTop = 0;

    $('#aiBackBtn', overlay).onclick = closeDetail;
    $('#aiPrevBtn', overlay).onclick = () => { if (clamped > 0) openDetail(clamped - 1); };
    $('#aiNextBtn', overlay).onclick = () => { if (clamped < total - 1) openDetail(clamped + 1); };
  }

  // 离开 /ai 路由时自动清理覆盖层并终止旧异步渲染
  LEAVE = () => {
    state.alive = false;
    state.drawSeq++;
    state.detailSeq++;
    if (state.detailEl) {
      state.detailEl.remove();
      state.detailEl = null;
    }
    if (state.keyHandler) {
      document.removeEventListener('keydown', state.keyHandler, true);
      state.keyHandler = null;
    }
    document.body.classList.remove('ai-detail-open');
  };

  async function draw() {
    const seq = ++state.drawSeq;
    const reqMode = state.mode;
    const reqPeriod = state.periodKey;
    const periods = AI.listAvailablePeriods(allEntries, reqMode);
    const hasCurrent = periods.includes(reqPeriod);
    const latestKey = periods[0] || '';

    const modeTabs = [
      ['day', '每日AI分析'],
      ['week', '每周AI分析'],
      ['month', '每月AI分析'],
    ];

    const selectOpts = periods.length
      ? (hasCurrent ? periods : [state.periodKey, ...periods])
          .map(k => `<option value="${esc(k)}" ${k === state.periodKey ? 'selected' : ''}>${esc(AI.formatPeriodLabel(k, state.mode))}${periods.includes(k) ? '' : '（无记录）'}</option>`)
          .join('')
      : `<option value="${esc(state.periodKey)}" selected>${esc(AI.formatPeriodLabel(state.periodKey, state.mode))}（无记录）</option>`;

    v.innerHTML = `<div class="ai-page">
      <div class="ai-head">
        <div>
          <h1 class="pg">AI分析</h1>
          <p class="sub">基于本地作答记录与内置行测方法论库生成日、周、月薄弱点定位与错题解法复盘。</p>
        </div>
        <div class="ai-tabs" role="tablist">
          ${modeTabs.map(([k, lbl]) => `<button type="button" class="ai-tab ${state.mode === k ? 'on' : ''}" data-mode="${k}" role="tab" aria-selected="${state.mode === k}">${lbl}</button>`).join('')}
        </div>
      </div>

      <div class="card ai-pctrl">
        <button type="button" class="btn sm" id="aiPrevPeriod">上一期</button>
        <select id="aiPeriodSel" class="ai-psel" aria-label="选择分析周期">${selectOpts}</select>
        ${state.mode === 'day' ? `<input type="date" id="aiDatePick" class="ai-date" value="${esc(state.periodKey)}" aria-label="选择日期" />` : ''}
        <button type="button" class="btn sm" id="aiNextPeriod">下一期</button>
        ${latestKey && state.periodKey !== latestKey ? `<button type="button" class="btn sm ghost" id="aiLatestPeriod">最近有记录</button>` : ''}
      </div>

      <div id="aiContent"><div class="empty"><p>正在分析作答记录…</p></div></div>
    </div>`;

    $$('.ai-tab', v).forEach(b => b.onclick = () => {
      const nextMode = b.dataset.mode;
      if (nextMode === state.mode) return;
      state.mode = nextMode;
      state.periodKey = defaultPeriodFor(nextMode);
      draw();
    });
    $('#aiPrevPeriod', v).onclick = () => {
      state.periodKey = AI.shiftPeriodKey(state.periodKey, state.mode, -1);
      draw();
    };
    $('#aiNextPeriod', v).onclick = () => {
      state.periodKey = AI.shiftPeriodKey(state.periodKey, state.mode, 1);
      draw();
    };
    $('#aiPeriodSel', v).onchange = e => {
      state.periodKey = e.target.value;
      draw();
    };
    const datePick = $('#aiDatePick', v);
    if (datePick) {
      datePick.onchange = e => {
        if (e.target.value) {
          state.periodKey = e.target.value;
          draw();
        }
      };
    }
    const latestBtn = $('#aiLatestPeriod', v);
    if (latestBtn) {
      latestBtn.onclick = () => {
        state.periodKey = latestKey;
        draw();
      };
    }

    const { qByLoc, degraded } = await loadPeriodQuestions(allEntries, reqMode, reqPeriod);
    if (!state.alive || seq !== state.drawSeq || !v.isConnected) return;
    state.shardDegraded = degraded;
    const report = AI.buildPeriodReport({
      entries: allEntries,
      mode: reqMode,
      periodKey: reqPeriod,
      qByLoc,
      wrongMap,
    });
    state.report = report;

    const content = $('#aiContent', v);
    if (!content) return;

    if (!report.metrics.total) {
      content.innerHTML = `<div class="card ai-empty">
        <div class="big">○</div>
        <p>${esc(report.periodLabel)} 暂无作答记录。</p>
        <div class="row" style="justify-content:center">
          ${latestKey ? `<button type="button" class="btn primary" id="aiJumpLatest">查看最近有记录的周期（${esc(AI.formatPeriodLabel(latestKey, state.mode))}）</button>` : '<a class="btn primary" href="#/drill">去专项练习</a>'}
        </div>
      </div>`;
      const jb = $('#aiJumpLatest', content);
      if (jb) jb.onclick = () => { state.periodKey = latestKey; draw(); };
      return;
    }

    const m = report.metrics;
    const pm = report.prevMetrics;
    const showCompare = state.mode === 'week' || state.mode === 'month';

    content.innerHTML = `
      <div class="statgrid ai-kpis">
        <div class="statbox">
          <span>总题量</span>
          <b>${fmt(m.total)}</b>
          <div class="ai-kpi-sub">已答 ${m.answered} · 跳过 ${m.skipped}</div>
        </div>
        <div class="statbox">
          <span>正确率</span>
          <b>${m.accuracy != null ? m.accuracy + '%' : '—'}</b>
          <div class="ai-kpi-sub">${showCompare ? deltaBadge(m.accuracy, pm ? pm.accuracy : null, '%', false) : `答对 ${m.correct} / ${m.answered}`}</div>
        </div>
        <div class="statbox">
          <span>单题均时</span>
          <b>${m.avgSec != null ? m.avgSec + ' 秒' : '—'}</b>
          <div class="ai-kpi-sub">${showCompare ? deltaBadge(m.avgSec, pm ? pm.avgSec : null, '秒', true) : (m.answeredSecCnt ? `按已答 ${m.answered} 题计算` : '暂无用时记录')}</div>
        </div>
        <div class="statbox">
          <span>总耗时</span>
          <b>${m.totalSec ? AI.formatShortDuration(m.totalSec) : '—'}</b>
          <div class="ai-kpi-sub">${showCompare && report.prevLabel ? `对比期：${esc(report.prevLabel)}` : esc(report.periodLabel)}</div>
        </div>
      </div>

      ${renderRhythmCard(report.rhythm)}
      ${renderWeaknessSection(report.weaknesses)}
      ${renderSuggestionsSection(report.suggestions)}
      ${renderReviewList(report.reviewItems)}
    `;

    const rlist = $('#aiRlist', content);
    if (rlist) {
      rlist.onclick = e => {
        const row = e.target.closest('[data-ridx]');
        if (!row) return;
        openDetail(Number(row.dataset.ridx));
      };
      rlist.onkeydown = e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const row = e.target.closest('.ai-rrow');
        if (!row) return;
        e.preventDefault();
        openDetail(Number(row.dataset.ridx));
      };
    }
  }

  await draw();
});

/* ---------------- 随机练习 ---------------- */
route(/^\/random$/, async (v, m, q) => {
  const [meta, bk] = await Promise.all([D.meta(), D.buckets()]);
  const n = Math.max(1, Math.min(200, +(q.get('n') || 10)));
  const fm = q.get('m') || 'all';
  const pool = (fm === 'all' ? bk.uniq : bk.mod[fm] || []).slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const locs = pool.slice(0, n);
  if (!locs.length) { location.hash = '#/home'; return; }
  startRun('drill', fm === 'all' ? '随机练习' : '随机 · ' + MNAME[fm], locs, { from: '#/home', replace: true, judge: judgePref() });
});

/* ---------------- 单题深链 ---------------- */
route(/^\/q\/(\d+)$/, async (v, m) => {
  const idx = await D.index();
  const pos = idx.qids.indexOf(+m[1]);
  if (pos < 0) { v.innerHTML = '<div class="empty"><p>没有找到这道题</p></div>'; return; }
  startRun('drill', '单题查看', [idx.locs[pos]], { from: '#/home', replace: true });
});

/* ---------------- 启动 ---------------- */
window.addEventListener('hashchange', nav);
// 图片加载失败时写明白，点一下可以重试；换题、恢复联网时也会自动重试
document.addEventListener('error', e => {
  const el = e.target;
  if (!el || el.tagName !== 'IMG' || !el.isConnected) return;
  const tip = document.createElement('span');
  tip.className = 'img-miss';
  tip.textContent = '图片加载失败，点此重试';
  tip.setAttribute('role', 'button'); tip.tabIndex = 0;
  tip._img = el;
  el.replaceWith(tip);
}, true);
function retryImgs(root) {
  $$('.img-miss', root).forEach(tip => { if (tip._img) tip.replaceWith(tip._img.cloneNode()); });
}
// 图片可能在选项里，重试不能算作选中
const onMiss = e => {
  const tip = e.target.closest && e.target.closest('.img-miss');
  if (!tip || !tip._img || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault(); e.stopPropagation();
  tip.replaceWith(tip._img.cloneNode());
};
document.addEventListener('click', onMiss, true);
document.addEventListener('keydown', onMiss, true);
window.addEventListener('online', () => retryImgs());
window.addEventListener('storage', e => Tabs.onStorage(e));
window.addEventListener('beforeunload', e => { if (!storageSafe()) { e.preventDefault(); e.returnValue = ''; } });
async function boot() {
  await Auth.init();
  if (!Auth.user) await openStore();
  loadRun();        // 旧版只存在会话里的专项，这时会存进未完成列表
  nav();
  D.meta(); D.papers();
  if (Auth.server === false) GhSync.silentStartupPull();
}
// 关页面前先存进度，再尽量把未同步的记录推上去
window.addEventListener('pagehide', () => {
  if (LEAVE) LEAVE();
  if (!Auth.user || !Sync.timer) return;
  clearTimeout(Sync.timer); Sync.timer = null;
  try {
    const body = JSON.stringify({ data: { wrong: Store.wrong(), star: Store.star(), log: Store.log() } });
    (navigator.sendBeacon && navigator.sendBeacon('api/sync', new Blob([body], { type: 'application/json' })))
      || fetch('api/sync', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body });
  } catch (e) {}
});
if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot);
else boot();
