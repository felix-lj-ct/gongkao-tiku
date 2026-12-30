#!/usr/bin/env node
/* 数据安全浏览器回归测试：多标签页、真实上传过程、已写满的存储。
   云端是内存模拟的 GitHub contents 接口（带 sha 乐观锁），Token 是假的，不会访问真实 GitHub。
   运行方式与环境变量同 tools/e2e_practice.mjs：
     PLAYWRIGHT_DIR=<装有 playwright 的目录> node tools/e2e_data.mjs [关键字] */
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const pw = createRequire(path.join(process.env.PLAYWRIGHT_DIR || process.cwd(), 'x.js'))('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8772/';
const ENGINE = process.env.BROWSER || 'chromium';
const only = process.argv[2] || '';
const browser = await pw[ENGINE].launch({ executablePath: process.env.CHROME || undefined });
const errors = [];

function makeCloud(init) {
  const c = { text: init ? JSON.stringify({ schemaVersion: 2, wrong: {}, star: {}, log: [], paper: {}, paperHistory: [], drillHistory: [], ...init }) : null, sha: 's0', puts: 0, putDelay: 0, putting: false, large: false, rawFail: false, rawGets: 0 };
  c.data = () => c.text && JSON.parse(c.text);
  c.handle = async rt => {
    const q = rt.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const send = (status, json) => rt.fulfill({ status, headers, json }).catch(() => {});
    if (q.method() === 'OPTIONS') return rt.fulfill({ status: 204, headers });
    if (q.method() === 'GET') {
      if (!c.text) return send(404, { message: 'Not Found' });
      const accept = q.headers()['accept'] || '';
      if (accept.includes('vnd.github.raw')) {
        c.rawGets++;
        if (c.rawFail) return rt.fulfill({ status: 502, headers, body: 'Bad Gateway' }).catch(() => {});
        return rt.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/vnd.github.raw+json' }, body: c.text }).catch(() => {});
      }
      if (c.large || c.text.length > 1000000) {
        return send(200, { sha: c.sha, size: c.text.length, encoding: 'none', content: '', download_url: 'https://raw.githubusercontent.com/a/b/main/p.json' });
      }
      return send(200, { sha: c.sha, size: c.text.length, encoding: 'base64', content: Buffer.from(c.text).toString('base64') });
    }
    const b = q.postDataJSON();
    c.putting = true;
    if (c.putDelay) await new Promise(s => setTimeout(s, c.putDelay));
    c.putting = false;
    if (c.text && b.sha !== c.sha) return send(409, { message: 'conflict' });
    c.text = Buffer.from(b.content, 'base64').toString(); c.sha = crypto.randomUUID(); c.puts++;
    return send(200, { content: { sha: c.sha } });
  };
  return c;
}
async function device({ cloud = null, seed = null, session = null, deaf = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  ctx.net = !!cloud;
  await ctx.route(/api\.github\.com/, r => (ctx.net ? cloud.handle(r) : r.abort()));
  // 模拟真实 raw.githubusercontent.com 拒绝携带自定义头的 CORS 请求
  await ctx.route(/raw\.githubusercontent\.com/, r => {
    errors.push('unexpected raw.githubusercontent.com request');
    return r.abort();
  });
  if (cloud) await ctx.addInitScript(() => { if (location.protocol === 'about:') return; if (!localStorage.xc_gh_sync_cfg) localStorage.xc_gh_sync_cfg = JSON.stringify({ token: 'FAKE', autoSync: true, repo: 'a/b', path: 'p.json' }); });
  if (seed) await ctx.addInitScript(s => { if (location.protocol === 'about:') return; if (localStorage.__s) return; localStorage.__s = 1; for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); }, seed);
  if (session) await ctx.addInitScript(s => { if (location.protocol === 'about:') return; if (sessionStorage.__s) return; sessionStorage.__s = 1; sessionStorage.setItem('xc.run', JSON.stringify(s)); }, session);
  // 模拟收不到其他标签页通知的情况（被系统冻结过的标签页）
  if (deaf) await ctx.addInitScript(() => window.addEventListener('storage', e => e.stopImmediatePropagation(), true));
  ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  return ctx;
}
const ready = async p => { await p.waitForFunction(() => { const v = document.querySelector('#view'); return v && v.innerText && !/加载中/.test(v.innerText); }, null, { timeout: 30000 }); await p.waitForTimeout(120); };
const tab = async (ctx, hash = '#/home') => { const p = await ctx.newPage(); await p.goto(BASE + hash); await ready(p); return p; };
const go = async (p, h) => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(150); await ready(p); };
const reload = async p => { await p.reload(); await ready(p); };
const wait = (p, t) => p.waitForTimeout(t);
const ev = (p, x) => p.evaluate(e => window.eval(e), x);
const click = (p, s) => p.evaluate(x => { const e = document.querySelector(x); if (!e) throw new Error('找不到 ' + x); e.click(); }, s);
const st = p => ev(p, '({wrong:Store.wrong(),star:Store.star(),log:Store.log(),paper:Store.paperP(),ph:Store.paperHistory(),dh:Store.drillHistory(),runs:Object.values(Runs.all())})');
const n = o => Object.values(o || {}).filter(Boolean).length;
const range = (a, k) => Array.from({ length: k }, (_, i) => a + i);
const drill = async (p, title, locs, judge = 'end') => { await p.evaluate(([t, l, j]) => startRun('drill', t, l, { judge: j }), [title, locs, judge]); await p.waitForSelector('.opt'); await wait(p, 120); };
// 给当前题选一个答案；right=false 时故意选错
async function answer(p, right = true) {
  await p.waitForFunction(() => document.querySelector('.opt') && !document.querySelector('#qbox.loading'));
  const L = await ev(p, `getQ(RUN.locs[RUN.idx]).then(q=>${right}?q.a[0]:q.L.find(x=>!q.a.includes(x))||'A')`);
  await click(p, `.opt[data-l="${L}"]`);
  if (await ev(p, 'RUN.judge==="each"&&!!document.querySelector("#ok")')) await click(p, '#ok');
  await wait(p, 120);
}
const next = async p => { await click(p, '#next'); await wait(p, 180); };
const submit = async p => { await click(p, '#card'); await p.waitForSelector('[data-submit]'); await click(p, '[data-submit]'); await p.waitForSelector('.dlg'); await click(p, '.dlg [data-v="ok"]'); await p.waitForSelector('.rep-top'); };
const paper = async (p, pid = 7) => { await go(p, '#/paper/' + pid); await click(p, '#all'); await wait(p, 100); if (await p.locator('.dlg [data-v="free"]').count()) await click(p, '.dlg [data-v="free"]'); await p.waitForSelector('.opt'); await wait(p, 120); };
const push = async p => { await go(p, '#/account'); await click(p, '#ghPush'); await p.waitForFunction(() => /成功|失败|拦截|中止|恢复/.test(document.querySelector('#ghMsg')?.innerText || ''), null, { timeout: 60000 }); };
const mkLog = (p, k, from = 0) => p.evaluate(async ([k, from]) => { const q = await getQ(100), t = Date.now() - 4e9; return Array.from({ length: k }, (_, i) => ({ ...buildLogEntry(q, 100 + i, 'A', false, 30, 'drill', null, t + (from + i) * 60000), id: 1e6 + from + i })); }, [k, from]);
// 像旧版那样把作答日志一直写到存不下；pad 时把剩余空间也填满
const fillUp = (p, pad) => p.evaluate(async pad => {
  const q = await getQ(100), t = Date.now() - 4e9, a = Array.from({ length: 30000 }, (_, i) => ({ ...buildLogEntry(q, 100 + i, 'A', false, 30, 'drill', null, t + i * 60000), id: 1e6 + i }));
  let lo = 5000, hi = 30000;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; try { localStorage.setItem('xc.log', JSON.stringify(a.slice(0, m))); lo = m; } catch (e) { hi = m - 1; } }
  localStorage.setItem('xc.log', JSON.stringify(a.slice(0, lo)));
  if (pad) for (let k = 400; k >= 1; k--) { try { localStorage.setItem('xc.pad', 'y'.repeat(k)); break; } catch (e) {} }
  return lo;
}, pad);

