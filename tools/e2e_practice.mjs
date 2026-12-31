#!/usr/bin/env node
/* 做题页浏览器回归测试（纯静态模式，全新会话，不填 Token，拦截 api.github.com）
   运行：
     python3 -m http.server 8772                       # 仓库根目录
     PLAYWRIGHT_DIR=<装有 playwright 的目录> node tools/e2e_practice.mjs [关键字]
   可选环境变量：BASE（默认 http://127.0.0.1:8772/）、CHROME（浏览器可执行文件）、
   BROWSER=webkit（Safari 内核；其中依赖 Chromium 触摸接口的用例会跳过） */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const dir = process.env.PLAYWRIGHT_DIR || process.cwd();
const pw = createRequire(path.join(dir, 'x.js'))('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8772/';
const only = process.argv[2] || '';
const ENGINE = process.env.BROWSER || 'chromium';
const browser = await pw[ENGINE].launch({ executablePath: process.env.CHROME || undefined });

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
  await ctx.addInitScript(() => {
    window.firstChar = sel => {      // 第一个可见字的位置
      const w = document.createTreeWalker(document.querySelector(sel), 4);
      let n = w.nextNode(); while (n && !n.data.trim()) n = w.nextNode();
      const g = document.createRange(), i = n.data.search(/\S/);
      g.setStart(n, i); g.setEnd(n, i + 1);
      return g.getClientRects()[0];
    };
  });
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

const matLocs = (p, n = 5) => run(p, `(async()=>{const P=(await D.papers()).papers;let best=null;for(const x of P.slice(0,12)){if(!x.m['06'])continue;const st=x.m['06'][0];const qs=await getQs([...Array(${n}).keys()].map(i=>st+i));const len=(await getMat(qs[0])).length;if(qs.every(q=>q.g===qs[0].g)&&(!best||len>best[1]))best=[st,len]}return [...Array(${n}).keys()].map(i=>best[0]+i)})()`);

let passed = 0, failed = 0;
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  if (ENGINE !== 'chromium' && /swipe\(/.test(String(fn))) { console.log('SKIP: ' + name); return; }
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
  await p.route(/data\/qs\/50\.json/, async r => { await new Promise(s => setTimeout(s, 2500)); await r.continue(); });
  await start(p, [a, 30000], { judge: 'each' });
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
  const [a] = await matLocs(p, 1);
  await p.route(/data\/qs\/50\.json/, r => r.abort());
  await start(p, [a, 30000]);
  await click(p, '#next');
  await p.waitForSelector('#retry');
  assert.match(await p.textContent('#qbox'), /加载失败/);
  assert.equal(await p.isVisible('#rmat'), false, '失败时不能留着上一题的材料');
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
  const r = firstChar(sel), y = r.bottom - 1, x = r.left + 4;
  const f = (t, x, tg) => tg.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.5, button: 0, bubbles: true, cancelable: true }));
  f('pointerdown', x, el); for (let i = 1; i < 12; i++) f('pointermove', x + i * 6, window); f('pointerup', x + 66, window);
}, sel);
const penGap = (p, sel, layer = 'q') => p.evaluate(([sel, layer]) => {
  const S = window.eval('Scratchpad'), L = S.layers[layer], s = S.getRecord(L.key).strokes[0], o = s.o || { x: 0, y: 0 };
  const r = firstChar(sel), h = L.host.getBoundingClientRect();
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

/* ---- 做题页骨架 ---- */
const rect = (p, s) => p.evaluate(x => { const r = document.querySelector(x).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, s);
async function swipe(p, x1, y1, x2, y2, { steps = 6, type } = {}) {
  const c = await p.context().newCDPSession(p);
  const send = (t, pts) => c.send('Input.dispatchTouchEvent', { type: t, touchPoints: pts });
  await send('touchStart', [{ x: x1, y: y1 }]);
  for (let i = 1; i <= steps; i++) await send('touchMove', [{ x: x1 + (x2 - x1) * i / steps, y: y1 + (y2 - y1) * i / steps }]);
  await send('touchEnd', []);
  await p.waitForTimeout(250);
}

await test('骨架：全屏做题、导航隐藏、底栏固定，三种尺寸都不横向溢出', async () => {
  for (const vp of [PHONE, PAD_V, PAD_H]) {
    const p = await open(vp);
    await start(p, await matLocs(p));
    assert.equal(await p.isVisible('.side'), false);
    const f = await rect(p, '.rfoot');
    assert.ok(Math.abs(f.b - vp.height) < 1, '底栏应贴底');
    for (const b of ['#prev', '#mark', '#card', '#pad', '#next', '#quit', '#star']) { const r = await rect(p, b); assert.ok(r.h >= 44 && r.w >= 44, `${b} 触控区 ${r.w}x${r.h}`); }
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#rq').scrollWidth <= document.querySelector('#rq').clientWidth + 1), '不应横向溢出');
    await click(p, '#quit'); await p.waitForTimeout(200);
    assert.equal(await p.isVisible('.side'), true);
    assert.deepEqual(p.errors, []);
  }
});

await test('骨架 B7：横屏左材料右题目，竖屏上下分屏，材料默认展开', async () => {
  for (const [vp, row] of [[PHONE, false], [PAD_V, false], [PAD_H, true]]) {
    const p = await open(vp);
    await start(p, await matLocs(p));
    const m = await rect(p, '#rmat'), q = await rect(p, '#rq');
    assert.ok(m.h > 80 && q.h > 80);
    if (row) assert.ok(m.r <= q.l && Math.abs(m.t - q.t) < 2); else assert.ok(m.b <= q.t && Math.abs(m.l - q.l) < 2);
    assert.ok((await p.textContent('#rmat')).trim().length > 50);
  }
});

await test('骨架：比例可拖动、限制范围并记住', async () => {
  for (const vp of [PHONE, PAD_H]) {
    const p = await open(vp), row = vp === PAD_H;
    await start(p, await matLocs(p));
    const s = await rect(p, '#rsplit'), a = await rect(p, '#rmat'), M = await rect(p, '#rmain');
    const x = (s.l + s.r) / 2, y = (s.t + s.b) / 2;
    const to = row ? [M.l + M.w * .3, y] : [x, M.t + M.h * .25];
    await swipe(p, x, y, to[0], to[1]);
    const b = await rect(p, '#rmat');
    assert.ok(row ? b.w < a.w - 80 : b.h < a.h - 40, `拖动后应变小 ${JSON.stringify([a, b])}`);
    assert.equal(await run(p, 'RUN.idx'), 0, '拖分屏不能触发切题');
    await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.opt');
    const c = await rect(p, '#rmat');
    assert.ok(Math.abs(c.w - b.w) < 3 && Math.abs(c.h - b.h) < 3, '刷新后应保持比例');
    const s2 = await rect(p, '#rsplit');
    await swipe(p, (s2.l + s2.r) / 2, (s2.t + s2.b) / 2, row ? 30 : x, row ? y : 30);
    const d = await rect(p, '#rmat');
    assert.ok((row ? d.w / M.w : d.h / M.h) > .19, '不能拖到看不见');
    assert.equal(await run(p, 'JSON.stringify(GhSync.localSnapshot()).includes("split")'), false, '界面偏好不进同步数据');
  }
});

await test('骨架 B6：同组题切换时材料位置不动，题目回到顶部', async () => {
  const p = await open(PHONE);
  await start(p, await matLocs(p));
  await p.evaluate(() => { window.__m = document.querySelector('.matbox'); document.querySelector('#rmat').scrollTop = 60; document.querySelector('#rq').scrollTop = 90; });
  const top = await p.evaluate(() => document.querySelector('#rmat').scrollTop);
  assert.ok(top > 0, '材料应可独立滚动');
  await click(p, '#next'); await at(p, 2); await p.waitForTimeout(150);
  const r = await p.evaluate(() => [document.querySelector('#rmat').scrollTop, document.querySelector('#rq').scrollTop, window.__m === document.querySelector('.matbox')]);
  assert.deepEqual(r, [top, 0, true]);
});

await test('骨架：答题卡按模块分组，可筛未答和存疑，可跳题', async () => {
  const p = await open(PHONE);
  await go(p, '#/paper/0'); await click(p, '#all'); await click(p, '.dlg [data-v="free"]');
  await p.waitForSelector('.opt');
  await click(p, '.opt'); await click(p, '#mark'); await click(p, '#card');
  await p.waitForSelector('.sheet .nums');
  const n = await run(p, 'D.papers().then(d=>Object.keys(d.papers[0].m).length)');
  assert.equal(await p.locator('.sh-body h5').count(), n);
  await click(p, '[data-f="un"]');
  assert.equal(await p.locator('.sh-body .nums button').count(), await run(p, 'RUN.locs.length') - 1);
  await click(p, '[data-f="mark"]');
  assert.deepEqual(await p.locator('.sh-body .nums button').allTextContents(), ['1']);
  await click(p, '[data-f="all"]'); await click(p, '.nums [data-i="57"]'); await at(p, 58);
  assert.equal(await p.locator('.layer').count(), 0);
  // 存疑随套卷进度保存
  await click(p, '#quit'); await p.waitForSelector('#resume'); await click(p, '#resume'); await p.waitForSelector('.opt');
  assert.deepEqual(await run(p, '[RUN.idx,RUN.mark[0]]'), [57, 1]);
});

await test('骨架：左右滑动切题，竖向滚动、宽表格、书写时不误触', async () => {
  const p = await open(PHONE);
  const L = await matLocs(p);
  await start(p, L);
  const q = await rect(p, '#rq'), y = q.t + 30;
  await swipe(p, 320, y, 80, y + 8); assert.equal(await run(p, 'RUN.idx'), 1, '左滑到下一题');
  await swipe(p, 80, y, 320, y + 8); assert.equal(await run(p, 'RUN.idx'), 0, '右滑回上一题');
  await swipe(p, 200, q.b - 40, 150, q.t + 20); assert.equal(await run(p, 'RUN.idx'), 0, '竖向滚动不切题');
  await swipe(p, 8, y, 300, y); await swipe(p, 385, y, 100, y); assert.equal(await run(p, 'RUN.idx'), 0, '屏幕边缘留给系统手势');
  assert.equal(await run(p, 'JSON.stringify(RUN.ans)'), '{}', '滑动不能选中选项');
  await click(p, '#pad');
  await swipe(p, 320, y, 80, y + 8); assert.equal(await run(p, 'RUN.idx'), 0, '手写时不切题');
  assert.equal(await run(p, 'Scratchpad.getRecord(Scratchpad.qid).strokes.length'), 1, '手写应留下笔迹');
  await click(p, '#pad');
  await swipe(p, 320, y, 80, y + 8); assert.equal(await run(p, 'RUN.idx'), 1, '收起草稿后恢复滑动切题');
  // 宽表格图
  const wide = await run(p, `(async()=>{const m=await D.mat();for(const [pi,x] of (await D.papers()).papers.entries()){if(!x.m['06'])continue;const [st,n]=x.m['06'];const g=m[pi]&&m[pi]['06'];if(!g)continue;const k=g.findIndex(h=>/width="6\\d\\d/.test(h));if(k<0)continue;const qs=await getQs([...Array(n).keys()].map(i=>st+i));const j=qs.findIndex(q=>q.g===k);if(j>=0)return st+j}})()`);
  await start(p, [L[0], wide, L[1]]); await click(p, '#next'); await at(p, 2);
  await p.waitForFunction(() => { const x = document.querySelector('#rmat .xs'); return x && x.scrollWidth > x.clientWidth + 5 && x.clientHeight > 30; });
  await p.evaluate(() => document.querySelector('#rmat .xs').scrollIntoView({ block: 'start' }));
  const w = await rect(p, '#rmat .xs');
  await swipe(p, 320, w.t + 20, 80, w.t + 20);
  assert.equal(await run(p, 'RUN.idx'), 1, '在宽表格上横滑只滚动表格');
  assert.ok(await p.evaluate(() => document.querySelector('#rmat .xs').scrollLeft) > 20);
});

await test('骨架：材料上的笔迹同组共用，题目笔迹各题独立，仅 Pencil 时手指不留痕', async () => {
  const p = await open(PAD_H);
  await start(p, await matLocs(p));
  await penLine(p, '[data-sp="mat"]'); await penLine(p, '[data-sp="stem"]');
  const cnt = () => run(p, '[Scratchpad.getRecord(Scratchpad.layers.mat.key).strokes.length,Scratchpad.getRecord(Scratchpad.qid).strokes.length]');
  assert.deepEqual(await cnt(), [1, 1]);
  await p.waitForTimeout(900);
  await click(p, '#next'); await at(p, 2); await p.waitForTimeout(150);
  assert.deepEqual(await cnt(), [1, 0]);
  const r = await rect(p, '.stem');
  await swipe(p, r.l + 30, r.t + 10, r.l + 60, r.t + 12);
  assert.deepEqual(await cnt(), [1, 0], '默认只认 Pencil');
  const g0 = await penGap(p, '[data-sp="mat"]', 'mat');
  await p.setViewportSize(PAD_V); await p.waitForTimeout(400);
  const g1 = await penGap(p, '[data-sp="mat"]', 'mat');
  assert.ok(Math.abs(g1[0] - g0[0]) <= 2 && Math.abs(g1[1] - g0[1]) <= 2, `材料笔迹 ${g0} -> ${g1}`);
  await click(p, '#pad'); await click(p, '#spUndo');
  assert.deepEqual(await cnt(), [0, 0], '撤销作用于最近一笔');
});

/* ---- 报告与历史 ---- */
const paperStart = async (p, pid = 0) => { await go(p, '#/paper/' + pid); await click(p, '#all'); await click(p, '.dlg [data-v="free"]'); await p.waitForSelector('.opt'); };
// 直接写入作答：前 right 题答对，接着 wrong 题答错
const fill = (p, right, wrong) => run(p, `(async()=>{const qs=await getQs(RUN.locs.slice(0,${right + wrong}));qs.forEach((q,i)=>{RUN.ans[i]=i<${right}?q.a:(q.a==='A'?'B':'A');RUN.qSec[i]=30});saveRun();nav()})()`).then(() => p.waitForTimeout(400));
const submitRun = async p => { await click(p, '#card'); await p.waitForSelector('[data-submit]'); await click(p, '[data-submit]'); await p.waitForSelector('.dlg'); await click(p, '.dlg [data-v="ok"]'); };
const oldPaper = ts => ({ ans: { 0: 'A', 1: 'B', 2: 'C' }, judged: Object.fromEntries([...Array(129).keys()].map(i => [i, true])), res: { 0: 1, 1: 0, 2: 1 }, qSec: { 0: 20, 1: 30, 2: 40 }, t0: ts - 9e7, idx: 2, done: true, ts });

await test('报告 B8：交卷后给出正确率、分模块成绩、未答题和只看错题，不能重复交卷', async () => {
  for (const vp of [PHONE, PAD_V, PAD_H]) {
    const p = await open(vp);
    await paperStart(p); await fill(p, 8, 4);
    await submitRun(p); await p.waitForSelector('.rep-top');
    const t = (await p.textContent('.rep-top')).replace(/\s+/g, ' ');
    const N = await run(p, 'D.papers().then(d=>d.papers[0].n)');
    assert.match(t, new RegExp(`8 ?/ ${N} 题答对`)); assert.equal((await p.textContent('#repAcc')).trim(), '67%');
    assert.match(t, new RegExp(`${N - 12}未答`));
    assert.equal(await p.locator('.tbl tbody tr').count(), await run(p, 'D.papers().then(d=>Object.keys(d.papers[0].m).length)'));
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '报告页不应横向溢出');
    assert.deepEqual(await run(p, '[Store.log().length,Object.keys(Store.wrong()).length,Store.paperHistory().length]'), [12, 4, 1]);
    await click(p, '#vBad'); await p.waitForSelector('.exp');
    assert.equal((await p.textContent('#pos')).trim(), '1/4');
    assert.match(await p.textContent('.qhead .no'), /第 9 题/);
    await click(p, '#card'); assert.equal(await p.locator('[data-submit]').count(), 0, '看解析时不再有交卷');
    await click(p, '[data-x]'); await click(p, '#quit'); await p.waitForSelector('.rep-top');
    await p.goBack(); await p.goBack(); await p.waitForTimeout(400);
    assert.equal(await run(p, 'Store.paperHistory().length'), 1);
    assert.deepEqual(p.errors, []);
  }
});

await test('报告：试卷页和列表不再把作答比例写成百分比成绩', async () => {
  const p = await open(PHONE);
  await paperStart(p); await fill(p, 8, 4); await click(p, '#next'); await p.waitForTimeout(200);
  await click(p, '#quit'); await p.waitForSelector('#resume');
  assert.match((await p.textContent('.result')).replace(/\s+/g, ' '), /12 ?\/ \d+ 题已作答，还没交卷/);
  assert.doesNotMatch(await p.textContent('.result'), /%/);
  await go(p, '#/papers'); assert.match(await p.textContent('.pitem[data-i="0"] .go'), /^进度 12\/\d+$/);
  await go(p, '#/paper/0'); await click(p, '#resume'); await p.waitForSelector('.opt'); await submitRun(p); await p.waitForSelector('.rep-top');
  await go(p, '#/papers'); assert.match(await p.textContent('.pitem[data-i="0"] .go'), /^已交卷 · 答对 8\/\d+$/);
  await go(p, '#/paper/0'); await click(p, '#restart'); await click(p, '.dlg [data-v="ok"]'); await p.waitForSelector('.dlg [data-v="free"]'); await click(p, '.dlg [data-v="free"]'); await p.waitForSelector('.opt');
  assert.deepEqual(await run(p, '[RUN.idx,Object.keys(RUN.ans).length,RUN.done,Store.paperHistory().length]'), [0, 0, false, 1], '重新开始不丢历史');
});

await test('历史 B5：专项退出、刷新、关掉标签页后都能恢复', async () => {
  const p = await open(PHONE);
  const L = (await single(p)).slice(0, 5);
  await go(p, '#/drill'); await start(p, L);
  await click(p, '.opt'); await p.waitForSelector('.exp'); await click(p, '#next'); await at(p, 2); await click(p, '#mark');
  await click(p, '#quit'); await p.waitForTimeout(300);
  assert.match(p.url(), /#\/drill$/, '退出后回到来处');
  await go(p, '#/home');
  assert.match(await p.textContent('.last-card'), /测试练习.*做到第 2 题，已答 1\/5/s);
  await click(p, '#resumeLast'); await p.waitForSelector('.opt');
  assert.deepEqual(await run(p, '[RUN.idx,Object.keys(RUN.ans).length,RUN.mark[1]]'), [1, 1, 1]);
  await click(p, '.opt'); await p.waitForSelector('.exp');
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.exp');
  assert.equal(await run(p, 'RUN.idx'), 1);
  const ctx = p.context(); await p.close();             // 关标签页：sessionStorage 没了
  const p2 = await ctx.newPage(); p2.errors = [];
  await p2.goto(BASE + '#/history', { waitUntil: 'networkidle' });
  assert.equal(await p2.locator('[data-go]').count(), 1);
  await click(p2, '[data-go]'); await p2.waitForSelector('.opt');
  assert.deepEqual(await run(p2, '[RUN.idx,Object.keys(RUN.judged).length]'), [1, 2]);
  const p3 = await ctx.newPage(); await p3.goto(BASE + '#/run', { waitUntil: 'networkidle' }); await p3.waitForSelector('.opt');
  assert.equal(await run(p3, 'RUN.idx'), 1, '直接打开做题地址也能接上');
  await p3.close();
  for (const n of [3, 4, 5]) { await click(p2, '#next'); await at(p2, n); await p2.waitForTimeout(100); await click(p2, '.opt'); await p2.waitForSelector('.exp'); }
  await p2.waitForFunction(() => window.eval('RUN.done'));
  assert.equal(await p2.textContent('#nextt'), '看报告');
  assert.deepEqual(await run(p2, '[Object.keys(Runs.all()).length,Store.drillHistory().length,Store.log().length]'), [0, 1, 5]);
  await click(p2, '#next'); await p2.waitForSelector('.rep-top');
  assert.equal(await p2.locator('.rep-nums button').count(), 5);
  await go(p2, '#/history'); assert.equal(await p2.locator('#doneList .hitem').count(), 1);
  assert.equal(await run(p2, '"runs" in GhSync.localSnapshot()'), false, '未完成专项不进同步数据');
});

await test('历史 B13：错题单题重做后退出，回到错题本', async () => {
  const p = await open(PHONE);
  const [a] = await single(p);
  await run(p, `getQ(${a}).then(q=>Store.markWrong(q,${a},false))`);
  await go(p, '#/wrong'); await click(p, '[data-do]'); await p.waitForSelector('.opt'); await click(p, '#quit'); await p.waitForTimeout(300);
  assert.match(p.url(), /#\/wrong$/);
});

await test('兼容：旧版记录能读，打开各页面后原数据一字不改', async () => {
  const T = 1790000000000;
  const seed = {
    'xc.paper': { 0: oldPaper(T), 1: { ans: { 0: 'B' }, judged: {}, res: {}, qSec: { 0: 12 }, t0: T, idx: 4, done: false, ts: T } },
    'xc.paperHistory': [{ pid: 0, title: '旧套卷', total: 129, answered: 3, correct: 2, accuracy: 2, sec: 93600, byModule: { '01': { name: '政治理论', total: 129, answered: 3, correct: 2, accuracy: 2, sec: 90 } }, ts: T },
      { pid: 0, title: '更早的旧套卷', total: 129, answered: 3, correct: 1, accuracy: 1, sec: 5000, byModule: {}, ts: T - 9e8 }],
    'xc.drillHistory': [{ title: '旧专项', mode: 'drill', filter: null, total: 10, correct: 6, accuracy: 60, sec: 300, ts: T }],
    'xc.log': [{ id: 1, qid: 1, loc: 1, pick: 'A', ans: 'A', ok: true, sec: 3, m: '01', tp: '', kp: [], mode: 'drill', d: '2026-09-21', t: T, ts: T }],
    'xc.star': { 77: { t: 5, loc: 100, m: '01' } }, 'xc.lastPaper': 1,
    'xc.prefs': { lastPaper: { pid: 1, ts: 9 }, drill: { m: 'all', y: 2024, r: 'all', n: 30, dedupe: true, order: 'rand', ts: 9 } },
  };
  const p = await open(PAD_H, { seed });
  for (const h of ['#/home', '#/papers', '#/history', '#/stats', '#/wrong', '#/drill', `#/report?h=paper&pid=0&ts=${T}`, `#/report?h=paper&pid=0&ts=${T - 9e8}`, `#/report?h=drill&ts=${T}`, '#/report?h=prog&pid=0']) await go(p, h);
  for (const [k, v] of Object.entries(seed)) if (k !== 'xc.star') assert.deepEqual(await run(p, `JSON.parse(localStorage.getItem('${k}'))`), v, k);
  assert.ok(await run(p, 'Store.star()[77]'), '题号对不上题库的收藏也要保留');
  await go(p, `#/report?h=paper&pid=0&ts=${T}`);
  assert.match(await p.textContent('.rep-top'), /1 分 30 秒/, '旧记录的 26 小时用时应换成各题之和');
  assert.equal(await p.locator('.rep-nums .no').count(), 1, '逐题结果可由旧进度补全');
  await go(p, `#/report?h=drill&ts=${T}`); assert.match(await p.textContent('#view'), /旧版本留下的记录/);
  await go(p, '#/paper/1'); await click(p, '#resume'); await p.waitForSelector('.opt');
  assert.deepEqual(await run(p, '[RUN.idx,RUN.ans[0]]'), [4, 'B']);
  assert.deepEqual(p.errors, []);
});

await test('兼容：旧版做到一半的会话升级后能接着做', async () => {
  const p0 = await open(); const L = (await single(p0)).slice(0, 3);
  const ctx = p0.context(), p = await ctx.newPage(); p.errors = [];
  await p.addInitScript(l => { if (!sessionStorage.getItem('xc.run')) sessionStorage.setItem('xc.run', JSON.stringify({ kind: 'drill', mode: 'drill', title: '旧会话', locs: l, idx: 1, ans: { 0: 'A' }, judged: { 0: true }, res: { 0: 1 }, qSec: { 0: 9 }, qShownAt: Date.now(), t0: Date.now() - 60000, paper: null, filter: null, batchRecorded: false, done: false })); }, L);
  await p.goto(BASE + '#/run', { waitUntil: 'networkidle' }); await p.waitForSelector('.opt');
  assert.deepEqual(await run(p, '[RUN.idx,RUN.ans[0]]'), [1, 'A']);
  await click(p, '#quit'); await p.waitForTimeout(300);
  assert.equal(await run(p, 'Object.values(Runs.all())[0].title'), '旧会话');
});

await test('兼容：闲置标签页关闭时，不会盖掉其他设备同步来的新进度', async () => {
  const p = await open(PHONE);
  await paperStart(p); await click(p, '.opt'); await p.waitForTimeout(100);
  await p.evaluate(() => { const x = Store.paperP(); x[0] = { ...x[0], ans: { 0: 'A', 1: 'B', 2: 'C' }, idx: 2, ts: Date.now() + 5000 }; LS.set('paper', x); });
  // 逐题时间等内部字段可以补，答案、位置、更新时间都不能变
  const state = () => run(p, '(({ans,idx,ts,done,t0})=>({ans,idx,ts,done,t0}))(Store.paperP()[0])'), before = await state();
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.opt');
  assert.deepEqual(await state(), before);
  assert.deepEqual(await run(p, '[RUN.idx,RUN.ans[2]]'), [2, 'C'], '应接着更新的那份进度');
  // 做题途中才同步到的进度也不能被下一次作答盖掉
  await p.evaluate(() => { const x = Store.paperP(); x[0] = { ...x[0], ans: { ...x[0].ans, 7: 'D' }, ts: Date.now() + 9000 }; LS.set('paper', x); });
  await click(p, '.opt[data-l="A"]'); await p.waitForTimeout(100);
  assert.deepEqual(await run(p, '[Store.paperP()[0].ans[2].includes("A"),Store.paperP()[0].ans[7]]'), [true, 'D']);
});

/* ---- 计时与模式 ---- */
const used = p => run(p, 'sumSec(RUN.qSec)');
const hide = (p, on) => p.evaluate(on => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); document.dispatchEvent(new Event('visibilitychange')); }, on);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.75, `${msg}：${a} 应约等于 ${b}`);

await test('计时 B4 B14：切后台、暂停、看解析、离开后都不计时', async () => {
  const p = await open(PHONE);
  await start(p, (await single(p)).slice(0, 4));
  await p.waitForTimeout(1500);
  const a = await used(p); assert.ok(a > 1 && a < 2.6, '可见时应计时 ' + a);
  await hide(p, true); await p.waitForTimeout(2000); await hide(p, false); await p.waitForTimeout(100);
  near(await used(p), a, '切到后台');
  await click(p, '#timer'); assert.equal(await p.isVisible('#rpause'), true);
  const b = await used(p); await p.keyboard.press('a'); await p.waitForTimeout(1500);
  near(await used(p), b, '暂停'); assert.equal(await run(p, 'JSON.stringify(RUN.ans)'), '{}', '暂停时不能作答');
  await click(p, '#unpause'); await p.waitForTimeout(1700);
  assert.ok(await used(p) > b + 0.8, '继续后应接着走');
  await click(p, '.opt'); await p.waitForSelector('.exp');
  const c = await used(p); await p.waitForTimeout(1500); near(await used(p), c, '看解析');
  assert.match(await p.textContent('.spent'), /本题用时 0:0\d/);
  near(await run(p, 'Store.log()[0].sec'), c, '作答记录里的用时');
  await click(p, '#quit'); await p.waitForTimeout(1500); await go(p, '#/home'); await click(p, '#resumeLast'); await p.waitForSelector('.exp');
  near(await used(p), c, '离开再回来');
});

await test('计时：离开 26 小时后套卷用时不变，交卷后不再走', async () => {
  const T = Date.now() - 26 * 3600e3;
  const p = await open(PHONE, { seed: { 'xc.paper': { 0: { ans: { 0: 'A' }, judged: {}, res: {}, qSec: { 0: 65 }, t0: T, idx: 1, done: false, ts: T } } } });
  await go(p, '#/paper/0'); await click(p, '#resume'); await p.waitForSelector('.opt');
  assert.match(await p.textContent('#timer'), /^1:0[56]$/);
  await submitRun(p); await p.waitForSelector('.rep-top');
  assert.match(await p.textContent('.rep-top'), /1 分 [5-9] 秒/);
  const s = await run(p, 'Store.paperHistory()[0].sec'); assert.ok(s >= 65 && s < 72, '历史用时 ' + s);
});

await test('计时：120 分钟倒计时可选，到点可交卷或继续并单独显示超时', async () => {
  const p = await open(PHONE);
  await go(p, '#/paper/0'); await click(p, '#all'); await click(p, '.dlg [data-v="limit"]'); await p.waitForSelector('.opt');
  assert.match(await p.textContent('#timer'), /^剩 (2:00:00|1:59:5\d)$/);
  await click(p, '.opt'); await run(p, 'RUN.qSec[3]=7185');
  await p.waitForSelector('.dlg h4', { timeout: 25000 });
  assert.match(await p.textContent('.dlg'), /120 分钟到了/);
  await click(p, '.dlg [data-v="go"]'); await p.waitForTimeout(1200);
  assert.match(await p.textContent('#timer'), /^超时 0:0\d$/); assert.equal(await p.locator('.dlg').count(), 0);
  await click(p, '#quit'); await p.waitForSelector('#resume'); await click(p, '#resume'); await p.waitForSelector('.opt'); await p.waitForTimeout(700);
  assert.match(await p.textContent('#timer'), /^超时/); assert.equal(await p.locator('.dlg').count(), 0, '同一次只提醒一次');
});

await test('模式：做题模式做完统一对答案，背题模式每题立即看，选择会记住', async () => {
  const p = await open(PHONE);
  await go(p, '#/drill'); await click(p, '.chip[data-g="n"][data-v="10"]');
  assert.equal(await p.getAttribute('[data-judge="each"]', 'aria-pressed'), 'true', '默认沿用原来的每题判分');
  await click(p, '[data-judge="end"]'); await click(p, '#start'); await p.waitForSelector('.opt');
  await click(p, '.opt'); await p.waitForTimeout(250);
  assert.equal(await p.locator('.exp').count(), 0); assert.equal(await run(p, 'Store.log().length'), 0);
  assert.equal(await p.locator('.opt.sel').count(), 1);
  await fill(p, 6, 3); await submitRun(p); await p.waitForSelector('.rep-top');
  assert.match((await p.textContent('.rep-top')).replace(/\s+/g, ' '), /6 ?\/ 10 题答对.*67%/);
  assert.deepEqual(await run(p, '[Store.log().length,Object.keys(Store.wrong()).length,Store.drillHistory().length,Object.keys(Runs.all()).length]'), [9, 3, 1, 0]);
  await go(p, '#/drill');
  assert.equal(await p.getAttribute('[data-judge="end"]', 'aria-pressed'), 'true');
  assert.equal(await run(p, 'Store.prefs().drill.n'), 10, '切换模式不能丢掉其他筛选偏好');
  await click(p, '[data-judge="each"]'); await click(p, '#start'); await p.waitForSelector('.opt');
  const multi = await run(p, 'getQ(RUN.locs[0]).then(q=>q.a.length>1)');
  await click(p, '.opt'); if (multi) await click(p, '#ok');
  await p.waitForSelector('.exp');
});

await test('错题：连续做对 2 次才移出，中间做错重新计，旧错题可用', async () => {
  const p0 = await open();
  const [id, loc] = await run(p0, `(async()=>{const l=${(await single(p0))[0]};return [(await getQ(l)).id,l]})()`);
  const p = await open(PHONE, { seed: { 'xc.wrong': { [id]: { n: 3, t: 5, loc, m: '01', reason: '计算失误', note: '备注' } } } });
  const redo = async right => {
    await go(p, '#/wrong'); await click(p, '[data-do]'); await p.waitForSelector('.opt'); await p.waitForTimeout(150);
    const L = await run(p, `getQ(${loc}).then(q=>${right}?q.a:q.L.find(x=>x!==q.a))`);
    await click(p, `.opt[data-l="${L}"]`); await p.waitForSelector('.exp'); await click(p, '#quit'); await p.waitForTimeout(200);
  };
  const rec = () => run(p, `Store.wrong()[${id}]||null`);
  await redo(true); assert.equal((await rec()).streak, 1); assert.equal((await rec()).note, '备注');
  await go(p, '#/wrong'); assert.match(await p.textContent('.qrow'), /再对 1 次移出/);
  await redo(false); assert.deepEqual([(await rec()).streak, (await rec()).n], [0, 4]);
  await redo(true); assert.ok(await rec()); await redo(true); assert.equal(await rec(), null);
  assert.ok(await run(p, `Store.deleted().wrong[${id}]>0`), '移出要留下删除凭证，供同步使用');
});

await test('兼容：新增字段经过云端合并不丢，旧云端数据照常合并', async () => {
  const p = await open(PHONE);
  const out = await p.evaluate(() => {
    LS.set('wrong', { 5: { n: 2, t: 200, loc: 1, m: '01', streak: 1 }, 6: { n: 1, t: 100, loc: 2, m: '01' } });
    LS.set('paper', { 0: { ans: { 0: 'A' }, judged: {}, res: {}, qSec: { 0: 3.25 }, mark: { 0: 1 }, limit: 7200, t0: 1, idx: 0, done: false, ts: 50 } });
    LS.set('drillHistory', [{ title: 'x', mode: 'drill', filter: null, total: 1, correct: 1, accuracy: 100, sec: 3, ts: 9, answered: 1, ans: 'A', res: '1', secs: '3', locs: [1] }]);
    Store.setPref('drill', { n: 20, judge: 'end' });
    const remote = GhSync.parsePayload({ schemaVersion: 2, wrong: { 5: { n: 3, t: 100, loc: 1, m: '01' }, 7: { n: 1, t: 1, loc: 3, m: '02' } }, star: {}, log: [{ id: 5, t: 1, ok: false }],
      paper: { 0: { ans: {}, ts: 10 }, 9: { ans: { 0: 'B' }, ts: 7 } }, paperHistory: [{ pid: 9, title: 'r', total: 5, correct: 1, ts: 3 }], drillHistory: [{ title: 'x', mode: 'drill', total: 1, correct: 1, accuracy: 100, sec: 3, ts: 9 }], prefs: { drill: { n: 50, ts: 1 } } });
    const m = GhSync.computeMerged(remote);
    return { m, safe: validateMergeSafety(remote, m).ok };
  });
  assert.equal(out.safe, true);
  assert.deepEqual([out.m.wrong[5].streak, out.m.wrong[5].n, Object.keys(out.m.wrong).length], [1, 3, 3]);
  assert.deepEqual([out.m.paper[0].mark, out.m.paper[0].limit, out.m.paper[9].ans], [{ 0: 1 }, 7200, { 0: 'B' }]);
  assert.deepEqual([out.m.drillHistory.length, out.m.drillHistory[0].ans, out.m.prefs.drill.judge, out.m.paperHistory.length, out.m.log.length], [1, 'A', 'end', 1, 1]);
});

await test('兼容：登录迁移时，已归档的大日志整份带走', async () => {
  const p = await open(PHONE);
  const r = await p.evaluate(async () => {
    const base = buildLogEntry(await getQ(60), 60, 'A', true, 42, 'drill', 12, 1700000000000);
    Store.setLog(Array.from({ length: 25000 }, (_, i) => ({ ...base, t: base.t + i, ts: base.t + i })));
    while (LogBook.putting) await LogBook.putting;
    const over = LogBook.over();
    await enterUser('tester');
    const n = Store.log().length;
    LogBook.cache = null; await LogBook.load();
    return [over, n, Store.log().length, localStorage.getItem('xc.log')];
  });
  assert.deepEqual(r, [true, 25000, 25000, null]);
});

/* ==== 后续测试插在这里 ==== */

await test('B14 材料错绑修复：照片原题（loc=4052）无材料，切题不残留上一题材料', async () => {
  const p = await open({ width: 1024, height: 768 });
  // 4034 为卷34言语第1题（真带生成式AI材料），4052 为同卷言语语句排序（已解除错绑）
  await start(p, [4034, 4052], { judge: 'each' });
  assert.equal(await p.evaluate(() => document.querySelector('#rmain').classList.contains('has-mat')), true, '第1题应显示材料');
  assert.match(await p.textContent('#rmat'), /生成式人工智能/);
  await click(p, '#next');
  await at(p, 2);
  const st = await p.evaluate(() => ({
    hasMat: document.querySelector('#rmain').classList.contains('has-mat'),
    matText: document.querySelector('#rmat').textContent.trim(),
    stem: document.querySelector('.stem').textContent,
  }));
  assert.equal(st.hasMat, false, '无材料语句排序题不应再分屏');
  assert.equal(st.matText, '', '切到无材料题后材料区必须清空');
  assert.match(st.stem, /动画电影若想在更广阔的范围内获得市场认可/);
  assert.deepEqual(p.errors, []);
});

await test('B15 双击题面空白区自动启停草稿板，选项/按钮/Apple Pencil 不误触', async () => {
  const p = await open({ width: 1024, height: 768 });
  await start(p, [4034, 4052], { judge: 'each' });
  const dispatchTap = (sel, pointerType = 'touch', dx = 0, dy = 0) => p.evaluate(({ s, pt, dx, dy }) => {
    const el = document.querySelector(s);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width * 0.5, y = r.top + r.height * 0.5;
    const base = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 11, pointerType: pt, button: 0, clientX: x, clientY: y };
    el.dispatchEvent(new PointerEvent('pointerdown', base));
    el.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: x + dx, clientY: y + dy }));
  }, { s: sel, pt: pointerType, dx, dy });

  // 1. 双击题面空白/题干 -> 开启草稿板
  assert.equal(await run(p, 'Scratchpad.expanded'), false);
  await dispatchTap('.stem', 'touch');
  await p.waitForTimeout(80);
  await dispatchTap('.stem', 'touch');
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '手指双击题面应开启草稿板');
  assert.ok(await p.locator('#spBar .sp-pill').isVisible());

  // 2. 用 Apple Pencil 快速双点 -> 画笔迹，绝不关闭草稿板
  await dispatchTap('.stem', 'pen');
  await p.waitForTimeout(80);
  await dispatchTap('.stem', 'pen');
  assert.equal(await run(p, 'Scratchpad.expanded'), true, 'Pencil 快速双点不能误关草稿板');

  // 等 penAt 冷却后再测手指双击关闭
  await p.waitForTimeout(550);

  // 3. 双击选项 -> 不切换草稿板（只选答案）
  await dispatchTap('.opt', 'touch');
  await p.waitForTimeout(80);
  await dispatchTap('.opt', 'touch');
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '双击选项不能误关草稿板');

  // 4. 双击分屏分隔条 -> 不切换草稿板
  await dispatchTap('#rsplit', 'touch');
  await p.waitForTimeout(80);
  await dispatchTap('#rsplit', 'touch');
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '双击分隔条不能误关草稿板');

  // 5. 大位移拖动 -> 不切换草稿板
  await dispatchTap('.stem', 'touch', 40, 0);
  await p.waitForTimeout(80);
  await dispatchTap('.stem', 'touch', 40, 0);
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '大位移滑动不能误判为双击');

  // 6. 再次手指双击材料区空白 -> 关闭草稿板
  await dispatchTap('.mbody', 'touch');
  await p.waitForTimeout(80);
  await dispatchTap('.mbody', 'touch');
  assert.equal(await run(p, 'Scratchpad.expanded'), false, '再次双击材料区应关闭草稿板');
  assert.deepEqual(p.errors, []);
});

