#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const appJsPath = path.resolve(process.cwd(), 'assets/app.js');
const appJsCode = fs.readFileSync(appJsPath, 'utf8');

function createHarness(initial = {}) {
  const lsMap = new Map(Object.entries(initial.localStorage || {}));
  const ssMap = new Map(Object.entries(initial.sessionStorage || {}));
  const fetchCalls = [];
  let toastMessages = [];
  let navRedrawCount = 0;

  const localStorage = {
    getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => { lsMap.set(k, String(v)); },
    removeItem: k => { lsMap.delete(k); },
    clear: () => { lsMap.clear(); },
  };
  const sessionStorage = {
    getItem: k => (ssMap.has(k) ? ssMap.get(k) : null),
    setItem: (k, v) => { ssMap.set(k, String(v)); },
    removeItem: k => { ssMap.delete(k); },
  };

  function makeClassList() {
    const set = new Set();
    return {
      add: (...cs) => cs.forEach(c => set.add(c)),
      remove: (...cs) => cs.forEach(c => set.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c); else set.delete(c);
        return !!force;
      },
      contains: c => set.has(c),
      values: () => [...set],
    };
  }

  function makeEl(tag = 'div', id = '') {
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      classList: makeClassList(),
      dataset: {},
      style: {},
      children,
      parentNode: null,
      textContent: '',
      innerHTML: '',
      width: 0,
      height: 0,
      clientWidth: 640,
      clientHeight: 420,
      offsetWidth: 260,
      offsetHeight: 42,
      appendChild(child) {
        child.parentNode = this;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      contains(target) {
        if (target === this) return true;
        return children.some(c => c.contains && c.contains(target));
      },
      getBoundingClientRect() {
        return { left: 100, top: 80, width: this.clientWidth, height: this.clientHeight };
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        if (!listeners.has(type)) return;
        listeners.set(type, listeners.get(type).filter(f => f !== fn));
      },
      dispatch(type, evt) {
        for (const fn of (listeners.get(type) || [])) fn(evt);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) {
          const targetId = sel.slice(1);
          return children.find(c => c.id === targetId) || null;
        }
        return null;
      },
      querySelectorAll() { return []; },
      getContext() {
        const ops = [];
        return {
          ops,
          setTransform: (...a) => ops.push(['setTransform', ...a]),
          clearRect: (...a) => ops.push(['clearRect', ...a]),
          beginPath: () => ops.push(['beginPath']),
          arc: (...a) => ops.push(['arc', ...a]),
          fill: () => ops.push(['fill']),
          moveTo: (...a) => ops.push(['moveTo', ...a]),
          lineTo: (...a) => ops.push(['lineTo', ...a]),
          quadraticCurveTo: (...a) => ops.push(['quadraticCurveTo', ...a]),
          stroke: () => ops.push(['stroke']),
        };
      },
    };
    return el;
  }

  const domById = {
    view: makeEl('main', 'view'),
    toast: makeEl('div', 'toast'),
    nWrong: makeEl('em', 'nWrong'),
    nStar: makeEl('em', 'nStar'),
    sideProg: makeEl('div', 'sideProg'),
    acct: makeEl('div', 'acct'),
    navAcctFull: makeEl('b', 'navAcctFull'),
    navAcctMini: makeEl('b', 'navAcctMini'),
    nSync: makeEl('em', 'nSync'),
    sideHint: makeEl('p', 'sideHint'),
  };
  const body = makeEl('body', 'body');
  const winListeners = new Map();
  const location = { hash: initial.hash || '#/home' };

  const document = {
    readyState: 'loading',
    body,
    onkeydown: null,
    createElement: tag => makeEl(tag),
    querySelector: sel => (sel.startsWith('#') ? domById[sel.slice(1)] || null : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const windowObj = {
    devicePixelRatio: 2,
    innerWidth: 1024,
    innerHeight: 768,
    location,
    scrollTo: () => {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter(f => f !== fn));
    },
    dispatch(type, evt) {
      for (const fn of (winListeners.get(type) || [])) fn(evt);
    },
  };

  const fetchImpl = initial.fetch || (async (url, opts) => {
    fetchCalls.push({ url, opts });
    return { ok: false, status: 404, json: async () => ({}) };
  });

  const wrappedFetch = async (url, opts) => {
    fetchCalls.push({ url, opts });
    return fetchImpl(url, opts);
  };

  const sandbox = {
    window: windowObj,
    document,
    location,
    localStorage,
    sessionStorage,
    navigator: {},
    fetch: wrappedFetch,
    URLSearchParams,
    URL,
    Blob,
    TextEncoder,
    TextDecoder,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Error,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
  };
  sandbox.globalThis = sandbox;

  // Expose internal symbols for verification
  const instrumented = appJsCode + `\n;globalThis.__TEST__ = {
    Auth, Store, LS, GhSync, Scratchpad,
    validateMergeSafety, isRecordSetEmpty, utf8ToB64, b64ToUtf8,
    setNavHook(fn) { nav = fn; },
    setToastHook(fn) { toast = fn; },
  };\n`;

  vm.runInNewContext(instrumented, sandbox, { filename: 'assets/app.js' });
  const api = sandbox.__TEST__;
  api.setToastHook(msg => toastMessages.push(msg));
  api.setNavHook(() => { navRedrawCount++; });
  api.Auth.server = false;

  return {
    api,
    window: windowObj,
    document,
    location,
    localStorage,
    fetchCalls,
    getToasts: () => toastMessages,
    getNavCount: () => navRedrawCount,
    makeEl,
  };
}