let passed = 0, failed = 0;
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try { await fn(); passed++; console.log('PASS: ' + name); }
  catch (e) { failed++; console.log('FAIL: ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 12).join('\n  ')); }
  for (const c of browser.contexts()) await c.close();
}

/* ---- 1 同一专项开两个标签页 ---- */
async function twoTabs(deaf) {
  const ctx = await device({ deaf }), a = await tab(ctx);
  await drill(a, '双标签', range(800, 10)); await answer(a);
  const b = await tab(ctx); await click(b, '#resumeLast'); await b.waitForSelector('.opt'); await wait(b, 150);
  return { ctx, a, b };
}
await test('1a 旧标签页直接关闭，不盖掉新进度', async () => {
  const { a, b } = await twoTabs();
  for (let i = 0; i < 7; i++) { await answer(b); await next(b); }
  await click(b, '#quit'); await wait(b, 200);
  await a.close({ runBeforeUnload: true }); await wait(b, 800);
  assert.equal(n((await st(b)).runs[0].ans), 7);
});
await test('1b 旧标签页一直开着，不盖掉新进度', async () => {
  const { b } = await twoTabs();
  for (let i = 0; i < 7; i++) { await answer(b); await next(b); }
  await click(b, '#quit'); await wait(b, 11500);
  assert.equal(n((await st(b)).runs[0].ans), 7);
});
for (const deaf of [false, true]) await test(`1c 旧标签页继续作答，两边的答案都在，改过的以最后一次为准${deaf ? '（收不到通知）' : ''}`, async () => {
  const { a, b } = await twoTabs(deaf);
  await answer(b, false); await next(b);                      // B 改了第 1 题
  for (let i = 1; i < 5; i++) { await answer(b); await next(b); }
  const want = await ev(b, 'RUN.ans[0]');
  await ev(a, 'document.querySelector("#card").click()'); await wait(a, 150); await click(a, '.nums [data-i="8"]'); await wait(a, 250); await answer(a);
  const r = (await st(b)).runs[0];
  assert.equal(n(r.ans), 6); assert.equal(r.ans[0], want);
  assert.equal(n(await ev(a, 'RUN.ans')), 6, '旧标签页自己也要接上新进度');
});
for (const deaf of [false, true]) await test(`1d 已交卷的专项不会被旧标签页变回未完成，也不会重复记录${deaf ? '（收不到通知）' : ''}`, async () => {
  const { a, b } = await twoTabs(deaf);
  await submit(b);
  await wait(a, 11500);
  assert.equal((await st(b)).runs.length, 0, '开着的旧标签页');
  await a.evaluate(() => { const o = document.querySelector('.opt'); if (o) o.click(); }); await wait(a, 300);
  await a.close({ runBeforeUnload: true }); await wait(b, 500);
  const s = await st(b);
  assert.deepEqual([s.runs.length, s.dh.length, s.log.length], [0, 1, 1]);
});
await test('1e 两个标签页同时交同一份，只记一次', async () => {
  const { a, b } = await twoTabs();
  await Promise.all([submit(a).catch(() => {}), submit(b).catch(() => {})]); await wait(a, 600);
  const s = await st(await tab(a.context()));
  assert.deepEqual([s.runs.length, s.dh.length, s.log.length], [0, 1, 1]);
});

await test('1f 两个标签页同时写日志、错题、收藏、进度，都不丢', async () => {
  const ctx = await device(), a = await tab(ctx), b = await tab(ctx);
  const burst = (p, k) => p.evaluate(async k => {
    const qs = await getQs(Array.from({ length: 60 }, (_, i) => k + i));
    for (const [i, q] of qs.entries()) {
      Store.addLog(buildLogEntry(q, k + i, 'A', false, 3, 'drill', null)); Store.markWrong(q, k + i, false); Store.toggleStar(q, k + i);
      Runs.put({ id: 'r' + k + '-' + i, title: 'x', locs: [k + i, 1], ans: { 0: 'A' }, t0: 1, ts: 1 });
      await new Promise(s => setTimeout(s, Math.random() * 6));
    }
  }, k);
  await Promise.all([burst(a, 100), burst(b, 5000)]); await wait(a, 500);
  const s = await st(await tab(ctx)), ids = await ev(a, "getQs([...Array(60).keys()].flatMap(i=>[100+i,5000+i])).then(q=>new Set(q.map(x=>x.id)).size)");
  assert.deepEqual([s.log.length, n(s.wrong), n(s.star), s.runs.length], [120, ids, ids, 120]);
});

/* ---- 2 上传期间新增的记录 ---- */
await test('2a 上传期间的作答、错题、收藏不丢，之后能同步到云端', async () => {
  const cloud = makeCloud({ log: [{ id: 1, t: 1 }] }); cloud.putDelay = 2500;
  const p = await tab(await device({ cloud })); await wait(p, 500);
  await drill(p, '同步', range(700, 14), 'each');
  for (let i = 0; i < 10; i++) { await answer(p, false); await next(p); }
  await p.waitForFunction(() => true); for (let i = 0; i < 40 && !cloud.putting; i++) await wait(p, 50);
  assert.ok(cloud.putting, '上传应正在进行');
  await answer(p, false); await click(p, '#star'); await wait(p, 100);
  const b = await st(p); assert.ok(cloud.putting, '新增内容要发生在上传返回之前');
  while (cloud.putting) await wait(p, 100); await wait(p, 600);
  const a = await st(p);
  assert.deepEqual([a.log.length, n(a.wrong), n(a.star)], [b.log.length, n(b.wrong), n(b.star)]);
  assert.ok(await ev(p, 'GhSync.cfg().dirty') > 0, '新增的几条仍应标为待同步');
  for (let i = 0; i < 60 && cloud.data().log.length < b.log.length; i++) await wait(p, 500);
  const d = cloud.data();
  assert.deepEqual([d.log.length, n(d.wrong), n(d.star)], [b.log.length, n(b.wrong), n(b.star)], '自动补传到云端');
});
await test('2b 上传期间交卷，成绩和已交卷状态都在', async () => {
  const cloud = makeCloud({ log: [{ id: 1, t: 1 }] }); cloud.putDelay = 3500;
  const p = await tab(await device({ cloud })); await wait(p, 300);
  await paper(p); for (let i = 0; i < 3; i++) { await answer(p); await next(p); } await click(p, '#quit'); await wait(p, 200);
  await go(p, '#/account'); await click(p, '#ghPush');
  for (let i = 0; i < 40 && !cloud.putting; i++) await wait(p, 50);
  await go(p, '#/paper/7'); await click(p, '#resume'); await p.waitForSelector('.opt'); await submit(p);
  assert.ok(cloud.putting, '交卷要发生在上传返回之前');
  while (cloud.putting) await wait(p, 100); await wait(p, 600);
  const s = await st(p);
  assert.deepEqual([s.ph.length, s.paper[7].done, s.log.length], [1, true, 4]);
  for (let i = 0; i < 60 && !(cloud.data().paperHistory || []).length; i++) await wait(p, 500);
  assert.equal(cloud.data().paperHistory.length, 1); assert.equal(cloud.data().paper[7].done, true);
});
await test('2c 上传期间清空本机记录，返回后不会又冒出来', async () => {
  const cloud = makeCloud({ log: [{ id: 1, t: 1 }] }); cloud.putDelay = 2000;
  const p = await tab(await device({ cloud })); await wait(p, 500); p.on('dialog', d => d.accept());
  await go(p, '#/account'); await click(p, '#ghPush'); for (let i = 0; i < 40 && !cloud.putting; i++) await wait(p, 50);
  await go(p, '#/stats'); await click(p, '#reset'); await wait(p, 200); assert.ok(cloud.putting);
  while (cloud.putting) await wait(p, 100); await wait(p, 500);
  assert.equal((await st(p)).log.length, 0);
});

/* ---- 3 旧版已写满 ---- */
for (const pad of [false, true]) for (const mode of ['each', 'end']) await test(`3 旧版写满后升级：${mode === 'each' ? '背题' : '做题'}模式${pad ? '，剩余空间为 0' : ''}，作答、错题、历史、进度都在`, async () => {
  const ctx = await device(), p = await tab(ctx), base = await fillUp(p, pad);
  await reload(p); assert.equal((await st(p)).log.length, base);
  await drill(p, '写满', range(200, 6), mode);
  for (let i = 0; i < 6; i++) {
    await answer(p, false);
    if (i === 3) { await p.reload(); await p.waitForSelector('.opt'); await wait(p, 200); const q = await tab(ctx); assert.equal(n((await st(q)).runs[0].ans), 4, '做到一半的进度要存下'); await q.close(); }
    if (i < 5) await next(p);
  }
  if (mode === 'end') await submit(p);
  await wait(p, 300); await reload(p);
  const s = await st(p);
  assert.deepEqual([s.log.length - base, n(s.wrong), s.dh.length], [6, 6, 1]);
});
await test('3 写满且无法转存时明确提示，不当作成功', async () => {
  const ctx = await device();
  await ctx.addInitScript(() => { if (location.protocol !== 'about:' && localStorage.noidb) { IDBFactory.prototype.open = () => { throw new DOMException('x', 'InvalidStateError'); }; } });
  const p = await tab(ctx); await ev(p, 'localStorage.noidb=1'); await fillUp(p, true); await reload(p);
  await drill(p, '写满', range(200, 3), 'end');
  for (let i = 0; i < 3; i++) { await answer(p, false); if (i < 2) await next(p); }
  await wait(p, 300); assert.equal(await p.isVisible('#storeWarn'), true, '应一直显示提示');
  assert.match(await p.textContent('#storeWarn'), /没有存进|存不下/);
  await submit(p); const s = await st(p);
  assert.deepEqual([n(s.wrong), s.dh.length], [3, 1], '这次打开期间数据仍可看、可导出');
  // 腾出空间后重试即可存下
  await p.evaluate(() => { localStorage.removeItem('xc.log'); localStorage.removeItem('xc.pad'); });
  await click(p, '#storeWarn [data-retry]'); await wait(p, 400);
  assert.equal(await p.isVisible('#storeWarn'), false); await reload(p);
  assert.deepEqual([n((await st(p)).wrong), (await st(p)).dh.length], [3, 1]);
});

/* ---- 4 已交套卷 ---- */
for (const deaf of [false, true]) await test(`4 已交的套卷不会被另一个标签页改回未交卷${deaf ? '（收不到通知）' : ''}`, async () => {
  const ctx = await device({ deaf }), a = await tab(ctx); await paper(a); await answer(a); await next(a);
  const b = await tab(ctx, '#/paper/7'); await click(b, '#resume'); await b.waitForSelector('.opt'); await answer(b); await submit(b);
  await a.evaluate(() => { const o = document.querySelector('#next'); if (o) o.click(); }); await wait(a, 400);
  let s = await st(b); assert.deepEqual([s.paper[7].done, s.ph.length, n(s.paper[7].ans)], [true, 1, 2]);
  assert.ok(await a.locator('.rep-top').count(), '旧标签页应带去看成绩');
  await a.evaluate(() => { const o = document.querySelector('.opt'); if (o) o.click(); }); await wait(a, 300);
  await a.close({ runBeforeUnload: true }); await wait(b, 400);
  s = await st(b); assert.deepEqual([s.paper[7].done, s.ph.length], [true, 1]);
});
await test('4 套卷两个标签页轮流作答，答案都在', async () => {
  const ctx = await device(), a = await tab(ctx); await paper(a); await answer(a); await next(a);
  const b = await tab(ctx, '#/paper/7'); await click(b, '#resume'); await b.waitForSelector('.opt');
  await next(b); for (let i = 0; i < 4; i++) { await answer(b); await next(b); }
  await answer(a);
  assert.equal(n((await st(b)).paper[7].ans), 6);
});

/* ---- 5 两台设备做同一套卷 ---- */
const old50 = (over = {}) => ({ ans: Object.fromEntries(range(0, 50).map(i => [i, 'A'])), judged: {}, res: {}, qSec: {}, idx: 50, t0: Date.now() - 7200e3, done: false, ts: Date.now() - 3600e3, ...over });
await test('5a 没拉到云端时打开试卷、翻一页再同步，云端 50 题还在', async () => {
  const cloud = makeCloud({ log: [{ id: 1, t: 1 }], paper: { 7: old50() } }), ctx = await device({ cloud }); ctx.net = false;
  const p = await tab(ctx); await paper(p); await next(p); await click(p, '#quit'); await wait(p, 200);
  ctx.net = true; await push(p);
  assert.equal(n(cloud.data().paper[7].ans), 50); assert.equal(n((await st(p)).paper[7].ans), 50);
});
await test('5b 两台设备各做一部分，同步后逐题合并', async () => {
  const cloud = makeCloud({ log: [{ id: 1, t: 1 }] }), A = await device({ cloud }), B = await device({ cloud });
  const a = await tab(A), b = await tab(B); A.net = B.net = false;
  await paper(a); for (let i = 0; i < 4; i++) { await answer(a); await next(a); } await click(a, '#mark'); await click(a, '#quit');
  await paper(b); await answer(b, false); for (let i = 0; i < 9; i++) await next(b); await answer(b); await click(b, '#quit');
  const last = (await st(b)).paper[7].ans[0]; A.net = B.net = true;
  await push(b); await push(a); await push(b);
  for (const x of [cloud.data().paper[7], (await st(a)).paper[7], (await st(b)).paper[7]]) { assert.equal(n(x.ans), 5); assert.equal(x.ans[0], last, '同一题以最后作答的为准'); assert.ok(x.mark[4]); }
});
await test('5c 重新开始后，另一台设备的旧答案不会合并回来', async () => {
  const seed = { 'xc.paper': { 7: old50() } }, cloud = makeCloud({ log: [{ id: 1, t: 1 }], paper: { 7: old50() } });
  const A = await device({ cloud, seed }), B = await device({ cloud, seed }), a = await tab(A), b = await tab(B); await wait(a, 500);
  await go(a, '#/paper/7'); await click(a, '#restart'); await click(a, '.dlg [data-v="ok"]'); await a.waitForSelector('.dlg [data-v="free"]'); await click(a, '.dlg [data-v="free"]'); await a.waitForSelector('.opt');
  await answer(a); await click(a, '#quit'); await wait(a, 100);
  await push(b); await push(a); await push(b); await push(a);
  for (const x of [cloud.data().paper[7], (await st(a)).paper[7], (await st(b)).paper[7]]) assert.equal(n(x.ans), 1);
  // 旧设备在重新开始之后新答的题要保留
  B.net = false; await go(b, '#/paper/7'); await click(b, '#resume'); await b.waitForSelector('.opt'); await next(b); await next(b); await answer(b); await click(b, '#quit'); B.net = true;
  await push(b); await push(a); assert.equal(n((await st(a)).paper[7].ans), 2);
});
await test('5d 一台已交卷，另一台还是旧进度：保持已交卷；交卷后重新开始的以新一轮为准', async () => {
  const seed = { 'xc.paper': { 7: old50() } }, cloud = makeCloud({ log: [{ id: 1, t: 1 }], paper: { 7: old50() } });
  const A = await device({ cloud, seed }), B = await device({ cloud, seed }), a = await tab(A), b = await tab(B); await wait(a, 400); B.net = false;
  await go(a, '#/paper/7'); await click(a, '#resume'); await a.waitForSelector('.opt'); await submit(a); await push(a);
  await go(b, '#/paper/7'); await click(b, '#resume'); await b.waitForSelector('.opt'); await next(b); await answer(b); await click(b, '#quit'); B.net = true; await push(b);
  assert.equal(cloud.data().paper[7].done, true); assert.equal((await st(b)).paper[7].done, true);
  await go(b, '#/paper/7'); await click(b, '#restart'); await click(b, '.dlg [data-v="ok"]'); await b.waitForSelector('.dlg [data-v="free"]'); await click(b, '.dlg [data-v="free"]'); await b.waitForSelector('.opt'); await answer(b); await click(b, '#quit');
  await push(b); await push(a); const s = await st(a);
  assert.deepEqual([s.paper[7].done, n(s.paper[7].ans), s.ph.length], [false, 1, 1]);
});

/* ---- 6 未完成专项 ---- */
await test('6 没作答的不占名额，有作答的不会被挤掉', async () => {
  const p = await tab(await device()); await drill(p, '重要未完', range(800, 20)); await answer(p); await click(p, '#quit'); await wait(p, 150);
  for (let i = 0; i < 31; i++) { await drill(p, '只看看' + i, range(900 + i, 5)); await click(p, '#quit'); await wait(p, 60); }
  assert.deepEqual((await st(p)).runs.map(x => x.title), ['重要未完']);
  for (let i = 0; i < 31; i++) { await drill(p, '做了' + i, range(900 + i, 5)); await answer(p); await click(p, '#quit'); await wait(p, 60); }
  assert.equal((await st(p)).runs.length, 32);
});

/* ---- 7 三万条 ---- */
await test('7 满 3 万条后继续作答，本地和云端都不丢最早的记录', async () => {
  const p0 = await tab(await device()), log = await mkLog(p0, 30000);
  const cloud = makeCloud({ log }), p = await tab(await device({ cloud }));
  await p.waitForFunction(() => Store.log().length === 30000, null, { timeout: 30000 });
  await drill(p, 'x', range(900, 2), 'each'); await answer(p, false); await push(p);
  assert.equal(cloud.data().log.length, 30001); assert.equal((await st(p)).log.length, 30001);
  await reload(p); const s = await st(p); assert.equal(s.log.length, 30001); assert.ok(s.log.some(x => x.id === 1e6));
});

/* ---- 8、9 ---- */
await test('8 重新开始后在计时选择处取消，已答的题还在', async () => {
  const p = await tab(await device()); await paper(p); for (let i = 0; i < 3; i++) { await answer(p); await next(p); } await click(p, '#quit'); await wait(p, 200);
  await click(p, '#restart'); await click(p, '.dlg [data-v="ok"]'); await p.waitForSelector('.dlg [data-v="free"]'); await p.keyboard.press('Escape'); await wait(p, 200);
  assert.equal(n((await st(p)).paper[7].ans), 3);
});
await test('9 旧版没做完的专项，升级时停在首页也能找到', async () => {
  const T = Date.now() - 6e5, session = { kind: 'drill', mode: 'drill', title: '旧版专项', locs: range(800, 5), idx: 2, ans: { 0: 'A', 1: 'B' }, judged: { 0: true, 1: true }, res: { 0: 1, 1: 0 }, qSec: { 0: 9, 1: 8 }, qShownAt: T, t0: T, paper: null, filter: null, batchRecorded: false, done: false };
  const p = await tab(await device({ session }));
  assert.match(await p.textContent('.last-card'), /旧版专项/);
  await click(p, '#resumeLast'); await p.waitForSelector('.opt'); assert.deepEqual(await ev(p, '[RUN.idx,Object.keys(RUN.ans).length]'), [2, 2]);
});

/* ---- 10 大量云端数据首次拉取 ---- */
await test('10 大量云端数据首次拉到空设备，套卷进度、历史、错题齐全', async () => {
  const p0 = await tab(await device()), log = await mkLog(p0, 26900), pp = {}, wrong = {};
  for (let i = 0; i < 100; i++) pp[i] = { ans: Object.fromEntries(range(0, 120).map(k => [k, 'A'])), judged: Object.fromEntries(range(0, 120).map(k => [k, true])), res: Object.fromEntries(range(0, 120).map(k => [k, 1])), qSec: Object.fromEntries(range(0, 120).map(k => [k, 30])), idx: 1, t0: 5, done: true, ts: 9e5 + i };
  for (let i = 0; i < 2000; i++) wrong[1e6 + i] = { n: 1, t: 5, loc: i, m: '01' };
  const cloud = makeCloud({ log, paper: pp, wrong, paperHistory: range(0, 100).map(i => ({ pid: i, ts: i + 1, title: 'x', total: 1, correct: 1 })) });
  const p = await tab(await device({ cloud })), chk = async () => { const s = await st(p); return [s.log.length, n(s.paper), n(s.wrong), s.ph.length]; };
  await p.waitForFunction(() => Store.log().length > 0, null, { timeout: 30000 });
  assert.deepEqual(await chk(), [26900, 100, 2000, 100], '首次拉取后'); await wait(p, 1500); await reload(p);
  assert.deepEqual(await chk(), [26900, 100, 2000, 100], '重新打开后');
});

await test('10 导入大备份后，原有记录和导入的都在，重开后仍在', async () => {
  const p = await tab(await device()); await drill(p, 'x', range(200, 3), 'each'); await answer(p, false); await click(p, '#quit');
  const log = await mkLog(p, 27000); await go(p, '#/account');
  await p.setInputFiles('#ghImportFile', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ wrong: { 5: { n: 1, t: 1, loc: 0, m: '01' } }, star: {}, log, paper: { 3: old50() } })) });
  await p.waitForFunction(() => /成功|失败|没有/.test(document.querySelector('#ghMsg')?.innerText || ''), null, { timeout: 30000 });
  for (let i = 0; i < 2; i++) { const s = await st(p); assert.deepEqual([s.log.length, n(s.wrong), n(s.paper), s.runs.length], [27001, 2, 1, 1]); await reload(p); }
});