await test('B16 默认开启草稿板持久化、切题自动展开且不阻挡手指点选', async () => {
  const p = await open({ width: 1024, height: 768 });
  await start(p, [4052, 213], { judge: 'each' });
  await click(p, '#pad');
  await p.waitForSelector('#spAuto');
  await click(p, '#spAuto');
  assert.equal(await run(p, 'Store.prefs().autoScratch.on'), true);

  // 刷新页面后重新进入做题页，应自动开启草稿板
  await p.reload({ waitUntil: 'networkidle' });
  await start(p, [4052, 213], { judge: 'each' });
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '重新进题应默认开启草稿板');
  assert.equal(await p.getAttribute('#spAuto', 'aria-pressed'), 'true');

  // 默认开启状态下，手指点击选项仍可正常作答
  await p.locator('.opt').first().click();
  await p.waitForSelector('.exp');
  assert.equal(await run(p, 'RUN.ans[0]'), 'A', '默认开草稿板时手指点选选项必须可用');

  // 手动关闭后切下一题，按约定重新自动展开
  await click(p, '#spClose');
  assert.equal(await run(p, 'Scratchpad.expanded'), false);
  await click(p, '#next');
  await at(p, 2);
  assert.equal(await run(p, 'Scratchpad.expanded'), true, '切到下一题时应重新默认展开草稿板');

  // 关闭默认开关后，再次进题不自动展开
  await click(p, '#spAuto');
  await click(p, '#spClose');
  await p.reload({ waitUntil: 'networkidle' });
  await start(p, [4052, 213], { judge: 'each' });
  assert.equal(await run(p, 'Scratchpad.expanded'), false, '关闭偏好后不再默认展开');
  assert.deepEqual(p.errors, []);
});

