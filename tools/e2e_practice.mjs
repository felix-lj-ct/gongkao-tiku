#!/usr/bin/env node
/* 做题页浏览器回归测试（纯静态模式，全新会话，不填 Token，拦截 api.github.com）
   运行：
     python3 -m http.server 8772                       # 仓库根目录
     PLAYWRIGHT_DIR=<装有 playwright 的目录> node tools/e2e_practice.mjs [关键字]
   可选环境变量：BASE（默认 http://127.0.0.1:8772/）、CHROME（浏览器可执行文件） */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const dir = process.env.PLAYWRIGHT_DIR || process.cwd();
const { chromium } = createRequire(path.join(dir, 'x.js'))('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8772/';
const only = process.argv[2] || '';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });

const PHONE = { width: 390, height: 844 }, PAD_V = { width: 820, height: 1180 }, PAD_H = { width: 1180, height: 820 };
let ghCalls = 0;
async function open(viewport = PHONE, { touch = true, seed = null } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  await ctx.route(/api\.github\.com/, r => { ghCalls++; return r.abort(); });
  if (seed) await ctx.addInitScript(s => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
  }, seed);
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(BASE, { waitUntil: 'networkidle' });
  return p;
}
const go = async (p, h) => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(150); await p.waitForFunction(() => !/加载中/.test(document.querySelector('#view').innerText)); };
const click = (p, s) => p.evaluate(x => { const e = document.querySelector(x); if (!e) throw new Error('找不到 ' + x); e.click(); }, s);
const start = async (p, locs, opt = {}, kind = 'drill') => {
  await p.evaluate(([l, o, k]) => startRun(k, '测试练习', l, o), [locs, opt, kind]);
  await p.waitForSelector('.opt');
  await p.waitForTimeout(150);
};
const at = (p, n) => p.waitForFunction(n => window.eval('RUN') && window.eval('RUN').idx === n - 1 && document.querySelector('.opt'), n);
const run = (p, expr) => p.evaluate(e => window.eval(e), expr);
const single = p => p.evaluate(async () => { const a = await getQs([...Array(600).keys()]); return a.map((q, i) => [q, i]).filter(([q]) => q.a.length === 1).map(x => x[1]).slice(0, 8); });

let passed = 0, failed = 0;
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try { await fn(); passed++; console.log('PASS: ' + name); }
  catch (e) { failed++; console.log('FAIL: ' + name + '\n' + (e.stack || e)); }
  for (const c of browser.contexts()) await c.close();
}

await test('B1 专项可以按年份筛选，按钮高亮', async () => {
  const p = await open();
  await go(p, '#/drill');
  const all = await p.textContent('#cnt');
  await click(p, '.chip[data-g="y"][data-v="2025"]');
  const n = Number((await p.textContent('#cnt')).replace(/,/g, ''));
  assert.ok(n > 0 && n < Number(all.replace(/,/g, '')), '2025 年应有题，实际 ' + n);
  assert.match(await p.getAttribute('.chip[data-g="y"][data-v="2025"]', 'class'), /\bon\b/);
  await click(p, '#start'); await p.waitForSelector('.opt');
  const years = await run(p, '(async()=>{const b=await D.buckets();const s=new Set(b.year["2025"]);return RUN.locs.every(l=>s.has(l))})()');
  assert.equal(years, true, '抽到的题都应是 2025 年');
  await go(p, '#/drill');
  assert.match(await p.getAttribute('.chip[data-g="y"][data-v="2025"]', 'class'), /\bon\b/, '再次进入应记住年份');
});

await test('B2 网慢时点下一题，旧题不能再作答，记录不会错位', async () => {
  const p = await open();
  const [a] = await single(p);
  await start(p, [a, 30000], { judge: 'each' });
  await p.route(/data\/qs\/50\.json/, async r => { await new Promise(s => setTimeout(s, 1500)); await r.continue(); });
  await click(p, '#next');
  await p.waitForTimeout(200);
  await p.evaluate(() => { const o = document.querySelector('.opt'); if (o) o.click(); });
  await p.keyboard.press('a');
  await p.waitForFunction(() => document.querySelector('.opt') && !document.querySelector('.loading'));
  assert.equal(await run(p, 'Store.log().length'), 0, '题目没显示出来前的点击不能记成作答');
  assert.equal(await run(p, 'JSON.stringify(RUN.judged)'), '{}');
  await click(p, '.opt[data-l="A"]'); await p.waitForTimeout(200);
  const [rec, id] = await run(p, '(async()=>[Store.log()[0],(await getQ(30000)).id])()');
  assert.equal(rec.id, id); assert.equal(rec.loc, 30000);
});

await test('B2 旧版已写错位置的错题，会按题号自动改正', async () => {
  const p0 = await open();
  const [id, loc] = await run(p0, '(async()=>{const i=await D.index();return [i.qids[7],i.locs[7]]})()');
  const p = await open(PHONE, { seed: { 'xc.wrong': { [id]: { n: 2, t: 5, loc: loc + 3000, m: '01', reason: '审题马虎' } } } });
  await go(p, '#/wrong');
  assert.equal(await p.locator('.qrow').count(), 1);
  assert.deepEqual(await run(p, 'Store.wrong()'), { [id]: { n: 2, t: 5, loc, m: '01', reason: '审题马虎' } });
});