/* ---- 11 旧版清空 ---- */
await test('11 退回旧版清空后再升级，已清空的记录不再出现；没清空的照常合并', async () => {
  for (const clear of [true, false]) for (const after of [0, 2]) {
    const ctx = await device(), p = await tab(ctx), log = await mkLog(p, 12000), extra = await mkLog(p, 2, 20000);
    await p.evaluate(l => localStorage.setItem('xc.log', JSON.stringify(l)), log); await reload(p); await drill(p, 'x', range(200, 2), 'each'); await answer(p, false); await wait(p, 1200);
    const legacy = await ctx.newPage(); await p.close(); await legacy.goto(BASE + 'data/meta.json');   // 不加载新版代码，按旧版的写法改存储
    await legacy.evaluate(([clear, ex]) => {
      if (clear) ['wrong', 'star', 'log', 'paper', 'paperHistory', 'drillHistory', 'prefs', 'lastPaper', 'deleted'].forEach(k => localStorage.removeItem('xc.' + k));
      if (ex.length) localStorage.setItem('xc.log', JSON.stringify([...JSON.parse(localStorage.getItem('xc.log') || '[]'), ...ex].slice(-30000)));
    }, [clear, extra.slice(0, after)]);
    const q = await tab(ctx); assert.equal((await st(q)).log.length, (clear ? 0 : 12001) + after, `clear=${clear} after=${after}`);
    await reload(q); assert.equal((await st(q)).log.length, (clear ? 0 : 12001) + after); await ctx.close();
  }
});