await test('B17 iPad 1024×768 / 1024×670 / 1180×820 一屏看全题干与全部选项，短选项/含图短选项 2×2，宽图与长文本单列', async () => {
  const waitImgs = page => page.evaluate(() => Promise.all(
    [...document.querySelectorAll('#opts img')].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; }))
  ));
  const checkFit = page => page.evaluate(() => {
    const rqEl = document.querySelector('#rq');
    const rq = rqEl.getBoundingClientRect();
    const stem = document.querySelector('.stem').getBoundingClientRect();
    const opts = [...document.querySelectorAll('.opt')].map(el => el.getBoundingClientRect());
    const lastBottom = Math.max(...opts.map(r => r.bottom));
    const twoCol = document.querySelector('#opts').classList.contains('two-col');
    const overflowX = rqEl.scrollWidth > rqEl.clientWidth + 1;
    let overlap = false;
    for (let i = 0; i < opts.length; i++) {
      for (let j = i + 1; j < opts.length; j++) {
        const a = opts[i], b = opts[j];
        if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) overlap = true;
      }
    }
    return { fit: stem.top >= rq.top - 1 && lastBottom <= rq.bottom + 1, twoCol, overflowX, overlap, n: opts.length };
  });

  // 1024×768 4:3 横屏
  const p = await open({ width: 1024, height: 768 });
  await start(p, [4052, 213, 6482, 18654, 65], { judge: 'each' });

  // 4052: 6句语句排序 + 短选项 -> 2×2 且一屏全显
  const r1 = await checkFit(p);
  assert.equal(r1.twoCol, true, '语句排序短选项应启用 2×2 网格');
  assert.equal(r1.fit, true, '1024×768 下语句排序应一屏看全题干和 4 个选项');

  // 213: 判断推理中等选项 -> 2×2 且一屏全显
  await click(p, '#next'); await at(p, 2);
  const r2 = await checkFit(p);
  assert.equal(r2.twoCol, true, '中等长度选项应启用 2×2 网格');
  assert.equal(r2.fit, true, '1024×768 下常规判断推理应一屏看全');

  // 6482: 含小图短选项（尊/卣/瓿/瓶）-> 2×2 网格、无重叠、无横向溢出、一屏看全
  await click(p, '#next'); await at(p, 3);
  await waitImgs(p);
  const r3 = await checkFit(p);
  assert.equal(r3.twoCol, true, '含小图短选项应启用 2×2 网格');
  assert.equal(r3.overlap, false, '含图 2×2 选项不得重叠');
  assert.equal(r3.overflowX, false, '含图 2×2 选项不得横向溢出');
  assert.equal(r3.fit, true, '1024×768 下含图短选项应一屏看全');

  // 18654: 超宽横图选项 (500×46) -> 自动回退单列
  await click(p, '#next'); await at(p, 4);
  await waitImgs(p);
  const r4w = await checkFit(p);
  assert.equal(r4w.twoCol, false, '超宽横图选项应自动回退单列');

  // 65: 超长纯文本选项 (72字) -> 自动回退单列
  await click(p, '#next'); await at(p, 5);
  const r5 = await checkFit(p);
  assert.equal(r5.twoCol, false, '超长纯文本选项应自动回退单列');

  // 1024×670 (iPad Safari 地址栏占位) 含图短选项仍一屏看全、无重叠无溢出
  const p670 = await open({ width: 1024, height: 670 });
  await start(p670, [6482], { judge: 'each' });
  await waitImgs(p670);
  const r670 = await checkFit(p670);
  assert.equal(r670.twoCol, true, '1024×670 下含图短选项应启用 2×2 网格');
  assert.equal(r670.overlap, false, '1024×670 下含图 2×2 选项不得重叠');
  assert.equal(r670.overflowX, false, '1024×670 下含图 2×2 选项不得横向溢出');
  assert.equal(r670.fit, true, '1024×670 下含图短选项应一屏看全');

  // 1180×820 宽横屏资料分析分屏题 -> 分屏 + 2×2 + 一屏全显
  const p2 = await open(PAD_H);
  await start(p2, [109], { judge: 'each' });
  const r4 = await p2.evaluate(() => {
    const rq = document.querySelector('#rq').getBoundingClientRect();
    const stem = document.querySelector('.stem').getBoundingClientRect();
    const opts = [...document.querySelectorAll('.opt')];
    const last = opts[opts.length - 1].getBoundingClientRect();
    return {
      hasMat: document.querySelector('#rmain').classList.contains('has-mat'),
      twoCol: document.querySelector('#opts').classList.contains('two-col'),
      fit: stem.top >= rq.top - 1 && last.bottom <= rq.bottom + 1,
    };
  });
  assert.equal(r4.hasMat, true);
  assert.equal(r4.twoCol, true);
  assert.equal(r4.fit, true, '1180×820 下资料分析题应一屏看全');
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p670.errors, []);
  assert.deepEqual(p2.errors, []);
});

