/* AI分析纯展示层模块（5 周期：每日 / 3日 / 每周 / 两周 / 每月）
   数据源：后端 AI 离线生成并同步至本地缓存的 records/ai-reports.json（只读） */
'use strict';

(function (global) {
  const TABS = [
    { key: 'daily', label: '每日', title: '每日AI分析' },
    { key: 'threeDay', label: '3日', title: '3日AI分析' },
    { key: 'weekly', label: '每周', title: '每周AI分析' },
    { key: 'biweekly', label: '两周', title: '两周AI分析' },
    { key: 'monthly', label: '每月', title: '每月AI分析' },
  ];

  const TAB_KEYS = TABS.map(t => t.key);

  const QUADRANT_DEFAULTS = [
    { zone: 'danger', label: '重灾区（低正确率 · 高耗时）', action: '先回看方法论拆解，再练同类题' },
    { zone: 'blind', label: '盲快与跳过区（低正确率 · 低耗时/跳过）', action: '放慢审题节奏，补齐判型信号' },
    { zone: 'slow', label: '提速区（高正确率 · 高耗时）', action: '限时训练，压缩定位与运算步骤' },
    { zone: 'solid', label: '稳拿区（高正确率 · 低耗时）', action: '保持手感，考场优先拿分' },
  ];

  function emptyReports() {
    return {
      schemaVersion: 1,
      updatedAt: null,
      daily: {},
      threeDay: {},
      weekly: {},
      biweekly: {},
      monthly: {},
    };
  }

  function isPlainObj(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function isValidReportsPayload(raw) {
    if (!isPlainObj(raw)) return false;
    return TAB_KEYS.some(k => isPlainObj(raw[k]));
  }

  function normalizeReports(raw) {
    const base = emptyReports();
    if (!isPlainObj(raw)) return base;
    if (typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)) {
      base.schemaVersion = raw.schemaVersion;
    }
    if (typeof raw.updatedAt === 'string' && raw.updatedAt.trim()) {
      base.updatedAt = raw.updatedAt.trim();
    }
    for (const k of TAB_KEYS) {
      if (isPlainObj(raw[k])) {
        const clean = {};
        for (const [pk, pv] of Object.entries(raw[k])) {
          if (isPlainObj(pv)) clean[pk] = pv;
        }
        base[k] = clean;
      }
    }
    return base;
  }

  function listPeriods(reports, tabKey) {
    const bucket = reports && isPlainObj(reports[tabKey]) ? reports[tabKey] : {};
    return Object.keys(bucket).sort((a, b) => b.localeCompare(a));
  }

  function formatDuration(sec) {
    if (sec == null || !Number.isFinite(Number(sec))) return '—';
    const s = Math.max(0, Math.round(Number(sec)));
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return `${h} 小时 ${m} 分`;
    }
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return rem ? `${m} 分 ${rem} 秒` : `${m} 分`;
    }
    return `${s} 秒`;
  }

  function formatGeneratedAt(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function periodOptionLabel(key, rep) {
    if (!rep) return key;
    if (rep.range && rep.range !== key) return `${key}（${rep.range}）`;
    return key;
  }

  function buildQuadrantGrid(rawList) {
    const list = Array.isArray(rawList) ? rawList.filter(isPlainObj) : [];
    const byZone = new Map();
    const extras = [];
    for (const q of list) {
      const z = String(q.zone || '').toLowerCase();
      if (QUADRANT_DEFAULTS.some(d => d.zone === z) && !byZone.has(z)) {
        byZone.set(z, q);
      } else {
        extras.push(q);
      }
    }
    const ordered = QUADRANT_DEFAULTS.map(def => {
      const hit = byZone.get(def.zone);
      return {
        zone: def.zone,
        label: (hit && hit.label) || def.label,
        action: (hit && hit.action) || def.action,
        types: hit && Array.isArray(hit.types) ? hit.types.filter(isPlainObj) : [],
      };
    });
    for (const ex of extras) {
      ordered.push({
        zone: ex.zone || 'other',
        label: ex.label || '其他',
        action: ex.action || '',
        types: Array.isArray(ex.types) ? ex.types.filter(isPlainObj) : [],
      });
    }
    return ordered;
  }

  function parseSharePercent(share) {
    if (typeof share === 'number' && Number.isFinite(share)) return Math.max(0, Math.min(100, share));
    const m = String(share || '').match(/(\d+(?:\.\d+)?)/);
    return m ? Math.max(0, Math.min(100, Number(m[1]))) : 0;
  }

  function alertStatusMeta(status) {
    const s = String(status || 'baseline').toLowerCase();
    if (s === 'alert') return { cls: 'alert', text: '预警' };
    if (s === 'watch') return { cls: 'watch', text: '观察' };
    if (s === 'good') return { cls: 'good', text: '向好' };
    return { cls: 'baseline', text: '基线' };
  }

  function priorityTone(priority) {
    const p = String(priority || '');
    if (/高|优先|核心/.test(p)) return 'high';
    if (/低|暂缓|保持/.test(p)) return 'low';
    return 'mid';
  }

  function resolveTabParam(raw) {
    const map = {
      daily: 'daily', day: 'daily',
      threeDay: 'threeDay', '3d': 'threeDay',
      weekly: 'weekly', week: 'weekly',
      biweekly: 'biweekly', '2w': 'biweekly',
      monthly: 'monthly', month: 'monthly',
    };
    return map[raw] || 'daily';
  }

  /* ---------------- 5 周期纯展示视图渲染器 ---------------- */
  async function renderRoute(v, q, deps) {
    const {
      Store, D, getQ, getMat, wrapWide, retryImgs,
      esc, fmt, MNAME, LETTERS, setLeave,
    } = deps;

    const reports = Store.aiReports();
    const initTab = resolveTabParam(q && q.get('mode'));

    const state = {
      tab: initTab,
      periodKey: (q && q.get('p')) || '',
      detailList: [],
      detailIdx: -1,
      savedScrollY: 0,
      detailEl: null,
      keyHandler: null,
      detailSeq: 0,
      alive: true,
    };

    function pickDefaultPeriod(tabKey) {
      const ps = listPeriods(reports, tabKey);
      return ps.length ? ps[0] : '';
    }

    if (!state.periodKey || !listPeriods(reports, state.tab).includes(state.periodKey)) {
      state.periodKey = pickDefaultPeriod(state.tab);
    }

    function renderMetrics(m, periodSub) {
      if (!isPlainObj(m)) return '';
      const total = m.total != null ? fmt(Number(m.total) || 0) : '—';
      const answered = m.answered != null ? Number(m.answered) : null;
      const skipped = m.skipped != null ? Number(m.skipped) : null;
      const correct = m.correct != null ? Number(m.correct) : null;
      const acc = m.accuracy != null ? `${m.accuracy}%` : '—';
      const avgSec = m.avgSec != null ? `${m.avgSec} 秒` : '—';
      const totalSec = m.totalSec != null ? formatDuration(m.totalSec) : '—';

      const subTotal = answered != null
        ? `已答 ${answered}${skipped != null ? ` · 跳过 ${skipped}` : ''}`
        : '';
      const subAcc = correct != null && answered != null ? `答对 ${correct} / ${answered}` : '';
      const subAvg = answered != null ? `按已答 ${answered} 题计算` : '';

      return `<div class="statgrid ai-kpis">
        <div class="statbox">
          <span>总题量</span>
          <b>${total}</b>
          ${subTotal ? `<div class="ai-kpi-sub">${esc(subTotal)}</div>` : ''}
        </div>
        <div class="statbox">
          <span>正确率</span>
          <b>${esc(acc)}</b>
          ${subAcc ? `<div class="ai-kpi-sub">${esc(subAcc)}</div>` : ''}
        </div>
        <div class="statbox">
          <span>单题均时</span>
          <b>${esc(avgSec)}</b>
          ${subAvg ? `<div class="ai-kpi-sub">${esc(subAvg)}</div>` : ''}
        </div>
        <div class="statbox">
          <span>总耗时</span>
          <b>${esc(totalSec)}</b>
          ${periodSub ? `<div class="ai-kpi-sub">${esc(periodSub)}</div>` : ''}
        </div>
      </div>`;
    }

    function renderQuadrantsSection(quadrants, title, subtitle) {
      const grid = buildQuadrantGrid(quadrants);
      const hasAny = grid.some(z => z.types.length > 0);
      return `<section class="ai-sec">
        <div class="sec-title"><h3>${esc(title)}</h3><span>${esc(subtitle)}</span></div>
        <div class="ai-quad-grid">
          ${grid.map(z => `<div class="card ai-quad ai-quad-${esc(z.zone)}">
            <div class="ai-quad-head">
              <h4>${esc(z.label)}</h4>
              ${z.action ? `<p>${esc(z.action)}</p>` : ''}
            </div>
            ${z.types.length ? `<div class="ai-quad-list">
              ${z.types.map(t => `<div class="ai-quad-item">
                <div class="ai-quad-top">
                  <b>${esc(t.type || '未分类')}</b>
                  <span class="ai-quad-nums">
                    ${t.total != null ? `${t.total} 题` : ''}
                    ${t.accuracy != null ? ` · ${t.accuracy}%` : ''}
                    ${t.avgSec != null ? ` · ${t.avgSec} 秒` : ''}
                  </span>
                </div>
                ${t.note ? `<div class="ai-quad-note">${esc(t.note)}</div>` : ''}
              </div>`).join('')}
            </div>` : `<div class="ai-quad-empty">${hasAny ? '本象限暂无题型' : '暂无四象限数据'}</div>`}
          </div>`).join('')}
        </div>
      </section>`;
    }

    function renderStubbornSection(list, title, subtitle, pool) {
      const items = Array.isArray(list) ? list.filter(isPlainObj) : [];
      if (!items.length) {
        return `<section class="ai-sec">
          <div class="sec-title"><h3>${esc(title)}</h3><span>0 题</span></div>
          <div class="card ai-card ai-ok-note">本周期暂无顽固错题或复发记录。</div>
        </section>`;
      }
      return `<section class="ai-sec">
        <div class="sec-title"><h3>${esc(title)}</h3><span>${esc(subtitle)}（共 ${items.length} 题）</span></div>
        <div class="ai-rlist">
          ${items.map((it, idx) => {
            const pIdx = pool.length;
            pool.push({
              qid: it.qid,
              loc: it.loc,
              type: it.type || '顽固错题',
              pick: it.lastPick || it.pick || '',
              ans: it.ans || '',
              sec: it.avgSec != null ? it.avgSec : it.sec,
              skipped: !!it.skipped,
              signal: it.signal || '',
              steps: it.steps || '',
              source: it.source || it.sourceShort || '',
              methodDetails: Array.isArray(it.methodDetails) ? it.methodDetails : [],
            });
            const qidStr = it.qid != null ? `#${it.qid}` : `题 ${idx + 1}`;
            const secStr = it.avgSec != null ? `均时 ${it.avgSec} 秒` : (it.sec != null ? `用时 ${it.sec} 秒` : '');
            const hasMethod = it.signal || it.steps || it.source;
            return `<div class="card ai-rrow" data-pidx="${pIdx}" tabindex="0" role="button">
              <div class="ai-rrow-head">
                <span class="ai-rno">${idx + 1}</span>
                <span class="ai-rqid">${esc(qidStr)}</span>
                ${it.type ? `<span class="tag blue">${esc(it.type)}</span>` : ''}
                ${it.tag ? `<span class="tag red">${esc(it.tag)}</span>` : ''}
                ${it.wrongCount != null ? `<span class="tag">累计错 ${it.wrongCount} 次</span>` : ''}
                ${it.streak != null ? `<span class="tag">连对 ${it.streak}</span>` : ''}
                ${(it.lastPick || it.ans) ? `<span class="tag red">选 ${esc(it.lastPick || '—')} / 正解 ${esc(it.ans || '—')}</span>` : ''}
                ${secStr ? `<span class="ai-rsec">${esc(secStr)}</span>` : ''}
                <button type="button" class="btn sm ai-view-btn" data-pidx="${pIdx}">看原题</button>
              </div>
              ${hasMethod ? `<div class="ai-rmeta">
                ${it.signal ? `<div><b>判型信号：</b>${esc(it.signal)}</div>` : ''}
                ${it.steps ? `<div><b>解法要点：</b>${esc(it.steps)}</div>` : ''}
                ${it.source ? `<div class="ai-rsrc">出处：${esc(it.source)}</div>` : ''}
              </div>` : ''}
            </div>`;
          }).join('')}
        </div>
      </section>`;
    }

    function renderPatternsSection(list, title, subtitle, pool, metaByQid) {
      const items = Array.isArray(list) ? list.filter(isPlainObj) : [];
      if (!items.length) {
        return `<section class="ai-sec">
          <div class="sec-title"><h3>${esc(title)}</h3><span>0 条</span></div>
          <div class="card ai-card ai-ok-note">本周期暂未提炼出错题共性卡点。</div>
        </section>`;
      }
      return `<section class="ai-sec">
        <div class="sec-title"><h3>${esc(title)}</h3><span>${esc(subtitle)}</span></div>
        <div class="ai-pat-list">
          ${items.map((p, i) => {
            const evs = Array.isArray(p.evidence) ? p.evidence.filter(isPlainObj) : [];
            return `<div class="card ai-pat">
              <div class="ai-pat-head">
                <span class="ai-rno">${i + 1}</span>
                <h4>${esc(p.title || '共性卡点')}</h4>
              </div>
              ${p.summary ? `<p class="ai-pat-sum">${esc(p.summary)}</p>` : ''}
              ${evs.length ? `<div class="ai-ev-row">
                <span class="ai-ev-lbl">关联原题：</span>
                ${evs.map(ev => {
                  const base = (ev.qid != null && metaByQid.get(String(ev.qid))) || {};
                  const pIdx = pool.length;
                  pool.push({
                    ...base,
                    qid: ev.qid != null ? ev.qid : base.qid,
                    loc: ev.loc != null ? ev.loc : base.loc,
                    type: ev.type || base.type || ev.label || '关联原题',
                  });
                  const lbl = ev.label || (ev.qid != null ? `#${ev.qid}` : '查看原题');
                  return `<button type="button" class="ai-ev-chip" data-pidx="${pIdx}">${esc(lbl)}</button>`;
                }).join('')}
              </div>` : ''}
            </div>`;
          }).join('')}
        </div>
      </section>`;
    }

    function renderSeriesAndAlerts(data, title, subtitle, alertsField) {
      const box = isPlainObj(data) ? data : {};
      const series = Array.isArray(box.series) ? box.series.filter(isPlainObj) : [];
      const alerts = Array.isArray(box[alertsField]) ? box[alertsField].filter(isPlainObj) : [];
      const maxTotal = Math.max(1, ...series.map(s => Number(s.total) || 0));

      return `<section class="ai-sec">
        <div class="sec-title"><h3>${esc(title)}</h3><span>${esc(subtitle)}</span></div>
        <div class="card ai-card ai-trend-card">
          ${box.summary ? `<p class="ai-trend-sum">${esc(box.summary)}</p>` : ''}
          ${series.length ? `<div class="ai-bars ai-series-bars">
            ${series.map(s => {
              const tot = Number(s.total) || 0;
              const h = tot ? Math.max(12, Math.round((tot / maxTotal) * 100)) : 0;
              const acc = s.accuracy != null ? Number(s.accuracy) : null;
              const tone = !tot ? 'empty' : (acc == null ? 'skip' : (acc >= 75 ? 'ok' : acc >= 55 ? 'mid' : 'low'));
              const subTxt = acc != null
                ? `${acc}%${s.avgSec != null ? ` · ${s.avgSec}s` : ''}`
                : (tot ? '暂无正确率' : '未作答');
              return `<div class="ai-bar-col" title="${esc(s.label || '')}：${tot} 题${acc != null ? '，正确率 ' + acc + '%' : ''}${s.avgSec != null ? '，均时 ' + s.avgSec + ' 秒' : ''}">
                <div class="ai-bar-num">${tot ? `${tot} 题` : '0'}</div>
                <div class="ai-bar-track"><i class="${tone}" style="height:${h}%"></i></div>
                <div class="ai-bar-lbl">${esc(s.label || '')}</div>
                <div class="ai-bar-sub">${esc(subTxt)}</div>
              </div>`;
            }).join('')}
          </div>` : ''}
          ${alerts.length ? `<div class="ai-alert-list">
            ${alerts.map(a => {
              const meta = alertStatusMeta(a.status);
              return `<div class="ai-alert ai-alert-${meta.cls}">
                <div class="ai-alert-head">
                  <span class="ai-alert-badge ${meta.cls}">${meta.text}</span>
                  <b>${esc(a.module || '综合')}</b>
                </div>
                ${a.detail ? `<p>${esc(a.detail)}</p>` : ''}
              </div>`;
            }).join('')}
          </div>` : ''}
        </div>
      </section>`;
    }

    function renderDailyView(rep, pool) {
      const items = Array.isArray(rep.items) ? rep.items.filter(isPlainObj) : [];
      return `
        ${renderMetrics(rep.metrics, rep.period || '')}
        <section class="ai-sec">
          <div class="sec-title"><h3>当日错题与跳过题流水</h3><span>共 ${items.length} 题，点击查看原题与完整方法论</span></div>
          ${items.length ? `<div class="ai-rlist">
            ${items.map((it, idx) => {
              const pIdx = pool.length;
              pool.push({
                qid: it.qid,
                loc: it.loc,
                type: it.type || '未分类',
                rawType: it.rawType || '',
                pick: it.pick || '',
                ans: it.ans || '',
                sec: it.sec,
                skipped: !!it.skipped,
                signal: it.signal || '',
                steps: it.steps || '',
                source: it.source || it.sourceShort || '',
                methodDetails: Array.isArray(it.methodDetails) ? it.methodDetails : [],
              });
              const no = it.no != null ? it.no : idx + 1;
              const qidStr = it.qid != null ? `#${it.qid}` : `题 ${no}`;
              const statusTag = it.skipped
                ? '<span class="tag">已跳过</span>'
                : `<span class="tag red">选 ${esc(it.pick || '—')} / 正解 ${esc(it.ans || '—')}</span>`;
              const showCorr = it.rawType && it.type && it.rawType !== it.type;
              const srcShow = it.sourceShort || it.source || '';
              return `<div class="card ai-rrow" data-pidx="${pIdx}" tabindex="0" role="button">
                <div class="ai-rrow-head">
                  <span class="ai-rno">${esc(no)}</span>
                  <span class="ai-rqid">${esc(qidStr)}</span>
                  <span class="tag blue">${esc(it.type || '未分类')}</span>
                  ${showCorr ? `<span class="ai-corr">原标:${esc(it.rawType)}</span>` : ''}
                  ${statusTag}
                  <span class="ai-rsec">用时 ${it.sec != null ? `${it.sec} 秒` : '—'}</span>
                  <button type="button" class="btn sm ai-view-btn" data-pidx="${pIdx}">看原题</button>
                </div>
                <div class="ai-rmeta">
                  ${it.signal ? `<div><b>判型信号：</b>${esc(it.signal)}</div>` : ''}
                  ${it.steps ? `<div><b>标准解法：</b>${esc(it.steps)}</div>` : ''}
                  ${srcShow ? `<div class="ai-rsrc">出处：${esc(srcShow)}</div>` : ''}
                </div>
              </div>`;
            }).join('')}
          </div>` : '<div class="card ai-card ai-ok-note">当日没有错题或跳过题。</div>'}
        </section>
      `;
    }

    function indexStubbornByQid(list) {
      const map = new Map();
      if (!Array.isArray(list)) return map;
      for (const it of list) {
        if (!isPlainObj(it) || it.qid == null) continue;
        map.set(String(it.qid), {
          qid: it.qid,
          loc: it.loc,
          type: it.type || '',
          pick: it.lastPick || it.pick || '',
          ans: it.ans || '',
          sec: it.avgSec != null ? it.avgSec : it.sec,
          skipped: !!it.skipped,
          signal: it.signal || '',
          steps: it.steps || '',
          source: it.source || it.sourceShort || '',
          methodDetails: Array.isArray(it.methodDetails) ? it.methodDetails : [],
        });
      }
      return map;
    }

    function renderThreeDayOrWeekly(rep, pool, isThreeDay) {
      const metaByQid = indexStubbornByQid(rep.stubborn);
      const periodSub = [rep.range || rep.period || '', rep.cadenceNote || ''].filter(Boolean).join(' · ');
      return `
        ${renderMetrics(rep.metrics, periodSub)}
        ${renderQuadrantsSection(
          rep.quadrants,
          isThreeDay ? '速度与正确率四象限初判' : '速度与正确率四象限',
          isThreeDay ? '近 3 日各子题型速度与准确率定位' : '本周各子题型速度与准确率定位'
        )}
        ${renderStubbornSection(
          rep.stubborn,
          isThreeDay ? '近 3 日反复与高耗时错题' : '顽固错题与复发追踪',
          '点击任意行查看原题与方法论',
          pool
        )}
        ${renderPatternsSection(
          rep.patterns,
          '错题原题共性提炼',
          '点击关联题号直达原题核对',
          pool,
          metaByQid
        )}
      `;
    }

    function renderBiweeklyView(rep, pool) {
      const metaByQid = indexStubbornByQid(rep.stubborn);
      return `
        ${renderMetrics(rep.metrics, rep.range || rep.period || '')}
        ${renderSeriesAndAlerts(
          rep.comparison,
          '两周对比与横盘初警',
          '周间题量、正确率与均时对比及停滞提醒',
          'stagnationAlerts'
        )}
        ${renderStubbornSection(
          rep.stubborn,
          '跨周未消化顽固错题',
          '点击查看原题与方法论',
          pool
        )}
        ${renderPatternsSection(
          rep.patterns,
          '两周共性卡点复盘',
          '点击关联题号直达原题核对',
          pool,
          metaByQid
        )}
      `;
    }

    function renderMonthlyView(rep, pool) {
      const roi = isPlainObj(rep.roi) ? rep.roi : {};
      const allocations = Array.isArray(roi.allocations) ? roi.allocations.filter(isPlainObj) : [];
      const exam = isPlainObj(rep.examStrategy) ? rep.examStrategy : {};
      const timeSinks = Array.isArray(exam.timeSinks) ? exam.timeSinks.filter(isPlainObj) : [];
      const mastery = isPlainObj(rep.mastery) ? rep.mastery : null;

      return `
        ${renderMetrics(rep.metrics, rep.period || '')}
        ${renderSeriesAndAlerts(
          rep.trends,
          '纵向趋势与无效刷题预警',
          '按周趋势变化与各模块横盘预警',
          'ineffectiveAlerts'
        )}

        <section class="ai-sec">
          <div class="sec-title"><h3>提分性价比（ROI）与下月精力分配</h3><span>按优先级与建议时间占比分配下月训练</span></div>
          <div class="card ai-card ai-roi-card">
            ${roi.summary ? `<p class="ai-trend-sum">${esc(roi.summary)}</p>` : ''}
            ${allocations.length ? `<div class="ai-roi-list">
              ${allocations.map(a => {
                const w = parseSharePercent(a.share);
                const tone = priorityTone(a.priority);
                return `<div class="ai-roi-item">
                  <div class="ai-roi-head">
                    <b>${esc(a.module || '模块')}</b>
                    ${a.priority ? `<span class="ai-prio ${tone}">优先级：${esc(a.priority)}</span>` : ''}
                    <span class="ai-roi-share">${esc(a.share || `${w}%`)}</span>
                  </div>
                  <div class="ai-roi-track"><i class="${tone}" style="width:${Math.max(4, w)}%"></i></div>
                  ${a.reason ? `<div class="ai-roi-reason">${esc(a.reason)}</div>` : ''}
                </div>`;
              }).join('')}
            </div>` : '<p class="muted" style="margin:0;font-size:13px">暂无下月精力分配数据。</p>'}
          </div>
        </section>

        <section class="ai-sec">
          <div class="sec-title"><h3>套卷与考场取舍诊断</h3><span>${exam.hasPaper ? '已含整套模考记录' : '本月暂无整套模考，基于专项耗时诊断'}</span></div>
          <div class="card ai-card ai-exam-card">
            <div class="ai-exam-top">
              <span class="tag ${exam.hasPaper ? 'green' : ''}">${exam.hasPaper ? '含整套模考' : '无整套模考'}</span>
              ${exam.summary ? `<p class="ai-exam-sum">${esc(exam.summary)}</p>` : ''}
            </div>
            ${timeSinks.length ? `<div class="ai-sink-list">
              ${timeSinks.map((ts, idx) => {
                const pIdx = pool.length;
                pool.push({
                  qid: ts.qid,
                  loc: ts.loc,
                  type: ts.type || '超时黑洞题',
                  pick: ts.pick || '',
                  ans: ts.ans || '',
                  sec: ts.sec,
                  skipped: !!ts.skipped,
                  signal: ts.signal || '',
                  steps: ts.steps || '',
                  source: ts.source || '',
                  methodDetails: Array.isArray(ts.methodDetails) ? ts.methodDetails : [],
                });
                const qidStr = ts.qid != null ? `#${ts.qid}` : `题 ${idx + 1}`;
                return `<div class="ai-sink-row" data-pidx="${pIdx}" tabindex="0" role="button">
                  <span class="ai-rno">${idx + 1}</span>
                  <span class="ai-rqid">${esc(qidStr)}</span>
                  ${ts.type ? `<span class="tag blue">${esc(ts.type)}</span>` : ''}
                  <span class="tag ${ts.ok ? 'green' : 'red'}">${ts.ok ? '答对但超时' : '超时且答错'}</span>
                  <span class="ai-rsec">用时 ${ts.sec != null ? `${ts.sec} 秒` : '—'}</span>
                  <button type="button" class="btn sm ai-view-btn" data-pidx="${pIdx}">看原题</button>
                </div>`;
              }).join('')}
            </div>` : '<div class="ai-ok-note">本月无明显超时黑洞题。</div>'}
          </div>
        </section>

        <section class="ai-sec">
          <div class="sec-title"><h3>错题消化率与阶段跃迁判断</h3><span>基于错题新增与连续做对移出情况评估</span></div>
          ${mastery ? `<div class="card ai-card ai-mastery-card">
            <div class="ai-mastery-head">
              <span class="ai-stage-badge">${esc(mastery.stage || '阶段评估中')}</span>
              <div class="ai-mastery-nums">
                <div><span>新增错题</span><b>${mastery.newWrong != null ? mastery.newWrong : '—'}</b></div>
                <div><span>已掌握</span><b>${mastery.masteredWrong != null ? mastery.masteredWrong : '—'}</b></div>
                <div><span>错题消化率</span><b>${mastery.digestRate != null ? `${mastery.digestRate}%` : '—'}</b></div>
              </div>
            </div>
            ${mastery.nextGate ? `<div class="ai-mastery-gate"><b>下一阶段门槛：</b>${esc(mastery.nextGate)}</div>` : ''}
          </div>` : '<div class="card ai-card ai-ok-note">暂无阶段跃迁评估数据。</div>'}
        </section>
      `;
    }

    function closeDetail() {
      state.detailSeq++;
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

    async function resolveQuestionLoc(item) {
      if (item.loc != null && Number.isInteger(Number(item.loc)) && Number(item.loc) >= 0) {
        return Number(item.loc);
      }
      if (item.qid != null) {
        try {
          const idx = await D.index();
          const pos = idx.qids.indexOf(Number(item.qid));
          if (pos >= 0) {
            item.loc = idx.locs[pos];
            return item.loc;
          }
        } catch (err) {
          return -1;
        }
      }
      return null;
    }

    async function openDetail(idx) {
      const list = state.detailList;
      if (!list.length) return;
      const clamped = Math.max(0, Math.min(list.length - 1, idx));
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
          } else if (e.key === 'ArrowRight' && state.detailIdx < state.detailList.length - 1) {
            e.preventDefault();
            openDetail(state.detailIdx + 1);
          }
        };
        document.addEventListener('keydown', state.keyHandler, true);
      }

      state.detailIdx = clamped;
      const reqSeq = ++state.detailSeq;
      const item = list[clamped];
      const total = list.length;
      const overlay = state.detailEl;

      let q = item._q || null;
      let loadFailed = false;
      if (!q) {
        const loc = await resolveQuestionLoc(item);
        if (loc === -1) {
          loadFailed = true;
        } else if (loc != null) {
          try {
            q = await getQ(loc);
            item._q = q;
          } catch (err) {
            loadFailed = true;
          }
        }
      }
      let mat = '';
      if (q) {
        try { mat = await getMat(q); } catch (err) { mat = ''; }
      }
      if (!state.alive || reqSeq !== state.detailSeq || !state.detailEl || !state.detailEl.isConnected) return;

      const ans = item.ans || (q ? q.a : '');
      const pick = item.skipped ? '' : (item.pick || '');
      const detailsArr = Array.isArray(item.methodDetails) ? item.methodDetails.filter(Boolean) : [];
      const hasMethodCard = !!(item.signal || item.steps || item.source || detailsArr.length);
      const modName = q && q.m && MNAME[q.m] ? MNAME[q.m] : '行测';
      const titleType = item.type || (q && (q.k || q.t)) || '原题复盘';

      overlay.innerHTML = `<div class="ai-detail-shell" role="dialog" aria-modal="true" aria-label="原题与方法论复盘">
        <div class="ai-detail-bar">
          <button type="button" class="btn sm" id="aiBackBtn">← 返回AI分析</button>
          <div class="ai-detail-ttl">
            <b>${esc(titleType)}</b>
            <span>第 ${clamped + 1} / ${total} 题${item.qid != null ? ' · #' + item.qid : ''}</span>
          </div>
          <div class="spacer"></div>
          <div class="ai-detail-nav">
            <button type="button" class="btn sm" id="aiPrevBtn" ${clamped <= 0 ? 'disabled' : ''}>上一题</button>
            <button type="button" class="btn sm" id="aiNextBtn" ${clamped >= total - 1 ? 'disabled' : ''}>下一题</button>
          </div>
        </div>
        <div class="ai-detail-body" id="aiDetailBody">
          <div class="ai-detail-inner">
            ${hasMethodCard ? `<section class="card ai-method-box">
              <div class="ai-method-head">
                <span class="tag blue">${esc(modName)}</span>
                <h4>${esc(titleType)}</h4>
                ${item.rawType && item.rawType !== item.type ? `<span class="ai-corr">原标签：${esc(item.rawType)}</span>` : ''}
                <span class="spacer"></span>
                ${item.skipped ? '<span class="tag">已跳过</span>' : (pick || ans ? `<span class="tag red">所选 ${esc(pick || '—')} · 正解 ${esc(ans || '—')}</span>` : '')}
                ${item.sec != null ? `<span class="tag">用时 ${item.sec} 秒</span>` : ''}
              </div>
              <div class="ai-method-grid">
                ${item.signal ? `<div><b>判型信号</b><p>${esc(item.signal)}</p></div>` : ''}
                ${item.steps ? `<div><b>标准解法</b><p>${esc(item.steps)}</p></div>` : ''}
                ${item.source ? `<div><b>方法论出处</b><p>${esc(item.source)}</p></div>` : ''}
              </div>
              ${detailsArr.length ? `<details class="ai-method-details">
                <summary>展开方法论详情（排查清单与步骤）</summary>
                <ul>${detailsArr.map(d => `<li>${esc(d)}</li>`).join('')}</ul>
              </details>` : ''}
            </section>` : ''}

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

      const bodyEl = overlay.querySelector('#aiDetailBody');
      wrapWide(bodyEl);
      retryImgs(bodyEl);
      bodyEl.scrollTop = 0;

      overlay.querySelector('#aiBackBtn').onclick = closeDetail;
      overlay.querySelector('#aiPrevBtn').onclick = () => { if (clamped > 0) openDetail(clamped - 1); };
      overlay.querySelector('#aiNextBtn').onclick = () => { if (clamped < total - 1) openDetail(clamped + 1); };
    }

    setLeave(() => {
      state.alive = false;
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
    });

    function draw() {
      const bucket = isPlainObj(reports[state.tab]) ? reports[state.tab] : {};
      const periods = listPeriods(reports, state.tab);
      if (periods.length && !periods.includes(state.periodKey)) {
        state.periodKey = periods[0];
      } else if (!periods.length) {
        state.periodKey = '';
      }
      const curRep = state.periodKey ? bucket[state.periodKey] : null;
      const genAt = curRep && curRep.generatedAt ? formatGeneratedAt(curRep.generatedAt) : (reports.updatedAt ? formatGeneratedAt(reports.updatedAt) : '');

      const pool = [];
      let bodyHtml = '';
      if (!curRep) {
        bodyHtml = `<div class="card ai-empty">
          <div class="big">○</div>
          <p>暂无该周期的 AI 分析报告，后端 AI 生成并同步后将自动展示。</p>
        </div>`;
      } else if (state.tab === 'daily') {
        bodyHtml = renderDailyView(curRep, pool);
      } else if (state.tab === 'threeDay') {
        bodyHtml = renderThreeDayOrWeekly(curRep, pool, true);
      } else if (state.tab === 'weekly') {
        bodyHtml = renderThreeDayOrWeekly(curRep, pool, false);
      } else if (state.tab === 'biweekly') {
        bodyHtml = renderBiweeklyView(curRep, pool);
      } else {
        bodyHtml = renderMonthlyView(curRep, pool);
      }
      state.detailList = pool;

      const curIdx = periods.indexOf(state.periodKey);
      const hasPrev = curIdx >= 0 && curIdx < periods.length - 1;
      const hasNext = curIdx > 0;

      v.innerHTML = `<div class="ai-page">
        <div class="ai-head">
          <div>
            <h1 class="pg">AI分析</h1>
            <p class="sub">展示后端 AI 离线生成的每日、3日、每周、两周与每月复盘报告。</p>
          </div>
          <div class="ai-tabs" role="tablist">
            ${TABS.map(t => `<button type="button" class="ai-tab ${state.tab === t.key ? 'on' : ''}" data-tab="${t.key}" role="tab" aria-selected="${state.tab === t.key}">${t.label}</button>`).join('')}
          </div>
        </div>

        <div class="card ai-pctrl">
          <button type="button" class="btn sm" id="aiPrevPeriod" ${hasPrev ? '' : 'disabled'}>上一期</button>
          <select id="aiPeriodSel" class="ai-psel" aria-label="选择报告周期" ${periods.length ? '' : 'disabled'}>
            ${periods.length
              ? periods.map(k => `<option value="${esc(k)}" ${k === state.periodKey ? 'selected' : ''}>${esc(periodOptionLabel(k, bucket[k]))}</option>`).join('')
              : '<option value="">暂无报告</option>'}
          </select>
          <button type="button" class="btn sm" id="aiNextPeriod" ${hasNext ? '' : 'disabled'}>下一期</button>
          <div class="spacer"></div>
          ${curRep && curRep.cadenceNote ? `<span class="tag">${esc(curRep.cadenceNote)}</span>` : ''}
          ${genAt ? `<span class="ai-gen-at">生成于 ${esc(genAt)}</span>` : ''}
        </div>

        <div id="aiContent">${bodyHtml}</div>
      </div>`;

      v.querySelectorAll('.ai-tab').forEach(b => b.onclick = () => {
        const next = b.dataset.tab;
        if (next === state.tab) return;
        state.tab = next;
        state.periodKey = pickDefaultPeriod(next);
        draw();
      });

      const prevBtn = v.querySelector('#aiPrevPeriod');
      if (prevBtn) prevBtn.onclick = () => {
        if (hasPrev) { state.periodKey = periods[curIdx + 1]; draw(); }
      };
      const nextBtn = v.querySelector('#aiNextPeriod');
      if (nextBtn) nextBtn.onclick = () => {
        if (hasNext) { state.periodKey = periods[curIdx - 1]; draw(); }
      };
      const sel = v.querySelector('#aiPeriodSel');
      if (sel) sel.onchange = e => {
        state.periodKey = e.target.value;
        draw();
      };

      const content = v.querySelector('#aiContent');
      if (content) {
        content.onclick = e => {
          const el = e.target.closest('[data-pidx]');
          if (!el) return;
          openDetail(Number(el.dataset.pidx));
        };
        content.onkeydown = e => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          const el = e.target.closest('[data-pidx]');
          if (!el) return;
          e.preventDefault();
          openDetail(Number(el.dataset.pidx));
        };
      }
    }

    draw();
  }

  global.AIReports = {
    TABS,
    TAB_KEYS,
    QUADRANT_DEFAULTS,
    emptyReports,
    isValidReportsPayload,
    normalizeReports,
    listPeriods,
    formatDuration,
    formatGeneratedAt,
    periodOptionLabel,
    buildQuadrantGrid,
    parseSharePercent,
    alertStatusMeta,
    renderRoute,
  };
})(typeof window !== 'undefined' ? window : globalThis);