/* ---- 12、13 ---- */
await test('12 材料图片加载失败后可以重试', async () => {
  const ctx = await device(); let off = true; await ctx.route(/90-|90%2D/, r => (off ? r.abort() : r.continue()));
  const p = await tab(ctx);
  const loc = await ev(p, `(async()=>{const m=await D.mat();for(const [pi,x] of (await D.papers()).papers.entries()){if(!x.m['06']||!m[pi]||!m[pi]['06'])continue;const st=x.m['06'][0],qs=await getQs([st,st+1]);if(qs[0].g===qs[1].g&&/<img/.test(m[pi]['06'][qs[0].g]))return st}})()`);
  await drill(p, '图', [loc, loc + 1]); await p.waitForSelector('#rmat .img-miss');
  assert.match(await p.textContent('#rmat .img-miss'), /重试/);
  off = false; await p.locator('#rmat .img-miss').first().click(); await wait(p, 600);
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('#rmat img')].some(x => x.naturalWidth > 0)));
  await next(p); await wait(p, 600); assert.equal(await p.locator('#rmat .img-miss').count(), 0, '同组换题时自动重试其余失败的图片');
});
await test('13 统计页在 390 宽度下不横向超出', async () => {
  const p = await tab(await device(), '#/stats');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0);
});

/* ---- 14、15、16 第二轮验收回归 ---- */
await test('14 系统时间回拨后，套卷重新开始清空旧答案不再复活', async () => {
  const future = Date.now() + 3600e3;
  const seed = {
    'xc.paper': {
      7: {
        ans: { 0: 'A', 1: 'B' }, judged: {}, res: {}, qSec: { 0: 12, 1: 15 }, mark: { 0: true },
        at: { 0: future, 1: future + 1000, m0: future + 500 },
        idx: 1, t0: future - 5000, ts: future + 1000, nav: future + 1000, done: false,
      },
    },
  };
  const p = await tab(await device({ seed }), '#/paper/7');
  await click(p, '#restart'); await click(p, '.dlg [data-v="ok"]');
  await p.waitForSelector('.dlg [data-v="free"]'); await click(p, '.dlg [data-v="free"]');
  await p.waitForSelector('.opt'); await wait(p, 150);
  assert.equal(n(await ev(p, 'RUN.ans')), 0, '旧答案不能复活');
  assert.equal(await p.locator('.opt.sel').count(), 0, '界面不应有已选选项');
  const afterRestart = (await st(p)).paper[7];
  assert.equal(n(afterRestart.ans), 0);
  assert.ok(afterRestart.rs > future + 1000, 'rs 应大于旧答案时间');
  // 重新作答第 1 题后退出再重开，旧第 2 题不复活
  await answer(p); await click(p, '#quit'); await wait(p, 150); await reload(p);
  assert.deepEqual(Object.entries((await st(p)).paper[7].ans).filter(([, v]) => v).map(([k]) => k), ['0']);
  // 交卷时也应正常落盘为 done
  await click(p, '#resume'); await p.waitForSelector('.opt'); await submit(p);
  const s = await st(p);
  assert.deepEqual([s.paper[7].done, s.ph.length], [true, 1]);
});

