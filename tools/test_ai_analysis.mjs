#!/usr/bin/env node
/* AI分析模块单元测试 + 无头 Chrome CDP 端到端实测验证 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/* ==================== 1. 纯逻辑单元测试 ==================== */
function runUnitTests() {
  const code = fs.readFileSync(path.join(ROOT, 'assets/ai-analysis.js'), 'utf8');
  const ctx = { window: {}, URLSearchParams };
  vm.runInNewContext(code, ctx);
  const AI = ctx.window.AIAnalysis;
  assert.ok(AI && Object.keys(AI.METHODS).length >= 25, '方法论库应覆盖核心行测题型');

  // 题型校正测试
  const qFill = {
    m: '03', t: '语句表达', k: '语句排序',
    s: '近年来，文化产业蓬勃发展。__________________，因此需要加强版权保护。填入画横线部分最恰当的一项是（ ）。',
    o: ['但盗版问题随之而来严重制约行业进步', '文化消费市场规模也在不断扩大', '人才队伍建设成为当务之急', '技术革新推动传播渠道多元化'],
  };
  const dFill = AI.detectQuestionType(qFill);
  assert.equal(dFill.label, '语句填空');
  assert.equal(dFill.corrected, true);

  const qOrder = {
    m: '03', t: '语句表达', k: '语句填空',
    s: '①因此需要规范②然而问题不少③近年来发展迅速④这种现象值得关注⑤对此必须出手。将以上5个句子重新排列，语序最恰当的一项是（ ）。',
    o: ['③④②①⑤', '③②④①⑤', '①②③④⑤', '⑤④③②①'],
  };
  const dOrder = AI.detectQuestionType(qOrder);
  assert.equal(dOrder.label, '语句排序');
  assert.equal(dOrder.corrected, true);

  const qWord = {
    m: '03', t: '逻辑填空', k: '成语辨析',
    s: '这项政策旨在______企业负担，______市场活力。依次填入画横线部分最恰当的一项是（ ）。',
    o: ['减轻 激发', '减少 激励', '降低 触发', '缓解 刺激'],
  };
  const dWord = AI.detectQuestionType(qWord);
  assert.equal(dWord.label, '实词辨析');
  assert.equal(dWord.corrected, true);

  const qDetail = {
    m: '03', t: '片段阅读', k: '中心理解',
    s: '根据上述材料，下列说法不正确的一项是（ ）。',
    o: ['说法甲', '说法乙', '说法丙', '说法丁'],
  };
  const dDetail = AI.detectQuestionType(qDetail);
  assert.equal(dDetail.label, '细节判断');
  assert.equal(dDetail.corrected, true);

  // 真实题库样本特征测试（连续 U+00A0 横线、括号挖空、正文含「态度」）
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/index.json'), 'utf8'));
  const readRealQ = qid => {
    const pos = idx.qids.indexOf(qid);
    assert.ok(pos >= 0, `题库应存在 #${qid}`);
    const loc = idx.locs[pos];
    const shard = JSON.parse(fs.readFileSync(path.join(ROOT, `data/qs/${Math.floor(loc / 600)}.json`), 'utf8'));
    return shard[loc % 600];
  };
  const real5101871 = AI.detectQuestionType(readRealQ(5101871));
  assert.equal(real5101871.label, '语句填空', '#5101871 应从语句排序纠偏为语句填空');
  assert.equal(real5101871.corrected, true);

  const real19526379 = AI.detectQuestionType(readRealQ(19526379));
  assert.equal(real19526379.label, '语句填空', '#19526379 应从语句排序纠偏为语句填空');
  assert.equal(real19526379.corrected, true);

  const real2261914 = AI.detectQuestionType(readRealQ(2261914));
  assert.equal(real2261914.label, '实词辨析', '#2261914 括号挖空应从成语辨析纠偏为实词辨析');
  assert.equal(real2261914.corrected, true);

  const real5509675 = AI.detectQuestionType(readRealQ(5509675));
  assert.equal(real5509675.label, '实词辨析', '#5509675 正文含态度不应误判为态度观点');
  assert.equal(real5509675.methodKey, '03:逻辑填空');

  // 2026-12-30 单题均时口径测试：9 题已答共 664s + 1 题跳过 10s => 均时 74 秒，总耗时 674 秒
  const avgEntries = [
    ...[80, 72, 70, 75, 68, 74, 76, 79, 70].map((sec, i) => ({
      id: 100 + i, loc: 50 + i, m: '03', tp: '片段阅读', kp: ['中心理解'],
      pick: 'A', ans: 'A', ok: true, skipped: false, sec, d: '2026-12-30', ts: 1798612500000 + i * 1000,
    })),
    {
      id: 200, loc: 75, m: '04', tp: '数学运算', kp: ['几何问题'],
      pick: '', ans: 'B', ok: false, skipped: true, sec: 10, d: '2026-12-30', ts: 1798612590000,
    },
  ];
  const avgReport = AI.buildPeriodReport({
    entries: avgEntries, mode: 'day', periodKey: '2026-12-30', qByLoc: new Map(), wrongMap: {},
  });
  assert.equal(avgReport.metrics.answered, 9);
  assert.equal(avgReport.metrics.skipped, 1);
  assert.equal(avgReport.metrics.avgSec, 74, '单题均时应按已答题计算为 74 秒');
  assert.equal(avgReport.metrics.totalSec, 674, '总耗时仍应为全部 674 秒');
  assert.equal(AI.formatShortDuration(avgReport.metrics.totalSec), '11 分 14 秒');

  // 自然周（周一至周日）边界测试
  assert.equal(AI.weekStartKey ? AI.weekStartKey('2026-12-30') : AI.periodKeyOf('2026-12-30', 'week'), '2026-12-28');
  assert.equal(AI.periodKeyOf('2027-01-03', 'week'), '2026-12-28');
  assert.equal(AI.periodKeyOf('2026-12-27', 'week'), '2026-12-21');

  // 跳过题合并与首期/上期对比测试
  const entries = AI.collectAllEntries({
    log: [
      { id: 1, loc: 50, m: '03', tp: '片段阅读', kp: ['细节判断'], pick: 'A', ans: 'C', ok: false, sec: 75, d: '2026-12-30', ts: Date.parse('2026-12-30T10:00:00+08:00') },
      { id: 2, loc: 51, m: '03', tp: '片段阅读', kp: ['中心理解'], pick: 'B', ans: 'B', ok: true, sec: 42, d: '2026-12-30', ts: Date.parse('2026-12-30T10:02:00+08:00') },
      { id: 3, loc: 52, m: '03', tp: '片段阅读', kp: ['细节判断'], pick: 'C', ans: 'C', ok: true, sec: 48, d: '2026-12-22', ts: Date.parse('2026-12-22T09:00:00+08:00') },
    ],
    drillHistory: [
      { title: '专项测试', total: 2, answered: 1, correct: 0, locs: [50, 75], ans: 'A,', res: '0-', secs: '75,18', ts: Date.parse('2026-12-30T10:05:00+08:00') },
    ],
    paperHistory: [],
    wrong: { '1': { n: 2, t: Date.now(), loc: 50, m: '03' } },
  });
  assert.equal(entries.length, 4, '应包含 3 条已答记录与 1 条未答跳过题');
  assert.equal(entries.filter(x => x.skipped).length, 1);

  const qByLoc = new Map([
    [50, { id: 1, m: '03', t: '片段阅读', k: '细节判断', s: '根据材料，以下说法正确的是（ ）。', o: ['A', 'B', 'C', 'D'], L: ['A', 'B', 'C', 'D'], a: 'C', e: '解析' }],
    [51, { id: 2, m: '03', t: '片段阅读', k: '中心理解', s: '这段文字主要说明（ ）。', o: ['A', 'B', 'C', 'D'], L: ['A', 'B', 'C', 'D'], a: 'B', e: '解析' }],
    [75, { id: 4, m: '04', t: '数学运算', k: '几何问题', s: '求面积。', o: ['1', '2', '3', '4'], L: ['A', 'B', 'C', 'D'], a: 'B', e: '解析' }],
  ]);

  const weekReport = AI.buildPeriodReport({
    entries, mode: 'week', periodKey: '2026-12-28', qByLoc,
    wrongMap: { '1': { n: 2, loc: 50, m: '03' } },
  });
  assert.equal(weekReport.metrics.total, 3);
  assert.equal(weekReport.metrics.answered, 2);
  assert.equal(weekReport.metrics.skipped, 1);
  assert.equal(weekReport.prevKey, '2026-12-21');
  assert.equal(weekReport.prevMetrics.accuracy, 100);
  assert.equal(weekReport.reviewItems.length, 2);
  assert.ok(weekReport.suggestions.length >= 1);

  const firstWeek = AI.buildPeriodReport({
    entries, mode: 'week', periodKey: '2026-12-21', qByLoc, wrongMap: {},
  });
  assert.equal(firstWeek.prevKey, null);
  assert.equal(firstWeek.prevMetrics, null);

  console.log('PASS: Unit tests (methodology, type correction, skipped extraction, period comparison)');
}

