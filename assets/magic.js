/* =============================================================================
 * magic.js — 메리츠 매직스플릿 계산 핵심 (웹앱·엔진 공통 규칙)
 *
 * 수수료 규칙은 meritz-magic-split-engine/fees.py 와 완전히 같아야 한다.
 *   매수 원가(1주)   = P * (1 + 매수수수료율)
 *   매도 실수령(1주) = P * (1 - 매도수수료율 - SEC - 기타)
 *   순수익률(%)      = 실수령 / 원가 - 1
 *   목표 매도가      = P * (1 + fb) * (1 + r/100) / (1 - fs)
 *
 * 차수는 1~50차. 1차가 체결된 가격이 '1차 기준가'가 되고,
 * 2차부터는 '직전 차수 체결가 대비(prev)' 또는 '1차 기준가 대비(first)' 하락률로 산다.
 * ========================================================================== */
(function (root) {
  'use strict';

  var MAX_STEPS = 50;
  var MIN_TRIGGER = 0.01;

  function num(v, d) {
    var n = Number(v);
    return isFinite(n) ? n : (d === undefined ? 0 : d);
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round(v, digits) {
    var p = Math.pow(10, digits === undefined ? 2 : digits);
    return Math.round((num(v) + Number.EPSILON) * p) / p;
  }
  function floorTo(v, digits) {
    var p = Math.pow(10, digits === undefined ? 2 : digits);
    return Math.floor(num(v) * p + 1e-9) / p;
  }
  function usd(v) {
    var n = num(v);
    var sign = n < 0 ? '-' : '';
    return sign + '$' + Math.abs(n).toLocaleString('en-US', {
      minimumFractionDigits: 2, maximumFractionDigits: 2
    });
  }
  function pct(v, digits) {
    var n = num(v);
    return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 2 : digits) + '%';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------------------------------------------------------------- 수수료 */
  function feeModel(settings, sym) {
    var base = (settings && settings.fees) || {};
    var buyPct = sym && sym.buy_fee_pct !== null && sym.buy_fee_pct !== undefined
      ? num(sym.buy_fee_pct, num(base.buy_pct, 0.25)) : num(base.buy_pct, 0.25);
    var sellPct = sym && sym.sell_fee_pct !== null && sym.sell_fee_pct !== undefined
      ? num(sym.sell_fee_pct, num(base.sell_pct, 0.25)) : num(base.sell_pct, 0.25);
    var secPct = num(base.sec_pct, 0);
    var extraPct = num(base.extra_sell_pct, 0);
    var fb = Math.max(0, buyPct) / 100;
    var fs = (Math.max(0, sellPct) + Math.max(0, secPct) + Math.max(0, extraPct)) / 100;
    return {
      buyPct: buyPct, sellPct: sellPct, secPct: secPct, extraPct: extraPct,
      fb: fb, fs: fs,
      costPerShare: function (p) { return num(p) * (1 + fb); },
      proceedsPerShare: function (p) { return num(p) * (1 - fs); },
      buyCost: function (p, q) { return num(p) * num(q) * (1 + fb); },
      netProceeds: function (p, q) { return num(p) * num(q) * (1 - fs); },
      buyFee: function (p, q) { return num(p) * num(q) * fb; },
      sellFee: function (p, q) { return num(p) * num(q) * fs; },
      netReturnPct: function (entry, now) {
        if (num(entry) <= 0) return 0;
        return (this.proceedsPerShare(now) / this.costPerShare(entry) - 1) * 100;
      },
      targetPrice: function (entry, targetPct) {
        if (num(entry) <= 0) return 0;
        return num(entry) * (1 + fb) * (1 + num(targetPct) / 100) / (1 - fs);
      },
      qtyForAmount: function (amount, price) {
        var one = this.costPerShare(price);
        if (one <= 0 || num(amount) <= 0) return 0;
        return Math.floor(num(amount) / one + 1e-9);
      },
      realizedPnl: function (entry, exit, qty) {
        return (this.proceedsPerShare(exit) - this.costPerShare(entry)) * num(qty);
      }
    };
  }

  /* ---------------------------------------------------------------- 설정 */
  function normalizeSettings(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var fees = src.fees || {};
    var safety = src.safety || {};
    var mode = src.mode || {};
    var out = {
      version: num(src.version, 1),
      updated_at: src.updated_at || '',
      mode: {
        // 메리츠증권 Open API 는 모의계좌가 없습니다 → 환경은 REAL 하나뿐이고,
        // 주문을 내지 않는 연습은 dry_run=true 로 합니다.
        env: 'REAL',
        dry_run: mode.dry_run === undefined ? true : !!mode.dry_run
      },
      fees: {
        buy_pct: num(fees.buy_pct, 0.25),
        sell_pct: num(fees.sell_pct, 0.25),
        sec_pct: num(fees.sec_pct, 0.00206),
        extra_sell_pct: num(fees.extra_sell_pct, 0)
      },
      safety: {
        max_capital_usd: num(safety.max_capital_usd, 5000),
        simulated_cash_usd: num(safety.simulated_cash_usd, 5000),
        max_orders_per_run: Math.round(num(safety.max_orders_per_run, 10)),
        min_order_usd: num(safety.min_order_usd, 20)
      },
      price_buffer_pct: num(src.price_buffer_pct, 0.3),
      notify_events: Array.isArray(src.notify_events) ? src.notify_events : ['buy', 'sell'],
      // 실현 수익 자동 환전 — 화면에서 저장해도 설정이 지워지지 않게 그대로 넘긴다
      profit_auto_fx: normalizeProfitFx(src.profit_auto_fx),
      symbols: []
    };
    var list = Array.isArray(src.symbols) ? src.symbols : [];
    var seen = {};
    list.forEach(function (s) {
      var sym = normalizeSymbol(s);
      if (!sym || seen[sym.symbol]) return;
      seen[sym.symbol] = true;
      out.symbols.push(sym);
    });
    return out;
  }

  function normalizeProfitFx(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var until = String(src.until_date || '').trim();
    return {
      enabled: src.enabled === undefined ? false : !!src.enabled,
      threshold_usd: Math.max(1, num(src.threshold_usd, 100)),
      until_date: /^\d{4}-\d{2}-\d{2}$/.test(until) ? until : '',
      cooldown_minutes: Math.round(clamp(num(src.cooldown_minutes, 30), 0, 1440)),
      max_per_day: Math.round(clamp(num(src.max_per_day, 1), 0, 10)),
      min_interval_minutes: Math.round(clamp(num(src.min_interval_minutes, 60), 0, 1440)),
      currency: 'USD'
    };
  }

  function normalizeSymbol(raw) {
    if (!raw || !raw.symbol) return null;
    var symbol = String(raw.symbol).trim().toUpperCase();
    if (!symbol) return null;
    var ex = String(raw.exchange || 'NASD').toUpperCase();
    if (['NASD', 'NYSE', 'AMEX'].indexOf(ex) < 0) ex = 'NASD';
    var sizing = String(raw.sizing || 'amount').toLowerCase() === 'qty' ? 'qty' : 'amount';
    var entry = raw.first_entry || {};
    var entryMode = String(entry.mode || 'market').toLowerCase() === 'price' ? 'price' : 'market';
    return {
      symbol: symbol,
      name: String(raw.name || ''),
      exchange: ex,
      auto: raw.auto === undefined ? true : !!raw.auto,
      enabled: raw.enabled === undefined ? true : !!raw.enabled,
      drop_pct: clamp(num(raw.drop_pct, 2), 0.1, 89),
      base_mode: String(raw.base_mode || 'prev').toLowerCase() === 'first' ? 'first' : 'prev',
      target_pct: clamp(num(raw.target_pct, 3), -90, 190),
      max_step: Math.round(clamp(num(raw.max_step, 7), 1, MAX_STEPS)),
      sizing: sizing,
      first_amount_usd: num(raw.first_amount_usd, 300),
      first_qty: raw.first_qty === null || raw.first_qty === undefined || raw.first_qty === ''
        ? null : Math.max(1, Math.round(num(raw.first_qty, 1))),
      step_factor: num(raw.step_factor, 1) > 0 ? num(raw.step_factor, 1) : 1,
      buy_fee_pct: raw.buy_fee_pct === null || raw.buy_fee_pct === undefined || raw.buy_fee_pct === ''
        ? null : num(raw.buy_fee_pct),
      sell_fee_pct: raw.sell_fee_pct === null || raw.sell_fee_pct === undefined || raw.sell_fee_pct === ''
        ? null : num(raw.sell_fee_pct),
      first_entry: { mode: entryMode, price: entry.price === null || entry.price === undefined || entry.price === ''
        ? null : num(entry.price) },
      note: String(raw.note || '')
    };
  }

  function symbolOf(settings, symbol) {
    var s = String(symbol || '').toUpperCase();
    for (var i = 0; i < settings.symbols.length; i++) {
      if (settings.symbols[i].symbol === s) return settings.symbols[i];
    }
    return null;
  }

  function amountForStep(cfg, step) {
    return num(cfg.first_amount_usd) * Math.pow(num(cfg.step_factor, 1), step - 1);
  }
  function qtyForStep(cfg, step) {
    if (!cfg.first_qty) return null;
    return Math.max(1, Math.round(cfg.first_qty * Math.pow(num(cfg.step_factor, 1), step - 1)));
  }

  /* ---------------------------------------------------------------- 상태 */
  function emptyStep(i) {
    return {
      step: i, status: 'empty', entry_price: 0, qty: 0, cost_usd: 0,
      target_price: 0, net_pct: 0, opened_at: '', order_id: '', source: '', simulated: false
    };
  }

  function normalizeState(raw, settings) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var mode = src.mode || {};
    var out = {
      version: num(src.version, 1),
      updated_at: src.updated_at || '',
      mode: {
        env: 'REAL',
        dry_run: mode.dry_run === undefined ? true : !!mode.dry_run,
        run_mode: mode.run_mode || 'demo'
      },
      cash_usd: num(src.cash_usd, 0),
      totals: src.totals || {},
      symbols: {},
      history: Array.isArray(src.history) ? src.history.slice() : [],
      last_run: src.last_run || null,
      notify: src.notify || null
    };
    var symbols = src.symbols || {};
    Object.keys(symbols).forEach(function (key) {
      out.symbols[key.toUpperCase()] = normalizeSymbolState(key, symbols[key], settings);
    });
    if (settings) {
      settings.symbols.forEach(function (cfg) {
        if (!out.symbols[cfg.symbol]) out.symbols[cfg.symbol] = normalizeSymbolState(cfg.symbol, {}, settings);
      });
    }
    return out;
  }

  function normalizeSymbolState(key, raw, settings) {
    var src = raw || {};
    var cfg = settings ? symbolOf(settings, key) : null;
    var maxStep = cfg ? cfg.max_step : MAX_STEPS;
    var steps = [];
    var byIndex = {};
    (Array.isArray(src.steps) ? src.steps : []).forEach(function (s) {
      var idx = Math.round(num(s.step, 0));
      if (idx >= 1 && idx <= MAX_STEPS) byIndex[idx] = s;
    });
    var top = Math.max(maxStep, 1);
    Object.keys(byIndex).forEach(function (k) { top = Math.max(top, Number(k)); });
    for (var i = 1; i <= top; i++) {
      var s = byIndex[i];
      if (!s) { steps.push(emptyStep(i)); continue; }
      steps.push({
        step: i,
        status: s.status || (num(s.entry_price) > 0 ? 'filled' : 'empty'),
        entry_price: num(s.entry_price),
        qty: Math.round(num(s.qty)),
        cost_usd: num(s.cost_usd),
        target_price: num(s.target_price),
        net_pct: num(s.net_pct),
        opened_at: s.opened_at || '',
        order_id: s.order_id || '',
        source: s.source || '',
        simulated: !!s.simulated
      });
    }
    return {
      symbol: String(key).toUpperCase(),
      name: src.name || (cfg ? cfg.name : ''),
      price: num(src.price),
      prev_close: num(src.prev_close),
      change_pct: num(src.change_pct),
      first_base_price: src.first_base_price === null || src.first_base_price === undefined || src.first_base_price === ''
        ? null : num(src.first_base_price),
      started: src.started === undefined ? !!src.first_base_price : !!src.started,
      steps: steps,
      alerts: Array.isArray(src.alerts) ? src.alerts.slice(-20) : [],
      last_run_at: src.last_run_at || ''
    };
  }

  function stepOf(st, i) {
    if (!st) return null;
    for (var k = 0; k < st.steps.length; k++) if (st.steps[k].step === i) return st.steps[k];
    return null;
  }
  function filledSteps(st) {
    return (st ? st.steps : []).filter(function (s) { return s.status === 'filled' && s.qty > 0; });
  }
  function nextEmptyStep(st, maxStep) {
    var limit = maxStep || MAX_STEPS;
    for (var i = 1; i <= limit; i++) {
      var s = stepOf(st, i);
      if (!s || s.status !== 'filled') return i;
    }
    return null;
  }

  /* ---------------------------------------------------------------- 트리거 */
  function triggerPrice(cfg, st, step) {
    if (!cfg || !st || !step) return null;
    if (step <= 1) {
      if (st.first_base_price) return Math.max(MIN_TRIGGER, floorTo(st.first_base_price * (1 - cfg.drop_pct / 100), 2));
      if (cfg.first_entry && cfg.first_entry.mode === 'price' && cfg.first_entry.price) {
        return Math.max(MIN_TRIGGER, floorTo(cfg.first_entry.price, 2));
      }
      return null; // 시장 진입
    }
    if (cfg.base_mode === 'first' && st.first_base_price) {
      var factor = 1 - cfg.drop_pct * (step - 1) / 100;
      return Math.max(MIN_TRIGGER, floorTo(st.first_base_price * Math.max(factor, 0), 2));
    }
    var prev = stepOf(st, step - 1);
    if (!prev || prev.status !== 'filled' || prev.entry_price <= 0) return null;
    return Math.max(MIN_TRIGGER, floorTo(prev.entry_price * (1 - cfg.drop_pct / 100), 2));
  }

  function stepTarget(cfg, fees, entry) {
    return round(fees.targetPrice(entry, cfg.target_pct), 2);
  }

  function stepQty(cfg, fees, step, price, cash) {
    var qty = cfg.sizing === 'qty' ? (qtyForStep(cfg, step) || 0) : fees.qtyForAmount(amountForStep(cfg, step), price);
    if (cash !== undefined && cash !== null && qty > 0) {
      var one = fees.costPerShare(price);
      if (one > 0) qty = Math.min(qty, Math.floor(cash / one));
    }
    return Math.max(0, Math.round(qty));
  }

  /* ---------------------------------------------------------------- 합계 */
  function totals(settings, state) {
    var cost = 0, value = 0, filled = 0;
    settings.symbols.forEach(function (cfg) {
      var st = state.symbols[cfg.symbol];
      if (!st) return;
      var fees = feeModel(settings, cfg);
      filledSteps(st).forEach(function (s) {
        var px = st.price > 0 ? st.price : s.entry_price;
        cost += fees.buyCost(s.entry_price, s.qty);
        value += fees.netProceeds(px, s.qty);
        filled++;
      });
    });
    var pnl = value - cost;
    var realized = 0;
    (state.history || []).forEach(function (t) {
      if (t.side === 'SELL' && ['filled', 'dry_run', 'manual'].indexOf(t.status) >= 0) {
        realized += num(t.realized_pnl_usd);
      }
    });
    return {
      cost_usd: round(cost), value_usd: round(value), pnl_usd: round(pnl),
      return_pct: cost > 0 ? round(pnl / cost * 100) : 0,
      realized_pnl_usd: round(realized), filled_count: filled,
      symbols: settings.symbols.filter(function (s) { return s.enabled; }).length
    };
  }

  /* ------------------------------------------------------- 수동 체결 입력 */
  function tradeId(at, symbol, step, side, seq) {
    var stamp = String(at || '').replace(/[^0-9]/g, '').slice(0, 14);
    return stamp + '-' + symbol + '-' + step + '-' + side + (seq ? '-' + seq : '');
  }

  function applyManual(settings, state, payload) {
    var cfg = symbolOf(settings, payload.symbol);
    if (!cfg) throw new Error('설정에 없는 종목입니다: ' + payload.symbol);
    var side = String(payload.side || 'BUY').toUpperCase();
    if (side !== 'BUY' && side !== 'SELL') throw new Error('구분은 매수/매도만 됩니다');
    var step = Math.round(num(payload.step, 0));
    if (step < 1 || step > MAX_STEPS) throw new Error('차수는 1~' + MAX_STEPS + ' 사이여야 합니다');
    var qty = Math.round(num(payload.qty, 0));
    var price = num(payload.price, 0);
    if (qty <= 0) throw new Error('수량을 입력하세요');
    if (price <= 0) throw new Error('단가를 입력하세요');
    var at = payload.at || new Date().toISOString();
    var fees = feeModel(settings, cfg);
    var st = state.symbols[cfg.symbol];
    if (!st) {
      st = normalizeSymbolState(cfg.symbol, {}, settings);
      state.symbols[cfg.symbol] = st;
    }
    while (st.steps.length < Math.max(cfg.max_step, step)) st.steps.push(emptyStep(st.steps.length + 1));
    var target = stepOf(st, step) || emptyStep(step);
    var fee = side === 'BUY' ? fees.buyFee(price, qty) : fees.sellFee(price, qty);
    var pnl = null;
    if (side === 'BUY') {
      target.status = 'filled';
      target.entry_price = price;
      target.qty = qty;
      target.cost_usd = fees.buyCost(price, qty);
      target.target_price = stepTarget(cfg, fees, price);
      target.net_pct = fees.netReturnPct(price, st.price || price);
      target.opened_at = at;
      target.source = 'manual';
      target.simulated = false;
      if (step === 1 && !st.first_base_price) st.first_base_price = price;
      st.started = true;
    } else {
      pnl = target.entry_price > 0 ? fees.realizedPnl(target.entry_price, price, qty) : null;
      target.status = 'empty';
      target.entry_price = 0; target.qty = 0; target.cost_usd = 0;
      target.target_price = 0; target.net_pct = 0; target.source = 'manual'; target.simulated = false;
    }
    var trade = {
      id: tradeId(at, cfg.symbol, step, side, (state.history || []).length + 1),
      at: at, symbol: cfg.symbol, name: cfg.display_name || cfg.name || cfg.symbol,
      step: step, side: side, qty: qty, price: round(price, 4),
      fee_usd: round(fee), realized_pnl_usd: pnl === null ? null : round(pnl),
      status: payload.status || 'manual', mode: settings.mode.env, source: 'manual',
      order_id: '', note: payload.note || '웹앱 수동 입력'
    };
    state.history = state.history || [];
    state.history.unshift(trade);
    state.totals = totals(settings, state);
    state.updated_at = at;
    return trade;
  }

  /* ------------------------------------------------------ 진행률(게이지) */
  function progress(settings, cfg, st) {
    var fees = feeModel(settings, cfg);
    var nxt = nextEmptyStep(st, cfg.max_step);
    var out = { next: null, holds: [] };
    if (nxt) {
      var trig = triggerPrice(cfg, st, nxt);
      out.next = {
        step: nxt,
        trigger: trig,
        market: trig === null && nxt === 1 && !st.started,
        distance_pct: trig && st.price > 0 ? ((st.price - trig) / st.price) * 100 : null
      };
    }
    filledSteps(st).forEach(function (s) {
      var target = stepTarget(cfg, fees, s.entry_price);
      out.holds.push({
        step: s.step, entry: s.entry_price, qty: s.qty,
        net_pct: fees.netReturnPct(s.entry_price, st.price || s.entry_price),
        target: target,
        to_target_pct: target > 0 && st.price > 0 ? ((target - st.price) / st.price) * 100 : null
      });
    });
    return out;
  }

  root.Magic = {
    MAX_STEPS: MAX_STEPS,
    num: num, round: round, usd: usd, pct: pct, esc: esc, clamp: clamp,
    feeModel: feeModel,
    normalizeSettings: normalizeSettings, normalizeSymbol: normalizeSymbol, symbolOf: symbolOf,
    normalizeState: normalizeState, normalizeSymbolState: normalizeSymbolState,
    stepOf: stepOf, filledSteps: filledSteps, nextEmptyStep: nextEmptyStep, emptyStep: emptyStep,
    triggerPrice: triggerPrice, stepTarget: stepTarget, stepQty: stepQty,
    amountForStep: amountForStep, qtyForStep: qtyForStep,
    totals: totals, applyManual: applyManual, progress: progress, tradeId: tradeId
  };
})(window);