function makeRemoteResponse(payloadObj, sha = 'sha-remote-1') {
  const b64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64');
  return {
    ok: true,
    status: 200,
    json: async () => ({ sha, content: b64 }),
  };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  // 1. Existing cloud sync safety: empty local cache restores from remote without overwriting
  await test('CloudSync: empty local cache auto-restores from remote without PUT', async () => {
    const remoteData = {
      schemaVersion: 2,
      wrong: { '101': { id: 101, loc: 5, t: 1000, n: 1 } },
      star: { '102': { id: 102, loc: 6, t: 1000 } },
      log: [{ id: 101, qid: 101, loc: 5, ok: false, m: '04', d: '2026-12-30', t: 1000 }],
      paper: { '0': { ans: { '0': 'A' }, judged: {}, res: {}, ts: 1000 } },
    };
    const h = createHarness({
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_test', autoSync: true,
        }),
      },
      fetch: async (url, opts) => {
        if (opts && opts.method === 'PUT') throw new Error('Should NOT PUT when local is empty');
        return makeRemoteResponse(remoteData);
      },
    });
    const res = await h.api.GhSync.pushSync();
    assert.equal(res.ok, true);
    assert.equal(res.restored, true);
    assert.equal(h.api.Store.log().length, 1);
    assert.equal(Object.keys(h.api.Store.wrong()).length, 1);
    assert.equal(h.fetchCalls.filter(c => c.opts && c.opts.method === 'PUT').length, 0);
  });

  // 2. Existing cloud sync safety: validateMergeSafety blocks shrinkage
  await test('CloudSync: validateMergeSafety blocks record loss', async () => {
    const h = createHarness();
    const remote = {
      log: [{ id: 1, t: 1 }, { id: 2, t: 2 }],
      wrong: { '1': { id: 1, t: 100 } },
      star: {},
      paper: { '0': { ans: { '0': 'A' } } },
      paperHistory: [],
      drillHistory: [],
    };
    const badMerged = { ...remote, log: [{ id: 1, t: 1 }] };
    const check = h.api.validateMergeSafety(remote, badMerged);
    assert.equal(check.ok, false);
  });

  // 3. Startup silent pull: with valid token on /home -> merges and redraws
  await test('SilentStartupPull: pulls, union-merges, and redraws on /home', async () => {
    const remoteData = {
      schemaVersion: 2,
      wrong: { '201': { id: 201, loc: 10, t: 2000, n: 1 } },
      star: { '202': { id: 202, loc: 11, t: 2000 } },
      log: [{ id: 201, qid: 201, loc: 10, ok: false, m: '05', d: '2026-12-30', t: 2000 }],
      paper: {},
    };
    const h = createHarness({
      hash: '#/home',
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_valid', autoSync: true,
        }),
        'xc.log': JSON.stringify([{ id: 100, qid: 100, loc: 1, ok: true, m: '03', d: '2026-12-29', t: 1000 }]),
      },
      fetch: async () => makeRemoteResponse(remoteData),
    });
    const res = await h.api.GhSync.silentStartupPull();
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(h.api.Store.log().length, 2, 'Should union-merge local + remote logs');
    assert.equal(Object.keys(h.api.Store.wrong()).length, 1);
    assert.equal(h.getNavCount(), 1, 'Should redraw /home when new data arrives');
    assert.equal(h.getToasts().length, 0, 'Should stay completely silent (no toast)');
  });

  // 4. Startup silent pull: user already in /run -> merges data but does NOT redraw
  await test('SilentStartupPull: does NOT interrupt active /run practice view', async () => {
    const remoteData = {
      schemaVersion: 2,
      wrong: { '301': { id: 301, loc: 20, t: 3000, n: 1 } },
      star: {},
      log: [{ id: 301, qid: 301, loc: 20, ok: false, m: '06', d: '2026-12-30', t: 3000 }],
      paper: {},
    };
    const h = createHarness({
      hash: '#/run',
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_valid', autoSync: true,
        }),
      },
      fetch: async () => makeRemoteResponse(remoteData),
    });
    const res = await h.api.GhSync.silentStartupPull();
    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(h.api.Store.log().length, 1);
    assert.equal(h.getNavCount(), 0, 'Must NOT redraw /run while user is answering');
    assert.equal(h.getToasts().length, 0);
  });

  // 5. Startup silent pull: no token -> skips with zero fetch calls
  await test('SilentStartupPull: skips silently when no token is configured', async () => {
    const h = createHarness({
      hash: '#/home',
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: '', autoSync: true,
        }),
      },
    });
    const res = await h.api.GhSync.silentStartupPull();
    assert.equal(res.skipped, true);
    assert.equal(h.fetchCalls.length, 0);
    assert.equal(h.getToasts().length, 0);
    assert.equal(h.getNavCount(), 0);
  });

  // 6. Startup silent pull: network error & 404 -> silent skip, no error
  await test('SilentStartupPull: skips silently on network failure and 404', async () => {
    const hNet = createHarness({
      hash: '#/home',
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_valid', autoSync: true,
        }),
      },
      fetch: async () => { throw new Error('offline'); },
    });
    const r1 = await hNet.api.GhSync.silentStartupPull();
    assert.equal(r1.skipped, true);
    assert.equal(hNet.getToasts().length, 0);

    const h404 = createHarness({
      hash: '#/home',
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_valid', autoSync: true,
        }),
      },
      fetch: async () => ({ ok: false, status: 404, json: async () => ({ message: 'Not Found' }) }),
    });
    const r2 = await h404.api.GhSync.silentStartupPull();
    assert.equal(r2.skipped, true);
    assert.equal(r2.status, 404);
    assert.equal(h404.getToasts().length, 0);
  });

  // 7. Scratchpad: mount, 3 paper modes, Pencil-only vs All input modes, pressure, eraser, undo, per-qid isolation, no sync pollution
  await test('Scratchpad: paper modes, Pencil palm rejection, per-qid isolation, undo/erase, zero sync pollution', async () => {
    const h = createHarness({ hash: '#/run' });
    const sp = h.api.Scratchpad;
    const host1 = h.makeEl('div', 'qcard1');

    sp.mount(host1, 9001);
    assert.equal(sp.paperMode, 'transparent');
    assert.equal(sp.bgEl.dataset.paper, 'transparent');

    sp.setPaperMode('translucent');
    assert.equal(sp.bgEl.dataset.paper, 'translucent');
    assert.equal(host1.classList.contains('sp-paper-translucent'), true);

    sp.setPaperMode('white');
    assert.equal(sp.bgEl.dataset.paper, 'white');
    assert.equal(host1.classList.contains('sp-paper-white'), true);

    // Default inputMode is 'pen': touch & mouse must be ignored, pen must draw
    assert.equal(sp.inputMode, 'pen');
    const mkEvt = (pointerType, clientX, clientY, pressure = 0.5, pointerId = 1) => ({
      pointerType, clientX, clientY, pressure, pointerId, button: 0,
      preventDefault() {}, stopPropagation() {},
    });

    sp.onPointerDown(mkEvt('touch', 120, 100));
    assert.equal(sp.drawingStroke, null, 'Touch must be ignored in Pencil-only mode');

    sp.onPointerDown(mkEvt('mouse', 120, 100));
    assert.equal(sp.drawingStroke, null, 'Mouse must be ignored in Pencil-only mode');

    sp.onPointerDown(mkEvt('pen', 120, 100, 0.2, 7));
    sp.onPointerMove(mkEvt('pen', 150, 130, 0.9, 7));
    sp.onPointerUp(mkEvt('pen', 150, 130, 0.9, 7));
    assert.equal(sp.getRecord(9001).strokes.length, 1, 'Pen stroke should be saved on qid 9001');

    // Pressure sensitivity check
    const penStroke = sp.getRecord(9001).strokes[0];
    assert.ok(sp.strokeWidthAt(penStroke, 0.9) > sp.strokeWidthAt(penStroke, 0.2), 'Pen width should respond to pressure');

    // Switch to 'all' mode: mouse draws when drawActive=true, ignored when drawActive=false
    sp.setInputMode('all');
    assert.equal(sp.canvas.classList.contains('sp-active'), true);
    sp.onPointerDown(mkEvt('mouse', 200, 200, 0.5, 2));
    sp.onPointerMove(mkEvt('mouse', 240, 240, 0.5, 2));
    sp.onPointerUp(mkEvt('mouse', 240, 240, 0.5, 2));
    assert.equal(sp.getRecord(9001).strokes.length, 2);

    sp.drawActive = false;
    sp.applyLayerState();
    assert.equal(sp.canvas.classList.contains('sp-active'), false);
    sp.onPointerDown(mkEvt('mouse', 250, 250, 0.5, 3));
    assert.equal(sp.drawingStroke, null, 'Mouse ignored in click/select mode');

    // Undo and erase
    sp.undo();
    assert.equal(sp.getRecord(9001).strokes.length, 1, 'Undo should remove last stroke');

    sp.drawActive = true;
    sp.tool = 'eraser';
    sp.applyLayerState();
    sp.onPointerDown(mkEvt('mouse', 135, 115, 0.5, 4));
    sp.onPointerUp(mkEvt('mouse', 135, 115, 0.5, 4));
    assert.equal(sp.getRecord(9001).strokes.length, 0, 'Eraser should remove hit stroke');
    sp.undo();
    assert.equal(sp.getRecord(9001).strokes.length, 1, 'Undo should restore erased stroke');

    // Per-qid isolation
    const host2 = h.makeEl('div', 'qcard2');
    sp.mount(host2, 9002);
    assert.equal(sp.getRecord(9002).strokes.length, 0, 'Next question must start with clean canvas');
    assert.equal(sp.getRecord(9001).strokes.length, 1, 'Previous question strokes must remain intact');

    // Verify strokes never leak into GhSync.localSnapshot()
    const snapJson = JSON.stringify(h.api.GhSync.localSnapshot());
    assert.equal(snapJson.includes('strokes'), false, 'Cloud sync JSON must not contain scratchpad strokes');
    assert.equal(snapJson.includes('9001'), false);
  });

  // 8. >1MB remote file: uses api.github.com Contents API with raw Accept header, never raw.githubusercontent.com; aborts safely on failure
  await test('CloudSync: >1MB remote file fetches via api.github.com raw Accept header and aborts on failure', async () => {
    const remoteData = {
      schemaVersion: 2,
      wrong: { '401': { id: 401, loc: 30, t: 4000, n: 1 } },
      star: {},
      log: [{ id: 401, qid: 401, loc: 30, ok: false, m: '04', d: '2026-12-30', t: 4000 }],
      paper: {},
    };
    const h = createHarness({
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_big', autoSync: true,
        }),
      },
      fetch: async (url, opts) => {
        if (String(url).includes('raw.githubusercontent.com')) {
          throw new Error('Must NOT fetch raw.githubusercontent.com with custom headers');
        }
        const accept = opts && opts.headers && opts.headers.Accept;
        if (accept === 'application/vnd.github.raw+json') {
          assert.equal(opts.headers.Authorization, 'Bearer ghp_big');
          assert.equal(opts.headers['X-GitHub-Api-Version'], '2022-11-28');
          return { ok: true, status: 200, text: async () => JSON.stringify(remoteData) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sha: 'sha-big-1',
            size: 1500000,
            encoding: 'none',
            content: '',
            download_url: 'https://raw.githubusercontent.com/owner/repo/main/records/progress.json',
          }),
        };
      },
    });
    const res = await h.api.GhSync.pullSync();
    assert.equal(res.ok, true);
    assert.equal(h.api.Store.log().length, 1);
    assert.equal(h.fetchCalls.length, 2);
    assert.ok(h.fetchCalls.every(c => c.url.startsWith('https://api.github.com/repos/owner/repo/contents/')));
    assert.equal(h.fetchCalls[1].opts.headers.Accept, 'application/vnd.github.raw+json');

    // Failure on raw fetch must abort pushSync without PUT
    const hFail = createHarness({
      localStorage: {
        xc_gh_sync_cfg: JSON.stringify({
          repo: 'owner/repo', path: 'records/progress.json', token: 'ghp_big', autoSync: true,
        }),
        'xc.log': JSON.stringify([{ id: 1, qid: 1, loc: 1, ok: true, m: '01', d: '2026-12-30', t: 1000 }]),
      },
      fetch: async (url, opts) => {
        if (opts && opts.method === 'PUT') throw new Error('Must NOT PUT when raw fetch fails');
        if (opts && opts.headers && opts.headers.Accept === 'application/vnd.github.raw+json') {
          return { ok: false, status: 502, text: async () => 'Bad Gateway' };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sha: 'sha-big-1',
            size: 1500000,
            encoding: 'none',
            content: '',
            download_url: 'https://raw.githubusercontent.com/owner/repo/main/records/progress.json',
          }),
        };
      },
    });
    const failRes = await hFail.api.GhSync.pushSync();
    assert.equal(failRes.ok, false);
    assert.match(failRes.message, /读取远端大文件失败/);
    assert.equal(hFail.fetchCalls.filter(c => c.opts && c.opts.method === 'PUT').length, 0);
  });

  // 9. autoScratch preference persists in prefs, merges by timestamp, and survives export/cloud sync
  await test('Prefs: autoScratch persists, merges by timestamp, and syncs in snapshot', async () => {
    const h = createHarness();
    assert.equal(h.api.Store.prefs().autoScratch, undefined);
    h.api.Store.setPref('autoScratch', true);
    const p1 = h.api.Store.prefs();
    assert.equal(p1.autoScratch.on, true);
    assert.ok(p1.autoScratch.ts > 0);

    // Exported snapshot includes prefs.autoScratch
    const snap = h.api.GhSync.localSnapshot();
    assert.equal(snap.prefs.autoScratch.on, true);

    // Remote newer false wins over older local true
    const newerTs = p1.autoScratch.ts + 5000;
    const mergedOff = h.api.GhSync.computeMerged({
      schemaVersion: 2,
      wrong: {}, star: {}, log: [], paper: {},
      prefs: { autoScratch: { on: false, ts: newerTs } },
    });
    assert.equal(mergedOff.prefs.autoScratch.on, false);

    // Remote older false loses to newer local true
    const mergedOn = h.api.GhSync.computeMerged({
      schemaVersion: 2,
      wrong: {}, star: {}, log: [], paper: {},
      prefs: { autoScratch: { on: false, ts: Math.max(1, p1.autoScratch.ts - 5000) } },
    });
    assert.equal(mergedOn.prefs.autoScratch.on, true);
  });

  console.log(`\nALL ${passed} TESTS PASSED`);
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