await test('B3 加载失败有提示，网络恢复后可重试', async () => {
  const p = await open();
  const [a] = await single(p);
  await start(p, [a, 30000]);
  await p.route(/data\/qs\/50\.json/, r => r.abort());
  await click(p, '#next');
  await p.waitForSelector('#retry');
  assert.match(await p.textContent('#qbox'), /加载失败/);
  await p.unroute(/data\/qs\/50\.json/);
  await click(p, '#retry');
  await p.waitForSelector('.opt');
  assert.equal(await run(p, 'RUN.idx'), 1);
  assert.deepEqual(p.errors, []);
});

await test('B9 专项列出全部 35 个地区', async () => {
  const p = await open();
  await go(p, '#/drill');
  assert.equal(await p.locator('.chip[data-g="r"]').count(), 36);
  await click(p, '.chip[data-g="r"][data-v="北京"]');
  assert.ok(Number((await p.textContent('#cnt')).replace(/,/g, '')) > 0);
});

const penLine = (p, sel) => p.evaluate(sel => {
  const el = document.querySelector(sel);
  const g = document.createRange(); g.selectNodeContents(el);
  const r = g.getClientRects()[0], y = r.bottom - 1, x = r.left + 4;
  const f = (t, x, tg) => tg.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.5, button: 0, bubbles: true, cancelable: true }));
  f('pointerdown', x, el); for (let i = 1; i < 12; i++) f('pointermove', x + i * 6, window); f('pointerup', x + 66, window);
}, sel);
const penGap = (p, sel, layer = 'q') => p.evaluate(([sel, layer]) => {
  const S = window.eval('Scratchpad'), L = S.layers[layer], s = S.getRecord(L.key).strokes[0], o = s.o || { x: 0, y: 0 };
  const g = document.createRange(); g.selectNodeContents(document.querySelector(sel));
  const r = g.getClientRects()[0], h = L.host.getBoundingClientRect();
  return [Math.round(s.points[0].x + o.x + h.left - r.left), Math.round(s.points[0].y + o.y + h.top - r.bottom)];
}, [sel, layer]);

await test('B10 转屏后笔迹仍跟着原来的文字', async () => {
  for (const [a, b] of [[PAD_H, PAD_V], [PAD_V, PAD_H]]) {
    const p = await open(a);
    const loc = await run(p, '(async()=>(await D.papers()).papers[0].m["06"][0])()');
    await start(p, [loc + 2]);
    await penLine(p, '[data-sp="stem"]');
    const g0 = await penGap(p, '[data-sp="stem"]');
    await p.setViewportSize(b); await p.waitForTimeout(400);
    const g1 = await penGap(p, '[data-sp="stem"]');
    assert.ok(Math.abs(g1[0] - g0[0]) <= 2 && Math.abs(g1[1] - g0[1]) <= 2, `转屏前 ${g0} 转屏后 ${g1}`);
  }
});

await test('B11 Cmd/Ctrl+C 不算作答，单按 C 仍可作答', async () => {
  const p = await open({ width: 1440, height: 900 }, { touch: false });
  const [a] = await single(p);
  await start(p, [a]);
  for (const k of ['Meta+c', 'Control+c', 'Alt+c']) await p.keyboard.press(k);
  assert.equal(await run(p, 'JSON.stringify(RUN.ans)'), '{}');
  await p.keyboard.press('c'); await p.waitForTimeout(100);
  assert.equal(await run(p, 'RUN.ans[0]'), 'C');
});

await test('B12 三万条作答记录不丢，重开后仍完整', async () => {
  const p = await open();
  await p.evaluate(async () => {
    const q = await getQ(60), base = buildLogEntry(q, 60, 'A', true, 42, 'drill', 12, 1700000000000);
    Store.setLog(Array.from({ length: 29990 }, (_, i) => ({ ...base, t: base.t + i, ts: base.t + i })));
    await LogBook.putting;
    for (let i = 0; i < 10; i++) Store.addLog({ ...base, t: base.t + 29990 + i, ts: base.t + 29990 + i });
    while (LogBook.putting) await LogBook.putting;
  });
  assert.equal(await run(p, 'Store.log().length'), 30000);
  assert.ok(await run(p, 'localStorage.getItem("xc.log").length') < 400000, 'localStorage 应只留最近一段');
  await p.reload({ waitUntil: 'networkidle' });
  assert.equal(await run(p, 'Store.log().length'), 30000);
  assert.equal(await run(p, 'GhSync.localSnapshot().log.length'), 30000, '同步用的数据必须是完整的');
  assert.equal(await run(p, 'Store.log().at(-1).t'), 1700000000000 + 29999);
  // 清空后不能又从归档里冒出来
  p.on('dialog', d => d.accept());
  await go(p, '#/stats'); await click(p, '#reset'); await p.waitForTimeout(400);
  await p.reload({ waitUntil: 'networkidle' });
  assert.equal(await run(p, 'Store.log().length'), 0);
});

/* ==== 后续测试插在这里 ==== */

console.log(`\n${passed} 通过，${failed} 失败；api.github.com 请求 ${ghCalls} 次`);
await browser.close();
process.exit(failed || ghCalls ? 1 : 0);
