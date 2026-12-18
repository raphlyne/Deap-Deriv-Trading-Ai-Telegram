// Pure strategy + money management (no DOM, no network). Works in the browser (window.RafStrategy) and in Node tests.
(function (root) {
  const ema = (a, n) => { if (a.length < n) return null; const k = 2 / (n + 1); let e = a.slice(0, n).reduce((x, y) => x + y, 0) / n; for (let i = n; i < a.length; i++) e = a[i] * k + e * (1 - k); return e; };
  const rsi = (a, n) => {
    if (a.length < n + 1) return null; let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = a[i] - a[i - 1]; d >= 0 ? g += d : l -= d; }
    g /= n; l /= n;
    for (let i = n + 1; i < a.length; i++) { const d = a[i] - a[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
    return l === 0 ? 100 : 100 - 100 / (1 + g / l);
  };
  const atrPct = (c, n) => { const s = c.slice(-n); if (s.length < n) return null; return s.reduce((x, k) => x + (k.high - k.low) / (k.close || 1), 0) / n * 100; };

  // cfg: {methods:['ema','rsi','candle'], combine:'all'|'any'|'majority', fast, slow, rsiLen, rsiLow, rsiHigh, flatFilter, flatMinPct, counter}
  // candles: closed candles only, oldest first. Returns {dir:'CALL'|'PUT'|null, reason, parts}
  function signal(candles, cfg) {
    const closes = candles.map(c => c.close), parts = {}, last = candles[candles.length - 1];
    if (!last) return { dir: null, reason: 'no data', parts };
    const need = Math.max(cfg.slow + 1, cfg.rsiLen + 2);
    if (candles.length < need) return { dir: null, reason: 'warming up ' + candles.length + '/' + need, parts };
    if (cfg.flatFilter) { const a = atrPct(candles, 10); if (a != null && a < cfg.flatMinPct) return { dir: null, reason: 'flat market (' + a.toFixed(4) + '%)', parts }; }
    const m = cfg.methods;
    if (m.includes('ema')) { const f = ema(closes, cfg.fast), s = ema(closes, cfg.slow); parts.ema = f > s ? 'CALL' : f < s ? 'PUT' : null; }
    if (m.includes('rsi')) { const r = rsi(closes, cfg.rsiLen); parts.rsi = r <= cfg.rsiLow ? 'CALL' : r >= cfg.rsiHigh ? 'PUT' : null; }
    if (m.includes('candle')) parts.candle = last.close > last.open ? 'CALL' : last.close < last.open ? 'PUT' : null;
    const votes = Object.values(parts), call = votes.filter(v => v === 'CALL').length, put = votes.filter(v => v === 'PUT').length, n = votes.length;
    let dir = null;
    if (cfg.combine === 'all') dir = call === n ? 'CALL' : put === n ? 'PUT' : null;
    else if (cfg.combine === 'any') dir = call > put ? 'CALL' : put > call ? 'PUT' : null;
    else dir = call > n / 2 ? 'CALL' : put > n / 2 ? 'PUT' : null;
    const agree = dir ? (dir === 'CALL' ? call : put) : 0; // how many ticked methods back the trend direction
    if (dir && cfg.counter) dir = dir === 'CALL' ? 'PUT' : 'CALL';
    return { dir, reason: dir ? 'ok' : 'no agreement', parts, agree };
  }

  // Recovery: 'fixed' | 'paroli' (custom win progression) | 'martingale' | 'fibonacci' | 'custom' (your own stake for each step). State is {step}. Always capped by maxSteps; stake never exceeds maxStake.
  const FIB = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
  function nextStake(rc, step) {
    let s = rc.stake;
    if (rc.method === 'paroli') { const seq = Array.isArray(rc.paroliSeq) && rc.paroliSeq.length ? rc.paroliSeq : [1, 3, 2]; s = rc.stake * seq[Math.min(Math.max(0, step | 0), seq.length - 1)]; }
    else if (rc.method === 'martingale') s = rc.martingaleMode === 'manual' && step > 0 ? (rc.manualSeq && rc.manualSeq[step - 1] != null ? rc.manualSeq[step - 1] : rc.stake) : rc.stake * Math.pow(rc.multiplier, step);
    else if (rc.method === 'fibonacci') s = rc.stake * FIB[Math.min(step, FIB.length - 1)];
    else if (rc.method === 'custom' && rc.seq && rc.seq.length) s = rc.seq[Math.min(step, rc.seq.length - 1)];
    s = Math.min(s, rc.maxStake > 0 ? rc.maxStake : Infinity);
    return Math.max(0.35, Math.round(s * 100) / 100);
  }
  function advance(rc, step, won) { if (rc.method === 'paroli') { const n = Array.isArray(rc.paroliSeq) && rc.paroliSeq.length ? rc.paroliSeq.length : 3; return won ? (step + 1 >= n ? 0 : step + 1) : 0; } if (won || rc.method === 'fixed') return 0; const cap = rc.method === 'custom' ? Math.max(0, ((rc.seq && rc.seq.length) || 1) - 1) : (rc.method === 'martingale' && rc.martingaleMode === 'manual' ? Math.max(0, (rc.manualSeq || []).length) : rc.maxSteps); if (step + 1 > cap) return rc.method === 'martingale' && rc.maxStepsAction === 'stop' ? -1 : 0; return step + 1; }


  // Win-Ride + Loss Recovery. State rs = { pool, wins, losses, afterWin, armed, ratio }.
  //  - Win with no pool: the next stake is boosted by boost % (compounding) for up to maxBoost wins in a row, then back to base.
  //  - Loss: back to the base stake and the lost stake goes into a pool.
  //  - Recovery trade = base + pool (or base + pool / payout when "size to payout" is on), never above max stake. Wins pay the pool down.
  //  - Entry: 'win' = recovery trade right after the next win, 'arm' = recovery trade once armAfter losses happened in a row (stays armed until the pool is paid back).
  const r2 = x => Math.round(x * 100) / 100;
  function freshRide() { return { pool: 0, wins: 0, losses: 0, afterWin: false, armed: false, ratio: 0, stepsLeft: 0 }; }
  function rideStake(rc, rs, agree) {
    const cap = rc.maxStake > 0 ? rc.maxStake : Infinity; let s = rc.stake, kind = 'base';
    const entry = rc.entry === 'arm' ? (rs.armed || rs.losses >= (rc.armAfter || 1)) : rs.afterWin; const steps = Math.max(1, Math.min(10, Math.round(+rc.recSteps) || 1));
    // The (sized) recovery amount is divided into `recSteps` equal steps: each recovery trade carries one share of what is still owed.
    if (rs.pool > 0.004 && entry) { const left = rs.stepsLeft > 0 ? rs.stepsLeft : steps, owed = rc.payoutSize ? rs.pool / (rs.ratio > 0.05 ? rs.ratio : 0.9) : rs.pool; s = rc.stake + owed / left; kind = 'recovery'; }
    else if (rs.pool <= 0.004 && rs.wins > 0 && rs.wins <= (rc.maxBoost || 0)) { s = rc.stake * Math.pow(1 + (rc.boost || 0) / 100, rs.wins); kind = 'boost'; }
    return { stake: Math.max(0.35, r2(Math.min(s, cap))), kind };
  }
  // loss (optional): money actually lost on a losing result; paired trades pass it because one result covers two stakes. Default = the stake.
  function rideAdvance(rc, rs, won, stake, profit, kind, loss) {
    if (won) {
      rs.losses = 0; rs.afterWin = true; if (profit > 0 && stake > 0) rs.ratio = profit / stake;
      if (kind === 'recovery' && rs.pool > 0) rs.stepsLeft = Math.max(1, (rs.stepsLeft > 0 ? rs.stepsLeft : Math.max(1, Math.min(10, Math.round(+rc.recSteps) || 1))) - 1);
      if (rs.pool > 0) rs.pool = r2(Math.max(0, rs.pool - profit));
      if (rs.pool <= 0.004) { rs.pool = 0; rs.armed = false; rs.stepsLeft = 0; rs.wins = kind === 'recovery' ? 0 : rs.wins + 1; if (rs.wins > (rc.maxBoost || 0)) rs.wins = 0; } else rs.wins = 0;
    } else {
      rs.losses++; rs.afterWin = false; rs.wins = 0; rs.pool = r2(rs.pool + (loss != null ? loss : stake));
      if (rc.entry === 'arm' && rs.losses >= (rc.armAfter || 1)) rs.armed = true;
    }
    return rs;
  }

  // ---- Forecast: project the price over the trade's expiry (an approximate time) from the recent ticks ----
  const normCdf = x => { const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z), e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z); return 0.5 * (1 + (x < 0 ? -e : e)); };
  // ticks: [{t (epoch s), q (price)}], oldest first. o: { duration, unit: 't'|'s'|'m'|'h'|'d' }.
  // The expiry is turned into a number of ticks using the market's real tick rate, then the drift of the recent ticks
  // (least-squares trend blended with short momentum) is projected over that many ticks. The spread comes from the tick volatility.
  function forecast(ticks, o) {
    const n = ticks ? ticks.length : 0, MIN = 30;
    if (n < MIN) return { ok: false, reason: 'collecting ticks (' + n + '/' + MIN + ')' };
    const gaps = []; for (let i = Math.max(1, n - 200); i < n; i++) { const d = (+ticks[i].t || 0) - (+ticks[i - 1].t || 0); if (d > 0 && d < 60) gaps.push(d); }
    gaps.sort((a, b) => a - b); const interval = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1;
    const dur = Math.max(1, +o.duration || 1), unit = o.unit || 't', unitSec = { s: 1, m: 60, h: 3600, d: 86400 }[unit];
    const horizonSec = unit === 't' ? dur * interval : dur * (unitSec || 60), horizon = Math.max(1, Math.round(unit === 't' ? dur : horizonSec / interval));
    const look = Math.min(n, Math.max(60, Math.min(600, horizon * 3))), w = ticks.slice(-look).map(k => +k.q), m = w.length;
    const diffs = []; for (let i = 1; i < m; i++) diffs.push(w[i] - w[i - 1]);
    const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length, sigma = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, diffs.length - 1));
    if (!isFinite(sigma) || sigma <= 0) return { ok: false, reason: 'flat market - nothing to forecast' };
    let sx = 0, sy = 0, sxy = 0, sxx = 0; for (let i = 0; i < m; i++) { sx += i; sy += w[i]; sxy += i * w[i]; sxx += i * i; }
    const slope = (m * sxy - sx * sy) / Math.max(1e-12, m * sxx - sx * sx), k = Math.max(5, Math.min(30, horizon)), recent = diffs.slice(-k), mom = recent.reduce((a, b) => a + b, 0) / recent.length;
    const drift = slope * 0.6 + mom * 0.4, change = drift * horizon, spread = sigma * Math.sqrt(horizon);
    const align = slope === 0 || mom === 0 || Math.sign(slope) === Math.sign(mom) ? 1 : 0.5; // trend and momentum disagree -> less sure
    const pUp = normCdf(change / spread), up = change >= 0, confidence = Math.round((50 + (Math.max(pUp, 1 - pUp) * 100 - 50) * align));
    const last = w[m - 1];
    return { ok: true, dir: up ? 'CALL' : 'PUT', up, confidence, pUp, last, change, target: last + change, spread, sigma, horizon, horizonSec, interval, look: m, approx: unit === 't' ? horizon * interval >= 1 ? '~' + Math.round(horizonSec) + 's' : '~' + horizon + ' ticks' : dur + unit };
  }

  // Even/Odd next-tick model. Uses only completed ticks before the predicted tick.
  // A recency-weighted parity Markov model is checked with a chronological walk-forward
  // validation window. It abstains unless both validation accuracy and predicted
  // probability clear user thresholds; this is a filter, not a claim of predictability.
  function evenOddAI(ticks, pip, cfg) {
    cfg = cfg || {};
    const lookback = Math.max(100, Math.min(1800, Math.round(+cfg.lookback || 500)));
    const validation = Math.max(50, Math.min(500, Math.round(+cfg.validation || 200)));
    const minAccuracy = Math.max(50, Math.min(80, +cfg.minAccuracy || 56.5));
    const minConfidence = Math.max(50, Math.min(90, +cfg.minConfidence || 55));
    const digits = (ticks || []).map(x => {
      const q = Number(x && x.q);
      if (!Number.isFinite(q)) return null;
      const d = Number(pip);
      const decimals = Number.isFinite(d) && d >= 0 ? Math.min(10, Math.floor(d)) : 2;
      return Number(q.toFixed(decimals).slice(-1));
    }).filter(x => x != null && Number.isFinite(x));
    const minNeeded = lookback + validation + 1;
    if (digits.length < minNeeded) return { ok:false, reason:'warming up ' + digits.length + '/' + minNeeded, samples:digits.length };
    const predict = (history) => {
      const h = history.slice(-lookback);
      if (h.length < 50) return null;
      let ge = 1, go = 1;
      const byPrev = [{ even:0, odd:0 }, { even:0, odd:0 }];
      const decay = Math.pow(0.5, 1 / Math.max(40, h.length * 0.55));
      let weight = 1;
      for (let i = h.length - 1; i >= 1; i--) {
        const even = (h[i] % 2) === 0, prev = (h[i - 1] % 2) === 0 ? 1 : 0;
        if (even) ge += weight; else go += weight;
        if (even) byPrev[prev].even += weight; else byPrev[prev].odd += weight;
        weight *= decay;
      }
      const globalEven = ge / (ge + go), lastEven = (h[h.length - 1] % 2) === 0;
      const row = byPrev[lastEven ? 1 : 0], prior = 12;
      const condEven = (row.even + prior * globalEven) / (row.even + row.odd + prior);
      const pEven = 0.25 * globalEven + 0.75 * condEven;
      return { pEven, pOdd:1-pEven, lastEven };
    };
    const start = Math.max(lookback, digits.length - validation);
    let correct = 0, tested = 0;
    for (let i = start; i < digits.length; i++) {
      const pred = predict(digits.slice(Math.max(0, i - lookback), i));
      if (!pred) continue;
      const chooseEven = pred.pEven >= 0.5;
      if (chooseEven === ((digits[i] % 2) === 0)) correct++;
      tested++;
    }
    const accuracy = tested ? correct / tested * 100 : 0;
    const pred = predict(digits);
    if (!pred) return { ok:false, reason:'insufficient history', samples:digits.length, accuracy, tested };
    const even = pred.pEven >= 0.5, confidence = Math.max(pred.pEven, pred.pOdd) * 100;
    if (tested < Math.min(100, validation)) return { ok:false, reason:'collecting validation samples ' + tested + '/' + validation, samples:digits.length, accuracy, tested, confidence };
    if (accuracy < minAccuracy) return { ok:false, reason:'walk-forward accuracy ' + accuracy.toFixed(1) + '% below ' + minAccuracy.toFixed(1) + '%', samples:digits.length, accuracy, tested, confidence };
    if (confidence < minConfidence) return { ok:false, reason:'confidence ' + confidence.toFixed(1) + '% below ' + minConfidence.toFixed(1) + '%', samples:digits.length, accuracy, tested, confidence };
    return { ok:true, side:even?'a':'b', type:even?'DIGITEVEN':'DIGITODD', label:even?'AI EVEN':'AI ODD', even, confidence, accuracy, tested, samples:digits.length, pEven:pred.pEven, pOdd:pred.pOdd, reason:'walk-forward ' + accuracy.toFixed(1) + '%; model probability ' + confidence.toFixed(1) + '%' };
  }

  // ---- Chart indicators (display): every series is aligned to the candles; null = not enough data yet ----
  function indicator(type, p, cd) {
    const n = cd.length, P = (v, d) => Math.max(1, Math.min(300, Math.round(+v) || d)), close = cd.map(k => k.close), hl2 = cd.map(k => (k.high + k.low) / 2);
    const nul = () => new Array(n).fill(null);
    const sma = (a, m) => { const o = nul(); let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (i >= m) t -= a[i - m]; if (i >= m - 1) o[i] = t / m; } return o; };
    const emaA = (a, m) => { const o = nul(), k = 2 / (m + 1); let e = null; for (let i = 0; i < n; i++) { if (i < m - 1) continue; e = i === m - 1 ? a.slice(0, m).reduce((x, y) => x + y, 0) / m : a[i] * k + e * (1 - k); o[i] = e; } return o; };
    const smma = (a, m) => { const o = nul(); let e = null; for (let i = 0; i < n; i++) { if (i < m - 1) continue; e = i === m - 1 ? a.slice(0, m).reduce((x, y) => x + y, 0) / m : (e * (m - 1) + a[i]) / m; o[i] = e; } return o; };
    const shift = (a, k) => { const o = nul(); for (let i = 0; i < n; i++) if (a[i] != null && i + k < n) o[i + k] = a[i]; return o; };
    if (type === 'ema') return { pane: 'price', lines: [{ vals: emaA(close, P(p.period, 9)) }] };
    if (type === 'sma') return { pane: 'price', lines: [{ vals: sma(close, P(p.period, 20)) }] };
    if (type === 'rsi') { const m = P(p.period, 14), o = nul(); if (n > m) { let g = 0, l = 0; for (let i = 1; i <= m; i++) { const d = close[i] - close[i - 1]; if (d > 0) g += d; else l -= d; } g /= m; l /= m; o[m] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
        for (let i = m + 1; i < n; i++) { const d = close[i] - close[i - 1]; g = (g * (m - 1) + (d > 0 ? d : 0)) / m; l = (l * (m - 1) + (d < 0 ? -d : 0)) / m; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } return { pane: 'rsi', lines: [{ vals: o }] }; }
    if (type === 'alligator') return { pane: 'price', lines: [
      { vals: shift(smma(hl2, P(p.jaw, 13)), P(p.jawShift, 8)), color: '#3b82f6', name: 'Jaw' },
      { vals: shift(smma(hl2, P(p.teeth, 8)), P(p.teethShift, 5)), color: '#ef4444', name: 'Teeth' },
      { vals: shift(smma(hl2, P(p.lips, 5)), P(p.lipsShift, 3)), color: '#22c55e', name: 'Lips' }] };
    return null;
  }
  const api = { indicator, evenOddAI, forecast, normCdf, ema, rsi, atrPct, signal, nextStake, advance, freshRide, rideStake, rideAdvance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RafStrategy = api;
})(typeof window !== 'undefined' ? window : globalThis);