await test('B18 全站多选筛选：专项/套卷/错题本/收藏夹并集交集、旧偏好兼容与多视口无溢出', async () => {
  const num = async p => Number((await p.textContent('#cnt')).replace(/[^\d]/g, ''));

  // 1) 专项练习：多地区并集 + 多年份交集 + 标题截断 + 「全部」/「清空筛选」
  const p = await open(PAD_H);
  await go(p, '#/drill');
  const totalAll = await num(p);

  await click(p, '.chip[data-g="r"][data-v="北京"]');
  const nBj = await num(p);
  assert.ok(nBj > 0 && nBj < totalAll, '单选北京应有题');

  await click(p, '.chip[data-g="r"][data-v="山东"]');
  const nBjSd = await num(p);
  assert.ok(nBjSd > nBj, `北京+山东并集(${nBjSd})应大于单选北京(${nBj})`);
  assert.doesNotMatch(await p.getAttribute('.chip[data-g="r"][data-v="all"]', 'class'), /\bon\b/, '选中具体项时「全部」不高亮');

  // 叠加多年份交集：(北京 OR 山东) AND (2025 OR 2024)
  await click(p, '.chip[data-g="y"][data-v="2025"]');
  await click(p, '.chip[data-g="y"][data-v="2024"]');
  const nCross = await num(p);
  assert.ok(nCross > 0 && nCross < nBjSd, `跨维交集(${nCross})应小于不限年份(${nBjSd})`);

  // 点击开始练习：校验抽题范围和标题
  await click(p, '#start');
  await p.waitForSelector('.opt');
  const checkDrill = await run(p, `(async()=>{
    const b = await D.buckets();
    const yOk = new Set([...(b.year['2025']||[]), ...(b.year['2024']||[])]);
    const rOk = new Set([...(b.region['北京']||[]), ...(b.region['山东']||[])]);
    return {
      title: RUN.title,
      count: RUN.locs.length,
      allMatch: RUN.locs.length > 0 && RUN.locs.every(l => yOk.has(l) && rOk.has(l)),
    };
  })()`);
  assert.equal(checkDrill.allMatch, true, '专项抽题必须全部满足 (北京 OR 山东) AND (2025 OR 2024)');
  assert.match(checkDrill.title, /2025、2024/, '标题应包含所选多年份');
  assert.match(checkDrill.title, /北京、山东/, '标题应包含所选多地区');

  // 再次进入专项，应记住多选偏好，且加选第3地后标题截断为「等3地」
  await go(p, '#/drill');
  assert.match(await p.getAttribute('.chip[data-g="r"][data-v="北京"]', 'class'), /\bon\b/);
  assert.match(await p.getAttribute('.chip[data-g="r"][data-v="山东"]', 'class'), /\bon\b/);
  assert.match(await p.getAttribute('.chip[data-g="y"][data-v="2025"]', 'class'), /\bon\b/);
  assert.match(await p.getAttribute('.chip[data-g="y"][data-v="2024"]', 'class'), /\bon\b/);
  await click(p, '.chip[data-g="r"][data-v="江苏"]');
  await click(p, '#start');
  await p.waitForSelector('.opt');
  assert.match(await run(p, 'RUN.title'), /等3地/, '超过2个地区时标题应简洁截断为等3地');

  // 回到专项：点「全部」清空年份、逐个取消地区自动回「全部」、点「清空筛选」
  await go(p, '#/drill');
  await click(p, '.chip[data-g="y"][data-v="all"]');
  assert.match(await p.getAttribute('.chip[data-g="y"][data-v="all"]', 'class'), /\bon\b/, '点全部应清空年份');
  await click(p, '.chip[data-g="r"][data-v="北京"]');
  await click(p, '.chip[data-g="r"][data-v="山东"]');
  await click(p, '.chip[data-g="r"][data-v="江苏"]');
  assert.match(await p.getAttribute('.chip[data-g="r"][data-v="all"]', 'class'), /\bon\b/, '全部取消后应自动回到全部');
  await click(p, '.chip[data-g="m"][data-v="03"]');
  await click(p, '.chip[data-g="m"][data-v="05"]');
  assert.ok(await p.locator('#fclear').isVisible(), '有筛选条件时应显示清空筛选按钮');
  await click(p, '#fclear');
  assert.equal(await num(p), totalAll, '清空筛选后题数应恢复全量');

  // 1.5) 回归：取消模块或取消题型时，下级失效考点必须自动清除，不能残留为幽灵选中项导致归 0
  await click(p, '.chip[data-g="m"][data-v="05"]');
  const nMod05 = await num(p);
  assert.ok(nMod05 > 0, '单选判断推理应有题');
  await click(p, '#fclear');

  await click(p, '.chip[data-g="m"][data-v="03"]');
  await click(p, '.chip[data-g="k"][data-v="中心理解"]');
  await click(p, '.chip[data-g="m"][data-v="05"]');
  await click(p, '.chip[data-g="m"][data-v="03"]'); // 取消模块 03，仅留模块 05
  assert.equal(await p.locator('.chip[data-g="k"][data-v="中心理解"]').count(), 0, '取消模块后下级失效考点不应残留');
  assert.match(await p.getAttribute('.chip[data-g="k"][data-v="all"]', 'class'), /\bon\b/, '考点清空后应自动回到全部');
  assert.equal(await num(p), nMod05, '取消模块 A 后匹配题数应恢复为模块 B 正常题数（非 0）');
  await click(p, '#fclear');

  await click(p, '.chip[data-g="m"][data-v="03"]');
  await click(p, '.chip[data-g="t"][data-v="逻辑填空"]');
  const nFill = await num(p);
  assert.ok(nFill > 0, '单选逻辑填空应有题');
  await click(p, '.chip[data-g="t"][data-v="片段阅读"]');
  await click(p, '.chip[data-g="k"][data-v="中心理解"]');
  await click(p, '.chip[data-g="t"][data-v="片段阅读"]'); // 取消题型片段阅读，仅留逻辑填空
  assert.equal(await p.locator('.chip[data-g="k"][data-v="中心理解"]').count(), 0, '取消题型后下级失效考点不应残留');
  assert.match(await p.getAttribute('.chip[data-g="k"][data-v="all"]', 'class'), /\bon\b/, '取消题型后考点应回到全部');
  assert.equal(await num(p), nFill, '取消题型 T1 后匹配题数应恢复为 T2 正常题数（非 0）');
  await click(p, '#fclear');

  // 2) 旧版 prefs.drill 单值格式向后兼容
  const pLegacy = await open(PAD_H, {
    seed: { 'xc.prefs': { drill: { y: 2025, r: '北京', n: 20, dedupe: true, order: 'rand', ts: 1 } } },
  });
  await go(pLegacy, '#/drill');
  assert.match(await pLegacy.getAttribute('.chip[data-g="y"][data-v="2025"]', 'class'), /\bon\b/, '旧版单值年份应兼容');
  assert.match(await pLegacy.getAttribute('.chip[data-g="r"][data-v="北京"]', 'class'), /\bon\b/, '旧版单值地区应兼容');
  assert.deepEqual(pLegacy.errors, []);

  // 3) 套卷列表多选 + URL hash 多值/旧单值兼容
  await go(p, '#/papers');
  await click(p, '#fr .chip[data-v="北京"]');
  const pBj = await p.locator('.pitem').count();
  await click(p, '#fr .chip[data-v="山东"]');
  const pBjSd = await p.locator('.pitem').count();
  assert.ok(pBjSd > pBj, `套卷北京+山东(${pBjSd})应多于单选北京(${pBj})`);
  await click(p, '#fy .chip[data-v="2025"]');
  await click(p, '#fy .chip[data-v="2024"]');
  const pCross = await p.locator('.pitem').count();
  const paperCheck = await run(p, `(async()=>{
    const P = (await D.papers()).papers;
    return P.filter(x => (x.y===2025||x.y===2024) && (x.r==='北京'||x.r==='山东')).length;
  })()`);
  assert.equal(pCross, paperCheck, '套卷多选结果数量应与交并集计算一致');
  await go(p, '#/papers?y=2025,2024&r=%E5%8C%97%E4%BA%AC,%E5%B1%B1%E4%B8%9C');
  assert.equal(await p.locator('.pitem').count(), paperCheck, 'URL 多值 hash 应正确回显');
  await go(p, '#/papers?y=2025&r=%E5%8C%97%E4%BA%AC');
  assert.match(await p.getAttribute('#fy .chip[data-v="2025"]', 'class'), /\bon\b/, 'URL 旧单值 hash 应兼容');
  assert.match(await p.getAttribute('#fr .chip[data-v="北京"]', 'class'), /\bon\b/, 'URL 旧单值地区应兼容');

  // 4) 错题本 & 收藏夹多选筛选
  const seedData = await run(p, `(async()=>{
    const P = (await D.papers()).papers;
    const picks = [];
    for (const r of ['北京', '山东', '江苏']) {
      const paper = P.find(x => x.r === r && x.m['03'] && x.m['05']);
      if (paper) picks.push([paper.m['03'][0], '审题马虎'], [paper.m['05'][0], '知识点盲区']);
    }
    const qs = await getQs(picks.map(x => x[0]));
    const wrong = {}, star = {};
    qs.forEach((q, i) => {
      wrong[q.id] = { id: q.id, loc: picks[i][0], m: q.m, n: 1, t: 1000 + i, reason: picks[i][1] };
      star[q.id] = { id: q.id, loc: picks[i][0], m: q.m, t: 1000 + i };
    });
    return { 'xc.wrong': wrong, 'xc.star': star };
  })()`);
  const pSaved = await open(PAD_H, { seed: seedData });
  await go(pSaved, '#/wrong');
  assert.equal(await pSaved.locator('.qrow').count(), 6);
  await click(pSaved, '#wfilters .chip[data-g="r"][data-v="北京"]');
  await click(pSaved, '#wfilters .chip[data-g="r"][data-v="山东"]');
  assert.equal(await pSaved.locator('.qrow').count(), 4, '错题本北京+山东并集应为 4 题');
  await click(pSaved, '#wfilters .chip[data-g="reason"][data-v="审题马虎"]');
  assert.equal(await pSaved.locator('.qrow').count(), 2, '错题本叠加错因交集应为 2 题');
  assert.match(await pSaved.textContent('#redo'), /重做筛选错题（2 题）/);
  await click(pSaved, '#redo');
  await pSaved.waitForSelector('.opt');
  assert.equal(await run(pSaved, 'RUN.locs.length'), 2, '重做筛选错题应只抽筛选后的 2 题');

  await go(pSaved, '#/star');
  assert.equal(await pSaved.locator('.qrow').count(), 6);
  await click(pSaved, '#sfilters .chip[data-g="r"][data-v="北京"]');
  await click(pSaved, '#sfilters .chip[data-g="r"][data-v="江苏"]');
  assert.equal(await pSaved.locator('.qrow').count(), 4, '收藏夹北京+江苏并集应为 4 题');
  await click(pSaved, '#sfilters .chip[data-g="m"][data-v="03"]');
  assert.equal(await pSaved.locator('.qrow').count(), 2, '收藏夹叠加模块交集应为 2 题');
  assert.deepEqual(pSaved.errors, []);

  // 5) 多视口无横向溢出校验
  for (const vp of [PHONE, { width: 768, height: 1024 }, { width: 1024, height: 768 }, PAD_H]) {
    const pv = await open(vp, { seed: seedData });
    for (const h of ['#/drill', '#/papers', '#/wrong', '#/star']) {
      await go(pv, h);
      const ov = await pv.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      assert.equal(ov, false, `视口 ${vp.width}×${vp.height} 页面 ${h} 不应横向溢出`);
    }
    assert.deepEqual(pv.errors, []);
  }
  assert.deepEqual(p.errors, []);
});

console.log(`\n${passed} 通过，${failed} 失败；api.github.com 请求 ${ghCalls} 次`);
await browser.close();
process.exit(failed || ghCalls ? 1 : 0);