/* ==================== 2. 静态服务器与 Chrome CDP 工具 ==================== */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function startStaticServer() {
  const control = { failShards: false };
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (control.failShards && /^\/data\/qs\/\d+\.json$/.test(urlPath)) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Simulated shard error');
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.resolve(ROOT, rel);
      if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ srv, base: `http://127.0.0.1:${addr.port}/`, control });
    });
  });
}

async function launchChrome() {
  const userDir = fs.mkdtempSync('/tmp/xc-ai-chrome-');
  const proc = spawn(CHROME_PATH, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let errBuf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时: ' + errBuf)), 15000);
    proc.stderr.on('data', chunk => {
      errBuf += chunk.toString();
      const m = errBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', code => { clearTimeout(timer); reject(new Error('Chrome 异常退出: ' + code + ' ' + errBuf)); });
  });

  const port = new URL(wsUrl).port;
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
  const evalJs = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error('JS Error: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result?.value;
  };
  const waitFor = async (expr, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = await evalJs(expr);
      if (v) return v;
      await new Promise(r => setTimeout(r, 80));
    }
    throw new Error('waitFor 超时: ' + expr);
  };
  const close = () => {
    try { ws.close(); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  };
  return { send, on, evalJs, waitFor, close };
}

/* ==================== 3. 构造真实 progress.json 样本数据 ==================== */
function buildSampleStorage() {
  // 2026-12-30：9 题已答共 664s（avgSec = 74s）+ 1 题跳过 10s（totalSec = 674s = 11 分 14 秒）
  // 包含真实纠偏验证题：#5101871 (loc 21529), #2261914 (loc 39881), #5509675 (loc 13542)
  const log = [
    { id: 2031174, qid: 2031174, loc: 50101, m: '06', tp: '增长', kp: ['数据查找与简单计算'], pick: 'A', ans: 'C', ok: false, sec: 72, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T14:35:00+08:00'), ts: Date.parse('2026-12-30T14:35:00+08:00') },
    { id: 11367774, qid: 11367774, loc: 5771, m: '05', tp: '逻辑判断', kp: ['真假推理'], pick: 'B', ans: 'D', ok: false, sec: 84, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:15:00+08:00'), ts: Date.parse('2026-12-30T15:15:00+08:00') },
    { id: 2261914, qid: 2261914, loc: 39881, m: '03', tp: '逻辑填空', kp: ['成语辨析'], pick: 'A', ans: 'D', ok: false, sec: 64, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:17:00+08:00'), ts: Date.parse('2026-12-30T15:17:00+08:00') },
    { id: 5509675, qid: 5509675, loc: 13542, m: '03', tp: '逻辑填空', kp: ['实词辨析'], pick: 'A', ans: 'B', ok: false, sec: 70, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:19:00+08:00'), ts: Date.parse('2026-12-30T15:19:00+08:00') },
    { id: 5101871, qid: 5101871, loc: 21529, m: '03', tp: '语句表达', kp: ['语句排序'], pick: 'A', ans: 'D', ok: false, sec: 88, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:21:00+08:00'), ts: Date.parse('2026-12-30T15:21:00+08:00') },
    { id: 19452386, qid: 19452386, loc: 50, m: '03', tp: '片段阅读', kp: ['细节判断'], pick: 'A', ans: 'C', ok: false, sec: 68, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:23:00+08:00'), ts: Date.parse('2026-12-30T15:23:00+08:00') },
    { id: 19452387, qid: 19452387, loc: 51, m: '03', tp: '片段阅读', kp: ['中心理解'], pick: 'B', ans: 'B', ok: true, sec: 61, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:25:00+08:00'), ts: Date.parse('2026-12-30T15:25:00+08:00') },
    { id: 12867717, qid: 12867717, loc: 76, m: '04', tp: '数学运算', kp: ['行程问题'], pick: 'A', ans: 'C', ok: false, sec: 95, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:30:00+08:00'), ts: Date.parse('2026-12-30T15:30:00+08:00') },
    { id: 19452558, qid: 19452558, loc: 30, m: '02', tp: '科技常识', kp: ['科技常识'], pick: 'D', ans: 'D', ok: true, sec: 62, mode: 'drill', d: '2026-12-30', t: Date.parse('2026-12-30T15:35:00+08:00'), ts: Date.parse('2026-12-30T15:35:00+08:00') },
    // 2026-12-29（同周不同日）
    { id: 19452585, qid: 19452585, loc: 31, m: '02', tp: '科技常识', kp: ['科技常识'], pick: 'A', ans: 'A', ok: true, sec: 26, mode: 'drill', d: '2026-12-29', t: Date.parse('2026-12-29T20:10:00+08:00'), ts: Date.parse('2026-12-29T20:10:00+08:00') },
    { id: 17056429, qid: 17056429, loc: 32, m: '02', tp: '科技常识', kp: ['科技常识'], pick: 'B', ans: 'C', ok: false, sec: 34, mode: 'drill', d: '2026-12-29', t: Date.parse('2026-12-29T20:12:00+08:00'), ts: Date.parse('2026-12-29T20:12:00+08:00') },
    // 2026-12-22（上一周，用于周对比）
    { id: 19452534, qid: 19452534, loc: 0, m: '01', tp: '新思想', kp: ['新思想'], pick: 'AD', ans: 'AD', ok: true, sec: 35, mode: 'drill', d: '2026-12-22', t: Date.parse('2026-12-22T19:00:00+08:00'), ts: Date.parse('2026-12-22T19:00:00+08:00') },
    { id: 19452535, qid: 19452535, loc: 1, m: '01', tp: '新思想', kp: ['新思想'], pick: 'ABD', ans: 'ABD', ok: true, sec: 38, mode: 'drill', d: '2026-12-22', t: Date.parse('2026-12-22T19:02:00+08:00'), ts: Date.parse('2026-12-22T19:02:00+08:00') },
    // 2026-11-18（上个月，用于月对比；该月自身为首期）
    { id: 12867716, qid: 12867716, loc: 77, m: '04', tp: '数学运算', kp: ['概率问题'], pick: 'C', ans: 'C', ok: true, sec: 60, mode: 'drill', d: '2026-11-18', t: Date.parse('2026-11-18T11:00:00+08:00'), ts: Date.parse('2026-11-18T11:00:00+08:00') },
  ];

  const wrong = {
    '2031174': { n: 2, t: Date.parse('2026-12-30T14:35:00+08:00'), loc: 50101, m: '06' },
    '11367774': { n: 1, t: Date.parse('2026-12-30T15:15:00+08:00'), loc: 5771, m: '05' },
    '19452386': { n: 2, t: Date.parse('2026-12-30T15:23:00+08:00'), loc: 50, m: '03' },
  };

  const drillHistory = [
    {
      title: '专项 · 数量与言语',
      mode: 'drill',
      total: 3,
      answered: 2,
      correct: 1,
      accuracy: 33,
      sec: 139,
      act: 139,
      locs: [50, 51, 75],
      ans: 'A,B,',
      res: '01-',
      secs: '68,61,10',
      ts: Date.parse('2026-12-30T15:40:00+08:00'),
    },
    // 2026-12-28 仅跳过题，验证周视图中性灰样式
    {
      title: '专项 · 仅跳过验证',
      mode: 'drill',
      total: 1,
      answered: 0,
      correct: 0,
      accuracy: 0,
      sec: 8,
      act: 8,
      locs: [75],
      ans: '',
      res: '-',
      secs: '8',
      ts: Date.parse('2026-12-28T10:00:00+08:00'),
    },
  ];

  return { 'xc.log': log, 'xc.wrong': wrong, 'xc.drillHistory': drillHistory };
}

/* ==================== 4. 浏览器端到端验证 ==================== */
async function runBrowserTests() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error('未找到 Chrome: ' + CHROME_PATH);
  }
  const { srv, base, control } = await startStaticServer();
  const cdp = await launchChrome();
  const errors = [];

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', p => {
      errors.push('Exception: ' + (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
    });
    cdp.on('Runtime.consoleAPICalled', p => {
      if (p.type === 'error') errors.push('ConsoleError: ' + (p.args || []).map(a => a.value || a.description).join(' '));
    });

    // 1) 桌面视口打开并写入样本数据
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
    await cdp.send('Page.navigate', { url: base });
    await cdp.waitFor('document.querySelector("#nav a[data-r=ai]") !== null');

    const seed = buildSampleStorage();
    await cdp.evalJs(`(() => {
      const seed = ${JSON.stringify(seed)};
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v));
      location.hash = '#/ai';
    })()`);

    // 2) 验证每日AI分析默认加载最近有记录日期 (2026-12-30)
    await cdp.waitFor('document.querySelectorAll(".ai-rrow").length >= 8');
    const dayInfo = await cdp.evalJs(`(() => {
      const rows = [...document.querySelectorAll('.ai-rrow')];
      const labelById = {};
      for (const r of rows) {
        const qid = r.querySelector('.ai-rqid')?.textContent.trim();
        const tag = r.querySelector('.tag.blue')?.textContent.trim();
        if (qid) labelById[qid] = tag;
      }
      return {
        selVal: document.querySelector('#aiPeriodSel')?.value,
        kpis: [...document.querySelectorAll('.ai-kpis .statbox b')].map(b => b.textContent.trim()),
        kpiSub0: document.querySelector('.ai-kpis .statbox .ai-kpi-sub')?.textContent.trim(),
        weakRows: document.querySelectorAll('.ai-weak-tbl tbody tr').length,
        suggCards: document.querySelectorAll('.ai-sugg').length,
        reviewRows: rows.length,
        hasSkippedTag: document.body.innerText.includes('已跳过'),
        hasSource: document.body.innerText.includes('粉笔《行测的思维》'),
        labelById,
      };
    })()`);
    assert.equal(dayInfo.selVal, '2026-12-30', '日视图应默认选中最近有记录的 2026-12-30');
    assert.equal(dayInfo.kpis[0], '10', '当日应含 9 道已答 + 1 道跳过 = 10 题');
    assert.equal(dayInfo.kpis[2], '74 秒', '单题均时应按已答 9 题计算为 74 秒');
    assert.equal(dayInfo.kpis[3], '11 分 14 秒', '总耗时应为全部 674 秒即 11 分 14 秒');
    assert.ok(dayInfo.kpiSub0.includes('已答 9') && dayInfo.kpiSub0.includes('跳过 1'), '应展示已答与跳过数');
    assert.equal(dayInfo.labelById['#5101871'], '语句填空', '#5101871 应展示为语句填空');
    assert.equal(dayInfo.labelById['#2261914'], '实词辨析', '#2261914 应展示为实词辨析');
    assert.equal(dayInfo.labelById['#5509675'], '实词辨析', '#5509675 应展示为实词辨析');
    assert.ok(dayInfo.weakRows >= 5, '薄弱点排行应渲染各子题型');
    assert.ok(dayInfo.suggCards >= 2, '应生成针对性练习建议卡片');
    assert.equal(dayInfo.reviewRows, 8, '当日应有 7 错题 + 1 跳过题 = 8 题待复盘');
    assert.equal(dayInfo.hasSkippedTag, true, '应标注跳过题');
    assert.equal(dayInfo.hasSource, true, '应展示方法论出处');
    console.log('PASS: Daily AI analysis view rendered with real sample (avgSec=74s, #5101871/#2261914/#5509675 corrected)');

    // 3) 验证滚动位置保留、看原题、展开方法论详情、下一题、Esc 返回
    await new Promise(r => setTimeout(r, 120));
    await cdp.evalJs(`(() => { window.scrollTo(0, 420); })()`);
    await new Promise(r => setTimeout(r, 120));
    const scrollBefore = await cdp.evalJs('Math.round(window.scrollY)');
    assert.ok(scrollBefore > 100, '页面应可正常滚动以便测试恢复');

    await cdp.evalJs(`document.querySelectorAll('.ai-rrow .ai-view-btn')[0].click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay .ai-qbox .stem") !== null');
    const detailCheck = await cdp.evalJs(`(() => {
      const ov = document.querySelector('#aiDetailOverlay');
      const det = ov.querySelector('.ai-method-details');
      const closedBefore = !det.open;
      det.querySelector('summary').click();
      const openAfter = det.open;
      const detailLiCount = det.querySelectorAll('li').length;
      return {
        hasBack: !!ov.querySelector('#aiBackBtn'),
        hasMethod: !!ov.querySelector('.ai-method-box'),
        hasStem: (ov.querySelector('.ai-qbox .stem')?.textContent || '').trim().length > 5,
        optCount: ov.querySelectorAll('.ai-qbox .opt').length,
        hasRightOpt: !!ov.querySelector('.ai-qbox .opt.right'),
        hasExp: (ov.querySelector('.ai-exp-body')?.textContent || '').trim().length > 5,
        closedBefore,
        openAfter,
        detailLiCount,
        ttlBefore: ov.querySelector('.ai-detail-ttl span')?.textContent.trim(),
      };
    })()`);
    assert.equal(detailCheck.hasBack, true);
    assert.equal(detailCheck.hasMethod, true);
    assert.equal(detailCheck.hasStem, true);
    assert.ok(detailCheck.optCount >= 4);
    assert.equal(detailCheck.hasRightOpt, true);
    assert.equal(detailCheck.hasExp, true);
    assert.equal(detailCheck.closedBefore, true);
    assert.equal(detailCheck.openAfter, true);
    assert.ok(detailCheck.detailLiCount >= 2);

    // 下一题
    await cdp.evalJs(`document.querySelector('#aiNextBtn').click()`);
    await cdp.waitFor(`document.querySelector('#aiDetailOverlay .ai-detail-ttl span')?.textContent.includes('第 2 /')`);

    // Esc 键返回并恢复滚动位置
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    const scrollAfterEsc = await cdp.evalJs('Math.round(window.scrollY)');
    assert.ok(Math.abs(scrollAfterEsc - scrollBefore) <= 5, `Esc 返回应恢复滚动位置: before=${scrollBefore}, after=${scrollAfterEsc}`);

    // 再次打开并用「返回AI分析」按钮返回
    await cdp.evalJs(`document.querySelectorAll('.ai-rrow')[1].click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay #aiBackBtn") !== null');
    await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    console.log('PASS: Question detail overlay, methodology <details>, next/prev, Esc & back button with scroll restore');

    // 4) 验证每周AI分析（趋势对比 + 7天柱状图）与每月AI分析（对比 + 首期）
    await cdp.evalJs(`document.querySelector('.ai-tab[data-mode="week"]').click()`);
    await cdp.waitFor('document.querySelectorAll(".ai-bar-col").length === 7');
    const weekInfo = await cdp.evalJs(`(() => ({
      selVal: document.querySelector('#aiPeriodSel')?.value,
      barCount: document.querySelectorAll('.ai-bar-col').length,
      deltas: [...document.querySelectorAll('.ai-delta')].map(x => x.textContent.trim()),
      monBarClass: document.querySelectorAll('.ai-bar-col .ai-bar-track i')[0]?.className || '',
    }))()`);
    assert.equal(weekInfo.selVal, '2026-12-28');
    assert.equal(weekInfo.barCount, 7);
    assert.equal(weekInfo.monBarClass, 'skip', '仅跳过题的日期柱状图应使用中性灰 skip 样式');
    assert.ok(weekInfo.deltas.some(d => d.includes('较上期')), '周视图应展示与上期对比变化');

    // 切到每月AI分析
    await cdp.evalJs(`document.querySelector('.ai-tab[data-mode="month"]').click()`);
    await cdp.waitFor('document.querySelector("#aiPeriodSel")?.value === "2026-12"');
    const monthDec = await cdp.evalJs(`(() => ({
      selVal: document.querySelector('#aiPeriodSel')?.value,
      barCount: document.querySelectorAll('.ai-bar-col').length,
      deltas: [...document.querySelectorAll('.ai-delta')].map(x => x.textContent.trim()),
    }))()`);
    assert.equal(monthDec.selVal, '2026-12');
    assert.ok(monthDec.barCount >= 4);
    assert.ok(monthDec.deltas.some(d => d.includes('较上期')));

    // 切换到 2026-11（首期，无上期）
    await cdp.evalJs(`(() => { const s = document.querySelector('#aiPeriodSel'); s.value = '2026-11'; s.dispatchEvent(new Event('change')); })()`);
    await cdp.waitFor('document.querySelector(".ai-delta.flat")?.textContent.trim() === "首期"');

    // 再点上一期进入 2026-10（无记录空态）
    await cdp.evalJs(`document.querySelector('#aiPrevPeriod').click()`);
    await cdp.waitFor('document.querySelector(".ai-empty") !== null');
    console.log('PASS: Weekly & monthly views, period delta vs 首期, rhythm bars, empty state');

    // 5) 验证「去专项练习」快捷按钮跳转
    await cdp.evalJs(`document.querySelector('#aiJumpLatest').click()`);
    await cdp.waitFor('document.querySelector(".ai-sugg a.btn") !== null');
    const drillHref = await cdp.evalJs(`(() => { const a = document.querySelector('.ai-sugg a.btn'); const h = a.getAttribute('href'); a.click(); return h; })()`);
    await cdp.waitFor('location.hash.startsWith("#/drill?") && document.querySelector("#filters .chip.on") !== null');
    const drillSelected = await cdp.evalJs(`(() => ({
      hash: location.hash,
      selectedChips: [...document.querySelectorAll('#filters .chip.on')].map(c => c.textContent.trim()),
    }))()`);
    assert.ok(drillHref.startsWith('#/drill?'));
    assert.ok(drillSelected.selectedChips.length >= 1, '跳转专项练习后应自动带入筛选参数');
    console.log('PASS: Suggestion quick-jump to /drill with filter params:', drillSelected.hash);

    // 6) 验证 iPad 竖屏 (820x1180) 与横屏 (1180x820) 适配，无横向溢出
    for (const [name, w, h] of [['iPad Portrait', 820, 1180], ['iPad Landscape', 1180, 820]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
      await cdp.evalJs(`location.hash = '#/ai'`);
      await cdp.waitFor('document.querySelectorAll(".ai-rrow").length >= 6');
      const layout = await cdp.evalJs(`(() => ({
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }))()`);
      assert.equal(layout.overflowX, false, `${name} 不应出现横向溢出 (${layout.scrollW} > ${layout.innerW})`);
      // 打开原题详情检查无溢出
      await cdp.evalJs(`document.querySelector('.ai-rrow .ai-view-btn').click()`);
      await cdp.waitFor('document.querySelector("#aiDetailOverlay .ai-qbox .stem") !== null');
      const ovLayout = await cdp.evalJs(`(() => {
        const b = document.querySelector('#aiDetailBody');
        return { overflowX: b.scrollWidth > b.clientWidth + 2, scrollW: b.scrollWidth, clientW: b.clientWidth };
      })()`);
      assert.equal(ovLayout.overflowX, false, `${name} 原题详情不应横向溢出 (${ovLayout.scrollW} > ${ovLayout.clientW})`);
      await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
      await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
      console.log(`PASS: ${name} (${w}x${h}) layout verified without overflow`);
    }

    // 7) 验证题库分片 500 加载失败时的容错降级（强制整页重载以清空内存分片缓存）
    control.failShards = true;
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor('document.querySelectorAll(".ai-rrow").length >= 8');
    const degradedInfo = await cdp.evalJs(`(() => ({
      hasGlobalErr: document.body.innerText.includes('出错了：'),
      kpiTotal: document.querySelector('.ai-kpis .statbox b')?.textContent.trim(),
      weakRows: document.querySelectorAll('.ai-weak-tbl tbody tr').length,
      reviewRows: document.querySelectorAll('.ai-rrow').length,
    }))()`);
    assert.equal(degradedInfo.hasGlobalErr, false, '分片 500 时不应触发全局报错页');
    assert.equal(degradedInfo.kpiTotal, '10', '分片 500 时仍应基于本地 log 正常统计');
    assert.ok(degradedInfo.weakRows >= 4, '分片 500 时仍应展示薄弱点排行');
    assert.equal(degradedInfo.reviewRows, 8, '分片 500 时仍应展示错题与跳过题列表');

    await cdp.evalJs(`document.querySelector('.ai-rrow .ai-view-btn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay #aiBackBtn") !== null');
    const degradedDetail = await cdp.evalJs(`(() => ({
      hasBack: !!document.querySelector('#aiDetailOverlay #aiBackBtn'),
      hasMethod: !!document.querySelector('#aiDetailOverlay .ai-method-box'),
      qboxText: document.querySelector('#aiDetailOverlay .ai-qbox')?.textContent || '',
    }))()`);
    assert.equal(degradedDetail.hasBack, true, '分片缺失时原题页应保留返回按钮');
    assert.equal(degradedDetail.hasMethod, true, '分片缺失时原题页应保留方法论卡片');
    assert.ok(degradedDetail.qboxText.includes('原题分片加载失败'), '分片缺失时应展示简洁降级提示');
    await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    control.failShards = false;
    console.log('PASS: Shard 500 graceful degradation verified (no crash, fallback UI intact)');

    assert.equal(errors.length, 0, '不应有任何 console/runtime 报错: ' + errors.join('; '));
    console.log('ALL AI ANALYSIS E2E TESTS PASSED WITH ZERO CONSOLE ERRORS');
  } finally {
    cdp.close();
    srv.close();
  }
}

runUnitTests();
await runBrowserTests();