await test('15 存储写满且无法转存时，导出备份包含未交专项且导入可安全合并', async () => {
  const ctx = await device();
  await ctx.addInitScript(() => {
    if (location.protocol !== 'about:' && localStorage.noidb) {
      IDBFactory.prototype.open = () => { throw new DOMException('quota', 'QuotaExceededError'); };
    }
  });
  const p = await tab(ctx); await ev(p, 'localStorage.noidb=1'); await fillUp(p, true); await reload(p);
  await drill(p, '没交的专项', range(200, 5), 'end');
  for (let i = 0; i < 3; i++) { await answer(p, false); if (i < 2) await next(p); }
  await wait(p, 350);
  assert.equal(await p.isVisible('#storeWarn'), true, '应显示存储不足警告条');
  // 点击警告条的导出备份，捕获导出 JSON（同时兼容 Chromium/WebKit）
  const exported = await p.evaluate(() => {
    const orig = GhSync.exportJson.bind(GhSync);
    let snap = null;
    GhSync.exportJson = () => { snap = orig(); return snap; };
    document.querySelector('#storeWarn [data-export]').click();
    GhSync.exportJson = orig;
    return snap;
  });
  assert.ok(exported && exported.runs && typeof exported.runs === 'object', '导出备份应包含 runs');
  const expRuns = Object.values(exported.runs);
  assert.equal(expRuns.length, 1);
  assert.equal(expRuns[0].title, '没交的专项');
  assert.equal(n(expRuns[0].ans), 3);

  // 在一台已有另一份未交专项的新设备上导入，验证合并而非覆盖
  const p2 = await tab(await device());
  await drill(p2, '原有专项', range(500, 4), 'end'); await answer(p2); await click(p2, '#quit'); await wait(p2, 150);
  await go(p2, '#/account');
  await p2.setInputFiles('#ghImportFile', {
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await p2.waitForFunction(() => /导入并合并成功/.test(document.querySelector('#ghMsg')?.innerText || ''), null, { timeout: 30000 });
  await reload(p2);
  const s2 = await st(p2);
  assert.equal(s2.runs.length, 2, '原有未交专项与导入未交专项应合并保留');
  const restored = s2.runs.find(x => x.title === '没交的专项');
  assert.ok(restored && n(restored.ans) === 3);
  // 导入不含 runs 的旧版备份时，不应清空已有未交专项
  await go(p2, '#/account');
  await p2.setInputFiles('#ghImportFile', {
    name: 'old.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ wrong: { 9: { n: 1, t: 1, loc: 0, m: '01' } }, star: {}, log: [], paper: {} })),
  });
  await p2.waitForFunction(() => /导入并合并成功/.test(document.querySelector('#ghMsg')?.innerText || ''), null, { timeout: 30000 });
  assert.equal((await st(p2)).runs.length, 2, '旧版备份导入不影响已有未交专项');
});

await test('16 云端大文件（>1MB）走 api.github.com raw 头拉取，失败时安全中止不覆盖云端', async () => {
  const p0 = await tab(await device()), log = await mkLog(p0, 9000);
  const cloud = makeCloud({ log });
  assert.ok(cloud.text.length > 1000000, '模拟云端文件应超过 1MB');
  const p = await tab(await device({ cloud }));
  await p.waitForFunction(() => Store.log().length === 9000, null, { timeout: 30000 });
  assert.ok(cloud.rawGets >= 1, '应通过 Contents API raw Accept 头读取大文件');
  await drill(p, '大文件续答', range(900, 2), 'each'); await answer(p, false);
  await push(p);
  assert.equal(cloud.puts, 1);
  assert.equal(cloud.data().log.length, 9001);

  // 拉取大文件失败时，推送必须安全中止，不能覆盖云端
  const cloud2 = makeCloud({ log });
  cloud2.rawFail = true;
  const p2 = await tab(await device({ cloud: cloud2, seed: { 'xc.log': [{ id: 1, qid: 1, loc: 1, ok: true, m: '01', d: '2026-12-30', t: 1000 }] } }));
  await push(p2);
  assert.match(await p2.textContent('#ghMsg'), /读取远端大文件失败/);
  assert.equal(cloud2.puts, 0, '大文件读取失败时绝不能 PUT 覆盖云端');
  assert.equal(cloud2.data().log.length, 9000);
});

console.log(`\n${passed} 通过，${failed} 失败；页面报错 ${errors.length}${errors.length ? ' ' + errors.slice(0, 5).join(' | ') : ''}`);
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
