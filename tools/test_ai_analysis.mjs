#!/usr/bin/env node
/* AI分析纯展示层（5 周期：每日 / 3日 / 每周 / 两周 / 每月）单元测试 + 无头 Chrome CDP E2E 测试 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function buildFixtureReports() {
  return {
    schemaVersion: 1,
    updatedAt: '2026-12-31T08:00:00+08:00',
    daily: {
      '2026-12-30': {
        period: '2026-12-30',
        generatedAt: '2026-12-31T08:00:00+08:00',
        metrics: { total: 10, answered: 9, skipped: 1, correct: 5, accuracy: 56, avgSec: 74, totalSec: 674 },
        items: [
          {
            no: 1,
            qid: 3522994,
            loc: 27411,
            pick: 'D',
            ans: 'C',
            sec: 127,
            skipped: false,
            type: '细节判断',
            rawType: '细节判断',
            signal: '提问「根据上述材料可以推出」',
            steps: '先读选项画关键词，再回原文核对，排查无中生有、偷换概念、偷换时态等 6 类设错。',
            source: '粉笔《行测的思维·言语理解与表达》（郭熙）· 细节判断「选项定位 + 6 类设错排查」',
            sourceShort: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['先读四个选项画关键词', '优先排查绝对化表述与时态偷换', '回原文逐项定位核对'],
          },
          {
            no: 2,
            qid: 5101871,
            loc: 21529,
            pick: 'C',
            ans: 'D',
            sec: 100,
            skipped: false,
            type: '语句填空',
            rawType: '语句排序',
            signal: '文段中间挖一整句横线，问填入画横线部分最恰当的一项。',
            steps: '先看横线位置，再按话题一致提炼前后文高频主题词。',
            source: '粉笔《行测的思维》（郭熙）/ 花生十三言语体系',
            sourceShort: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['横线居中承上启下', '提炼前后文核心主题词排除偏题项'],
          },
          {
            no: 3,
            qid: 2261914,
            loc: 39881,
            pick: 'C',
            ans: 'D',
            sec: 40,
            skipped: false,
            type: '实词辨析',
            rawType: '成语辨析',
            signal: '题干括号挖空，选项为双音节实词组合。',
            steps: '先找语境提示词，再比动宾搭配与语境色彩。',
            source: '粉笔《行测的思维》（郭熙）',
            sourceShort: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['找解释与并列提示词', '核对搭配对象'],
          },
          {
            no: 4,
            qid: 12882006,
            loc: 8342,
            pick: '',
            ans: 'A',
            sec: 10,
            skipped: true,
            type: '逻辑填空',
            rawType: '实词辨析',
            signal: '题干挖 2 处词空，问依次填入最恰当的一项。',
            steps: '先做区分度高的空，再核对成语含义与语境对应。',
            source: '花生十三语境对应法',
            sourceShort: '花生十三言语体系',
            methodDetails: ['优先切入提示最明确的空', '排除感情色彩不符项'],
          },
        ],
      },
      '2026-12-29': {
        period: '2026-12-29',
        generatedAt: '2026-12-30T08:00:00+08:00',
        metrics: { total: 5, answered: 5, skipped: 0, correct: 5, accuracy: 100, avgSec: 45, totalSec: 225 },
        items: [],
      },
    },
    threeDay: {
      '2026-12-31': {
        period: '2026-12-31',
        range: '2026-12-29 ~ 2026-12-31',
        cadenceNote: '周四更新（周一 / 周四）',
        generatedAt: '2026-12-31T08:00:00+08:00',
        metrics: { total: 10, answered: 9, skipped: 1, correct: 5, accuracy: 56, avgSec: 74, totalSec: 674 },
        quadrants: [
          {
            zone: 'danger',
            label: '重灾区（低正确率 · 高耗时）',
            action: '先回看方法论拆解，再练同类题',
            types: [
              { type: '语句填空', total: 2, accuracy: 50, avgSec: 100, note: '耗时超目标且失分' },
              { type: '细节判断', total: 1, accuracy: 0, avgSec: 127, note: '逐字通读导致超时' },
            ],
          },
          {
            zone: 'blind',
            label: '盲快与跳过区（低正确率 · 低耗时/跳过）',
            action: '补齐判型信号再下笔',
            types: [
              { type: '实词辨析', total: 2, accuracy: 50, avgSec: 40, note: '1 题跳过，1 题误选搭配' },
            ],
          },
          {
            zone: 'solid',
            label: '稳拿区（高正确率 · 低耗时）',
            action: '保持节奏',
            types: [
              { type: '中心理解', total: 2, accuracy: 100, avgSec: 48, note: '稳定拿分' },
            ],
          },
        ],
        stubborn: [
          {
            qid: 5101871,
            loc: 21529,
            type: '语句填空',
            wrongCount: 2,
            streak: 0,
            lastPick: 'C',
            ans: 'D',
            avgSec: 100,
            tag: '高耗时错题',
            signal: '文段中间挖一整句横线',
            steps: '先看横线位置，再按话题一致锁定核心主题词。',
            source: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['横线在中间需承上启下', '核心主题词为危险因素'],
          },
        ],
        patterns: [
          {
            title: '语句表达未先定主题词与首尾结构',
            summary: '近 3 日 2 道高耗时语句错题均超 100 秒，选项偏离前文核心主题词或忽略尾句对策位置。',
            evidence: [
              { qid: 5101871, loc: 21529, label: '第2题 #5101871（语句填空）' },
              { qid: 12882005, loc: 8357, label: '第8题 #12882005（语句排序）' },
            ],
          },
        ],
      },
    },
    weekly: {
      '2026-W53': {
        period: '2026-W53',
        range: '2026-12-28 ~ 2027-01-03',
        generatedAt: '2026-12-31T08:00:00+08:00',
        metrics: { total: 10, answered: 9, skipped: 1, correct: 5, accuracy: 56, avgSec: 74, totalSec: 674 },
        quadrants: [
          {
            zone: 'danger',
            label: '重灾区（低正确率 · 高耗时）',
            action: '回看方法论拆解',
            types: [{ type: '细节判断', total: 1, accuracy: 0, avgSec: 127, note: '单题耗时 127s' }],
          },
        ],
        stubborn: [
          {
            qid: 3522994,
            loc: 27411,
            type: '细节判断',
            wrongCount: 2,
            streak: 0,
            lastPick: 'D',
            ans: 'C',
            avgSec: 127,
            tag: '复发错题',
            signal: '问根据材料可以推出',
            steps: '先读选项画关键词，再回原文定位。',
            source: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['先看选项再回原文', '排查 6 类设错'],
          },
        ],
        patterns: [
          {
            title: '细节判断通读全文导致定位超时',
            summary: '未按选项关键词回原文定位，导致阅读时间翻倍且忽略偷换概念设错。',
            evidence: [{ qid: 3522994, loc: 27411, label: '#3522994（细节判断）' }],
          },
        ],
      },
    },
    biweekly: {
      '2026-W52~W53': {
        period: '2026-W52~W53',
        range: '2026-12-21 ~ 2027-01-03',
        generatedAt: '2026-12-31T08:00:00+08:00',
        metrics: { total: 10, answered: 9, skipped: 1, correct: 5, accuracy: 56, avgSec: 74, totalSec: 674 },
        comparison: {
          summary: '本两周为首个统计双周，暂作基线；下个双周起自动对比周间提速与正确率变化。',
          series: [
            { label: '2026-W52', total: 0, accuracy: null, avgSec: null },
            { label: '2026-W53', total: 10, accuracy: 56, avgSec: 74 },
          ],
          stagnationAlerts: [
            { module: '言语理解与表达', status: 'baseline', detail: '首个双周基线，样本 10 题，待下周对比。' },
            { module: '判断推理', status: 'watch', detail: '近两周尚未开始练习，建议下周补齐基线样本。' },
          ],
        },
        stubborn: [
          {
            qid: 5101871,
            loc: 21529,
            type: '语句填空',
            wrongCount: 2,
            streak: 0,
            lastPick: 'C',
            ans: 'D',
            avgSec: 100,
            tag: '跨周未消化',
            signal: '文段中间挖一整句横线',
            steps: '先看横线位置与主题词一致。',
            source: '粉笔《行测的思维》（郭熙）',
            methodDetails: ['主题词核对'],
          },
        ],
        patterns: [
          {
            title: '语句衔接与排序双高耗时',
            summary: '两周内语句类题型平均用时超 100 秒，缺乏首尾结构与主题词快排习惯。',
            evidence: [{ qid: 5101871, loc: 21529, label: '#5101871（语句填空）' }],
          },
        ],
      },
    },
    monthly: {
      '2026-12': {
        period: '2026-12',
        generatedAt: '2026-12-31T08:00:00+08:00',
        metrics: { total: 10, answered: 9, skipped: 1, correct: 5, accuracy: 56, avgSec: 74, totalSec: 674 },
        trends: {
          summary: '本月刚开始刷题（首月基线），样本集中在言语理解。',
          series: [
            { label: '2026-W50', total: 0, accuracy: null, avgSec: null },
            { label: '2026-W51', total: 0, accuracy: null, avgSec: null },
            { label: '2026-W52', total: 0, accuracy: null, avgSec: null },
            { label: '2026-W53', total: 10, accuracy: 56, avgSec: 74 },
          ],
          ineffectiveAlerts: [
            { module: '言语理解与表达', status: 'baseline', detail: '当前样本 10 题，待累计 50 题以上评估是否横盘。' },
            { module: '资料分析', status: 'alert', detail: '本月 0 题练习，核心拿分模块存在明显空缺。' },
            { module: '常识判断', status: 'good', detail: '暂不占用黄金时间，策略合理。' },
          ],
        },
        roi: {
          summary: '行测核心拿分盘为资料分析、判断推理、言语理解。',
          allocations: [
            { module: '言语理解与表达', priority: '高', share: '40%', reason: '当前正确率 56%、均时 74s，距 75%/50s 目标空间大。' },
            { module: '资料分析', priority: '高', share: '35%', reason: '提分确定性最高，需尽快建立速算基线。' },
            { module: '判断推理', priority: '中', share: '25%', reason: '覆盖图推与论证高频考点。' },
          ],
        },
        examStrategy: {
          hasPaper: false,
          summary: '本月暂无整套模考记录；专项中单题超 100 秒共 3 题且全错，建议设 90 秒止损线。',
          timeSinks: [
            { qid: 3522994, loc: 27411, type: '细节判断', sec: 127, ok: false },
            { qid: 5101871, loc: 21529, type: '语句填空', sec: 100, ok: false },
          ],
        },
        mastery: {
          stage: '打底期',
          newWrong: 4,
          masteredWrong: 0,
          digestRate: 0,
          nextGate: '完成核心三大模块（言语/判断/资料）首轮打底，错题消化率达 60% 以上进入专项提速期。',
        },
      },
    },
  };
}

/* ==================== 1. 单元测试 ==================== */
async function runUnitTests() {
  const aiCode = fs.readFileSync(path.join(ROOT, 'assets/ai-analysis.js'), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(aiCode, ctx);
  const R = ctx.window.AIReports;
  assert.ok(R, 'AIReports 应已暴露');
  assert.deepEqual([...R.TAB_KEYS], ['daily', 'threeDay', 'weekly', 'biweekly', 'monthly']);

  const empty = R.normalizeReports(null);
  assert.equal(empty.schemaVersion, 1);
  assert.equal(R.listPeriods(empty, 'daily').length, 0);

  const fix = buildFixtureReports();
  const norm = R.normalizeReports(fix);
  assert.deepEqual([...R.listPeriods(norm, 'daily')], ['2026-12-30', '2026-12-29']);
  assert.equal(R.buildQuadrantGrid(norm.weekly['2026-W53'].quadrants).length, 4, '四象限应补齐标准 4 格');
  assert.equal(R.parseSharePercent('40%'), 40);
  assert.equal(R.alertStatusMeta('alert').cls, 'alert');
  assert.equal(R.alertStatusMeta('watch').cls, 'watch');
  assert.equal(R.alertStatusMeta('good').cls, 'good');
  assert.equal(R.alertStatusMeta('baseline').cls, 'baseline');

  // 验证 GhSync.fetchAiReports：404 静默不报错、200 只读拉取并写入 xc.aiReports、绝不发出 PUT
  const appCode = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8');
  const lsMap = new Map([
    ['xc_gh_sync_cfg', JSON.stringify({ repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_tok', autoSync: true })],
  ]);
  const calls = [];
  let mode = '404';
  const b64 = Buffer.from(JSON.stringify(fix), 'utf8').toString('base64');
  const appSandbox = {
    window: { AIReports: R, addEventListener() {}, matchMedia: () => ({ matches: false }) },
    document: { readyState: 'loading', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() {}, add() {}, remove() {} } } },
    location: { hash: '#/ai' },
    localStorage: {
      getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: k => lsMap.delete(k),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    fetch: async (url, opts) => {
      calls.push({ url, method: (opts && opts.method) || 'GET' });
      if (opts && opts.method === 'PUT') throw new Error('绝不能写回 ai-reports.json');
      if (mode === '404') return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
      return { ok: true, status: 200, json: async () => ({ sha: 'sha-ai-1', content: b64 }) };
    },
    URLSearchParams, URL, Blob, TextEncoder, TextDecoder,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    setTimeout, clearTimeout, setInterval, clearInterval,
    console, Date, Math, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Error, RegExp,
    encodeURIComponent, decodeURIComponent,
  };
  appSandbox.globalThis = appSandbox;
  vm.runInNewContext(appCode + '\n;globalThis.__T = { GhSync, Store };', appSandbox);
  const { GhSync, Store } = appSandbox.__T;
  const target = GhSync.parseTarget();
  const r404 = await GhSync.fetchAiReports(target);
  assert.equal(r404.ok, true);
  assert.equal(r404.exists, false);

  mode = '200';
  const r200 = await GhSync.fetchAiReports(target);
  assert.equal(r200.ok, true);
  assert.equal(r200.exists, true);
  assert.equal(r200.changed, true);
  assert.equal(Store.aiReports().daily['2026-12-30'].metrics.avgSec, 74);
  const aiCalls = calls.filter(c => c.url.includes('ai-reports.json'));
  assert.equal(aiCalls.length, 2);
  assert.ok(aiCalls.every(c => c.method === 'GET' && c.url.endsWith('/records/ai-reports.json')));
  assert.ok(calls.every(c => c.method !== 'PUT'));

  console.log('PASS: Unit tests (AIReports normalizer + GhSync.fetchAiReports read-only sync)');
}

/* ==================== 2. 静态服务器与 Chrome CDP ==================== */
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
        res.end('Simulated shard 500');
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
      resolve({ srv, base: `http://127.0.0.1:${srv.address().port}/`, control });
    });
  });
}

