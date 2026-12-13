/* =============================================================================
 * app.js — 메리츠 매직스플릿 대시보드 UI
 *
 *  - 데모 모드: 브라우저(localStorage)만으로 종목·수수료·체결 입력을 연습
 *  - GitHub 모드: 비공개 엔진 저장소의 config/settings.json · state/positions.json 을
 *    PAT 로 읽고 쓴다(토큰은 이 브라우저에만 저장).
 *  계산은 전부 assets/magic.js = 엔진(fees.py·engine.py)과 같은 식.
 * ========================================================================== */
(function () {
  'use strict';
  var M = window.Magic;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var LS = {
    settings: 'mms.settings.v1',
    positions: 'mms.positions.v1',
    gh: 'mms.gh.v1',
    tab: 'mms.tab.v1',
    range: 'mms.range.v1'
  };
  var DEFAULT_REPO = 'at6dole3-cmyk/meritz-magic-split-engine';
  var WORKFLOW_FILE = 'meritz-split-trader.yml';

  var S = {
    mode: 'demo',            // demo | live
    settings: null,
    positions: null,
    run: null,
    sha: { settings: null, positions: null },
    gh: { token: '', repo: DEFAULT_REPO, branch: 'main' },
    tab: 'matrix',
    range: 'auto',
    showTrigger: false,
    logFilter: 'all',
    drawerSymbol: null,
    busy: false,
    lastSync: null
  };

  /* ======================================================= 저장소(local) */
  function lsGet(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 무시 */ }
  }

  function saveLocal() {
    if (S.mode !== 'demo') return;
    lsSet(LS.settings, S.settings);
    lsSet(LS.positions, S.positions);
  }

  /* ============================================================ 데모 시드 */
  function demoSeed() {
    var settings = M.normalizeSettings({
      version: 1,
      updated_at: new Date().toISOString(),
      mode: { env: 'REAL', dry_run: true },
      fees: { buy_pct: 0.25, sell_pct: 0.25, sec_pct: 0.00206, extra_sell_pct: 0 },
      safety: { max_capital_usd: 5000, simulated_cash_usd: 5000, max_orders_per_run: 10, min_order_usd: 20 },
      symbols: [
        { symbol: 'QQQ', name: '인베스코 QQQ ETF', exchange: 'NASD', auto: true, drop_pct: 2, target_pct: 3, max_step: 5, first_amount_usd: 700, note: '나스닥100 대표' },
        { symbol: 'QQQM', name: '인베스코 QQQM ETF', exchange: 'NASD', auto: true, drop_pct: 2, target_pct: 3, max_step: 5, first_amount_usd: 300, note: 'QQQ 저보수 버전' },
        { symbol: 'SPY', name: 'SPDR S&P 500 ETF', exchange: 'AMEX', auto: false, drop_pct: 2, target_pct: 3, max_step: 5, first_amount_usd: 750, note: 'M 모드(알림만)' },
        { symbol: 'SCHD', name: '슈왑 미국 배당주 ETF', exchange: 'AMEX', auto: true, drop_pct: 1.5, target_pct: 2.5, max_step: 5, first_amount_usd: 200, note: '배당 방어형' },
        { symbol: 'MAGS', name: '라운드힐 매그니피센트7', exchange: 'AMEX', auto: true, drop_pct: 2.5, target_pct: 4, max_step: 5, first_amount_usd: 200 }
      ]
    });

    var today = new Date();
    function daysAgo(n, hh, mm) {
      var d = new Date(today.getTime() - n * 86400000);
      d.setHours(hh, mm || 0, 0, 0);
      return isoLocal(d);
    }

    var demo = {
      QQQ: { price: 640.57, prev: 632.60, entries: [658.20, 645.10, 631.40], daysAgo: 9 },
      QQQM: { price: 263.72, prev: 260.40, entries: [271.10, 265.80], daysAgo: 6 },
      SPY: { price: 705.29, prev: 701.90, entries: [688.40], daysAgo: 12 },
      SCHD: { price: 34.02, prev: 33.88, entries: [34.60, 34.10], daysAgo: 5 },
      MAGS: { price: 62.90, prev: 63.40, entries: [66.20, 64.10], daysAgo: 7 }
    };

    var symbols = {};
    var history = [];
    settings.symbols.forEach(function (cfg, i) {
      var d = demo[cfg.symbol];
      var fees = M.feeModel(settings, cfg);
      var steps = [];
      var filled = [];
      for (var k = 1; k <= cfg.max_step; k++) {
        var st = M.emptyStep(k);
        if (k <= d.entries.length) {
          var entry = d.entries[k - 1];
          var qty = Math.max(1, fees.qtyForAmount(M.amountForStep(cfg, k), entry));
          st.status = 'filled';
          st.entry_price = entry;
          st.qty = qty;
          st.cost_usd = M.round(fees.buyCost(entry, qty));
          st.target_price = M.stepTarget(cfg, fees, entry);
          st.net_pct = M.round(fees.netReturnPct(entry, d.price));
          st.opened_at = daysAgo(d.daysAgo - k + 1, 23, 30 + k);
          st.order_id = 'ODNO' + (1000 + i * 10 + k);
          st.source = 'auto';
          filled.push(st);
          history.push({
            id: M.tradeId(st.opened_at, cfg.symbol, k, 'BUY', k),
            at: st.opened_at, symbol: cfg.symbol, name: cfg.name, step: k,
            side: 'BUY', qty: qty, price: entry,
            fee_usd: M.round(fees.buyFee(entry, qty)), realized_pnl_usd: null,
            status: 'dry_run', mode: 'REAL', source: 'auto',
            order_id: st.order_id, note: k === 1 ? '1차 시장 진입' : '하락 트리거 매수'
          });
        }
        steps.push(st);
      }
      // 데모 체결 로그에 매도·수동 입력도 섞어 둔다
      if (cfg.symbol === 'SCHD') {
        history.push({
          id: M.tradeId(daysAgo(2, 23, 40), 'BOTZ', 2, 'SELL', 99),
          at: daysAgo(2, 23, 40), symbol: 'SCHD', name: cfg.name, step: 2,
          side: 'SELL', qty: 6, price: 34.72, fee_usd: 0.05, realized_pnl_usd: 3.58,
          status: 'manual', mode: 'REAL', source: 'manual', order_id: '',
          note: '증권사 앱에서 직접 체결'
        });
      }
      if (cfg.symbol === 'MAGS') {
        history.push({
          id: M.tradeId(daysAgo(1, 23, 12), 'MAGS', 5, 'BUY', 98),
          at: daysAgo(1, 23, 12), symbol: 'QQQM', name: cfg.name, step: 3,
          side: 'BUY', qty: 1, price: 258.40, fee_usd: 0.65, realized_pnl_usd: null,
          status: 'manual', mode: 'REAL', source: 'manual', order_id: '',
          note: '수동 매수분 반영'
        });
      }
      symbols[cfg.symbol] = {
        symbol: cfg.symbol, name: cfg.name,
        price: d.price, prev_close: d.prev,
        change_pct: M.round((d.price - d.prev) / d.prev * 100),
        first_base_price: d.entries[0], started: true,
        steps: steps,
        alerts: cfg.symbol === 'SPY' ? [{
          at: daysAgo(0, 9, 12), kind: 'sell', step: 1, price: d.price,
          text: 'SPY 1차 익절 조건 도달 — 수동 모드(M) 알림'
        }] : [],
        last_run_at: daysAgo(0, 9, 30)
      };
    });

    history.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });

    var positions = M.normalizeState({
      version: 1,
      updated_at: isoLocal(new Date()),
      mode: { env: 'REAL', dry_run: true, run_mode: 'demo' },
      cash_usd: 2450.80,
      symbols: symbols,
      history: history,
      last_run: { run_at: daysAgo(0, 9, 30), mode_label: 'DRY_RUN · 실계좌 조회전용', orders: 0, notify: { channels: [] } }
    }, settings);
    positions.totals = M.totals(settings, positions);
    return { settings: settings, positions: positions };
  }

  function isoLocal(d) {
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
      '+09:00';
  }

  /* ============================================================ GitHub API */
  var gh = {
    ready: function () { return !!(S.gh.token && S.gh.repo); },
    headers: function () {
      return {
        'Authorization': 'Bearer ' + S.gh.token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      };
    },
    call: async function (path, opts) {
      opts = opts || {};
      var url = 'https://api.github.com/repos/' + S.gh.repo + path;
      var res = await fetch(url, {
        method: opts.method || 'GET',
        headers: Object.assign(this.headers(), opts.body ? { 'Content-Type': 'application/json' } : {}),
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
      var text = await res.text();
      var data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
      if (!res.ok) {
        var err = new Error((data && data.message) || ('HTTP ' + res.status));
        err.status = res.status;
        err.detail = data;
        throw err;
      }
      return data;
    },
    getFile: async function (path) {
      try {
        var data = await this.call('/contents/' + path + '?ref=' + encodeURIComponent(S.gh.branch));
        var content = b64decode(data.content || '');
        return { json: JSON.parse(content), sha: data.sha, text: content };
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
    putFile: async function (path, obj, sha, message) {
      var body = {
        message: message || 'chore: 웹앱에서 저장',
        content: b64encode(JSON.stringify(obj, null, 2) + '\n'),
        branch: S.gh.branch,
        committer: { name: 'magic-split-web', email: 'magic-split-web@users.noreply.github.com' }
      };
      if (sha) body.sha = sha;
      var res = await this.call('/contents/' + path, { method: 'PUT', body: body });
      return res && res.content ? res.content.sha : null;
    },
    dispatch: async function (inputs) {
      return this.call('/actions/workflows/' + WORKFLOW_FILE + '/dispatches', {
        method: 'POST',
        body: { ref: S.gh.branch, inputs: inputs || { action: 'run' } }
      });
    }
  };

  function b64encode(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64decode(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /* ================================================================ 유틸 */
  function toast(msg, isError) {
    var el = $('#toast');
    el.textContent = msg;
    el.className = 'toast show' + (isError ? ' err' : '');
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = 'toast'; }, isError ? 4200 : 2600);
  }

  function fmtTime(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(5, 16).replace('T', ' ');
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function signedUsd(v) {
    var n = M.num(v);
    return (n > 0 ? '+' : n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function valClass(v) { return M.num(v) > 0 ? 'up' : M.num(v) < 0 ? 'down' : ''; }

  var STATUS_LABEL = {
    filled: '체결완료', submitted: '주문접수', dry_run: 'DRY_RUN',
    manual: '수동입력', alert: '알림', failed: '실패'
  };

  /* ============================================================ 렌더: 요약 */
  function renderSummary() {
    var tot = M.totals(S.settings, S.positions);
    S.positions.totals = tot;
    var pnlEl = $('#sumPnl'), retEl = $('#sumReturn');
    pnlEl.textContent = signedUsd(tot.pnl_usd);
    pnlEl.className = 'sum-value ' + valClass(tot.pnl_usd);
    retEl.textContent = M.pct(tot.return_pct);
    retEl.className = 'sum-sub ' + valClass(tot.return_pct);

    var realEl = $('#sumRealized');
    realEl.textContent = signedUsd(tot.realized_pnl_usd);
    realEl.className = 'sum-value small ' + valClass(tot.realized_pnl_usd);
    $('#sumHolds').textContent = '보유 ' + tot.filled_count + '차수 · 종목 ' + tot.symbols;

    var auto = S.settings.symbols.filter(function (s) { return s.auto && s.enabled; }).length;
    var man = S.settings.symbols.filter(function (s) { return !s.auto && s.enabled; }).length;
    $('#sumAuto').textContent = 'A ' + auto + ' · M ' + man;
    var cash = M.num(S.positions.cash_usd);
    $('#sumCash').textContent = cash > 0 ? '현금 ' + M.usd(cash) : '현금 -';

    var badge = $('#modeBadge');
    var dry = S.settings.mode.dry_run;
    if (S.mode === 'demo') {
      badge.textContent = 'DEMO';
      badge.className = 'badge badge-demo';
    } else if (S.mode === 'snapshot') {
      badge.textContent = dry ? '실제 · 조회전용' : '실제 · 스냅샷';
      badge.className = 'badge badge-dry';
    } else if (!dry) {
      badge.textContent = '실주문 · ARM';
      badge.className = 'badge badge-real';
    } else {
      badge.textContent = '실계좌 · DRY_RUN';
      badge.className = 'badge badge-paper';
    }
    $('#footMode').textContent = S.mode === 'demo' ? 'DEMO · 브라우저 저장' : (S.mode === 'snapshot' ? '실제 스냅샷 · 조회전용' : 'GitHub · ' + S.gh.repo);

    var src = $('#sourceLine');
    if (S.mode === 'demo') {
      src.textContent = '데모 데이터 · 눌러서 연습하세요';
    } else if (S.mode === 'snapshot') {
      src.textContent = '엔진 실제 기록' + (S.positions && S.positions.updated_at ? ' · ' + fmtTime(S.positions.updated_at) + ' 기준' : '');
    } else {
      src.textContent = S.gh.repo.split('/').pop() + (S.lastSync ? ' · ' + fmtTime(S.lastSync) + ' 동기화' : '');
    }
    $('#notifyStatus').textContent = notifySummary();
  }

  function notifySummary() {
    var run = S.run;
    if (!run || !run.notify) return '엔진 실행 기록이 아직 없습니다.';
    var ch = run.notify.channels || [];
    if (!ch.length) return '알림 채널이 설정되지 않았습니다(Variables/Secrets 미등록).';
    return '최근 실행 ' + fmtTime(run.run_at) + ' · 채널: ' + ch.join(', ') +
      ' · 성공 ' + M.num(run.notify.sent) + ' / 실패 ' + M.num(run.notify.failed);
  }

  /* ========================================================== 렌더: 매트릭스 */
  function stepsToShow() {
    var maxStep = 1;
    S.settings.symbols.forEach(function (c) { maxStep = Math.max(maxStep, c.max_step); });
    var filledMax = 0;
    S.settings.symbols.forEach(function (c) {
      var st = S.positions.symbols[c.symbol];
      M.filledSteps(st).forEach(function (s) { filledMax = Math.max(filledMax, s.step); });
    });
    if (S.range === 'auto') return M.clamp(Math.max(filledMax + 2, 7), 5, maxStep || 7);
    return M.clamp(M.num(S.range, 10), 1, maxStep);
  }

  function renderMatrix() {
    var wrap = $('#matrixWrap');
    var n = stepsToShow();
    var cols = [];
    for (var i = 1; i <= n; i++) cols.push(i);

    var html = ['<table class="mx"><thead><tr>',
      '<th class="c-name">종목명(' + S.settings.symbols.length + ')</th>',
      '<th class="c-chg">등락</th><th class="c-auto">자동</th>'];
    cols.forEach(function (i) { html.push('<th>' + i + '차</th>'); });
    html.push('</tr></thead><tbody>');

    S.settings.symbols.forEach(function (cfg) {
      var st = S.positions.symbols[cfg.symbol];
      var fees = M.feeModel(S.settings, cfg);
      var chg = st ? st.change_pct : 0;
      var price = st ? st.price : 0;
      html.push('<tr data-symbol="' + M.esc(cfg.symbol) + '">');
      html.push('<td class="c-name" data-open="' + M.esc(cfg.symbol) + '">' +
        '<div class="sym"><b>' + M.esc(cfg.symbol) + '</b><span>' + M.esc(cfg.name || '') + '</span></div></td>');
      html.push('<td class="c-chg ' + valClass(chg) + '" data-open="' + M.esc(cfg.symbol) + '">' +
        (price > 0 ? M.pct(chg) : '—') + '</td>');
      html.push('<td class="c-auto" data-open="' + M.esc(cfg.symbol) + '">' +
        '<span class="' + (cfg.auto ? 'pill-a' : 'pill-m') + '">' + (cfg.auto ? 'A' : 'M') + '</span></td>');
      var nextStep = st ? M.nextEmptyStep(st, cfg.max_step) : 1;
      cols.forEach(function (i) {
        var s = st ? M.stepOf(st, i) : null;
        var cls = 'cell';
        var text = '';
        var sub = '';
        if (s && s.status === 'filled' && s.qty > 0) {
          var net = fees.netReturnPct(s.entry_price, price || s.entry_price);
          cls += ' filled ' + valClass(net);
          text = M.pct(net, 2);
          sub = s.qty + '주';
        } else if (i === nextStep && st) {
          var trig = M.triggerPrice(cfg, st, i);
          cls += ' empty';
          if (S.showTrigger) {
            text = trig ? M.usd(trig) : '시장';
            cls += ' trigger';
          } else {
            text = '·';
          }
        } else {
          cls += ' empty';
          text = '·';
        }
        html.push('<td class="' + cls + '" data-open="' + M.esc(cfg.symbol) + '" data-step="' + i + '">' +
          M.esc(text) + (sub ? '<span class="sub">' + sub + '</span>' : '') + '</td>');
      });
      html.push('</tr>');
    });

    if (!S.settings.symbols.length) {
      html.push('<tr><td colspan="' + (cols.length + 3) + '"><div class="empty-state">종목이 없습니다. 오른쪽 위 <b>+ 종목</b>으로 추가하세요.</div></td></tr>');
    }
    html.push('</tbody></table>');
    wrap.innerHTML = html.join('');
  }

  /* ========================================================== 렌더: 진행 */
  function renderProgress() {
    var body = $('#progressBody');
    var out = [];
    var any = false;

    out.push('<div class="section-title"><span>대기 중인 트리거</span><small>현재가에서 얼마나 더 움직여야 할까</small></div>');
    out.push('<div class="cards">');

    S.settings.symbols.forEach(function (cfg) {
      var st = S.positions.symbols[cfg.symbol];
      if (!st || st.price <= 0) return;
      any = true;
      var p = M.progress(S.settings, cfg, st);
      var fees = M.feeModel(S.settings, cfg);
      out.push('<div class="pcard" data-open="' + M.esc(cfg.symbol) + '">');
      out.push('<div class="pcard-head"><div class="pcard-title">' +
        '<span class="' + (cfg.auto ? 'pill-a' : 'pill-m') + '">' + (cfg.auto ? 'A' : 'M') + '</span>' +
        '<b>' + M.esc(cfg.symbol) + '</b><span>' + M.esc(cfg.name || '') + '</span></div>' +
        '<div class="pcard-price ' + valClass(st.change_pct) + '">' + M.usd(st.price) +
        ' <small>' + M.pct(st.change_pct) + '</small></div></div>');

      if (p.next) {
        if (p.next.market) {
          out.push('<div class="prow"><span class="tag">' + p.next.step + '차</span>' +
            '<div class="bar"><small>시장가 진입 대기 — 다음 실행에서 1차 매수</small>' +
            '<div class="gauge buy"><i style="width:6%"></i></div></div>' +
            '<span class="num muted">-</span></div>');
        } else if (p.next.trigger) {
          var d = p.next.distance_pct;
          var gauge = M.clamp(100 - Math.abs(d) * 6, 4, 100);
          out.push('<div class="prow"><span class="tag">' + p.next.step + '차</span>' +
            '<div class="bar"><small>매수 트리거 ' + M.usd(p.next.trigger) + ' · ' +
            (d >= 0 ? '현재가보다 ' + d.toFixed(2) + '% 아래' : '이미 ' + Math.abs(d).toFixed(2) + '% 통과') +
            '</small><div class="gauge buy"><i style="width:' + gauge.toFixed(0) + '%"></i></div></div>' +
            '<span class="num ' + (d <= 0 ? 'v-up' : '') + '">' + (d >= 0 ? '-' + d.toFixed(2) + '%' : '도달') + '</span></div>');
        }
      } else {
        out.push('<div class="prow"><span class="tag">완료</span><div class="bar"><small>' +
          cfg.max_step + '차까지 모두 체결 — 익절 대기</small></div><span class="num muted">-</span></div>');
      }

      p.holds.slice(0, 6).forEach(function (h) {
        var t = h.to_target_pct;
        var w = t === null ? 0 : M.clamp(100 - Math.max(0, t) * 8, 6, 100);
        out.push('<div class="prow"><span class="tag">' + h.step + '차</span>' +
          '<div class="bar"><small>익절 목표 ' + M.usd(h.target) + ' · ' + (t !== null && t > 0 ? '앞으로 ' + t.toFixed(2) + '%' : '목표 도달') +
          '</small><div class="gauge sell"><i style="width:' + w.toFixed(0) + '%"></i></div></div>' +
          '<span class="num ' + valClass(h.net_pct) + '">' + M.pct(h.net_pct) + '</span></div>');
      });
      if (p.holds.length > 6) {
        out.push('<div class="prow"><span class="tag">+' + (p.holds.length - 6) + '</span>' +
          '<div class="bar"><small>나머지 차수는 종목 상세에서 확인</small></div><span class="num muted">-</span></div>');
      }
      out.push('</div>');
    });
    out.push('</div>');
    if (!any) {
      out.push('<div class="empty-state">시세가 있는 종목이 없습니다.<br>엔진을 한 번 실행하면 현재가와 트리거가 채워집니다.</div>');
    }

    // 알림
    var alerts = [];
    S.settings.symbols.forEach(function (cfg) {
      var st = S.positions.symbols[cfg.symbol];
      (st && st.alerts ? st.alerts : []).forEach(function (a) { alerts.push(Object.assign({ symbol: cfg.symbol }, a)); });
    });
    alerts.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    out.push('<div class="section-title"><span>최근 알림 (M 모드)</span><small>자동 주문 없이 알려만 준 신호</small></div>');
    if (!alerts.length) {
      out.push('<div class="empty-state">아직 알림이 없습니다.</div>');
    } else {
      out.push('<div class="log-list">');
      alerts.slice(0, 8).forEach(function (a) {
        out.push('<div class="log-item"><div class="when">' + fmtTime(a.at) + '</div>' +
          '<div class="log-main"><b>' + M.esc(a.symbol) + ' ' + M.esc(a.step) + '차</b>' +
          '<span class="detail">' + M.esc(a.text || '') + '</span></div>' +
          '<div class="log-right"><span class="tag-side ' + (a.kind === 'buy' ? 'buy' : 'sell') + '">' +
          (a.kind === 'buy' ? '매수신호' : '익절신호') + '</span></div></div>');
      });
      out.push('</div>');
    }

    // 엔진 실행 상태
    var run = S.run;
    out.push('<div class="section-title"><span>엔진 최근 실행</span><small>GitHub Actions</small></div>');
    if (!run) {
      out.push('<div class="empty-state">' + (S.mode === 'demo'
        ? '데모 모드입니다. GitHub를 연결하면 자동매매 실행 기록이 표시됩니다.'
        : 'state/run.json 이 아직 없습니다. Actions를 한 번 실행해 보세요.') + '</div>');
    } else {
      out.push('<div class="pcard"><div class="pcard-head"><div class="pcard-title"><b>' +
        M.esc(run.mode_label || run.mode || '') + '</b><span>' + fmtTime(run.run_at) + '</span></div>' +
        '<span class="status ' + (run.orders ? 'filled' : 'submitted') + '">' +
        (M.num(run.orders) ? '주문 ' + run.orders + '건' : '주문 없음') + '</span></div>' +
        '<div class="detail muted" style="font-size:12px">' +
        '총 평가손익 ' + signedUsd(run.totals && run.totals.pnl_usd) + ' · 알림 ' +
        M.num(run.notify && run.notify.sent) + '건 발송' +
        (run.notes && run.notes.length ? '<br>' + run.notes.slice(0, 3).map(M.esc).join('<br>') : '') +
        '</div></div>');
    }

    body.innerHTML = out.join('');
  }

  /* ============================================================ 렌더: 로그 */
  function renderLog() {
    var list = (S.positions.history || []).filter(function (t) {
      return S.logFilter === 'all' || t.side === S.logFilter;
    });
    $('#logCount').textContent = String((S.positions.history || []).length);
    var body = $('#logBody');
    if (!list.length) {
      body.innerHTML = '<div class="empty-state">체결 기록이 없습니다.<br><b>+ 체결 내역 입력</b>으로 직접 추가할 수 있어요.</div>';
      return;
    }
    var out = ['<div class="log-list">'];
    list.slice(0, 200).forEach(function (t) {
      var side = t.side === 'SELL' ? 'sell' : 'buy';
      var pnl = t.realized_pnl_usd;
      var detail = [];
      detail.push(M.num(t.qty) + '주 · ' + M.usd(t.price) + ' · 수수료 ' + M.usd(t.fee_usd));
      if (pnl !== null && pnl !== undefined) detail.push('실현 ' + signedUsd(pnl));
      out.push('<div class="log-item">' +
        '<div class="when">' + fmtTime(t.at) + '<br>' + M.esc(t.symbol) + '</div>' +
        '<div class="log-main"><b>' + M.esc(t.symbol) + ' ' + M.num(t.step) + '차</b>' +
        '<span class="detail">' + detail.map(M.esc).join(' · ') + '</span>' +
        (t.note ? '<span class="detail">' + M.esc(t.note) + '</span>' : '') + '</div>' +
        '<div class="log-right"><span class="tag-side ' + side + '">' +
        (t.side === 'SELL' ? '익절매도' : '매수') + '</span>' +
        '<span class="status ' + M.esc(t.status) + '">' + (STATUS_LABEL[t.status] || t.status) + '</span>' +
        '<span class="detail ' + valClass(pnl) + '">' + (pnl === null || pnl === undefined ? '' : signedUsd(pnl)) + '</span>' +
        '</div></div>');
    });
    out.push('</div>');
    body.innerHTML = out.join('');
  }

  function renderAll() {
    renderSummary();
    renderMatrix();
    renderProgress();
    renderLog();
  }

  /* ============================================================== 드로어 */
  function openDrawer(symbol, step) {
    var cfg = M.symbolOf(S.settings, symbol);
    if (!cfg) return;
    S.drawerSymbol = cfg.symbol;
    var st = S.positions.symbols[cfg.symbol];
    var fees = M.feeModel(S.settings, cfg);
    var scrim = $('#drawerScrim'), dr = $('#drawer');
    $('#drTitle').textContent = cfg.symbol + (cfg.name ? ' · ' + cfg.name : '');
    $('#drSub').textContent = (cfg.exchange === 'NASD' ? '나스닥' : cfg.exchange === 'NYSE' ? '뉴욕' : '아멕스') +
      ' · ' + cfg.max_step + '차 · 수수료 매수 ' + fees.buyPct + '% / 매도 ' + fees.sellPct + '%';

    var out = [];
    out.push('<div class="dr-price"><strong>' + M.usd(st.price) + '</strong>' +
      '<span class="' + valClass(st.change_pct) + '">' + M.pct(st.change_pct) + '</span>' +
      '<span class="muted" style="font-size:11.5px">' + (st.price > 0 ? '최근 시세' : '시세 없음') + '</span></div>');

    out.push('<div class="dr-toggle"><div class="grow"><b>매매 모드</b>' +
      '<small>' + (cfg.auto ? 'A — 조건이 맞으면 자동 주문' : 'M — 알림만, 주문하지 않음') + '</small></div>' +
      '<div class="switchbtn"><button data-auto="1" class="' + (cfg.auto ? 'on' : '') + '">A 자동</button>' +
      '<button data-auto="0" class="' + (!cfg.auto ? 'on' : '') + '">M 수동</button></div></div>');

    out.push('<div class="section-title" style="margin:2px 0 0"><span>차수 설정</span><small>저장하면 목표가가 다시 계산됩니다</small></div>');
    out.push('<div class="field-grid">' +
      field('dAmount', '1차 금액($)', cfg.first_amount_usd, 'number') +
      field('dDrop', '하락률(%)', cfg.drop_pct, 'number') +
      field('dTarget', '익절률(%)', cfg.target_pct, 'number') +
      field('dMaxStep', '최대 차수(1–50)', cfg.max_step, 'number') +
      field('dFactor', '차수 배수', cfg.step_factor, 'number') +
      '<label class="field"><span>하락 기준</span><select id="dBaseMode">' +
      '<option value="prev"' + (cfg.base_mode === 'prev' ? ' selected' : '') + '>직전 차수 대비</option>' +
      '<option value="first"' + (cfg.base_mode === 'first' ? ' selected' : '') + '>1차 기준가 대비</option>' +
      '</select></label>' +
      '</div>');
    out.push('<div class="row"><button class="btn primary sm" id="drSave">설정 저장</button>' +
      '<button class="btn ghost sm" id="drManual">체결 입력</button>' +
      '<button class="btn ghost sm" id="drStart">1차 매수 시작</button>' +
      '<button class="btn ghost sm danger" id="drDelete">종목 삭제</button></div>');

    out.push('<div class="section-title" style="margin:6px 0 0"><span>차수 현황 (1–' + cfg.max_step + ')</span>' +
      '<small>누르면 그 차수로 체결 입력</small></div>');
    out.push('<div class="steps">');
    for (var i = 1; i <= cfg.max_step; i++) {
      var s = M.stepOf(st, i) || M.emptyStep(i);
      var nextStep = M.nextEmptyStep(st, cfg.max_step);
      if (s.status === 'filled' && s.qty > 0) {
        var net = fees.netReturnPct(s.entry_price, st.price || s.entry_price);
        var target = M.stepTarget(cfg, fees, s.entry_price);
        out.push('<div class="step filled" data-step="' + i + '"><div class="no">' + i + '차</div>' +
          '<div class="mid"><b>진입 ' + M.usd(s.entry_price) + ' · ' + s.qty + '주</b>' +
          '<small>목표 ' + M.usd(target) + ' · 원가 ' + M.usd(s.cost_usd) + '</small></div>' +
          '<div class="right"><em class="' + valClass(net) + '">' + M.pct(net) + '</em>' +
          '<small>' + (s.simulated ? '모의' : s.source === 'manual' ? '수동' : '자동') + '</small></div></div>');
      } else {
        var trig = M.triggerPrice(cfg, st, i);
        var isNext = i === nextStep;
        out.push('<div class="step' + (isNext ? '' : '') + '" data-step="' + i + '"><div class="no">' + i + '차</div>' +
          '<div class="mid"><b>' + (isNext ? '다음 매수 대기' : '미체결') + '</b>' +
          '<small>' + (trig ? '트리거 ' + M.usd(trig) : (i === 1 ? '시장 진입' : '앞 차수 체결 후 계산')) +
          ' · ' + (cfg.sizing === 'qty' ? (M.qtyForStep(cfg, i) || 0) + '주' : M.usd(M.amountForStep(cfg, i))) +
          '</small></div><div class="right"><em class="muted">—</em><small>&nbsp;</small></div></div>');
      }
    }
    out.push('</div>');
    $('#drawerBody').innerHTML = out.join('');
    scrim.hidden = false;
    dr.hidden = false;
    requestAnimationFrame(function () { dr.classList.add('open'); });
    dr.setAttribute('aria-hidden', 'false');
    if (step) {
      var el = $('#drawerBody .step[data-step="' + step + '"]');
      if (el) el.scrollIntoView({ block: 'center' });
    }
  }

  function field(id, label, value, type) {
    return '<label class="field"><span>' + label + '</span><input id="' + id + '" type="' + (type || 'text') +
      '" value="' + M.esc(value) + '" inputmode="decimal"></label>';
  }

  function closeDrawer() {
    var dr = $('#drawer');
    dr.classList.remove('open');
    dr.setAttribute('aria-hidden', 'true');
    $('#drawerScrim').hidden = true;
    setTimeout(function () { if (!dr.classList.contains('open')) dr.hidden = true; }, 220);
    S.drawerSymbol = null;
  }

  /* ====================================================== 설정 반영·저장 */
  async function persistSettings(message) {
    S.settings.updated_at = new Date().toISOString();
    if (S.mode === 'demo') {
      saveLocal();
      return true;
    }
    if (!gh.ready()) { toast('GitHub 연결이 필요합니다.', true); return false; }
    try {
      if (!S.sha.settings) {
        var current = await gh.getFile('config/settings.json');
        S.sha.settings = current ? current.sha : null;
      }
      S.sha.settings = await gh.putFile('config/settings.json', S.settings, S.sha.settings,
        message || 'chore(settings): 웹앱에서 설정 저장');
      S.lastSync = new Date().toISOString();
      return true;
    } catch (e) {
      handleGhError(e, '설정 저장');
      return false;
    }
  }

  async function persistPositions(message) {
    if (S.mode === 'demo') { saveLocal(); return true; }
    if (!gh.ready()) { toast('GitHub 연결이 필요합니다.', true); return false; }
    try {
      S.sha.positions = await gh.putFile('state/positions.json', S.positions, S.sha.positions,
        message || 'feat(state): 웹앱 체결 입력');
      S.lastSync = new Date().toISOString();
      return true;
    } catch (e) {
      handleGhError(e, '체결 기록 저장');
      return false;
    }
  }

  function handleGhError(e, what) {
    if (e.status === 401) toast('PAT가 올바르지 않습니다(401). 설정에서 다시 확인하세요.', true);
    else if (e.status === 403) toast('권한이 없습니다(403). PAT의 Contents 권한을 확인하세요.', true);
    else if (e.status === 404) toast('저장소/경로를 찾을 수 없습니다(404). 저장소 이름을 확인하세요.', true);
    else if (e.status === 409) toast('동시에 수정되었습니다. 새로고침 후 다시 시도하세요.', true);
    else toast(what + ' 실패: ' + e.message, true);
    setGhStatus((what || '') + ' 오류: ' + e.message);
  }

  function setGhStatus(text) {
    var el = $('#ghStatus');
    if (el) el.textContent = text;
  }

  /* ============================================================ 모달 열기 */
  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    document.body.style.overflow = '';
  }

  /* ======================================================== 수동 체결 모달 */
  function openManual(prefill) {
    var sel = $('#mSymbol');
    sel.innerHTML = S.settings.symbols.map(function (c) {
      return '<option value="' + M.esc(c.symbol) + '">' + M.esc(c.symbol) + ' · ' + M.esc(c.name || '') + '</option>';
    }).join('');
    var p = prefill || {};
    sel.value = p.symbol || (S.drawerSymbol || (S.settings.symbols[0] && S.settings.symbols[0].symbol) || '');
    $('#mStep').value = p.step || 1;
    $('#mSide').value = p.side || 'BUY';
    $('#mQty').value = p.qty || '';
    $('#mPrice').value = p.price || '';
    $('#mStatus').value = 'manual';
    $('#mNote').value = '';
    $('#mAt').value = isoLocal(new Date()).slice(0, 16);
    $('#mError').hidden = true;
    updateManualPreview();
    openModal('manualModal');
    setTimeout(function () { ($('#mQty').value ? $('#mPrice') : $('#mQty')).focus(); }, 60);
  }

  function manualValues() {
    return {
      symbol: $('#mSymbol').value,
      step: Math.round(M.num($('#mStep').value, 1)),
      side: $('#mSide').value,
      qty: Math.round(M.num($('#mQty').value, 0)),
      price: M.num($('#mPrice').value, 0),
      at: $('#mAt').value ? new Date($('#mAt').value).toISOString() : new Date().toISOString(),
      note: $('#mNote').value,
      status: $('#mStatus').value
    };
  }

  function updateManualPreview() {
    var v = manualValues();
    var cfg = M.symbolOf(S.settings, v.symbol);
    var box = $('#mPreview');
    if (!cfg || !v.qty || !v.price) {
      box.innerHTML = '<span class="muted">단가·수량을 넣으면 수수료와 손익을 계산해 보여드립니다.</span>';
      return;
    }
    var fees = M.feeModel(S.settings, cfg);
    var st = S.positions.symbols[cfg.symbol];
    var lines = [];
    if (v.side === 'BUY') {
      lines.push('매수 원가(수수료 포함): <b>' + M.usd(fees.buyCost(v.price, v.qty)) + '</b> (수수료 ' + M.usd(fees.buyFee(v.price, v.qty)) + ')');
      lines.push('목표 익절가(' + cfg.target_pct + '% 순수익): <b>' + M.usd(M.stepTarget(cfg, fees, v.price)) + '</b>');
      if (st && st.price > 0) {
        lines.push('지금 기준 수익률: <b class="' + valClass(fees.netReturnPct(v.price, st.price)) + '">' +
          M.pct(fees.netReturnPct(v.price, st.price)) + '</b>');
      }
    } else {
      var step = st ? M.stepOf(st, v.step) : null;
      if (step && step.entry_price > 0) {
        lines.push('매도 실수령: <b>' + M.usd(fees.netProceeds(v.price, v.qty)) + '</b> (수수료 ' + M.usd(fees.sellFee(v.price, v.qty)) + ')');
        lines.push('실현손익: <b class="' + valClass(fees.realizedPnl(step.entry_price, v.price, v.qty)) + '">' +
          signedUsd(fees.realizedPnl(step.entry_price, v.price, v.qty)) + '</b> (진입 ' + M.usd(step.entry_price) + ' 기준)');
      } else {
        lines.push('이 차수에 진입 기록이 없습니다. 매도만 기록됩니다.');
      }
    }
    box.innerHTML = lines.join('<br>');
  }

  async function submitManual(ev) {
    ev.preventDefault();
    var v = manualValues();
    var err = $('#mError');
    err.hidden = true;
    try {
      if (!v.qty || !v.price) throw new Error('단가와 수량을 입력하세요.');
      if (S.mode === 'live' && gh.ready()) {
        // 최신 상태를 먼저 받아 충돌을 줄인다
        var fresh = await gh.getFile('state/positions.json');
        if (fresh) {
          S.sha.positions = fresh.sha;
          S.positions = M.normalizeState(fresh.json, S.settings);
        }
      }
      var trade = M.applyManual(S.settings, S.positions, v);
      var ok = await persistPositions('feat(state): ' + trade.symbol + ' ' + trade.step + '차 ' +
        (trade.side === 'BUY' ? '매수' : '매도') + ' ' + trade.qty + '주 @' + trade.price);
      if (!ok) return;
      closeModal('manualModal');
      renderAll();
      if (S.drawerSymbol) openDrawer(S.drawerSymbol);
      toast(trade.symbol + ' ' + trade.step + '차 ' + (trade.side === 'BUY' ? '매수' : '매도') + ' 기록을 저장했습니다.');
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  }

  /* ============================================================== 설정 UI */
  function fillSettingsForm() {
    var f = S.settings.fees;
    $('#sBuy').value = f.buy_pct;
    $('#sSell').value = f.sell_pct;
    $('#sSec').value = f.sec_pct;
    $('#sExtra').value = f.extra_sell_pct;
    $('#sDry').value = String(S.settings.mode.dry_run);
    $('#sCapital').value = S.settings.safety.max_capital_usd;
    $('#sSimCash').value = S.settings.safety.simulated_cash_usd;
    $('#sMaxOrders').value = S.settings.safety.max_orders_per_run;
    $('#sBuffer').value = S.settings.price_buffer_pct;
    $('#sRepo').value = S.gh.repo;
    $('#sBranch').value = S.gh.branch;
    $('#sPat').value = S.gh.token;
    $('#btnSecrets').href = 'https://github.com/' + (S.gh.repo || DEFAULT_REPO) + '/settings/secrets/actions';
    if ($('#btnVars')) $('#btnVars').href = 'https://github.com/' + (S.gh.repo || DEFAULT_REPO) + '/settings/variables/actions';
    updateFeeNote();
  }

  function updateFeeNote() {
    var fees = M.feeModel({
      fees: {
        buy_pct: M.num($('#sBuy').value),
        sell_pct: M.num($('#sSell').value),
        sec_pct: M.num($('#sSec').value),
        extra_sell_pct: M.num($('#sExtra').value)
      }
    }, {});
    var example = fees.targetPrice(100, 3);
    $('#feeNote').innerHTML = '매도 총 수수료 ' + (fees.fs * 100).toFixed(4) + '% · ' +
      '$100에 3% 목표면 <b>$' + example.toFixed(2) + '</b>에 팔아야 실제 3%가 남습니다.';
  }

  async function saveSettings() {
    var fees = {
      buy_pct: M.num($('#sBuy').value, 0.25),
      sell_pct: M.num($('#sSell').value, 0.25),
      sec_pct: M.num($('#sSec').value, 0.00206),
      extra_sell_pct: M.num($('#sExtra').value, 0)
    };
    S.settings.fees = fees;
    S.settings.mode.env = 'REAL';
    S.settings.mode.dry_run = $('#sDry').value === 'true';
    S.settings.safety.max_capital_usd = M.num($('#sCapital').value, 5000);
    S.settings.safety.simulated_cash_usd = M.num($('#sSimCash').value, 5000);
    S.settings.safety.max_orders_per_run = Math.max(1, Math.round(M.num($('#sMaxOrders').value, 10)));
    S.settings.price_buffer_pct = M.num($('#sBuffer').value, 0.3);

    var repo = ($('#sRepo').value || DEFAULT_REPO).trim().replace(/^https:\/\/github.com\//, '').replace(/\.git$/, '');
    S.gh.repo = repo;
    S.gh.branch = ($('#sBranch').value || 'main').trim();
    S.gh.token = $('#sPat').value.trim();
    lsSet(LS.gh, S.gh);

    var ok = await persistSettings('chore(settings): 수수료·모드 변경');
    renderAll();
    if (ok) toast('설정을 저장했습니다.');
  }

  function applyFeePreset(btn) {
    $('#sBuy').value = btn.dataset.buy;
    $('#sSell').value = btn.dataset.sell;
    updateFeeNote();
  }

  /* ============================================================== GitHub */
  async function ghTest() {
    S.gh.repo = ($('#sRepo').value || DEFAULT_REPO).trim().replace(/^https:\/\/github.com\//, '');
    S.gh.branch = ($('#sBranch').value || 'main').trim();
    S.gh.token = $('#sPat').value.trim();
    lsSet(LS.gh, S.gh);
    if (!gh.ready()) { setGhStatus('저장소와 PAT를 입력하세요.'); return; }
    setGhStatus('확인 중…');
    try {
      var repoInfo = await gh.call('');
      var settingsFile = await gh.getFile('config/settings.json');
      var positionsFile = await gh.getFile('state/positions.json');
      setGhStatus('✅ ' + repoInfo.full_name + ' (' + (repoInfo.private ? '비공개' : '공개') + ')\n' +
        'config/settings.json ' + (settingsFile ? '있음' : '없음') + ' · ' +
        'state/positions.json ' + (positionsFile ? '있음' : '없음'));
    } catch (e) {
      setGhStatus('❌ ' + (e.status === 401 ? 'PAT 인증 실패(401)' :
        e.status === 404 ? '저장소를 찾을 수 없음(404) — 이름·권한 확인' : e.message));
    }
  }

  async function ghPull(quiet) {
    if (!gh.ready()) { setGhStatus('먼저 저장소와 PAT를 입력하고 저장하세요.'); return false; }
    setGhStatus('불러오는 중…');
    try {
      var settingsFile = await gh.getFile('config/settings.json');
      var positionsFile = await gh.getFile('state/positions.json');
      var runFile = null;
      try { runFile = await gh.getFile('state/run.json'); } catch (e) { runFile = null; }
      if (!settingsFile) throw new Error('config/settings.json 이 없습니다.');
      S.settings = M.normalizeSettings(settingsFile.json);
      S.sha.settings = settingsFile.sha;
      S.positions = positionsFile
        ? M.normalizeState(positionsFile.json, S.settings)
        : M.normalizeState({}, S.settings);
      S.sha.positions = positionsFile ? positionsFile.sha : null;
      S.run = runFile ? runFile.json : null;
      S.mode = 'live';
      S.lastSync = new Date().toISOString();
      renderAll();
      setGhStatus('✅ 불러왔습니다 · ' + fmtTime(S.lastSync) + ' · 종목 ' + S.settings.symbols.length + '개 · 기록 ' +
        (S.positions.history || []).length + '건');
      if (!quiet) toast('저장소에서 불러왔습니다.');
      return true;
    } catch (e) {
      handleGhError(e, '불러오기');
      return false;
    }
  }

  async function ghRunOnce() {
    if (!gh.ready()) { setGhStatus('먼저 저장소와 PAT를 입력하세요.'); return; }
    var msg = '지금 메리츠 자동매매 1회를 실행할까요?\n\n· ' + S.gh.repo + '\n· 모드: ' +
      (S.settings.mode.dry_run ? 'DRY_RUN (기록만)' : '실주문') +
      '\n\n※ 메리츠는 모의계좌가 없습니다. 실주문은 엔진 저장소 Variables 의 ' +
      'REAL_TRADING_ENABLED=true · MAX_CAPITAL_USD 까지 갖춰야 나갑니다.';
    if (!window.confirm(msg)) return;
    try {
      await gh.dispatch({ action: 'run', dry_run: String(S.settings.mode.dry_run) });
      setGhStatus('✅ 실행을 요청했습니다. 1~3분 뒤 새로고침하면 결과가 반영됩니다.');
      toast('자동매매 1회 실행을 요청했습니다.');
    } catch (e) {
      handleGhError(e, 'Actions 실행');
    }
  }

  /* ============================================================ 종목 추가 */
  function addSymbol(ev) {
    ev.preventDefault();
    var symbol = ($('#nSymbol').value || '').trim().toUpperCase();
    var err = $('#nError');
    err.hidden = true;
    if (!/^[A-Z.\-]{1,8}$/.test(symbol)) { err.textContent = '티커를 영문으로 입력하세요.'; err.hidden = false; return; }
    if (M.symbolOf(S.settings, symbol)) { err.textContent = '이미 있는 종목입니다.'; err.hidden = false; return; }
    var maxStep = Math.round(M.num($('#nMaxStep').value, 7));
    if (maxStep < 1 || maxStep > M.MAX_STEPS) { err.textContent = '최대 차수는 1~50입니다.'; err.hidden = false; return; }
    var cfg = M.normalizeSymbol({
      symbol: symbol,
      name: $('#nName').value,
      exchange: $('#nExchange').value,
      first_amount_usd: M.num($('#nAmount').value, 300),
      drop_pct: M.num($('#nDrop').value, 2),
      target_pct: M.num($('#nTarget').value, 3),
      max_step: maxStep,
      step_factor: M.num($('#nFactor').value, 1),
      base_mode: $('#nBaseMode').value,
      auto: true,
      sizing: 'amount'
    });
    S.settings.symbols.push(cfg);
    S.positions.symbols[cfg.symbol] = M.normalizeSymbolState(cfg.symbol, {}, S.settings);
    persistSettings('feat(settings): 종목 추가 ' + cfg.symbol).then(function (ok) {
      if (!ok) return;
      closeModal('symbolModal');
      $('#symbolForm').reset();
      renderAll();
      toast(cfg.symbol + ' 종목을 추가했습니다.');
    });
  }

  /* ================================================================ 이벤트 */
  function bind() {
    $$('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        S.tab = btn.dataset.tab;
        lsSet(LS.tab, S.tab);
        $$('.tab').forEach(function (b) { b.classList.toggle('active', b === btn); });
        $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + S.tab); });
      });
    });

    $('#rangeSwitch').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.seg-btn');
      if (!btn) return;
      S.range = btn.dataset.range;
      $$('#rangeSwitch .seg-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderMatrix();
    });

    $('#logFilter').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.seg-btn');
      if (!btn) return;
      S.logFilter = btn.dataset.filter;
      $$('#logFilter .seg-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderLog();
    });

    $('#showTrigger').addEventListener('change', function (e) {
      S.showTrigger = e.target.checked;
      renderMatrix();
    });

    $('#matrixWrap').addEventListener('click', function (ev) {
      var cell = ev.target.closest('[data-open]');
      if (!cell) return;
      openDrawer(cell.dataset.open, cell.dataset.step ? Number(cell.dataset.step) : null);
    });

    $('#progressBody').addEventListener('click', function (ev) {
      var card = ev.target.closest('[data-open]');
      if (card) openDrawer(card.dataset.open);
    });

    $('#drClose').addEventListener('click', closeDrawer);
    $('#drawerScrim').addEventListener('click', closeDrawer);

    $('#drawerBody').addEventListener('click', function (ev) {
      var sym = S.drawerSymbol;
      if (!sym) return;
      var cfg = M.symbolOf(S.settings, sym);
      var autoBtn = ev.target.closest('[data-auto]');
      if (autoBtn) {
        cfg.auto = autoBtn.dataset.auto === '1';
        var st = S.positions.symbols[sym];
        st.auto_mode = cfg.auto;
        persistSettings('chore(settings): ' + sym + ' 모드 ' + (cfg.auto ? 'A' : 'M')).then(function (ok) {
          if (ok) { renderAll(); openDrawer(sym); toast(sym + ' ' + (cfg.auto ? '자동(A)' : '수동(M)') + ' 모드로 바꿨습니다.'); }
        });
        return;
      }
      if (ev.target.closest('#drSave')) {
        cfg.first_amount_usd = M.num($('#dAmount').value, cfg.first_amount_usd);
        cfg.drop_pct = M.clamp(M.num($('#dDrop').value, cfg.drop_pct), 0.1, 89);
        cfg.target_pct = M.num($('#dTarget').value, cfg.target_pct);
        cfg.max_step = Math.round(M.clamp(M.num($('#dMaxStep').value, cfg.max_step), 1, M.MAX_STEPS));
        cfg.step_factor = Math.max(0.1, M.num($('#dFactor').value, 1));
        cfg.base_mode = $('#dBaseMode').value;
        S.positions.symbols[sym] = M.normalizeSymbolState(sym, S.positions.symbols[sym], S.settings);
        persistSettings('chore(settings): ' + sym + ' 차수 설정').then(function (ok) {
          if (!ok) return;
          renderAll(); openDrawer(sym);
          toast('설정을 저장했습니다. 목표가를 다시 계산했습니다.');
        });
        return;
      }
      if (ev.target.closest('#drManual')) {
        var stx = S.positions.symbols[sym];
        var nxt = M.nextEmptyStep(stx, cfg.max_step) || 1;
        openManual({ symbol: sym, step: nxt, side: 'BUY', price: stx.price || '' });
        return;
      }
      if (ev.target.closest('#drStart')) { startFirst(sym); return; }
      if (ev.target.closest('#drDelete')) {
        if (!window.confirm(sym + ' 종목을 목록에서 뺄까요?\n(체결 기록은 state/positions.json 에 남습니다)')) return;
        S.settings.symbols = S.settings.symbols.filter(function (c) { return c.symbol !== sym; });
        delete S.positions.symbols[sym];
        persistSettings('chore(settings): 종목 삭제 ' + sym).then(function (ok) {
          if (!ok) return;
          closeDrawer();
          renderAll();
          toast(sym + ' 종목을 삭제했습니다.');
        });
        return;
      }
      var stepEl = ev.target.closest('.step');
      if (stepEl) {
        var idx = Number(stepEl.dataset.step);
        var st2 = S.positions.symbols[sym];
        var s2 = M.stepOf(st2, idx);
        openManual({
          symbol: sym, step: idx,
          side: s2 && s2.status === 'filled' ? 'SELL' : 'BUY',
          price: (s2 && s2.status === 'filled') ? st2.price : (M.triggerPrice(cfg, st2, idx) || st2.price || ''),
          qty: (s2 && s2.status === 'filled') ? s2.qty : ''
        });
      }
    });

    $('#btnManual').addEventListener('click', function () { openManual(); });
    $('#manualForm').addEventListener('submit', submitManual);
    ['#mSymbol', '#mStep', '#mSide', '#mQty', '#mPrice'].forEach(function (sel) {
      $(sel).addEventListener('input', updateManualPreview);
      $(sel).addEventListener('change', updateManualPreview);
    });

    $('#btnSettings').addEventListener('click', function () {
      fillSettingsForm();
      openModal('settingsModal');
    });
    $('#btnAddSymbol').addEventListener('click', function () { openModal('symbolModal'); });
    $('#symbolForm').addEventListener('submit', addSymbol);

    $$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.dataset.close); });
    });
    $$('.modal').forEach(function (m) {
      m.addEventListener('click', function (ev) { if (ev.target === m) closeModal(m.id); });
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var open = $$('.modal').filter(function (m) { return !m.hidden; });
      if (open.length) closeModal(open[open.length - 1].id);
      else if (S.drawerSymbol) closeDrawer();
    });

    $('#feePresets').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.chip');
      if (btn) applyFeePreset(btn);
    });
    ['#sBuy', '#sSell', '#sSec', '#sExtra'].forEach(function (sel) {
      $(sel).addEventListener('input', updateFeeNote);
    });
    $('#btnSaveSettings').addEventListener('click', saveSettings);
    $('#btnGhTest').addEventListener('click', ghTest);
    $('#btnGhPull').addEventListener('click', function () { ghPull(); });
    $('#btnGhRun').addEventListener('click', ghRunOnce);
    $('#btnDemo').addEventListener('click', function () {
      var seed = demoSeed();
      S.mode = 'demo';
      S.settings = seed.settings;
      S.positions = seed.positions;
      S.run = null;
      saveLocal();
      renderAll();
      closeModal('settingsModal');
      toast('데모 데이터로 되돌렸습니다.');
    });
    $('#btnSecrets').addEventListener('click', function () {
      $('#btnSecrets').href = 'https://github.com/' + (S.gh.repo || DEFAULT_REPO) + '/settings/secrets/actions';
    if ($('#btnVars')) $('#btnVars').href = 'https://github.com/' + (S.gh.repo || DEFAULT_REPO) + '/settings/variables/actions';
    });

    $('#btnRefresh').addEventListener('click', async function () {
      var btn = $('#btnRefresh');
      btn.disabled = true;
      btn.style.transform = 'rotate(180deg)';
      try {
        if (S.mode === 'live' && gh.ready()) await ghPull(true);
        else renderAll();
        toast('새로고침했습니다.');
      } finally {
        btn.disabled = false;
        btn.style.transform = '';
      }
    });
  }

  async function startFirst(symbol) {
    var cfg = M.symbolOf(S.settings, symbol);
    var st = S.positions.symbols[symbol];
    if (!cfg) return;
    if (M.filledSteps(st).length) { toast('이미 보유 차수가 있습니다. 빈 차수부터 시작하세요.', true); return; }
    if (S.mode === 'demo') {
      if (!st.price) { toast('시세가 없습니다.', true); return; }
      var fees = M.feeModel(S.settings, cfg);
      var qty = M.stepQty(cfg, fees, 1, st.price, M.num(st.cash_usd, 999999));
      if (qty <= 0) { toast('1차 금액이 1주 값보다 작습니다.', true); return; }
      var trade = M.applyManual(S.settings, S.positions, {
        symbol: symbol, step: 1, side: 'BUY', qty: qty, price: st.price,
        at: new Date().toISOString(), status: 'dry_run', note: '데모 1차 시장 진입'
      });
      persistPositions('demo');
      renderAll(); openDrawer(symbol);
      toast(symbol + ' 1차 ' + qty + '주를 ' + M.usd(st.price) + '에 기록했습니다.');
      return;
    }
    if (!window.confirm(symbol + ' 1차 매수를 지금 실행할까요?\n\n· 모드: ' +
      (S.settings.mode.dry_run ? 'DRY_RUN (기록만)' : '실주문') +
      '\n· 엔진이 지정가(현재가 ±0.3%)로 1차 진입합니다.')) return;
    try {
      await gh.dispatch({ action: 'start', symbol: symbol, dry_run: String(S.settings.mode.dry_run) });
      toast(symbol + ' 1차 진입을 요청했습니다. 1~3분 뒤 반영됩니다.');
    } catch (e) {
      handleGhError(e, '1차 진입 요청');
    }
  }

  /* ================================================================ 시작 */
  function init() {
    S.gh = Object.assign({ token: '', repo: DEFAULT_REPO, branch: 'main' }, lsGet(LS.gh, {}));
    S.tab = lsGet(LS.tab, 'matrix');
    S.range = lsGet(LS.range, 'auto');

    var savedSettings = lsGet(LS.settings, null);
    var savedPositions = lsGet(LS.positions, null);
    if (savedSettings && savedSettings.symbols && savedPositions) {
      S.settings = M.normalizeSettings(savedSettings);
      S.positions = M.normalizeState(savedPositions, S.settings);
      S.mode = 'demo';
    } else {
      var seed = demoSeed();
      S.settings = seed.settings;
      S.positions = seed.positions;
      S.mode = 'demo';
      saveLocal();
    }

    $$('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === S.tab); });
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + S.tab); });
    $$('#rangeSwitch .seg-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.range === S.range); });

    bind();
    renderAll();

    // GitHub 설정이 저장돼 있으면 조용히 최신 상태를 가져오고, 없으면 실제 엔진 스냅샷을 불러온다
    if (gh.ready()) {
      ghPull(true).catch(function () { /* 데모 유지 */ });
    } else {
      loadPublicSnapshot();
    }
  }

  async function loadPublicSnapshot() {
    try {
      var ts = Date.now();
      var r1 = await fetch('data/settings.json?t=' + ts, { cache: 'no-store' });
      var r2 = await fetch('data/positions.json?t=' + ts, { cache: 'no-store' });
      if (!r1.ok || !r2.ok) return;
      var sJson = await r1.json();
      var pJson = await r2.json();
      S.settings = M.normalizeSettings(sJson);
      S.positions = M.normalizeState(pJson, S.settings);
      S.mode = 'snapshot';
      renderAll();
    } catch (e) { /* 무시 */ }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