async function launchChrome() {
  const userDir = fs.mkdtempSync('/tmp/xc-ai-v2-');
  const proc = spawn(CHROME_PATH, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--remote-debugging-port=0', `--user-data-dir=${userDir}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let errBuf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时: ' + errBuf)), 15000);
    proc.stderr.on('data', chunk => {
      errBuf += chunk.toString();
      const m = errBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', code => { clearTimeout(timer); reject(new Error('Chrome 异常退出: ' + code)); });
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
      await new Promise(r => setTimeout(r, 70));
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

/* ==================== 3. 浏览器 5 周期 E2E 测试 ==================== */
async function runBrowserTests() {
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

    // 1) 无报告空态测试
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
    await cdp.send('Page.navigate', { url: base + '#/ai' });
    await cdp.waitFor('document.querySelector(".ai-empty") !== null');
    const emptyTxt = await cdp.evalJs('document.querySelector(".ai-empty p")?.textContent.trim()');
    assert.ok(emptyTxt.includes('暂无该周期的 AI 分析报告'), '无报告时应展示简洁空态');
    console.log('PASS: Empty state rendered when aiReports is absent');

    // 2) 注入 5 周期 ai-reports.json 并刷新
    const fixture = buildFixtureReports();
    await cdp.evalJs(`(() => {
      localStorage.setItem('xc.aiReports', ${JSON.stringify(JSON.stringify(fixture))});
    })()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor('document.querySelectorAll(".ai-tab").length === 5 && document.querySelectorAll(".ai-rrow").length === 4');

    const tabs = await cdp.evalJs(`[...document.querySelectorAll('.ai-tab')].map(b => b.textContent.trim())`);
    assert.deepEqual(tabs, ['每日', '3日', '每周', '两周', '每月'], '顶部应展示 5 个周期 Tab');

    // 验证每日视图 + 原题详情 + Esc 返回恢复滚动位置
    const dailyCheck = await cdp.evalJs(`(() => ({
      sel: document.querySelector('#aiPeriodSel')?.value,
      kpis: [...document.querySelectorAll('.ai-kpis .statbox b')].map(b => b.textContent.trim()),
      rows: document.querySelectorAll('.ai-rrow').length,
      hasGenAt: (document.querySelector('.ai-gen-at')?.textContent || '').includes('生成于'),
    }))()`);
    assert.equal(dailyCheck.sel, '2026-12-30');
    assert.deepEqual(dailyCheck.kpis, ['10', '56%', '74 秒', '11 分 14 秒']);
    assert.equal(dailyCheck.rows, 4);
    assert.equal(dailyCheck.hasGenAt, true);

    await new Promise(r => setTimeout(r, 100));
    await cdp.evalJs('window.scrollTo(0, 320)');
    await new Promise(r => setTimeout(r, 100));
    const scrollBefore = await cdp.evalJs('Math.round(window.scrollY)');
    assert.ok(scrollBefore > 100, '页面应可滚动以验证位置恢复');

    await cdp.evalJs(`document.querySelectorAll('.ai-rrow .ai-view-btn')[1].click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay .ai-qbox .stem") !== null');
    const detailCheck = await cdp.evalJs(`(() => {
      const ov = document.querySelector('#aiDetailOverlay');
      const det = ov.querySelector('.ai-method-details');
      const closedBefore = !det.open;
      det.querySelector('summary').click();
      return {
        hasBack: !!ov.querySelector('#aiBackBtn'),
        closedBefore,
        openAfter: det.open,
        liCount: det.querySelectorAll('li').length,
        hasStem: (ov.querySelector('.ai-qbox .stem')?.textContent || '').trim().length > 10,
        hasExp: (ov.querySelector('.ai-exp-body')?.textContent || '').trim().length > 10,
      };
    })()`);
    assert.equal(detailCheck.hasBack, true);
    assert.equal(detailCheck.closedBefore, true);
    assert.equal(detailCheck.openAfter, true);
    assert.ok(detailCheck.liCount >= 2);
    assert.equal(detailCheck.hasStem, true);
    assert.equal(detailCheck.hasExp, true);

    // Esc 键返回并恢复滚动位置
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    const scrollAfter = await cdp.evalJs('Math.round(window.scrollY)');
    assert.ok(Math.abs(scrollAfter - scrollBefore) <= 5, `Esc 返回应恢复滚动位置: ${scrollBefore} vs ${scrollAfter}`);
    console.log('PASS: Daily view + question detail + <details> + Esc scroll restore');

    // 3) 验证 3日视图（3 模块 + 证据题徽章直达原题）
    await cdp.evalJs(`document.querySelector('.ai-tab[data-tab="threeDay"]').click()`);
    await cdp.waitFor('document.querySelectorAll(".ai-quad").length === 4');
    const threeDayInfo = await cdp.evalJs(`(() => ({
      sections: [...document.querySelectorAll('#aiContent .ai-sec .sec-title h3')].map(h => h.textContent.trim()),
      quads: document.querySelectorAll('.ai-quad').length,
      evChips: document.querySelectorAll('.ai-ev-chip').length,
      bodyText: document.querySelector('#aiContent').innerText,
    }))()`);
    assert.equal(threeDayInfo.sections.length, 3);
    assert.equal(threeDayInfo.quads, 4);
    assert.equal(threeDayInfo.evChips, 2);
    assert.equal(threeDayInfo.bodyText.includes('刷题结构体检'), false);
    assert.equal(threeDayInfo.bodyText.includes('下周练习建议'), false);

    // 点击共性证据题徽章打开原题详情
    await cdp.evalJs(`document.querySelector('.ai-ev-chip').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay .ai-qbox .stem") !== null');
    await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    console.log('PASS: 3-day view (3 modules, 4 quadrants, evidence chip -> question detail)');

    // 4) 验证每周视图（严格仅 3 模块，无结构体检、无下周处方）
    await cdp.evalJs(`document.querySelector('.ai-tab[data-tab="weekly"]').click()`);
    await cdp.waitFor('document.querySelector("#aiPeriodSel")?.value === "2026-W53"');
    const weeklyInfo = await cdp.evalJs(`(() => ({
      sections: [...document.querySelectorAll('#aiContent .ai-sec .sec-title h3')].map(h => h.textContent.trim()),
      quads: document.querySelectorAll('.ai-quad').length,
      bodyText: document.querySelector('#aiContent').innerText,
    }))()`);
    assert.deepEqual(weeklyInfo.sections, ['速度与正确率四象限', '顽固错题与复发追踪', '错题原题共性提炼']);
    assert.equal(weeklyInfo.quads, 4);
    assert.equal(weeklyInfo.bodyText.includes('结构体检'), false);
    assert.equal(weeklyInfo.bodyText.includes('下周'), false);
    console.log('PASS: Weekly view (strictly 3 modules, no structure check, no next-week prescription)');

    // 5) 验证两周视图（3 模块）
    await cdp.evalJs(`document.querySelector('.ai-tab[data-tab="biweekly"]').click()`);
    await cdp.waitFor('document.querySelector("#aiPeriodSel")?.value === "2026-W52~W53"');
    const biweeklyInfo = await cdp.evalJs(`(() => ({
      sections: [...document.querySelectorAll('#aiContent .ai-sec .sec-title h3')].map(h => h.textContent.trim()),
      seriesCols: document.querySelectorAll('.ai-series-bars .ai-bar-col').length,
      alerts: document.querySelectorAll('.ai-alert').length,
    }))()`);
    assert.deepEqual(biweeklyInfo.sections, ['两周对比与横盘初警', '跨周未消化顽固错题', '两周共性卡点复盘']);
    assert.equal(biweeklyInfo.seriesCols, 2);
    assert.equal(biweeklyInfo.alerts, 2);
    console.log('PASS: Biweekly view (3 modules, comparison bars + alerts)');

    // 6) 验证每月视图（4 模块 + 超时黑洞题打开原题）
    await cdp.evalJs(`document.querySelector('.ai-tab[data-tab="monthly"]').click()`);
    await cdp.waitFor('document.querySelector("#aiPeriodSel")?.value === "2026-12"');
    const monthlyInfo = await cdp.evalJs(`(() => ({
      sections: [...document.querySelectorAll('#aiContent .ai-sec .sec-title h3')].map(h => h.textContent.trim()),
      alertClasses: [...document.querySelectorAll('.ai-alert-badge')].map(b => b.className),
      roiItems: document.querySelectorAll('.ai-roi-item').length,
      sinks: document.querySelectorAll('.ai-sink-row').length,
      stage: document.querySelector('.ai-stage-badge')?.textContent.trim(),
    }))()`);
    assert.deepEqual(monthlyInfo.sections, [
      '纵向趋势与无效刷题预警',
      '提分性价比（ROI）与下月精力分配',
      '套卷与考场取舍诊断',
      '错题消化率与阶段跃迁判断',
    ]);
    assert.equal(monthlyInfo.roiItems, 3);
    assert.equal(monthlyInfo.sinks, 2);
    assert.equal(monthlyInfo.stage, '打底期');

    await cdp.evalJs(`document.querySelector('.ai-sink-row .ai-view-btn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay .ai-qbox .stem") !== null');
    await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    console.log('PASS: Monthly view (4 modules, ROI, timeSinks -> question detail, mastery stage)');

    // 7) 验证分片 500 降级（强制整页重载清空内存分片缓存）
    control.failShards = true;
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor('document.querySelectorAll(".ai-rrow").length === 4');
    await cdp.evalJs(`document.querySelector('.ai-rrow .ai-view-btn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay #aiBackBtn") !== null');
    const deg = await cdp.evalJs(`(() => ({
      hasBack: !!document.querySelector('#aiDetailOverlay #aiBackBtn'),
      hasMethod: !!document.querySelector('#aiDetailOverlay .ai-method-box'),
      qText: document.querySelector('#aiDetailOverlay .ai-qbox')?.textContent || '',
    }))()`);
    assert.equal(deg.hasBack, true);
    assert.equal(deg.hasMethod, true);
    assert.ok(deg.qText.includes('原题分片加载失败'));
    await cdp.evalJs(`document.querySelector('#aiBackBtn').click()`);
    await cdp.waitFor('document.querySelector("#aiDetailOverlay") === null');
    control.failShards = false;
    console.log('PASS: Shard 500 graceful degradation verified');

    // 8) 验证 iPad 竖屏 (768x1024) 与横屏 (1024x768) 全部 5 视图无横向溢出
    for (const [name, w, h] of [['iPad 768x1024', 768, 1024], ['iPad 1024x768', 1024, 768]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
      for (const tabKey of ['daily', 'threeDay', 'weekly', 'biweekly', 'monthly']) {
        await cdp.evalJs(`document.querySelector('.ai-tab[data-tab="${tabKey}"]').click()`);
        await new Promise(r => setTimeout(r, 80));
        const ov = await cdp.evalJs(`({ x: document.documentElement.scrollWidth > window.innerWidth + 1, sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
        assert.equal(ov.x, false, `${name} ${tabKey} 横向溢出: ${ov.sw} > ${ov.iw}`);
      }
      console.log(`PASS: ${name} all 5 tabs layout verified without overflow`);
    }

    assert.equal(errors.length, 0, '不应有 console/runtime 报错: ' + errors.join('; '));
    console.log('ALL 5-PERIOD AI ANALYSIS E2E TESTS PASSED WITH ZERO CONSOLE ERRORS');
  } finally {
    cdp.close();
    srv.close();
  }
}

await runUnitTests();
await runBrowserTests();
