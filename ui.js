(function () {
  const $ = id => document.getElementById(id), S = window.RafStrategy;
  const INSTANCE = new URLSearchParams(window.location.search).get('instance') === 'secondary' ? 'secondary' : 'primary';
  const SETTINGS_KEY = INSTANCE === 'secondary' ? 'derivSettings_secondary' : 'derivSettings';
  const N = window.__native || { get: async k => { const o = {}; [].concat(k || []).forEach(x => { try { const v = localStorage.getItem('rdb_' + x); if (v != null) o[x] = JSON.parse(v); } catch (_) {} }); return o; }, set: async o => { Object.keys(o).forEach(k => localStorage.setItem('rdb_' + k, JSON.stringify(o[k]))); }, remove: async k => [].concat(k).forEach(x => localStorage.removeItem('rdb_' + x)), derivRest: async (method, path, token, appId) => { try { const px = ($('proxyurl') && $('proxyurl').value.trim().replace(/\/+$/, '')) || ''; if (px && !/^https:\/\//i.test(px)) return { ok: false, status: 0, error: 'The Connection helper URL must start with https://' }; const r = await fetch((px || 'https://api.derivws.com') + path, { method, headers: { Authorization: 'Bearer ' + token, 'Deriv-App-ID': String(appId) } }); return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) }; } catch (e) { return { ok: false, status: 0, error: 'Network or browser block (CORS): ' + e.message }; } }, telegram: async (token, method, payload) => { try { const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}) }); return await r.json(); } catch (e) { return { ok: false, error: e.message }; } } };
  const THEMES = [['lime', '#b6f23c', '#19d38a'], ['ocean', '#22d3ee', '#0ea5e9'], ['gold', '#f5c542', '#ff9f1c'], ['graphite', '#e8eaee', '#8b93a1'], ['ios', '#0a84ff', '#5e5ce6'], ['aurora', '#7c5cff', '#22d3ee'], ['neon', '#ff2bd6', '#00f0ff'], ['matrix', '#00ff6a', '#00b34a'], ['sunset', '#ff7a45', '#ff3d81'], ['frost', '#0a6cff', '#e8eef8']];
  let client = null, liveClient = null, liveBalance = null, bot = null, candles = [], lastSig = null, marks = [], balance = null, isReal = false, tg = { on: false }, combinedPnl = 0, pairState = { total: 0, windowCount: 1, runningCount: 0, show: false };
  const FIELDS = ['digitseq', 'lpsec', 'dlpsec', 'custover', 'custunder', 'eotrig', 'entrydelay', 'trigdigits', 'steploss', 'patdirect', 'patcounter', 'livestake', 'liveafter', 'livemax', 'liveback', 'cyclelivelosses', 'cycledemowins', 'cycledemolosses', 'switchmode', 'liveacct', 'ttype', 'tside', 'followtiming', 'followticks', 'fcconf', 'dualmode', 'eamethod', 'eastake', 'eamax', 'eaparoli', 'eamult', 'eamaxaction', 'easteps', 'eaboost', 'eamaxboost', 'eaentry', 'eaarm', 'ebmethod', 'ebstake', 'ebmax', 'ebparoli', 'ebmult', 'ebmaxaction', 'ebsteps', 'ebboost', 'ebmaxboost', 'ebentry', 'ebarm', 'dhigh', 'dlow', 'dover', 'dunder', 'dtouch', 'dnotouch', 'dup', 'ddown', 'dtup', 'dtdown', 'digit', 'digitmode', 'growth', 'accutp', 'accumax', 'pricebarrier', 'aiconfidence', 'eo-lookback', 'eo-validation', 'eo-minaccuracy', 'eo-minconfidence', 'strikebarrier', 'multiplier', 'multtp', 'multsl', 'appid', 'acctid', 'endpoint', 'proxyurl', 'symbol', 'gran', 'stake', 'duration', 'dunit', 'minpay', 'combine', 'fast', 'slow', 'rsilen', 'rsilow', 'rsihigh', 'flatpct', 'rmethod', 'rparoliseq', 'rmartmode', 'rmult', 'rsteps', 'rmax', 'rmaxaction', 'rmanual1', 'rmanual2', 'rmanual3', 'rmanual4', 'rmanual5', 'rmanual6', 'rmanual7', 'rmanual8', 'rmanual9', 'rmanual10', 'rmanual11', 'rmanual12', 'rboost', 'rmaxboost', 'rentry', 'rarm', 'rrecsteps', 'crossdirn', 'tp', 'sl', 'maxt', 'cdn', 'cds', 'tgchat'];
  const CHECKS = ['mdswitch', 'candlenow', 'lpon', 'dlpon', 'lptime', 'dlptime', 'digcountwin', 'eocountwin', 'trigon', 'stepsw', 'flat', 'counter', 'tgon', 'tgpaper', 'tglive', 'tgdemo', 'tgsession', 'remember', 'rpayout', 'crossdir', 'eapayout', 'ebpayout'];

  function log(t, kind) { const d = document.createElement('div'); d.className = kind || ''; d.innerHTML = '<time>' + new Date().toLocaleTimeString() + '</time>'; d.appendChild(document.createTextNode(t)); const L = $('log'); L.appendChild(d); while (L.children.length > 400) L.removeChild(L.firstChild); L.scrollTop = L.scrollHeight; }
  const num = id => parseFloat($(id).value) || 0;
  function config() {
    return {
      stepSwitch: $('stepsw').checked && /^stpRNG\d?$/.test($('symbol').value), stepLosses: Math.max(1, Math.round(num('steploss'))),
      patternDirect: Math.max(0, Math.round(num('patdirect'))), patternCounter: Math.max(0, Math.round(num('patcounter'))), dualMode: $('dualmode').value, dualHigh: num('dhigh'), dualLow: num('dlow'), dualOver: Math.round(num('dover')), dualUnder: Math.round(num('dunder')), dualTouch: num('dtouch'), dualNoTouch: num('dnotouch'), dualUp: num('dup'), dualDown: num('ddown'), dualTouchUp: num('dtup'), dualTouchDown: num('dtdown'), forecastMinConf: Math.max(50, Math.min(99, Math.round(num('fcconf') || 55))), symbol: $('symbol').value, granularity: +$('gran').value, duration: Math.max(1, Math.round(num('duration'))), durationUnit: ['evenodd', 'overunder', 'matchdiff'].includes($('ttype').value) || ($('ttype').value === 'dual' && $('dualmode').value === 'ou') ? 't' : $('dunit').value, minPayout: num('minpay'),
      tradeType: $('ttype').value, side: $('tside').value, digitMode: $('digitmode').value, followTiming: $('followtiming').value, followTicks: Math.max(1, Math.min(50, Math.round(num('followticks')) || 3)), priceBarrier: num('pricebarrier'), minAiConfidence: Math.max(1, Math.min(99, Math.round(num('aiconfidence') || 70))), evenOddAI: { lookback: Math.max(100, Math.min(1800, Math.round(num('eo-lookback') || 500))), validation: Math.max(50, Math.min(500, Math.round(num('eo-validation') || 200))), minAccuracy: Math.max(50, Math.min(80, num('eo-minaccuracy') || 56.5)), minConfidence: Math.max(50, Math.min(90, num('eo-minconfidence') || 55)) }, strikeBarrier: num('strikebarrier'), multiplier: Math.max(1, Math.min(4000, num('multiplier') || 10)), multTp: num('multtp'), multSl: num('multsl'), digit: Math.min(9, Math.max(0, Math.round(num('digit')))), growth: $('growth').value === 'adaptive' ? 'adaptive' : Math.max(1, Math.min(5, +$('growth').value || 1)), accuStrategy: 'smart', accuTp: num('accutp'), accuMax: Math.max(0, Math.round(num('accumax'))),
      signal: { methods: [...document.querySelectorAll('.meth:checked')].map(x => x.value), combine: $('combine').value, fast: Math.max(2, num('fast')), slow: Math.max(3, num('slow')), rsiLen: Math.max(2, num('rsilen')), rsiLow: num('rsilow'), rsiHigh: num('rsihigh'), flatFilter: $('flat').checked, flatMinPct: num('flatpct'), counter: $('counter').checked },
      liveAfter: $('liveok').checked || $('switchmode').value === 'demo-paper' ? Math.max(0, Math.round(num('liveafter'))) : 0, liveMax: Math.max(0, Math.round(num('livemax'))), liveBack: Math.max(0, Math.round(num('liveback'))), liveStake: $('livestake').value, accountSwitch: $('switchmode').value === 'real-demo-cycle' ? 'live-demo-cycle' : $('switchmode').value, realLive: !!(liveClient && $('liveok').checked) && $('switchmode').value === 'real-demo-cycle', cycleLiveLosses: Math.max(1, Math.round(num('cyclelivelosses'))), cycleDemoWins: Math.max(1, Math.round(num('cycledemowins'))), cycleDemoLosses: Math.max(0, Math.round(num('cycledemolosses'))),
      legRecovery: { a: legRec('ea'), b: legRec('eb') },
      recovery: { method: $('rmethod').value, paroliSeq: parseSeq($('rparoliseq').value).filter(n => n > 0), martingaleMode: $('rmartmode').value, manualSeq: Array.from({length:12}, (_,i) => $('rmanual'+(i+1)).value.trim()).reduce((a,v) => { if (a.stopped || !v) { a.stopped = true; return a; } const n = Number(v); if (Number.isFinite(n) && n >= 0.35) a.values.push(Math.round(n*100)/100); else a.stopped = true; return a; }, {values:[],stopped:false}).values, stake: Math.max(0.35, num('stake')), multiplier: Math.max(1, num('rmult')), maxSteps: Math.max(1, Math.round(num('rsteps'))), maxStepsAction: $('rmaxaction').value, maxStake: num('rmax'), boost: Math.max(0, num('rboost')), maxBoost: Math.max(0, Math.round(num('rmaxboost'))), entry: $('rentry').value, armAfter: Math.max(1, Math.round(num('rarm'))), recSteps: Math.max(1, Math.min(10, Math.round(num('rrecsteps')) || 1)), payoutSize: $('rpayout').checked, crossWindowDirection: $('crossdir').checked, crossWindowTrades: Math.max(1, Math.min(100, Math.round(num('crossdirn') || 1))) },
      entryDelay: num('entrydelay'),
      candleImmediate: $('candlenow').checked, digitSeq: ($('digitseq').value.match(/\d/g) || []).map(Number), mdSwitch: $('mdswitch').checked, mdMarkets: mdSelected(), mdNames: mdNames(), lossPauseOn: $('ttype').value === 'evenodd' ? $('lpon').checked : $('dlpon').checked, lossPauseTimed: $('ttype').value === 'evenodd' ? $('lptime').checked : $('dlptime').checked, lossPauseSec: Math.max(1, Math.min(10, Math.round(+($('ttype').value === 'evenodd' ? $('lpsec').value : $('dlpsec').value)) || 1)), eoTrigger: $('eotrig').value, countWinDigit: $('ttype').value === 'evenodd' ? $('eocountwin').checked : $('digcountwin').checked,
      triggerDigits: $('trigon').checked ? triggerDigits() : [], customOver: figures('custover'), customUnder: figures('custunder'),
      limits: { takeProfit: num('tp'), stopLoss: num('sl'), maxTrades: Math.round(num('maxt')), cooldownAfter: Math.round(num('cdn')), cooldownSec: Math.max(1, num('cds')) }
    };
  }
  // Even + Odd pair: recovery settings of one leg (p = 'ea' for EVEN, 'eb' for ODD), same shape as the main recovery object.
  function legRec(p) {
    const g = id => $(p + id), n = id => { const v = parseFloat(g(id).value); return Number.isFinite(v) ? v : 0; };
    return { method: g('method').value, paroliSeq: parseSeq(g('paroli').value), martingaleMode: 'multiplier', manualSeq: [], stake: Math.max(0.35, n('stake')), multiplier: Math.max(1, n('mult')), maxSteps: Math.max(1, Math.round(n('steps'))), maxStepsAction: g('maxaction').value, maxStake: n('max'), boost: Math.max(0, n('boost')), maxBoost: Math.max(0, Math.round(n('maxboost'))), entry: g('entry').value, armAfter: Math.max(1, Math.round(n('arm'))), minAgree: 1, payoutSize: g('payout').checked, crossWindowDirection: false, crossWindowTrades: 1 };
  }
  function updateLegRecUI() {
    ['ea', 'eb'].forEach(p => { const m = $(p + 'method').value, show = (id, on) => { $(p + id).style.display = on ? '' : 'none'; };
      show('-pa', m === 'paroli'); show('-mg', m === 'martingale'); show('-st', m === 'martingale' || m === 'fibonacci'); show('-wr', m === 'winride'); });
  }
  function parseSeq(t) { return String(t || '').split(/[\s,;]+/).map(Number).filter(n => isFinite(n) && n > 0).slice(0, 30).map(n => Math.round(n * 100) / 100); }
  function updateRec() {
    const rc = config().recovery, wr = rc.method === 'winride';
    const mg = rc.method === 'martingale', manual = mg && rc.martingaleMode === 'manual'; $('paroli-options').style.display = rc.method === 'paroli' ? '' : 'none'; $('r-max-action').style.display = mg ? '' : 'none'; $('martingale-options').style.display = mg ? '' : 'none'; $('r-multiplier-fields').style.display = mg && !manual ? '' : 'none'; $('r-manual-wrap').style.display = manual ? '' : 'none'; $('r-multiplier-fields').style.display = mg && !manual ? '' : (rc.method === 'fibonacci' ? '' : 'none'); $('rl-mult').style.display = mg && !manual ? '' : 'none'; $('rl-steps').style.display = (mg && !manual) || rc.method === 'fibonacci' ? '' : 'none'; $('rl-maxstake').style.display = ''; $('rwin').style.display = wr ? '' : 'none'; $('rl-arm').style.display = $('rentry').value === 'arm' ? '' : 'none';
    $('cross-window-direction-options').style.display = wr && $('rentry').value === 'win' ? '' : 'none';
    $('rhint').textContent = rc.method === 'paroli' ? 'Paroli advances to the next multiplier after a confirmed win. Any loss resets to the first multiplier. After the final winning step, the sequence repeats. Max stake is a hard cap.' : wr ? 'Win: the next stake is boosted (up to the max boosted wins), then back to base. Loss: back to the base stake and the loss goes into a pool. Recovery trade = base + pool' + (rc.payoutSize ? ' (sized so one win pays the pool back)' : '') + ', never above Max stake. ' + (rc.entry === 'arm' ? 'It starts after ' + rc.armAfter + ' losses in a row and stays on until the pool is repaid.' : 'It starts right after the next win.') : rc.method === 'martingale' && rc.maxStepsAction === 'stop' ? 'After the final permitted Martingale recovery loses, the bot stops. Max stake is a hard cap (0 = no cap).' : 'After the last step the stake resets to the base stake. Max stake is a hard cap (0 = no cap).';
    if (rc.method === 'paroli') { const seq = rc.paroliSeq.length ? rc.paroliSeq : [1,3,2]; const a = seq.map(x => Math.min(rc.stake * x, rc.maxStake > 0 ? rc.maxStake : Infinity)); $('rpreview').textContent = 'Paroli stakes: ' + a.map(x => x.toFixed(2)).join(' → ') + ' → repeat from ' + rc.stake.toFixed(2) + '. A loss resets to base.'; return; }
    if (wr) { const a = [rc.stake]; for (let i = 1; i <= rc.maxBoost; i++) a.push(S.rideStake(rc, Object.assign(S.freshRide(), { wins: i }), 99).stake); $('rpreview').textContent = 'Win-Ride stakes: ' + a.map(x => x.toFixed(2)).join(' → ') + ' → back to ' + rc.stake.toFixed(2) + '. After a loss: ' + rc.stake.toFixed(2) + ' + pool.'; return; }
    if (rc.method === 'fixed') { $('rpreview').textContent = 'Every trade uses the base stake ' + S.nextStake(rc, 0).toFixed(2) + '.'; return; }
    if (rc.method === 'martingale' && rc.martingaleMode === 'manual') { const a = [rc.stake, ...rc.manualSeq]; $('rpreview').textContent = rc.manualSeq.length ? 'Manual stakes: ' + a.map(x => x.toFixed(2)).join(' → ') + ' → back to base. Total exposure if all listed stakes lose: ' + a.reduce((x,y)=>x+y,0).toFixed(2) + '.' : 'Enter at least the first manual recovery amount. Base stake is used for the first trade.'; return; }
    const n = rc.maxSteps, a = []; for (let i = 0; i <= n; i++) a.push(S.nextStake(rc, i));
    $('rpreview').textContent = 'Stakes: ' + a.map(x => x.toFixed(2)).join(' → ') + '  |  if all ' + a.length + ' lose: ' + a.reduce((x, y) => x + y, 0).toFixed(2) + ' lost';
  }
  function validate(c) {
    const t = c.tradeType, dig = ['evenodd', 'overunder', 'matchdiff'].includes(t);
    const sigUsed = t === 'risefall' && c.side !== 'forecast' && (c.durationUnit !== 't' || c.side === 'signal');
    if (t === 'risefall' && c.durationUnit === 't' && (c.duration < 1 || c.duration > 10)) return 'Tick expiry must be 1 to 10 ticks.';
    if (sigUsed && !c.signal.methods.length) return 'Tick at least one signal method.';
    if (sigUsed && c.signal.fast >= c.signal.slow) return 'EMA fast must be smaller than EMA slow.';
    if (t === 'risefall' && c.side === 'forecast' && c.durationUnit === 'd' && c.duration > 365) return 'Expiry too long.';
    if (t === 'dual') {
      if (c.dualMode === 'eo') {
        if (c.duration < 1 || c.duration > 10) return 'Digit trades expire in 1 to 10 ticks.';
        for (const [k, nm] of [['a', 'EVEN'], ['b', 'ODD']]) { const r = c.legRecovery[k];
          if (r.maxStake > 0 && r.maxStake < r.stake) return nm + ' leg: max stake is lower than its base stake.';
          if (r.method === 'paroli' && !r.paroliSeq.length) return nm + ' leg: enter a valid Paroli sequence, for example 1,3,2.'; }
      }
      else if (c.dualMode === 'ou') { if (!(c.dualUnder >= 1 && c.dualUnder <= 9) || !(c.dualOver >= 0 && c.dualOver <= 8)) return 'Under digit must be 1 to 9 and Over digit 0 to 8.'; if (c.duration > 10) return 'Digit trades expire in 1 to 10 ticks.'; }
      else if (c.dualMode === 'hl') { if (!c.dualHigh || !c.dualLow) return 'Enter both barriers (they cannot be 0). Higher usually uses + and Lower uses -.'; }
      else if (c.dualMode === 'tt') { if (!(c.dualTouchUp > 0) || !(c.dualTouchDown > 0)) return 'Enter a Touch barrier above and one below the entry price, both greater than 0.'; }
      else if (c.dualMode === 'nono') { if (!(c.dualUp > 0) || !(c.dualDown > 0)) return 'Enter an upper and a lower barrier, both greater than 0.'; }
      else if (!c.dualTouch || !c.dualNoTouch) return 'Enter both barriers (they cannot be 0). Use + or a plain number for above the entry price and - for below.';
      if (c.duration < 1) return 'Expiry must be at least 1.';
    }
    if (dig && (c.duration < 1 || c.duration > 10)) return 'Digit trades expire in 1 to 10 ticks.';
    if (t === 'overunder' && c.side === 'custom') { if (!(c.customOver.length || c.customUnder.length) || !c.customOver.every(n => n <= 8) || !c.customUnder.every(n => n >= 1 && n <= 9)) return 'Digit picks the trade: Over numbers 0 to 8, Under numbers 1 to 9, separated by commas.';
      if (c.customOver.some(n => c.customUnder.includes(n))) return 'Digit picks the trade: the same number cannot be in both Over and Under.'; }
    else if (t === 'overunder') { const lo = c.side === 'a' ? 0 : c.side === 'b' ? 1 : 1, hi = c.side === 'a' ? 8 : c.side === 'b' ? 9 : 8; if (c.digit < lo || c.digit > hi) return 'For this Over/Under side the digit must be ' + lo + ' to ' + hi + '.'; }
    if ($('switchmode').value === 'real-demo-cycle' && !c.realLive) return 'Live (real money) → Demo: connect your Live account and tick the REAL money box first.';
    if (c.accountSwitch === 'demo-paper' && isReal) return 'Demo → Paper Live requires a DEMO main connection.';
    if (c.accountSwitch === 'demo-paper' && !(c.liveAfter > 0)) return 'Demo → Paper Live: set the number of demo losses before Paper Live (1 or more).';
    if (c.accountSwitch !== 'demo-paper' && c.liveAfter > 0 && !$('liveok').checked) return 'Account switching: tick the REAL money confirmation box first.';
    if (c.accountSwitch !== 'demo-paper' && c.liveAfter > 0 && !liveClient) return 'Account switching: press "Connect live account" first.';
    if (c.accountSwitch === 'live-demo-cycle' && isReal) return 'Live → Demo cycle requires a DEMO main connection. Connect your Demo account first, then connect the Live account separately.';
        if (['touchnotouch', 'higherlower', 'turbo'].includes(t) && c.priceBarrier <= 0) return 'Enter a barrier offset greater than 0.';
    if (t === 'multiplier' && c.multTp <= 0 && c.multSl <= 0) return 'Set a multiplier take profit or stop loss so the position has an automatic exit.';
    if (t === 'accu' && (c.accuTp <= 0 || c.accuMax <= 0)) return 'Smart Accumulator requires both a take-profit amount and a maximum tick count greater than zero.';
    if (c.durationUnit === 'm' && c.duration > 1440) return 'Expiry too long.';
    if (c.recovery.maxStake > 0 && c.recovery.maxStake < c.recovery.stake) return 'Max stake is lower than the base stake.';
    if (c.recovery.method === 'paroli' && (!c.recovery.paroliSeq.length || c.recovery.paroliSeq.some(x => !Number.isFinite(x) || x <= 0))) return 'Enter a valid Paroli sequence, for example 1,3,2.';
    if (c.recovery.method === 'martingale' && c.recovery.martingaleMode === 'manual' && !c.recovery.manualSeq.length) return 'Enter at least one manual recovery amount (box 1).';
    if (c.recovery.method === 'martingale' && c.recovery.martingaleMode === 'manual' && c.recovery.manualSeq.some(x => c.recovery.maxStake > 0 && x > c.recovery.maxStake)) return 'A manual recovery amount exceeds Max stake.';
    return '';
  }

  /* ---- persistence ---- */
  // Over/Under trigger digits. With a fixed side and digit only the winning digits are offered (Over 2: 2-9, Under 7: 0-7; your own figure is included).
  // "1, 2 3" -> [1, 2, 3]; anything outside 1-8 is kept so the check below can report it.
  function figures(id) { return String($(id).value || '').split(/[^0-9]+/).filter(x => x !== '').map(Number); }
  function isCustom() { return $('ttype').value === 'overunder' && $('tside').value === 'custom'; }
  function triggerRange() {
    const side = $('tside').value, b = Math.round(+$('digit').value), all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    if ($('digitmode').value !== 'fixed' || (side !== 'a' && side !== 'b') || !(b >= 0 && b <= 9)) return all;
    return all.filter(n => side === 'a' ? n >= b : n <= b);
  }
  function triggerDigits() { const picked = String($('trigdigits').value || '').split(',').filter(x => x !== '').map(Number); return triggerRange().filter(n => picked.includes(n)); }
  function renderTriggers() {
    const box = $('trigchips'); if (!box || !box.appendChild || !document.createElement) return;
    const custom = isCustom();
    if ($('eowrap')) $('eowrap').style.display = $('ttype').value === 'evenodd' ? '' : 'none';
    if ($('digwinwrap')) $('digwinwrap').style.display = ['overunder', 'matchdiff'].includes($('ttype').value) ? '' : 'none';
    $('trigwrap').style.display = $('ttype').value === 'overunder' && !custom ? '' : 'none';
    if ($('custwrap')) $('custwrap').style.display = custom ? '' : 'none';
    if ($('custhint')) $('custhint').style.display = custom ? '' : 'none';
    const on = triggerDigits(); box.textContent = ''; box.style.display = $('trigon').checked ? '' : 'none';
    triggerRange().forEach(n => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.setAttribute('aria-pressed', String(on.includes(n)));
      b.onclick = () => { const now = triggerDigits(); $('trigdigits').value = (now.includes(n) ? now.filter(x => x !== n) : now.concat(n)).sort().join(','); renderTriggers(); save(); if (bot && bot.running) bot.updateCfg(config()); };
      box.appendChild(b);
    });
  }
  ['digit', 'tside', 'digitmode', 'ttype', 'trigon', 'custover', 'custunder'].forEach(id => { const el = $(id); if (el && el.addEventListener) { el.addEventListener('input', () => renderTriggers()); el.addEventListener('change', () => renderTriggers()); } });
  /* ---- Matches/Differs: choose the markets used for recovery stakes (from the full market list) ---- */
  const MD_KEY = 'deap-md-markets-v1'; let mdPicked = null; try { mdPicked = JSON.parse(localStorage.getItem(MD_KEY) || 'null'); } catch (_) { mdPicked = null; }
  function mdSelected() { return [...document.querySelectorAll('#mdmarkets input:checked')].map(i => i.dataset.sym); }
  function mdNames() { const o = {}; [...$('symbol').options].forEach(x => { o[x.value] = x.textContent; }); return o; }
  function buildMdMarkets() {
    const box = $('mdmarkets'), opts = [...$('symbol').options]; if (!box) return; const key = opts.map(o => o.value).join(',');
    if (box.dataset.key === key) return; const keep = box.dataset.key ? new Set(mdSelected()) : new Set(mdPicked || ['R_10', 'R_25', 'R_50', 'R_75']); box.dataset.key = key;
    box.innerHTML = opts.map(o => '<label><input type="checkbox" data-sym="' + o.value + '"' + (keep.has(o.value) ? ' checked' : '') + '> ' + o.textContent.replace(/ Index$/, '') + '</label>').join('');
  }
  document.addEventListener('change', e => { if (e.target.closest && e.target.closest('#mdmarkets')) { mdPicked = mdSelected(); try { localStorage.setItem(MD_KEY, JSON.stringify(mdPicked)); } catch (_) {} } });
  new MutationObserver(() => { if ($('ttype').value === 'matchdiff') buildMdMarkets(); }).observe($('symbol'), { childList: true });
  function updateTypeUI() {
    renderTriggers();
    const t = $('ttype').value, dig = ['evenodd', 'overunder', 'matchdiff'].includes(t), L = { evenodd: ['Even', 'Odd'], overunder: ['Over', 'Under'], matchdiff: ['Matches', 'Differs'], touchnotouch: ['Touch', 'No Touch'], higherlower: ['Higher', 'Lower'], multiplier: ['Up', 'Down'], turbo: ['Turbo Up', 'Turbo Down'], vanilla: ['Vanilla Call', 'Vanilla Put'] }[t] || ['Rise', 'Fall'];
    [...$('tside').options].forEach(o => { o.textContent = o.value === 'a' ? L[0] : o.value === 'b' ? L[1] : o.value === 'alt' ? 'Alternate each trade' : o.value === 'rand' ? 'Random each trade' : o.value === 'tick' ? 'Follow tick direction (instant)' : 'Follow signals (EMA / RSI trend)'; });
    const tickRF = t === 'risefall' && $('dunit').value === 't'; if (tickRF) L.splice(0, 2, 'Rise', 'Fall');
    [...$('tside').options].forEach(o => { o.textContent = o.value === 'a' ? L[0] : o.value === 'b' ? L[1] : o.value === 'alt' ? 'Alternate each trade' : o.value === 'rand' ? 'Random each trade' : o.value === 'tick' ? 'Follow tick direction (instant)' : 'Follow signals (EMA / RSI trend)'; });
    for (const v of ['signal', 'tick']) { const so = [...$('tside').options].find(o => o.value === v); if (so) { so.hidden = so.disabled = !tickRF; if (t !== 'risefall' && t !== 'higherlower' && $('tside').value === v) $('tside').value = 'a'; } }
    { const aiOpt = [...$('tside').options].find(o => o.value === 'ai'); if (aiOpt) { aiOpt.hidden = aiOpt.disabled = t !== 'evenodd'; aiOpt.textContent = 'AI Even/Odd (1 tick)'; } if (t !== 'evenodd' && $('tside').value === 'ai') $('tside').value = 'a'; { const lo = [...$('tside').options].find(o => o.value === 'last'); if (lo) { lo.hidden = lo.disabled = t !== 'evenodd'; lo.textContent = 'Follow last digit'; } if (t !== 'evenodd' && $('tside').value === 'last') $('tside').value = 'a'; } $('evenodd-ai-settings').style.display = t === 'evenodd' && $('tside').value === 'ai' ? '' : 'none'; }
    $('tt-pattern').style.display = t === 'risefall' ? '' : 'none'; stepUI();
    { const pd = Math.max(0, Math.round(num('patdirect'))), pc = Math.max(0, Math.round(num('patcounter'))); $('pat-hint').textContent = pc === 0 ? 'Counter trades 0 = every trade goes in the direction chosen above. Set Counter trades to 1 or more to mix in opposite-direction trades.' : 'Pattern repeats: ' + pd + ' direct trade' + (pd === 1 ? '' : 's') + ' (the direction chosen above), then ' + pc + ' counter trade' + (pc === 1 ? '' : 's') + ' (the opposite direction). Works with Rise, Fall, Alternate, Random, Follow signals, Follow tick and Forecast.'; }
    ['alt', 'rand'].forEach(v => { const o = [...$('tside').options].find(x => x.value === v); if (o) o.hidden = !dig && !tickRF; }); if (!dig && !tickRF && t !== 'higherlower' && ['alt', 'rand'].includes($('tside').value)) $('tside').value = 'a';
    { const cu = [...$('tside').options].find(o => o.value === 'custom'); if (cu) { cu.textContent = 'Digit picks the trade (your numbers)'; cu.hidden = cu.disabled = t !== 'overunder'; if (t !== 'overunder' && $('tside').value === 'custom') $('tside').value = 'a'; } }
    renderTriggers();
    const hl = t === 'higherlower', autoTrend = false; $('side-label').firstChild.textContent = hl ? 'Direction' : 'Side';
    { const op = v => [...$('tside').options].find(o => o.value === v); ['hi', 'lo'].forEach(v => { const o = op(v); if (o) { o.hidden = o.disabled = !hl; if (!hl && $('tside').value === v) $('tside').value = 'a'; } });
      ['alt', 'rand'].forEach(v => { const o = op(v); if (o && hl) o.hidden = o.disabled = false; }); ['tick', 'signal'].forEach(v => { const o = op(v); if (o && hl) { o.hidden = o.disabled = false; } });
      if (hl) { const hi = op('hi'), lo = op('lo'); if (hi) hi.textContent = 'Higher'; if (lo) lo.textContent = 'Lower'; const a = op('a'); if (a) a.textContent = 'AI trend (automatic)'; const b = op('b'); if (b) b.hidden = b.disabled = true; if ($('tside').value === 'b') $('tside').value = 'a'; } }
    const sideA = [...$('tside').options].find(o => o.value === 'a'), sideB = [...$('tside').options].find(o => o.value === 'b');
    if (sideA) sideA.textContent = hl ? 'AI trend (automatic)' : L[0];
    if (sideB) { sideB.hidden = hl; sideB.textContent = L[1]; }
    if (autoTrend) { $('tside').value = 'a'; $('tside').disabled = true; } else $('tside').disabled = false;
    { // Rise/Fall: "Follow forecast" works with every expiry; without a tick expiry the only other choice is signals at candle close
      const opt = v => [...$('tside').options].find(o => o.value === v), rf = t === 'risefall', rfBar = rf && !tickRF, fcO = opt('forecast'), sgO = opt('signal'), aO = opt('a'), bO = opt('b');
      if (fcO) { fcO.hidden = fcO.disabled = !rf; fcO.textContent = 'Follow forecast (expiry horizon)'; }
      if (!rf && $('tside').value === 'forecast') $('tside').value = 'a';
      if (rfBar) { if (sgO) { sgO.hidden = sgO.disabled = false; sgO.textContent = 'Follow signals (candle close)'; } if (aO) aO.hidden = aO.disabled = true; if (bO) bO.hidden = bO.disabled = true; if (!['signal', 'forecast'].includes($('tside').value)) $('tside').value = 'signal'; }
      else { if (aO) aO.hidden = aO.disabled = false; if (bO) bO.disabled = false; }
      $('tt-forecast').style.display = rf && $('tside').value === 'forecast' ? '' : 'none';
    }
    const directional = ['touchnotouch', 'higherlower', 'multiplier', 'turbo', 'vanilla'].includes(t); $('tt-digit').style.display = dig || t === 'risefall' || directional ? '' : 'none'; $('digitwrap').style.display = (t === 'overunder' || t === 'matchdiff') && $('digitmode').value === 'fixed' && !isCustom() ? '' : 'none'; $('digit-mode-wrap').style.display = (t === 'overunder' || t === 'matchdiff') && !isCustom() ? '' : 'none'; { const dmo = [...$('digitmode').options].find(o => o.value === 'last'); if (dmo) dmo.hidden = dmo.disabled = t !== 'matchdiff'; if (t !== 'matchdiff' && $('digitmode').value === 'last') $('digitmode').value = 'fixed';
      const fol = (t === 'evenodd' && $('tside').value === 'last') || (t === 'matchdiff' && $('digitmode').value === 'last'), aft = $('followtiming').value === 'after'; $('follow-wrap').style.display = fol ? '' : 'none'; $('followticks-wrap').style.display = aft ? '' : 'none';
      $('follow-hint').textContent = (t === 'evenodd' ? 'The last digit decides the side: odd digit → ODD, even digit → EVEN. ' : 'The trade uses the last digit as its digit (Match / Differ on that digit; choose Side above). ') + (aft ? 'The digit is read, the bot waits ' + Math.max(1, Math.round(num('followticks')) || 3) + ' digit tick(s), then trades the digit it read.' : 'The trade opens right away on the digit just seen.'); }
    $('digit-mode-hint').textContent = t === 'overunder' ? 'Alternate 0 & 9 pairs each digit with its direction: 0 = OVER, then 9 = UNDER, repeating. Random picks a valid barrier for the chosen side.' : 'Random picks a new barrier digit from 0 to 9 for each trade.';
    $('tt-accu').style.display = t === 'accu' ? '' : 'none'; $('accu-hint').style.display = t === 'accu' ? '' : 'none'; $('tt-expiry').style.display = ['accu', 'multiplier'].includes(t) ? 'none' : '';
    $('tt-barrier').style.display = ['touchnotouch', 'higherlower', 'turbo'].includes(t) ? '' : 'none'; $('ai-confidence-wrap').style.display = t === 'touchnotouch' || (t === 'higherlower' && $('tside').value === 'a') ? '' : 'none'; $('ai-confidence-hint').textContent = t === 'touchnotouch' ? 'AI Combined Signal analyses 100 ticks and automatically chooses the positive or negative barrier. Trades below your threshold are skipped.' : 'AI Combined Signal analyses the last 100 ticks and automatically switches between positive (Higher) and negative (Lower) barriers to follow the trend. Trades below your threshold are skipped.'; $('barrier-label').firstChild.textContent = t === 'touchnotouch' ? 'Barrier distance' : t === 'turbo' ? 'Barrier distance' : 'Barrier offset'; $('barrier-hint').textContent = t === 'touchnotouch' ? 'AI selects the barrier direction automatically using barrier distance and expiry.' : t === 'turbo' ? 'Turbo Up places the barrier below entry; Turbo Down places it above entry.' : 'AI automatically chooses a positive or negative barrier from the detected trend. Higher / Lower wins only if the exit price is strictly beyond the barrier.';
    { const dm = $('dualmode').value; $('tt-dual').style.display = t === 'dual' ? '' : 'none'; $('dual-tnt').style.display = dm === 'tnt' ? '' : 'none'; $('dual-tt').style.display = dm === 'tt' ? '' : 'none'; $('dual-nono').style.display = dm === 'nono' ? '' : 'none'; $('dual-ou').style.display = dm === 'ou' ? '' : 'none'; $('dual-hl').style.display = dm === 'hl' ? '' : 'none'; $('dual-eo').style.display = dm === 'eo' ? '' : 'none'; updateLegRecUI();
      const un = Math.round(num('dunder')), ov = Math.round(num('dover')); let ouTxt = ''; if (dm === 'ou') { let both = 0, none = 0; for (let d = 0; d <= 9; d++) { const uw = d < un, ow = d > ov; if (uw && ow) both++; else if (!uw && !ow) none++; } ouTxt = 'Under ' + un + ' wins on the last digits 0-' + (un - 1) + ' (' + un * 10 + '%), Over ' + ov + ' wins on ' + (ov + 1) + '-9 (' + (9 - ov) * 10 + '%). Both win ' + both * 10 + '% of the time, one wins ' + (100 - both * 10 - none * 10) + '%, both lose ' + none * 10 + '%. Digits are random: the payouts decide the profit, not the digits. '; }
      const hh = num('dhigh'), ll = num('dlow'), sg = v => (v >= 0 ? '+' : '') + v; let hlTxt = ''; if (dm === 'hl') hlTxt = hh > ll ? 'HIGHER ' + sg(hh) + ' wins if the exit price ends above entry ' + sg(hh) + '; LOWER ' + sg(ll) + ' wins if it ends below entry ' + sg(ll) + '. They can never both win; if price ends between the two barriers BOTH lose. One winner pays little more than it costs, so the middle zone is where the money is lost. ' : 'Your barriers overlap, so BOTH win when the exit price ends between ' + sg(hh) + ' and ' + sg(ll) + ' from the entry, and one wins outside that range. ';
      $('dual-hint').textContent = hlTxt + ouTxt + (dm === 'ou' || dm === 'hl' || dm === 'eo' ? '' : dm === 'tt' ? 'Opens a TOUCH above the entry price and a TOUCH below it at the same moment. Each pays if price touches its own barrier at any time before expiry. If price touches both, both win; if it touches neither, both lose. Touches are likely at a small distance, so each one pays little more than it costs.' : dm === 'nono' ? 'Opens a NO TOUCH above the entry price and a NO TOUCH below it at the same moment. Each pays only if price never touches its barrier before expiry.' : 'Opens a TOUCH and a NO TOUCH at the same moment. Use a + (or plain) number for a barrier above the entry price and a - number for below.') + (dm === 'eo' ? ' EVEN and ODD each use their own stake and recovery (set below): a leg only moves its recovery on its own win or loss. With equal stakes exactly one leg wins every time, so profit comes from the recovery stakes differing between legs.' : '') + ' The stake box is the amount on EACH trade. The pair counts as ONE result: its net profit decides win/loss, recovery, limits and cooldown. Recovery stakes apply to each trade of the pair; Win-Ride keeps its pool in real money lost (a pair that loses both trades adds both stakes).'; }
    { const so = [...$('digitmode').options].find(o => o.value === 'sequence'); if (so) so.hidden = so.disabled = t !== 'matchdiff'; if (t !== 'matchdiff' && $('digitmode').value === 'sequence') $('digitmode').value = 'fixed'; $('digitseq-wrap').style.display = t === 'matchdiff' && $('digitmode').value === 'sequence' ? '' : 'none'; $('digitwrap').style.display = (t === 'overunder' || t === 'matchdiff') && $('digitmode').value === 'fixed' && !isCustom() ? '' : 'none'; $('mdswitch-wrap').style.display = t === 'matchdiff' ? '' : 'none'; if (t === 'matchdiff') buildMdMarkets(); }
    $('tt-vanilla').style.display = t === 'vanilla' ? '' : 'none'; $('tt-multiplier').style.display = t === 'multiplier' ? '' : 'none';
    if (dig) { $('dunit').value = 't'; if (t === 'evenodd' && $('tside').value === 'ai') $('duration').value = 1; else if (+$('duration').value > 10) $('duration').value = 1; $('duration').max = 10; } else if (tickRF) { if (+$('duration').value > 10) $('duration').value = 5; $('duration').max = 10; } else $('duration').removeAttribute('max');
    { const ouPair = t === 'dual' && ['ou', 'eo'].includes($('dualmode').value); if (ouPair) { $('dunit').value = 't'; if (+$('duration').value > 10) $('duration').value = 5; $('duration').max = 10; } $('dunit').disabled = dig || ouPair; $('duration').disabled = t === 'evenodd' && $('tside').value === 'ai'; }
  }
  function isCycle() { const v = $('switchmode').value; return v === 'live-demo-cycle' || v === 'real-demo-cycle'; }
  function updateSwitchUI() { const cycle = isCycle(); $('switch-demo-live').style.display = cycle ? 'none' : ''; $('switch-live-demo').style.display = cycle ? '' : 'none'; $('livestat').textContent = $('switchmode').value === 'demo-paper' ? 'Demo → Paper Live: after N consecutive Demo losses the next trade is Paper Live (virtual, runs on your Demo account, no real money, no Live account needed). A Paper-Live win, or N Paper-Live losses (if set), returns to DEMO; the bot stops at the Live-loss limit. The panel P/L counts Paper-Live trades only.' : cycle ? 'Live → Demo cycle: starts in PAPER LIVE (virtual, no real money, no Live account needed - trades run on your Demo account). After N consecutive Paper-Live losses it switches to DEMO; after N consecutive Demo wins (or N Demo losses, 0 = off) it returns to PAPER LIVE and continues the Martingale. Live (virtual) never uses real money. Live (real money) needs a connected Live account and the REAL money box ticked.' : 'Demo → Live mode: after N consecutive Demo losses, the next trade uses LIVE. A Live win, or N Live losses (if set), returns to DEMO; the bot stops at the configured Live-loss limit.'; }
  async function load() {
    const s = (await N.get([SETTINGS_KEY, 'derivSettings', 'derivMode', 'derivTheme', 'derivToken', 'derivTelegram', 'derivLiveToken', 'derivChart', 'derivFastMode'])) || {};
    const v = s[SETTINGS_KEY] || s.derivSettings || {}; if (v.accuStrategy !== 'smart') v.growth = 'adaptive'; v.accuStrategy = 'smart'; FIELDS.forEach(f => { if (v[f] != null) $(f).value = v[f]; }); CHECKS.forEach(f => { if (v[f] != null) $(f).checked = v[f]; });
    if (v.meth) document.querySelectorAll('.meth').forEach(x => x.checked = v.meth.includes(x.value));
    if (s.derivChart) setChartType(s.derivChart, false);
    if (s.derivLiveToken) $('livetoken').value = s.derivLiveToken;
    if (s.derivToken) $('token').value = s.derivToken; if (s.derivTelegram) $('tgtoken').value = s.derivTelegram;
    setTheme(s.derivTheme || 'lime', false); setMode(s.derivMode || 'dark', false); setFastMode(s.derivFastMode == null ? true : !!s.derivFastMode, false); renderSummary(); updateTypeUI(); updateRec(); updateSwitchUI();
  }
  let saveT; function save() {
    clearTimeout(saveT); saveT = setTimeout(() => {
      const v = {}; FIELDS.forEach(f => v[f] = $(f).value); v.accuStrategy = 'smart'; CHECKS.forEach(f => v[f] = $(f).checked); v.meth = [...document.querySelectorAll('.meth:checked')].map(x => x.value);
      const o = {}; o[SETTINGS_KEY] = v; if (INSTANCE === 'primary') o.derivSettings = v; N.set(o);
      if ($('remember').checked) { N.set({ derivToken: $('token').value }); if ($('livetoken').value) N.set({ derivLiveToken: $('livetoken').value }); } else { N.remove('derivToken'); N.remove('derivLiveToken'); }
      if ($('tgtoken').value) N.set({ derivTelegram: $('tgtoken').value });
    }, 300);
  }
  const MODES = ['dark', 'light', 'auto'], MODE_TXT = { dark: '☾ Dark', light: '☀ Light', auto: '◐ Auto' };
  function setMode(m, persist = true) { document.documentElement.dataset.mode = m; $('modebtn').textContent = MODE_TXT[m]; if (persist) N.set({ derivMode: m }); }
  $('setbtn').onclick = () => $('side').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('themebtn').onclick = () => { const i = THEMES.findIndex(t => t[0] === document.documentElement.dataset.theme); setTheme(THEMES[(i + 1) % THEMES.length][0]); };
  $('modebtn').onclick = () => setMode(MODES[(MODES.indexOf(document.documentElement.dataset.mode) + 1) % 3]);
  function setTheme(t, persist = true) { document.documentElement.dataset.theme = t; document.querySelectorAll('#themes button').forEach(b => b.setAttribute('aria-checked', b.dataset.t === t)); if (persist) N.set({ derivTheme: t }); }
  THEMES.forEach(([t, a, b]) => { const e = document.createElement('button'); e.dataset.t = t; e.title = t; e.setAttribute('role', 'radio'); e.style.setProperty('--c1', a); e.style.setProperty('--c2', b); e.onclick = () => setTheme(t); $('themes').appendChild(e); });
  let fastMode = false;
  function setFastMode(on, persist = true) { fastMode = !!on; document.body.classList.toggle('fast-mode', fastMode); const b = $('fastmode'); if (b) { b.textContent = fastMode ? '⚡ Fast Mode: On' : '⚡ Fast Mode: Off'; b.title = fastMode ? 'Fast Mode is on: live charts and digit visuals are paused to reduce rendering load. Trading logic is unchanged.' : 'Fast Mode is off: full dashboard visuals are active.'; b.setAttribute('aria-pressed', String(fastMode)); } if (bot) bot.fastUi = fastMode; if (persist) N.set({ derivFastMode: fastMode }); if (!fastMode) { draw(); drawTicks(); } }
  $('fastmode').onclick = () => setFastMode(!fastMode);

  /* ---- chart ---- */
  function draw() {
    const cv = $('chart'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
    cv.width = w * dpr; cv.height = h * dpr; const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
    const cs = getComputedStyle(document.documentElement), good = cs.getPropertyValue('--good').trim(), bad = cs.getPropertyValue('--bad').trim(), mute = cs.getPropertyValue('--mute').trim(), a1 = cs.getPropertyValue('--a1').trim();
    const n = Math.max(20, Math.min(70, Math.floor(w / 11))), d = candles.slice(-n); if (!d.length) { g.fillStyle = mute; g.font = '13px sans-serif'; g.fillText('Chart appears when the bot starts.', 20, 40); return; }
    let hi = Math.max(...d.map(k => k.high)), lo = Math.min(...d.map(k => k.low)); const o = bot && bot.open; if (o && o.entry) { hi = Math.max(hi, o.entry); lo = Math.min(lo, o.entry); }
    const pad = (hi - lo) * .08 || 1; hi += pad; lo -= pad; const L = 8, R = 62, T = 14, B = 14, cw = (w - L - R) / d.length, y = p => T + (hi - p) / (hi - lo) * (h - T - B);
    g.strokeStyle = 'rgba(128,128,150,.15)'; g.fillStyle = mute; g.font = '10px sans-serif'; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const p = lo + (hi - lo) * i / 4, yy = y(p); g.beginPath(); g.moveTo(L, yy); g.lineTo(w - R, yy); g.stroke(); g.fillText(p.toFixed(3), w - R + 6, yy + 3); }
    d.forEach((k, i) => { const x = L + i * cw + cw / 2, up = k.close >= k.open; g.strokeStyle = g.fillStyle = up ? good : bad; g.beginPath(); g.moveTo(x, y(k.high)); g.lineTo(x, y(k.low)); g.stroke(); const t = y(Math.max(k.open, k.close)), bh = Math.max(1.5, Math.abs(y(k.open) - y(k.close))); g.fillRect(x - cw * .32, t, cw * .64, bh); });
    const last = d[d.length - 1]; g.setLineDash([4, 4]); g.strokeStyle = a1; g.beginPath(); g.moveTo(L, y(last.close)); g.lineTo(w - R, y(last.close)); g.stroke(); g.setLineDash([]);
    g.fillStyle = a1; g.fillRect(w - R + 2, y(last.close) - 8, R - 4, 16); g.fillStyle = '#fff'; g.fillText(last.close.toFixed(3), w - R + 6, y(last.close) + 3);
    if (o && o.entry) { const yy = y(o.entry); g.setLineDash([6, 4]); g.strokeStyle = o.up !== false && o.dir !== 'PUT' ? good : bad; g.beginPath(); g.moveTo(L, yy); g.lineTo(w - R, yy); g.stroke(); g.setLineDash([]); g.fillStyle = g.strokeStyle; g.font = '11px sans-serif'; g.fillText((o.up !== false && o.dir !== 'PUT' ? '▲ ' : '▼ ') + (o.label || (o.dir === 'CALL' ? 'RISE' : 'FALL')) + ' ' + o.stake.toFixed(2) + (o.profit != null ? '  ' + (o.profit >= 0 ? '+' : '') + o.profit.toFixed(2) : ''), L + 8, yy - 6); }
    marks.forEach(m => { const i = d.findIndex(k => k.t >= m.t); if (i < 0) return; const x = L + i * cw + cw / 2; g.fillStyle = m.won ? good : bad; g.font = '14px sans-serif'; g.fillText(m.won ? '✓' : '✗', x - 5, h - 3); });
  }
  // Detected signal, shown on the chart: direction + what each ticked method says (▲ rise, ▼ fall, – nothing).
  function showSignal(sig) {
    const el = $('sigchip'); if (!el) return; const arrow = v => v === 'CALL' ? '▲' : v === 'PUT' ? '▼' : '–', parts = Object.entries(sig.parts || {}).map(([k, v]) => k.toUpperCase() + ' ' + arrow(v)).join('  ');
    const cfgc = bot && bot.cfg && bot.cfg.signal && bot.cfg.signal.counter, dir = sig.dir;
    const html = '<b>' + (dir ? (sig.label || ((dir === 'CALL' ? 'RISE ▲' : 'FALL ▼') + (cfgc ? ' (counter)' : ''))) : 'No signal') + '</b>' + (parts || sig.reason || '');
    if (el.dataset.k === html) return; el.dataset.k = html; el.innerHTML = html; el.className = dir || ''; el.title = dir ? 'Signal from your ticked methods' : 'No trade: ' + (sig.reason || ''); el.hidden = false;
  }
  /* ---- chart type (line / candles) and zoom ---- */
  let chartType = 'line'; const Z = { line: 0, candle: 0 }, ZSTEP = 1.4, BASEV = { line: 90, candle: 40 }, MINV = { line: 12, candle: 8 }, MAXV = { line: 1500, candle: 200 };
  const visible = type => Math.max(MINV[type], Math.min(MAXV[type], Math.round(BASEV[type] / Math.pow(ZSTEP, Z[type]))));
  const granLabel = g => g >= 3600 ? g / 3600 + 'h' : g >= 60 ? g / 60 + 'm' : g + 's';
  function setChartType(t, persist = true) { chartType = t === 'candle' ? 'candle' : 'line'; $('ct-line').classList.toggle('on', chartType === 'line'); $('ct-candle').classList.toggle('on', chartType === 'candle'); if (persist) N.set({ derivChart: chartType }); drawTicks(); }
  function zoomBy(dir) { const t = chartType, before = visible(t); Z[t] = Math.max(-14, Math.min(10, Z[t] + dir)); if (visible(t) === before) Z[t] -= dir; drawTicks(); }
  $('ct-line').onclick = () => setChartType('line'); $('ct-candle').onclick = () => setChartType('candle');
  $('zm-in').onclick = () => zoomBy(1); $('zm-out').onclick = () => zoomBy(-1); $('zm-reset').onclick = () => { Z[chartType] = 0; drawTicks(); };
  $('tickchart').addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  $('gran').addEventListener('change', () => drawTicks());
  // Candles built from the live tick stream, grouped by the Candle size setting; newest last.
  /* ---- chart indicators (EMA, SMA, RSI, Alligator): edit the numbers, the chart redraws at once ---- */
  const IND_KEY = 'deap-indicators-v1', IND_DEF = { ema: { period: 9 }, sma: { period: 20 }, rsi: { period: 14 }, alligator: { jaw: 13, jawShift: 8, teeth: 8, teethShift: 5, lips: 5, lipsShift: 3 } }, IND_COL = ['#ffd166', '#4aa3ff', '#ff7ab6', '#7cf29a', '#c792ff', '#ff9f45'];
  let inds = []; try { inds = JSON.parse(localStorage.getItem(IND_KEY) || '[]').filter(i => i && IND_DEF[i.type]); } catch (_) { inds = []; }
  let indRev = 0, indCache = null;
  const saveInds = () => { indRev++; indCache = null; try { localStorage.setItem(IND_KEY, JSON.stringify(inds)); } catch (_) {} };
  function hasRsi() { return inds.some(i => i.on && i.type === 'rsi'); }
  const indName = i => i.type === 'alligator' ? 'Alligator' : i.type.toUpperCase();
  const indText = i => i.type === 'alligator' ? 'Alligator ' + i.jaw + '/' + i.teeth + '/' + i.lips : indName(i) + ' ' + i.period;
  function renderIndPanel() {
    $('indlist').innerHTML = inds.length ? inds.map(i => {
      const num = (k, lab) => '<label>' + lab + ' <input type="number" min="1" max="300" data-k="' + k + '" value="' + i[k] + '"></label>';
      const f = i.type === 'alligator' ? '<small>Jaw</small>' + num('jaw', '') + num('jawShift', '▸') + '<small>Teeth</small>' + num('teeth', '') + num('teethShift', '▸') + '<small>Lips</small>' + num('lips', '') + num('lipsShift', '▸') : num('period', 'Period') + '<input type="color" data-k="color" value="' + i.color + '">';
      return '<div class="ind-row" data-id="' + i.id + '"><label><input type="checkbox" data-k="on"' + (i.on ? ' checked' : '') + '> <b>' + indName(i) + '</b></label>' + f + '<button type="button" class="ind-x" data-act="del" title="Remove">✕</button></div>';
    }).join('') : '<p class="hint">No indicators yet. Use the buttons above.</p>';
  }
  function indCompute(T, gsec, n) {
    const last = T[T.length - 1], key = T.length + '|' + (last ? last.t + '|' + last.q : '') + '|' + gsec + '|' + indRev + '|' + n; if (indCache && indCache.key === key) return indCache;
    const full = tickCandles(T, gsec, 3000), over = [], pane = [], legend = [];
    inds.filter(i => i.on).forEach(i => { const r = S.indicator(i.type, i, full); if (!r) return; r.lines.forEach(l => (r.pane === 'rsi' ? pane : over).push({ vals: l.vals, color: l.color || i.color })); legend.push({ text: indText(i), color: i.type === 'alligator' ? '#22c55e' : i.color }); });
    return (indCache = { key, off: full.length - n, over, pane, legend });
  }
  $('ind-btn').onclick = () => { const p = $('indpanel'); p.hidden = !p.hidden; if (!p.hidden) { renderIndPanel(); if (chartType !== 'candle') setChartType('candle'); } };
  $('ind-close').onclick = () => { $('indpanel').hidden = true; };
  { const P = $('indpanel'), H = P.querySelector('.ind-head'); let d = null; H.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = P.getBoundingClientRect(), c = P.offsetParent.getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top, cx: c.left, cy: c.top }; H.setPointerCapture(e.pointerId); });
    H.addEventListener('pointermove', e => { if (!d) return; P.style.left = Math.max(0, e.clientX - d.cx - d.dx) + 'px'; P.style.top = Math.max(0, e.clientY - d.cy - d.dy) + 'px'; P.style.right = 'auto'; }); H.addEventListener('pointerup', () => { d = null; }); }
  $('indpanel').addEventListener('click', e => { const a = e.target.closest('[data-add]'), x = e.target.closest('[data-act="del"]');
    if (a) { const t = a.dataset.add; inds.push(Object.assign({ id: Date.now() + '' + Math.floor(Math.random() * 1000), type: t, on: true, color: IND_COL[inds.length % IND_COL.length] }, IND_DEF[t])); saveInds(); renderIndPanel(); if (chartType !== 'candle') setChartType('candle'); drawTicks(); }
    else if (x) { const id = x.closest('.ind-row').dataset.id; inds = inds.filter(i => i.id !== id); saveInds(); renderIndPanel(); drawTicks(); } });
  $('indpanel').addEventListener('input', e => { const r = e.target.closest('.ind-row'), k = e.target.dataset.k; if (!r || !k) return; const i = inds.find(z => z.id === r.dataset.id); if (!i) return;
    if (k === 'on') i.on = e.target.checked; else if (k === 'color') i.color = e.target.value; else { const v = Math.round(+e.target.value); if (!(v >= 1)) return; i[k] = Math.min(300, v); }
    saveInds(); drawTicks(); });
  function tickCandles(T, sec, nc) {
    const out = []; let cur = null;
    for (let i = T.length - 1; i >= 0; i--) {
      const k = T[i], b = Math.floor((k.t || 0) / sec) * sec;
      if (cur && cur.t === b) { cur.open = k.q; if (k.q > cur.high) cur.high = k.q; if (k.q < cur.low) cur.low = k.q; }
      else { if (out.length >= nc) break; cur = { t: b, open: k.q, high: k.q, low: k.q, close: k.q }; out.push(cur); }
    }
    return out.reverse();
  }
  /* ---- live tick window ---- */
  let tickData = { ticks: [], pip: 2 }, activeMarket = null; // activeMarket = name of the Steps market the bot switched to (null = your own market)
  const digitsEl = $('digits'); for (let i = 0; i < 10; i++) { const d = document.createElement('div'); d.className = 'dg'; d.innerHTML = '<i></i><b>' + i + '</b><small>0%</small>'; digitsEl.appendChild(d); }
  const lastDigit = (q, pip) => +q.toFixed(pip >= 0 ? pip : 2).slice(-1);
  const alpha = (c, a) => c[0] === '#' && c.length === 7 ? c + Math.round(a * 255).toString(16).padStart(2, '0') : c;
  /* ---- live chart: every move is eased (no stepping); the forecast projection grows out of the last tick ---- */
  const reduceMotion = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const A = { raf: 0, t0: 0, dt: 0, key: '', lag: 0, lastT: null, hi: null, lo: null, nv: null, fz: 0, cShift: 0, cBucket: null, cClose: 0, cHigh: 0, cLow: 0, fcKey: '', fcT: 0, fcChange: 0, fcSpread: 0 };
  let FC = null; // current forecast for the chosen expiry (null when not in forecast mode)
  const easeOut = u => 1 - Math.pow(1 - u, 3), kOf = (dt, tau) => reduceMotion ? 1 : 1 - Math.exp(-dt / tau);
  const glide = (cur, tgt, k, eps) => (cur == null || !isFinite(cur) || Math.abs(tgt - cur) <= eps) ? tgt : cur + (tgt - cur) * k;
  const NICE = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  // Text parts (digits, tick info, forecast line). Runs when data or settings change, not on every animation frame.
  function updateInfo() {
    const T = tickData.ticks, pip = tickData.pip, o = bot && bot.open, isC = chartType === 'candle', gsec = +$('gran').value || 60, nv = visible(chartType);
    $('zm-lbl').textContent = isC ? nv + ' candles · ' + granLabel(gsec) : Math.min(nv, T.length) + ' ticks';
    FC = $('ttype').value === 'risefall' && $('tside').value === 'forecast' ? S.forecast(T, { duration: Math.max(1, Math.round(num('duration'))), unit: $('dunit').value }) : null;
    if (T.length) { const mk = document.querySelector('#mlist .mk.on .v'); if (mk) mk.textContent = T[T.length - 1].q.toFixed(pip); }
    const all = T.slice(-100), counts = new Array(10).fill(0); all.forEach(k => counts[lastDigit(k.q, pip)]++); const mx = Math.max(1, ...counts), ld = all.length ? lastDigit(all[all.length - 1].q, pip) : -1;
    const c = bot && bot.cfg ? bot.cfg : config(), pick = ['overunder', 'matchdiff'].includes(c.tradeType) ? c.digit : -1;
    [...digitsEl.children].forEach((el, i) => { el.querySelector('i').style.height = 'calc((100% - 34px) * ' + (counts[i] / mx).toFixed(2) + ')'; el.querySelector('small').textContent = all.length ? Math.round(counts[i] / all.length * 100) + '%' : '0%'; el.classList.toggle('now', i === ld); el.classList.toggle('pick', i === pick); });
    const parts = []; if (all.length) parts.push('last digit ' + ld + (ld % 2 ? ' (odd)' : ' (even)'));
    if (FC) parts.push(FC.ok ? 'forecast ' + (FC.up ? '▲ RISE ' : '▼ FALL ') + FC.confidence + '% over ' + FC.approx : 'forecast: ' + FC.reason);
    if (o && bot.cfg) { const tt = bot.cfg.tradeType; if (['evenodd', 'overunder', 'matchdiff'].includes(tt) || (tt === 'risefall' && bot.cfg.durationUnit === 't')) parts.push((o.label || o.dir) + ': tick ' + Math.min(o.tickN || 0, bot.cfg.duration) + ' of ' + bot.cfg.duration); else if (tt === 'accu') parts.push('ACCU: tick ' + (o.ticks || 0) + (bot.cfg.accuMax > 0 ? ' of ' + bot.cfg.accuMax : '')); else parts.push((o.label || o.dir) + ' open'); }
    $('tickinfo').textContent = parts.join('  |  ') || 'Waiting for ticks...';
  }
  // Forecast projection: a dashed centre line and a widening cone (expected move +/- volatility) that grows out of the last price.
  function paintForecast(g, x0, y, zone, col, Tp, h, B, w, pip, last) {
    if (!FC || !FC.ok || zone < 12) return;
    A.fcT = reduceMotion ? 1 : Math.min(1, A.fcT + A.dt / 750); const prog = easeOut(A.fcT);
    const ch = A.fcChange, sp = A.fcSpread, xe = x0 + zone * prog, S2 = 24, px = u => x0 + zone * prog * u;
    g.save(); g.globalAlpha = .16 + .06 * prog; g.fillStyle = col; g.beginPath();
    for (let s = 0; s <= S2; s++) { const u = s / S2; g[s ? 'lineTo' : 'moveTo'](px(u), y(last + ch * u + sp * Math.sqrt(u))); }
    for (let s = S2; s >= 0; s--) { const u = s / S2; g.lineTo(px(u), y(last + ch * u - sp * Math.sqrt(u))); }
    g.closePath(); g.fill(); g.restore();
    g.save(); g.globalAlpha = .9; g.setLineDash([6, 5]); g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y(last)); g.lineTo(xe, y(last + ch)); g.stroke(); g.setLineDash([]);
    g.fillStyle = col; g.beginPath(); g.arc(xe, y(last + ch), 4, 0, 7); g.fill(); g.restore();
    if (prog > .55) {
      const dec = pip > 4 ? 4 : pip, l1 = (FC.up ? '▲ RISE ' : '▼ FALL ') + FC.confidence + '%', l2 = 'in ' + FC.approx + ' · ' + (ch >= 0 ? '+' : '') + ch.toFixed(dec);
      g.save(); g.globalAlpha = Math.min(1, (prog - .55) / .35); g.font = 'bold 12px system-ui,sans-serif'; const tw = Math.max(g.measureText(l1).width, 90) + 20, bx = Math.max(x0 + 4, Math.min(xe - tw / 2, w - tw - 6)), by = Math.max(Tp, Math.min(FC.up ? y(last + ch + sp) - 46 : y(last + ch - sp) + 10, h - B - 40));
      g.fillStyle = col; g.beginPath(); g.roundRect(bx, by, tw, 38, 10); g.fill(); g.fillStyle = '#06140c'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(l1, bx + 10, by + 12); g.font = '11px system-ui,sans-serif'; g.fillText(l2, bx + 10, by + 27); g.restore();
    }
  }
  // Paints one frame. Returns true when nothing is left to animate (the loop then sleeps until new data arrives).
  function paintChart(now) {
    const cv = $('tickchart'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight, T = tickData.ticks, pip = tickData.pip; if (!w || !h) return true;
    A.dt = Math.min(250, Math.max(0, now - (A.t0 || now))); A.t0 = now; let busy = false;
    const cw = Math.round(w * dpr), ch2 = Math.round(h * dpr); if (cv.width !== cw || cv.height !== ch2) { cv.width = cw; cv.height = ch2; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim(), a1 = v('--a1'), a2 = v('--a2'), mute = v('--mute'), line = v('--line'), tip = v('--tip'), strong = v('--strong'), good = v('--good'), bad = v('--bad');
    const isC = chartType === 'candle', gsec = +$('gran').value || 60, nvT = visible(chartType), o = bot && bot.open, Tp = (getComputedStyle($('chtools')).position === 'static' ? $('chtools').offsetTop + $('chtools').offsetHeight + 12 : $('chartcard').querySelector('.ch-h').offsetHeight + 16), L = 54, B = 30 + (chartType === 'candle' && hasRsi() ? 84 : 0);
    const key = chartType + '|' + (bot && bot.cfg ? (bot.activeSym ? bot.activeSym() : bot.cfg.symbol) : ''); // follows the market being shown, so a Steps market switch snaps to the new price range instead of easing if (A.key !== key) { A.key = key; A.lag = 0; A.lastT = null; A.hi = A.lo = A.nv = null; A.cBucket = null; A.cShift = 0; A.fcKey = ''; }
    const kPos = kOf(A.dt, 120), kScale = kOf(A.dt, 180), kZoom = kOf(A.dt, 150), kFc = kOf(A.dt, 240);
    A.nv = glide(A.nv, nvT, kZoom, 0.05); if (A.nv !== nvT) busy = true; const nv = Math.max(2, A.nv);
    const fcOn = !!(FC && FC.ok), fzT = fcOn ? Math.max(76, Math.min(w * .24, 260)) : 0; A.fz = glide(A.fz, fzT, kFc, 0.5); if (A.fz !== fzT) busy = true; const fz = A.fz;
    g.font = '12px system-ui,sans-serif'; g.textBaseline = 'middle';
    if (fcOn) { // eased slowly (the forecast is re-estimated on every tick) so it drifts along with the line instead of stepping
      const fk = FC.horizon + '|' + $('dunit').value + '|' + $('duration').value; if (A.fcKey !== fk) { A.fcKey = fk; A.fcT = 0; A.fcChange = FC.change; A.fcSpread = FC.spread; }
      const kf2 = kOf(A.dt, 700), ep = FC.sigma * 0.01; A.fcChange = glide(A.fcChange, FC.change, kf2, ep); A.fcSpread = glide(A.fcSpread, FC.spread, kf2, ep);
      if (A.fcChange !== FC.change || A.fcSpread !== FC.spread) busy = true;
    }
    const fcCol = fcOn ? (FC.up ? good : bad) : a1;
    const scale = (hiT, loT) => { const pad = (hiT - loT) * .12 || 1; hiT += pad; loT -= pad; A.hi = glide(A.hi, hiT, kScale, (hiT - loT) * .0008); A.lo = glide(A.lo, loT, kScale, (hiT - loT) * .0008); if (A.hi !== hiT || A.lo !== loT) busy = true; return p => Tp + (A.hi - p) / (A.hi - A.lo) * (h - Tp - B); };
    const entryTag = (y, xr, up, o) => { const ye = y(o.entry), col = up ? good : bad; g.setLineDash([5, 4]); g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(L, ye); g.lineTo(xr, ye); g.stroke(); g.setLineDash([]); const tag = (up ? '▲ ' : '▼ ') + (o.label || o.dir) + ' ' + o.stake.toFixed(2), tw = g.measureText(tag).width + 16; g.fillStyle = col; g.beginPath(); g.roundRect(L + 8, ye - 26, tw, 20, 6); g.fill(); g.fillStyle = '#06140c'; g.textAlign = 'left'; g.fillText(tag, L + 16, ye - 16); };
    if (!isC) {
      const N = T.length, R = 26;
      if (N < 2) { g.fillStyle = mute; g.textAlign = 'left'; g.fillText('The live price chart appears as soon as you connect.', 20, h / 2 + 20); A.lastT = null; return !busy; }
      // new ticks arrive as a "lag" (in ticks) that eases back to 0, so the newest point glides out instead of jumping
      const lastT = T[N - 1].t; if (A.lastT == null) A.lag = 0; else if (lastT !== A.lastT) { let m = 0; for (let i = N - 1; i >= 0 && T[i].t > A.lastT; i--) m++; A.lag = m > nvT ? 0 : A.lag + m; } A.lastT = lastT;
      A.lag = glide(A.lag, 0, kPos, 0.002); if (A.lag) busy = true; A.lag = Math.min(A.lag, N - 1);
      const p = N - 1 - A.lag, pf = Math.floor(p), plotW = w - L - R - fz, Rx = L + plotW, slot = plotW / (nv - 1), xi = i => Rx - (p - i) * slot;
      const i0 = Math.max(0, Math.floor(p - (nv - 1)) - 1), pts = []; for (let i = i0; i <= pf; i++) pts.push({ x: xi(i), q: T[i].q });
      if (p > pf && pf + 1 < N) pts.push({ x: Rx, q: T[pf].q + (T[pf + 1].q - T[pf].q) * (p - pf) });
      const vis = pts.filter(k => k.x >= L - slot); let hi = Math.max(...vis.map(k => k.q)), lo = Math.min(...vis.map(k => k.q)); if (o && o.entry) { hi = Math.max(hi, o.entry); lo = Math.min(lo, o.entry); }
      if (fcOn) { const an = pts[pts.length - 1].q; hi = Math.max(hi, an + A.fcChange + A.fcSpread * .6, an); lo = Math.min(lo, an + A.fcChange - A.fcSpread * .6, an); }
      const y = scale(hi, lo), end = pts[pts.length - 1], lx = end.x, ly = y(end.q), dec = pip > 2 ? 2 : pip;
      for (let k = 0; k <= 4; k++) { const pr = A.lo + (A.hi - A.lo) * k / 4; g.fillStyle = mute; g.textAlign = 'left'; g.fillText(pr.toFixed(dec), 8, y(pr)); g.strokeStyle = line; g.globalAlpha = .45; g.beginPath(); g.moveTo(L, y(pr)); g.lineTo(w - R, y(pr)); g.stroke(); g.globalAlpha = 1; }
      { const span = Math.max(1, (T[pf].t || 0) - (T[i0].t || 0)), want = span / 5, step = NICE.find(s => s >= want) || 3600; g.fillStyle = mute; g.textAlign = 'center'; for (let i = Math.max(1, i0); i <= pf; i++) { const x = xi(i); if (x > L + 14 && x < Rx - 14 && Math.floor(T[i].t / step) > Math.floor(T[i - 1].t / step)) g.fillText(new Date(T[i].t * 1000).toTimeString().slice(3, 8), x, h - 12); } }
      const gl = g.createRadialGradient(lx, ly, 0, lx, ly, Math.min(220, w / 3)); gl.addColorStop(0, alpha(a2, .33)); gl.addColorStop(1, alpha(a2, 0)); g.fillStyle = gl; g.fillRect(0, 0, w, h);
      const fill = g.createLinearGradient(0, Tp, 0, h - B); fill.addColorStop(0, alpha(a1, .4)); fill.addColorStop(1, alpha(a1, 0)); const ln = g.createLinearGradient(L, 0, Rx, 0); ln.addColorStop(0, a2); ln.addColorStop(1, a1);
      g.save(); g.beginPath(); g.rect(L, 0, Rx - L + 2, h); g.clip();
      g.beginPath(); pts.forEach((k, i) => i ? g.lineTo(k.x, y(k.q)) : g.moveTo(k.x, y(k.q))); g.strokeStyle = ln; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke(); g.lineTo(lx, h - B); g.lineTo(pts[0].x, h - B); g.closePath(); g.fillStyle = fill; g.fill(); g.restore();
      if (o && o.entry) entryTag(y, w - R, o.up !== false && o.dir !== 'PUT', o);
      paintForecast(g, lx, y, fz, fcCol, Tp, h, B, w, pip, end.q); if (fcOn && A.fcT < 1) busy = true;
      g.setLineDash([5, 5]); g.strokeStyle = alpha(a1, .6); g.lineWidth = 1; g.beginPath(); g.moveTo(lx, Tp - 6); g.lineTo(lx, h - B); g.moveTo(L, ly); g.lineTo(lx, ly); g.stroke(); g.setLineDash([]);
      g.fillStyle = a1; g.beginPath(); g.arc(lx, ly, 5, 0, 7); g.fill(); g.strokeStyle = alpha(a1, .4); g.lineWidth = 5; g.beginPath(); g.arc(lx, ly, 8.5, 0, 7); g.stroke();
      const bw = 124, bx = Math.max(L + 6, lx - bw - 20), by = Math.min(Math.max(ly - 24, Tp), h - B - 50); g.fillStyle = tip; g.strokeStyle = line; g.lineWidth = 1; g.beginPath(); g.roundRect(bx, by, bw, 46, 12); g.fill(); g.stroke();
      g.textAlign = 'left'; g.fillStyle = strong; g.font = 'bold 15px system-ui,sans-serif'; g.fillText(T[N - 1].q.toFixed(pip), bx + 12, by + 17); g.font = '11px system-ui,sans-serif'; g.fillStyle = mute; g.fillText('Last tick', bx + 12, by + 35);
    } else {
      const R2 = 64, cnt = Math.ceil(nv) + 2, cd = tickCandles(T, gsec, cnt), n = cd.length;
      if (n < 1) { g.fillStyle = mute; g.textAlign = 'left'; g.fillText('The live price chart appears as soon as you connect.', 20, h / 2 + 20); return !busy; }
      const kk = cd[n - 1], eps = Math.pow(10, -(pip || 2)) * .2;
      if (A.cBucket == null) { A.cClose = kk.close; A.cHigh = kk.high; A.cLow = kk.low; }
      else if (kk.t > A.cBucket) { A.cShift = Math.min(3, A.cShift + Math.max(1, Math.round((kk.t - A.cBucket) / gsec))); A.cClose = A.cHigh = A.cLow = kk.open; } // a new candle slides in and starts growing from its open
      A.cBucket = kk.t; A.cClose = glide(A.cClose, kk.close, kPos, eps); A.cHigh = glide(A.cHigh, kk.high, kPos, eps); A.cLow = glide(A.cLow, kk.low, kPos, eps); A.cShift = glide(A.cShift, 0, kPos, 0.002);
      if (A.cClose !== kk.close || A.cHigh !== kk.high || A.cLow !== kk.low || A.cShift) busy = true;
      cd[n - 1] = { t: kk.t, open: kk.open, close: A.cClose, high: Math.max(A.cHigh, kk.open, A.cClose), low: Math.min(A.cLow, kk.open, A.cClose) };
      const plotR = w - R2 - fz, slot = (plotR - L) / nv, x = i => plotR - (n - i - .5) * slot + A.cShift * slot, ne = o && o.entry;
      let hi = Math.max(...cd.map(k => k.high)), lo = Math.min(...cd.map(k => k.low)); if (ne) { hi = Math.max(hi, o.entry); lo = Math.min(lo, o.entry); }
      if (fcOn) { const an = cd[n - 1].close; hi = Math.max(hi, an + A.fcChange + A.fcSpread * .6, an); lo = Math.min(lo, an + A.fcChange - A.fcSpread * .6, an); }
      const y = scale(hi, lo), dec = pip > 2 ? 2 : pip;
      for (let k = 0; k <= 4; k++) { const pr = A.lo + (A.hi - A.lo) * k / 4; g.fillStyle = mute; g.textAlign = 'left'; g.fillText(pr.toFixed(dec), 8, y(pr)); g.strokeStyle = line; g.globalAlpha = .45; g.beginPath(); g.moveTo(L, y(pr)); g.lineTo(w - R2, y(pr)); g.stroke(); g.globalAlpha = 1; }
      g.save(); g.beginPath(); g.rect(L, 0, plotR - L + 1, h); g.clip();
      g.fillStyle = mute; g.textAlign = 'center'; const lstep = Math.max(1, Math.round(nv / 6)); cd.forEach((c, i) => { const xx = x(i); if (c.t && (c.t / gsec) % lstep === 0 && xx > L + 14) g.fillText(new Date(c.t * 1000).toTimeString().slice(3, 8), xx, h - 12); });
      cd.forEach((k, i) => { const xx = x(i), up = k.close >= k.open, col = up ? good : bad, bw = Math.max(1.5, slot * .66); g.strokeStyle = g.fillStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(xx, y(k.high)); g.lineTo(xx, y(k.low)); g.stroke(); g.fillRect(xx - bw / 2, y(Math.max(k.open, k.close)), bw, Math.max(1.5, Math.abs(y(k.open) - y(k.close)))); });
      const IND = inds.length ? indCompute(T, gsec, n) : null;
      if (IND) IND.over.forEach(l => { g.strokeStyle = l.color; g.lineWidth = 1.6; g.beginPath(); let on = false; for (let i = 0; i < n; i++) { const v = l.vals[IND.off + i]; if (v == null) { on = false; continue; } const X = x(i), Y = y(v); if (on) g.lineTo(X, Y); else g.moveTo(X, Y); on = true; } g.stroke(); });
      marks.forEach(m => { const b = Math.floor(m.t / gsec) * gsec, i = cd.findIndex(k => k.t === b); if (i < 0) return; g.fillStyle = m.won ? good : bad; g.textAlign = 'center'; g.fillText(m.won ? '✓' : '✗', x(i), h - B - 8); });
      g.restore();
      if (IND && IND.pane.length) { const top = h - B + 14, bot = h - 40, py = v => bot - (bot - top) * v / 100; g.save(); g.beginPath(); g.rect(L, top - 8, plotR - L + 1, bot - top + 16); g.clip();
        [30, 50, 70].forEach(v => { g.strokeStyle = line; g.globalAlpha = v === 50 ? .25 : .55; g.setLineDash(v === 50 ? [2, 4] : [4, 4]); g.beginPath(); g.moveTo(L, py(v)); g.lineTo(plotR, py(v)); g.stroke(); }); g.setLineDash([]); g.globalAlpha = 1;
        IND.pane.forEach(l => { g.strokeStyle = l.color; g.lineWidth = 1.5; g.beginPath(); let on = false; for (let i = 0; i < n; i++) { const v = l.vals[IND.off + i]; if (v == null) { on = false; continue; } const X = x(i), Y = py(v); if (on) g.lineTo(X, Y); else g.moveTo(X, Y); on = true; } g.stroke(); }); g.restore();
        g.fillStyle = mute; g.textAlign = 'left'; g.font = '10px system-ui,sans-serif'; [30, 70].forEach(v => g.fillText(String(v), 8, py(v))); g.font = '12px system-ui,sans-serif'; }
      if (IND && IND.legend.length) { g.font = '11px system-ui,sans-serif'; g.textAlign = 'left'; IND.legend.forEach((it, k) => { g.fillStyle = it.color; g.fillText('● ' + it.text, L + 8, Tp + 12 + k * 14); }); g.font = '12px system-ui,sans-serif'; }
      if (ne) entryTag(y, w - R2, o.up !== false && o.dir !== 'PUT', o);
      const last = cd[n - 1], ly = y(last.close), lx = x(n - 1);
      paintForecast(g, Math.min(plotR, lx + slot * .33), y, fz, fcCol, Tp, h, B, w, pip, last.close); if (fcOn && A.fcT < 1) busy = true;
      g.setLineDash([4, 4]); g.strokeStyle = a1; g.lineWidth = 1; g.beginPath(); g.moveTo(L, ly); g.lineTo(w - R2, ly); g.stroke(); g.setLineDash([]);
      g.fillStyle = a1; g.beginPath(); g.roundRect(w - R2 + 4, ly - 10, R2 - 8, 20, 6); g.fill(); g.fillStyle = '#06140c'; g.textAlign = 'center'; g.font = 'bold 11px system-ui,sans-serif'; g.fillText(kk.close.toFixed(pip), w - R2 / 2, ly); g.font = '12px system-ui,sans-serif';
    }
    return !busy;
  }
  function animLoop(now) { A.raf = 0; if (!paintChart(now)) A.raf = requestAnimationFrame(animLoop); }
  // Called whenever data or settings change: refresh the text parts, then paint and keep easing until everything has settled.
  function drawTicks() {
    updateInfo(); if (A.raf) return; // an animation is already running - it picks up the new data on its next frame
    A.t0 = performance.now(); if (!paintChart(A.t0)) A.raf = requestAnimationFrame(animLoop);
  }
  /* ---- trade scores, recent trades, markets ---- */
  let recent = [];
  let outcomeSequence = [], sessionHistory = [], digitRepeats = [], chipsShown = 0, drTimer = 0, chipsStick = true, chipsRaf = 0;
  const pad2 = n => String(n).padStart(2, '0'), hms = ts => { const d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); };
  function scheduleDR() { if (!drTimer) drTimer = setTimeout(() => { drTimer = 0; renderDigitRepeats(); }, 400); }
  function renderDigitRepeats() { const L = $('dr-list'); if (!L) return; const rows = digitRepeats.slice(-60).reverse(); L.innerHTML = rows.length ? rows.map(r => '<div><b>' + r.digit + '</b> repeated <b>' + r.count + '×</b> · ' + hms(r.time) + '</div>').join('') : 'No repeats yet.'; }
  function showTradeChart(i) {
    const h = sessionHistory[i]; if (!h) return; const t = h.trade || {}, p = t.path || [];
    let ov = $('tc-pop'); if (!ov) { ov = document.createElement('div'); ov.id = 'tc-pop'; ov.innerHTML = '<div class="tc-box"><div class="tc-head"><b id="tc-title"></b><button type="button" id="tc-x">✕</button></div><canvas id="tc-cv" width="640" height="300"></canvas><div id="tc-info"></div></div>'; document.body.appendChild(ov); ov.onclick = e => { if (e.target === ov || e.target.id === 'tc-x') ov.style.display = 'none'; }; }
    ov.style.display = 'flex'; $('tc-title').textContent = 'Trade #' + (i + 1) + ' · ' + h.outcome + ' ' + (h.profit >= 0 ? '+' : '') + h.profit.toFixed(2) + ' · ' + hms(h.time);
    $('tc-info').textContent = (t.label || t.dir || 'Trade') + ' · stake ' + (+t.stake || 0).toFixed(2) + ' · entry ' + (t.entryQ != null ? t.entryQ : '-') + ' · exit ' + (t.exitQ != null ? t.exitQ : '-');
    const cv = $('tc-cv'), g = cv.getContext('2d'), W = cv.width, H = cv.height; g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement), mute = css.getPropertyValue('--mute') || '#888', good = '#16a36a', bad = '#e05252', col = h.outcome === 'WIN' ? good : bad;
    if (p.length < 2) { g.fillStyle = mute; g.font = '14px sans-serif'; g.fillText('No tick data was recorded for this trade.', 20, H / 2); return; }
    const qs = p.map(x => x.q), lo = Math.min(...qs), hi = Math.max(...qs), pad = (hi - lo) * 0.15 || 0.01, y0 = lo - pad, y1 = hi + pad, L = 56, R = 16, T = 16, B = 26;
    const X = k => L + (W - L - R) * (k / (p.length - 1)), Y = q => T + (H - T - B) * (1 - (q - y0) / (y1 - y0));
    g.strokeStyle = 'rgba(128,128,128,.25)'; g.fillStyle = mute; g.font = '11px sans-serif'; g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const q = y0 + (y1 - y0) * k / 4, y = Y(q); g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.fillText(q.toFixed(pipOf(p)), 4, y + 4); }
    g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); p.forEach((x, k) => k ? g.lineTo(X(k), Y(x.q)) : g.moveTo(X(k), Y(x.q))); g.stroke();
    const idx = (ep, q) => { let k = p.findIndex(x => x.t > ep); if (k < 0) k = p.length - 1; return k; };
    const ek = t.startEpoch > 0 ? idx(t.startEpoch) : 0, xk = Math.max(ek, p.findIndex(x => x.t >= t.exitEpoch) < 0 ? p.length - 1 : p.findIndex(x => x.t >= t.exitEpoch));
    const dot = (k, label, c2) => { const x = X(k), y = Y(p[k].q); g.fillStyle = c2; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.fillStyle = c2; g.font = 'bold 11px sans-serif'; g.fillText(label + ' ' + p[k].q, Math.min(x + 8, W - 110), y - 8); };
    g.setLineDash([4, 4]); g.strokeStyle = 'rgba(128,128,128,.6)'; [ek, xk].forEach(k => { g.beginPath(); g.moveTo(X(k), T); g.lineTo(X(k), H - B); g.stroke(); }); g.setLineDash([]);
    dot(ek, 'ENTRY', '#4aa3ff'); dot(xk, 'EXIT', col);
    g.fillStyle = mute; g.font = '10px sans-serif'; g.fillText(hms(p[0].t * 1000), L, H - 8); g.fillText(hms(p[p.length - 1].t * 1000), W - R - 44, H - 8);
  }
  function pipOf(p) { let m = 0; p.forEach(x => { const s = String(x.q), d = s.indexOf('.') < 0 ? 0 : s.length - s.indexOf('.') - 1; if (d > m) m = d; }); return m; }
  function showTradeDetail(i) { const h = sessionHistory[i]; if (!h) return; const t = h.trade || {}; log('Trade #' + (i + 1) + ' · ' + h.outcome + ' ' + (h.profit >= 0 ? '+' : '') + h.profit.toFixed(2) + ' · ' + hms(h.time) + ' · ' + (t.label || t.dir || 'Trade') + ' · stake ' + (+t.stake || 0).toFixed(2) + (t.payout ? ' · payout ' + (+t.payout).toFixed(2) : '') + ' · ' + (t.mode === 'live' ? (t.paper ? 'PAPER LIVE' : 'LIVE') : 'DEMO') + (t.kind && t.kind !== 'base' ? ' · ' + String(t.kind).toUpperCase() : '') + (t.id ? ' · contract ' + t.id : '') + (t.entryQ != null ? ' · entry ' + t.entryQ : '') + (t.exitQ != null ? ' · exit ' + t.exitQ : ''), h.outcome === 'WIN' ? 'ok detail' : 'err detail'); showTradeChart(i); }
  let outcomeLast = null;
  let currentSequenceCount = 0;
  let highestSequenceCount = 0;
  let sequenceLossRun = 0, sequenceThresholdCounted = false;
  const tgTotals = { paper: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }, live: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }, demo: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 } };
  const tgDailyTotals = { paper: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }, live: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }, demo: { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 } };
  let lastDailyReportDate = new Date().toLocaleDateString();
  // Paper totals mirror the account-switching cycle: only settled LIVE trades
  // belong to the paper/Martingale record. DEMO results only drive the configured
  // return-to-LIVE trigger in Bot.settle(); they never add paper trades or P/L.
  let paper = { mode: 'demo', net: 0, staked: 0, trades: 0 };
  function resetPaper(mode) { paper = { mode: mode || (bot && bot.mode) || 'demo', net: 0, staked: 0, trades: 0 }; }
  function advancePaper(won, profit, trade) {
    const cfg = bot && bot.cfg || config();
    const mode = trade && trade.mode || (bot && bot.mode) || 'demo';
    paper.mode = mode;
    if (mode !== 'live') return; // only Paper LIVE and real LIVE results count; DEMO never does
    const exposure = Number(trade && trade.buyPrice) > 0 ? Number(trade.buyPrice) : Number(trade && trade.stake) || Number(cfg.recovery && cfg.recovery.stake) || 0;
    paper.net = Math.round((paper.net + (Number(profit) || 0)) * 100) / 100;
    paper.staked = Math.round((paper.staked + exposure) * 100) / 100;
    paper.trades++;
  }
  function updateSequenceCounter(outcome, trade) {
    const cfg = bot && bot.cfg || config();
    const isLiveTrade = trade && trade.mode === 'live';
    // Count one completed Live-loss threshold per uninterrupted loss run.
    // The threshold follows the active account-switching configuration.
    // Only Paper LIVE and real LIVE outcomes participate in this counter.
    // DEMO wins/losses must not reset or advance the live sequence.
    if (isLiveTrade && outcome === 'WIN') {
      currentSequenceCount = 0;
      sequenceLossRun = 0;
      sequenceThresholdCounted = false;
    } else if (isLiveTrade && outcome === 'LOSS') {
      sequenceLossRun++;
      const threshold = cfg.accountSwitch === 'live-demo-cycle'
        ? Math.max(1, Number(cfg.cycleLiveLosses) || 1)
        : Math.max(0, Number(cfg.liveBack) || Number(cfg.liveMax) || 0);
      if (threshold > 0 && !sequenceThresholdCounted && sequenceLossRun >= threshold) {
        currentSequenceCount++;
        sequenceThresholdCounted = true;
      }
    }
    highestSequenceCount = Math.max(highestSequenceCount, currentSequenceCount);
  }
  function renderSequence() {
    const total = outcomeSequence.length;
    $('seq-count').textContent = total + (total === 1 ? ' trade' : ' trades');
    $('seq-current').textContent = 'Current Sequence Count: ' + currentSequenceCount + ' · Highest Sequence Record: ' + highestSequenceCount;
    const sl = $('seq-list'), n = sessionHistory.length, stick = chipsStick;
    if (!n) { sl.innerHTML = 'No results yet.'; chipsShown = 0; }
    else { if (n < chipsShown || !chipsShown) { sl.innerHTML = ''; chipsShown = 0; } let html = ''; for (let i = chipsShown; i < n; i++) { const h = sessionHistory[i]; html += '<button type="button" class="seq-chip ' + (h.outcome === 'WIN' ? 'seq-win' : 'seq-loss') + '" data-i="' + i + '" title="Trade ' + (i + 1) + ' · ' + hms(h.time) + ' - click for details">' + h.outcome + '</button>'; } if (html) sl.insertAdjacentHTML('beforeend', html); chipsShown = n; if (stick && !chipsRaf) chipsRaf = requestAnimationFrame(() => { chipsRaf = 0; sl.scrollTop = sl.scrollHeight; }); }
    const paperAccount = client && client.account; const currency = paperAccount && paperAccount.currency || '';
    const fmt = n => (n > 0 ? '+' : '') + n.toFixed(2) + (currency ? ' ' + currency : '');
    const cfg = bot && bot.cfg || config(), st = bot && bot.stats || {};
    const virtual = cfg.accountSwitch === 'demo-paper';
    $('paper-mode').textContent = paper.mode === 'live' ? (bot && bot.running && !bot.isPaper() ? 'LIVE · REAL MONEY' : virtual || cfg.accountSwitch === 'live-demo-cycle' ? 'PAPER LIVE' : 'LIVE') : cfg.accountSwitch === 'live-demo-cycle' ? 'DEMO · waiting to return' : 'DEMO · not counted';
    $('paper-net').textContent = (virtual || cfg.accountSwitch === 'live-demo-cycle' ? 'PAPER LIVE P/L ' : 'LIVE P/L ') + fmt(paper.net); $('paper-net').style.color = paper.net > 0 ? 'var(--good,#16a36a)' : paper.net < 0 ? 'var(--bad,#e05252)' : 'var(--mute)';
    $('paper-cycle').textContent = cfg.accountSwitch === 'live-demo-cycle'
      ? (paper.mode === 'live' ? 'Paper-Live losses ' + (st.liveRun || 0) + '/' + (cfg.cycleLiveLosses || '—') : 'Demo wins ' + (st.demoRun || 0) + '/' + (cfg.cycleDemoWins || '—') + (cfg.cycleDemoLosses > 0 ? ' · losses ' + (st.demoLossRun || 0) + '/' + cfg.cycleDemoLosses : ' · demo-loss trigger off'))
      : paper.mode === 'live' ? (virtual ? 'Paper-Live' : 'Live') + ' losses ' + (st.liveRun || 0) + (cfg.liveBack > 0 ? '/' + cfg.liveBack + ' to Demo' : '') + (cfg.liveMax > 0 ? ' · stop ' + (st.liveStreak || 0) + '/' + cfg.liveMax : '') : 'Demo losses ' + (st.demoRun || 0) + '/' + (cfg.liveAfter || '—');
    $('paper-staked').textContent = (cfg.accountSwitch === 'live-demo-cycle' ? 'Paper staked ' : 'Staked ') + paper.staked.toFixed(2) + (currency ? ' ' + currency : '') + ' · ' + paper.trades + ' counted trades';
  }
  function stepUI() { $('stepsw-wrap').style.display = /^stpRNG\d?$/.test($('symbol').value) ? '' : 'none'; }
  function renderSummary() {
    const c = config(); stepUI();
    $('symlabel').textContent = activeMarket ? activeMarket.replace(/ Index$/, '') + ' (switched)' : $('symbol').selectedOptions[0] ? $('symbol').selectedOptions[0].textContent.replace(/ Index$/, '') : '-';
  }
  function renderRecent() {
    $('rlist').innerHTML = recent.length ? recent.map(r => '<div class="rw"><span class="ic2">' + (r.up ? '▲' : '▼') + '</span><span class="n">' + r.label + '<small>' + r.time + (r.live ? ' · LIVE' : '') + '</small></span><span class="v ' + (r.profit > 0 ? 'win' : 'lose') + '">' + (r.profit > 0 ? '+' : '') + r.profit.toFixed(2) + '<small>stake ' + r.stake.toFixed(2) + '</small></span></div>').join('') : '<p class="mu">No trades yet.</p>';
  }
  function renderMarkets() {
    const sel = $('symbol'), cur = sel.value, opts = [...sel.options].filter(o => /volatility|jump|boom|crash|step/i.test(o.textContent)).slice(0, 7);
    const ab = t => { const m = t.match(/(\d+)/); return (t[0] || '?') + (m ? m[1] : ''); };
    $('mlist').innerHTML = opts.length ? opts.map(o => '<button type="button" class="mk' + (o.value === cur ? ' on' : '') + '" data-s="' + o.value + '"><span class="ic2">' + ab(o.textContent) + '</span><span class="n">' + o.textContent.replace(/ Index$/, '') + '</span><span class="v"></span></button>').join('') : '<p class="mu">Connect to load markets.</p>';
    $('mlist').querySelectorAll('.mk').forEach(b => b.onclick = () => { sel.value = b.dataset.s; sel.dispatchEvent(new Event('change', { bubbles: true })); renderMarkets(); renderSummary(); });
  }
  document.querySelectorAll('.sf').forEach(b => b.onclick = () => { const t = document.querySelector('#tiles .tile[data-i="' + b.dataset.card + '"]'); t && t.click(); });
  $('golive').onclick = goLive;
  document.addEventListener('input', () => setTimeout(renderSummary, 0)); document.addEventListener('change', () => setTimeout(renderSummary, 0)); setInterval(renderSummary, 2000);
  $('dualmode').addEventListener('change', updateTypeUI); ['tside', 'digitmode', 'followtiming', 'followticks'].forEach(id => $(id).addEventListener('change', updateTypeUI)); ['ea', 'eb'].forEach(p => $(p + 'method').addEventListener('change', updateLegRecUI)); $('dunit').addEventListener('change', updateTypeUI); $('tside').addEventListener('change', updateTypeUI);
  ['dunit', 'tside', 'ttype'].forEach(id => $(id).addEventListener('change', () => drawTicks())); ['duration', 'fcconf'].forEach(id => $(id).addEventListener('input', () => drawTicks()));
  window.addEventListener('resize', () => { if (!fastMode) { draw(); drawTicks(); } });

  /* ---- display ---- */
  function render(st, open) {
    st = st || (bot && bot.stats) || { trades: 0, wins: 0, losses: 0, pnl: 0, step: 0 };
    const lv = bot && bot.mode === 'live' && liveClient && bot.realLiveOn(), bb = lv ? liveBalance : balance; $('m-bal').textContent = bb == null ? '-' : bb.toFixed(2) + ' ' + ((lv ? liveClient : client).account.currency || '') + (lv ? ' LIVE' : ''); const p = $('m-pnl'), shownPnl = st.pnl || 0; p.textContent = (shownPnl >= 0 ? '+' : '') + shownPnl.toFixed(2); p.className = shownPnl > 0 ? 'pos' : shownPnl < 0 ? 'neg' : '';
    $('m-ls').textContent = st.lossRun ? st.lossRun + '  (-' + st.lossRunAmt.toFixed(2) + ')' : '0'; $('m-ls').className = st.lossRun >= 3 ? 'neg' : ''; $('m-lsl').textContent = 'Loss streak · worst ' + (st.maxLossRun || 0) + (st.maxLossRun ? ' (-' + st.maxLossRunAmt.toFixed(2) + ')' : '');
    $('sc-trades').textContent = st.trades || 0; $('sc-wr').textContent = st.trades ? Math.round(st.wins / st.trades * 100) + '%' : '-'; $('sc-w').textContent = st.wins || 0; $('sc-l').textContent = st.losses || 0;
    const sp = $('sc-pnl'), scorePnl = st.pnl || 0; sp.textContent = (scorePnl >= 0 ? '+' : '') + scorePnl.toFixed(2); sp.className = scorePnl > 0 ? 'pos' : scorePnl < 0 ? 'neg' : ''; $('sc-worst').textContent = st.maxLossRun ? st.maxLossRun + ' (-' + st.maxLossRunAmt.toFixed(2) + ')' : '0';
    $('m-ws').textContent = (st.winRun || 0) + (st.maxWinRun ? '  (best ' + st.maxWinRun + ')' : '');
    $('m-hi').textContent = (st.highStake || 0) > 0 ? st.highStake.toFixed(2) : '-'; $('m-wl').textContent = st.wins + ' / ' + st.losses; $('m-wr').textContent = st.trades ? Math.round(st.wins / st.trades * 100) + '%' : '-'; { const rc = config().recovery; $('m-next').textContent = (rc.method === 'winride' ? S.rideStake(rc, st.rs || S.freshRide(), 99).stake : S.nextStake(rc, st.step)).toFixed(2); }
    const cd = st.cooldownUntil - Date.now(); if ($('status')) $('status').textContent = !bot || !bot.running ? ($('start').disabled ? 'Connect to Deriv to begin.' : 'Ready. Press START.') : bot.paused && !open ? 'Paused. Press RESUME BOT to continue.' : open ? 'Trade open: ' + (open.mode === 'live' ? 'LIVE ' : '') + (open.label || open.dir) + ' ' + open.stake.toFixed(2) + (open.profit != null ? ' (' + open.profit.toFixed(2) + ')' : '') : cd > 0 ? 'Loss cooldown: ' + Math.ceil(cd / 1000) + 's left' : ($('ttype').value === 'risefall' && $('tside').value === 'forecast' ? 'Running - following the forecast for the ' + $('duration').value + ' ' + $('dunit').selectedOptions[0].textContent + ' expiry.' : $('ttype').value === 'risefall' && $('dunit').value !== 't' ? 'Running - waiting for the next candle close.' : $('ttype').value === 'risefall' && $('tside').value === 'signal' ? 'Running - trading every tick in the direction of the signals.' : $('ttype').value === 'dual' ? 'Running - opening both trades together, one pair at a time.' : ($('ttype').value === 'evenodd' && $('tside').value === 'ai' ? 'Running - AI Even/Odd, 1-tick entries only when the model passes validation.' : 'Running - trading on every tick, no signals.'));
  }
  setInterval(() => bot && bot.running && render(), 1000);
  function tgSend(text, group) {
    const t = $('tgtoken').value.trim(), c = $('tgchat').value.trim();
    if (!$('tgon').checked || !t || !c) return;
    if (group && !$(group).checked) return;
    N.telegram(t, 'sendMessage', { chat_id: c, text }).then(r => { if (!r.ok) log('Telegram: ' + r.error, 'warn'); });
  }
  function tgNextStake(trade) {
    if (!bot || !bot.cfg) return '—';
    const mode = trade && trade.mode === 'live' ? 'live' : 'demo';
    const state = bot.recoveryState ? bot.recoveryState(mode) : bot.stats;
    const rc = bot.cfg.recovery || {};
    return (rc.method === 'winride' ? S.rideStake(rc, state.rs || S.freshRide(), 99).stake : S.nextStake(rc, state.step || 0)).toFixed(2);
  }
  function tgResultGroup(trade) {
    if (trade && trade.mode === 'live' && trade.paper) return 'paper';
    if (trade && trade.mode === 'live') return 'live';
    return 'demo';
  }
  function tgSendTradeResult(m, trade) {
    const group = tgResultGroup(trade), totals = tgTotals[group], won = !!m.won, profit = Number(m.profit) || 0;
    const exposure = Number(trade && trade.buyPrice) > 0 ? Number(trade.buyPrice) : Number(trade && trade.stake) || 0;
    totals.trades++; totals.wins += won ? 1 : 0; totals.losses += won ? 0 : 1;
    totals.pnl = Math.round((totals.pnl + profit) * 100) / 100;
    totals.staked = Math.round((totals.staked + exposure) * 100) / 100;
    const daily = tgDailyTotals[group]; daily.trades++; daily.wins += won ? 1 : 0; daily.losses += won ? 0 : 1; daily.pnl = Math.round((daily.pnl + profit) * 100) / 100; daily.staked = Math.round((daily.staked + exposure) * 100) / 100;
    const label = group === 'paper' ? 'PAPER LIVE' : group.toUpperCase();
    const currency = client && client.account && client.account.currency || '';
    const money = n => (n >= 0 ? '+' : '') + n.toFixed(2) + (currency ? ' ' + currency : '');
    tgSend((group === 'paper' ? '📝 ' : group === 'live' ? '🔴 ' : '🔵 ') + label + ' ' + (won ? '✅ WIN' : '❌ LOSS') + '\n'
      + 'Market: ' + (trade && (trade.symbol || trade.label) || $('symbol').value) + '\n'
      + 'Stake: ' + exposure.toFixed(2) + (currency ? ' ' + currency : '') + '\n'
      + 'Trade P/L: ' + money(profit) + '\n'
      + 'Next stake: ' + tgNextStake(trade) + (currency ? ' ' + currency : '') + '\n'
      + 'Group totals: ' + totals.wins + 'W / ' + totals.losses + 'L | P/L ' + money(totals.pnl) + '\n'
      + 'Total staked: ' + totals.staked.toFixed(2) + (currency ? ' ' + currency : ''),
      group === 'paper' ? 'tgpaper' : group === 'live' ? 'tglive' : 'tgdemo');
  }
  function tgSessionSummary(title) {
    const st = bot && bot.stats || {};
    tgSend('📊 ' + title + '\nTrades: ' + (st.trades || 0) + ' | Wins/Losses: ' + (st.wins || 0) + '/' + (st.losses || 0)
      + '\nSession P/L: ' + Number(st.pnl || 0).toFixed(2)
      + '\nPaper Live: ' + tgTotals.paper.wins + 'W/' + tgTotals.paper.losses + 'L · ' + tgTotals.paper.pnl.toFixed(2)
      + '\nLive: ' + tgTotals.live.wins + 'W/' + tgTotals.live.losses + 'L · ' + tgTotals.live.pnl.toFixed(2)
      + '\nDemo: ' + tgTotals.demo.wins + 'W/' + tgTotals.demo.losses + 'L · ' + tgTotals.demo.pnl.toFixed(2)
      + '\nCurrent win/loss streak: ' + (st.winRun || 0) + ' wins / ' + (st.lossRun || 0) + ' losses'
      + '\nBest win/loss streak: ' + (st.maxWinRun || 0) + ' wins / ' + (st.maxLossRun || 0) + ' losses'
      + '\nCurrent Sequence Count: ' + currentSequenceCount + ' | Highest Sequence Record: ' + highestSequenceCount, 'tgsession');
  }
  function resetTgTotals() { ['paper', 'live', 'demo'].forEach(k => { Object.assign(tgTotals[k], { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }); Object.assign(tgDailyTotals[k], { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }); }); }
  function tgDailyReport(date) {
    const st = bot && bot.stats || {};
    tgSend('📅 Daily trading report · ' + date + '\n'
      + ['paper', 'live', 'demo'].map(k => { const d = tgDailyTotals[k]; return (k === 'paper' ? 'Paper Live' : k.toUpperCase()) + ': ' + d.wins + 'W/' + d.losses + 'L · P/L ' + d.pnl.toFixed(2) + ' · staked ' + d.staked.toFixed(2); }).join('\n')
      + '\nCurrent Sequence Count: ' + currentSequenceCount + ' | Highest Sequence Record: ' + highestSequenceCount
      + '\nBest streaks: ' + (st.maxWinRun || 0) + ' wins / ' + (st.maxLossRun || 0) + ' losses', 'tgsession');
    ['paper', 'live', 'demo'].forEach(k => Object.assign(tgDailyTotals[k], { wins: 0, losses: 0, pnl: 0, staked: 0, trades: 0 }));
  }
  setInterval(() => {
    const today = new Date().toLocaleDateString();
    if (bot && bot.running && today !== lastDailyReportDate) { const previousDate = lastDailyReportDate; lastDailyReportDate = today; tgDailyReport(previousDate); }
  }, 30000);

  /* ---- connect ---- */
  // Opens one authorised Deriv connection. Works for old tokens and pat_ tokens; real:true insists on a live account.
  async function openClient(tok, o) {
    o = o || {}; const modern = /^pat_/i.test(tok);
    if (!/^[A-Za-z0-9_.-]{8,400}$/.test(tok) || (!modern && !/^[A-Za-z0-9]{8,64}$/.test(tok))) throw new Error('That does not look like a Deriv API token (letters and numbers, or a pat_ token).');
    let info = null, cl;
    if (modern) {
      // New Deriv API: PAT token + App ID registered at developers.deriv.com. REST lists accounts, then a one-time OTP URL opens the signed-in WebSocket.
      const appId = $('appid').value.trim();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(appId) || appId === '1089') throw new Error('This is a new pat_ token, so it needs the App ID of your own Deriv app (the default 1089 does not work). Type it in the App ID box, then press Connect again. You get it at developers.deriv.com, where you registered the app for this token.');
      if (!N.derivRest) throw new Error('This feature needs the desktop app (run with npm start).');
      const rest = async (method, path) => { const r = await N.derivRest(method, path, tok, appId); if (!r.ok) { const e = r.json && r.json.errors && r.json.errors[0]; throw new Error((e ? (e.code || '') + ' ' + (e.message || '') : (r.error || 'HTTP ' + r.status)).trim() + (r.status ? ' (HTTP ' + r.status + ')' : '')); } return r.json; };
      const list = await rest('GET', '/trading/v1/options/accounts');
      const rows = [].concat((list && (list.data && (list.data.accounts || list.data))) || list.accounts || []).filter(x => x && typeof x === 'object');
      const idOf = x => String(x.account_id || x.loginid || x.id || ''), isDemo = x => /demo|virtual/i.test(String(x.account_type || x.type || '')) || x.is_virtual === 1 || x.is_virtual === true || /^VR/i.test(idOf(x));
      if (!rows.length) throw new Error('Deriv returned no Options accounts for this token.');
      const want = (o.acct || '').trim();
      const pick = (want && rows.find(x => idOf(x).toLowerCase() === want.toLowerCase())) || (!want && (o.real ? rows.find(x => !isDemo(x)) : (rows.find(isDemo) || rows[0])));
      if (!pick) throw new Error(want ? 'Account ' + want + ' was not found. Accounts on this token: ' + rows.map(idOf).join(', ') : o.real ? 'No real (live) Options account found on this token. Accounts: ' + rows.map(idOf).join(', ') : 'No account found.');
      info = { loginid: idOf(pick), currency: pick.currency || 'USD', balance: +(pick.balance != null ? pick.balance : 0), is_virtual: isDemo(pick) ? 1 : 0 };
      cl = new Deriv({ appId, getUrl: async () => { const r = await rest('POST', '/trading/v1/options/accounts/' + encodeURIComponent(info.loginid) + '/otp'); const u = r && r.data && r.data.url; if (!/^wss:\/\/[a-z0-9.-]*derivws\.com\//i.test(u || '')) throw new Error('Deriv did not return a valid WebSocket link.'); return u; } });
    } else {
      cl = new Deriv({ url: $('endpoint').value.trim(), appId: $('appid').value.trim() });
      if (!/^wss:\/\//.test(cl.url)) throw new Error('Endpoint must start with wss://');
    }
    try {
      await cl.connect(); const a = modern ? (cl.token = tok, cl.account = info) : await cl.authorize(tok);
      if (o.real && a.is_virtual) throw new Error('That token belongs to a DEMO account, not a live one.');
      return { cl, a };
    } catch (e) { cl.close(); throw e; }
  }
  function connMsg(t, cls) { const el = $('connmsg'); if (el) { el.textContent = t; el.className = 'hint ' + cls; } }
  function connHint(m, tok) {
    if (/^pat_/i.test(tok) && /CORS|Failed to fetch|Load failed|NetworkError|browser block/i.test(m)) return ' → This browser blocked the request to Deriv\'s account service (desktop apps are not affected). Fix: set the Connection helper URL below (setup is in README-MOBILE.md), or use the Android app build.';
    if (!/^pat_/i.test(tok) && /authoriz|invalid|token|permission/i.test(m)) return ' → Check the token is a DEMO token with Read + Trade ticked, and App ID is 1089.';
    if (/Could not connect|Connection closed/i.test(m)) return ' → No connection to Deriv. Check your internet / VPN, then try again.';
    return '';
  }
  function setConnMsg(t, c) { const el = $('connmsg'); if (el) { el.textContent = t; el.className = 'hint ' + c; } }
  async function connect() {
    const tok = $('token').value.trim(); if (!tok) return log('Paste your Deriv API token first.', 'warn');
    if (client) client.close(); $('connect').disabled = true; $('dot').className = 'dot wait'; setConnMsg('Connecting...', ''); connMsg('Connecting…', '');
    try {
      const r = await openClient(tok, { acct: $('acctid').value }), a = r.a; client = r.cl; isReal = !a.is_virtual; $('dot').className = 'dot on';
      client.handle('status', m => { $('dot').className = 'dot ' + (m.status === 'open' ? 'on' : m.status === 'connecting' ? 'wait' : ''); });
      client.handle('disconnect', m => { if (!client.closed && bot && bot.running) log('Deriv connection lost' + (m.code ? ' (code ' + m.code + ')' : '') + (m.reason ? ': ' + m.reason : '') + ' - reconnecting automatically. Trade rules remain active; verify any open contract after reconnection.', 'warn'); });
      client.handle('balance', m => { if (m.balance) { balance = +m.balance.balance; render(); } });
      client.handle('reconnected', async () => { log('Reconnected.', 'ok'); client.send({ balance: 1, subscribe: 1 }).catch(() => {}); if (bot && (bot.running || bot.watching)) { try { await bot.subscribe(); await bot.resync('demo'); } catch (e) { log('Resubscribe failed: ' + e.message, 'err'); } } });
      const ac = $('acct'); ac.textContent = (isReal ? 'REAL ' : 'DEMO ') + a.loginid; ac.className = 'pill ' + (isReal ? 'real' : 'demo'); $('realwrap').hidden = !isReal;
      connMsg('✓ Connected as ' + a.loginid + ' (' + a.currency + ').', 'okc'); log('Connected as ' + a.loginid + ' (' + a.currency + ').' + (isReal ? ' REAL ACCOUNT - tick the confirmation box to enable trading.' : ' Demo account.'), isReal ? 'warn' : 'ok');
      balance = +a.balance; client.send({ balance: 1, subscribe: 1 }).catch(() => {});
      await loadSymbols();
      bot = new Bot(client, onBot); bot.fastUi = fastMode; $('golive').textContent = 'Go live ↗'; if (liveClient) bot.setLive(liveClient); $('start').disabled = false; $('connect').textContent = 'Reconnect'; save(); render(); bot.observe(config());
    } catch (e) { const m = e.message + connHint(e.message, tok); log('Connection failed: ' + m, 'err'); connMsg('✗ ' + m, 'errc'); $('dot').className = 'dot'; lastErr = m; }
    $('connect').disabled = false; document.dispatchEvent(new Event('rdb-conn')); return !!(client && client.account && bot);
  }
  // Second connection to the live account, used only by the Demo -> Live switch.
  async function connectLive() {
    if (!bot) return log('Connect the demo account first.', 'warn');
    if (isReal) return log('The main connection is already a real account - a separate Live account connection is not needed.', 'warn');
    if (!$('liveok').checked) return log('Tick "I understand live trades use REAL money" first.', 'warn');
    if (!confirm(isCycle() ? 'Connect your LIVE (real money) account?\n\nThis is OPTIONAL: the cycle already runs in PAPER LIVE on your Demo account without it. Once connected and with the REAL money box ticked, the Live state trades REAL money. The bot switches to DEMO after ' + num('cyclelivelosses') + ' consecutive Live losses, and returns to LIVE after ' + num('cycledemowins') + ' consecutive Demo wins' + (num('cycledemolosses') > 0 ? ' or ' + num('cycledemolosses') + ' consecutive Demo losses' : '') + '.' : 'Connect your LIVE (real money) account?\n\nThe bot will only place live trades after ' + (num('liveafter') || 'N') + ' losses in a row on demo, and stops after ' + (num('livemax') || 'no limit') + ' live losses in a row.')) return;
    $('liveconnect').disabled = true; $('livestat').textContent = 'Connecting live account...';
    const ok = await openLiveConn(); if (ok) { const a = liveClient.account; $('livestat').textContent = '✓ Live account ' + a.loginid + ' (' + a.currency + ') connected. ' + (isCycle() ? 'Real money will be used for the Live state of the cycle (REAL money box is ticked).' : 'It is used after the Demo-loss limit is reached, or when you press Go live.'); log('Live account ' + a.loginid + ' connected (standby).', 'warn'); }
    $('liveconnect').disabled = false;
  }
  // Opens the live connection (a pat_ token reuses the main token; old tokens need the live token). Returns true when ready.
  async function openLiveConn() {
    const main = $('token').value.trim(), tok = /^pat_/i.test(main) ? main : $('livetoken').value.trim();
    if (!tok) { log('Paste the token of your live account (Demo → Live card) first.', 'warn'); const t = document.querySelector('#tiles .tile[data-i="6"]'); if (t) t.click(); else { const l = $('livetoken'), d = l.closest('details'); if (d) d.open = true; l.focus(); } return false; }
    try {
      const r = await openClient(tok, { real: true, acct: $('liveacct').value }), cl = r.cl, a = r.a; if (liveClient) liveClient.close(); liveClient = cl;
      cl.handle('balance', m => { if (m.balance) { liveBalance = +m.balance.balance; render(); } });
      cl.handle('disconnect', m => { if (!cl.closed && bot && bot.running) log('Live Deriv connection lost' + (m.code ? ' (code ' + m.code + ')' : '') + (m.reason ? ': ' + m.reason : '') + ' - reconnecting automatically.', 'warn'); });
      cl.handle('reconnected', () => { cl.send({ balance: 1, subscribe: 1 }).catch(() => {}); if (bot) bot.resync('live'); });
      liveBalance = +a.balance; cl.send({ balance: 1, subscribe: 1 }).catch(() => {}); bot.setLive(cl); return true;
    } catch (e) { liveClient = null; $('livestat').textContent = '✗ Live connection failed: ' + e.message; log('Live connection failed: ' + e.message, 'err'); return false; }
  }
  // Go live button: connect the live account if needed, then switch right away and keep trading there. Press again to go back to demo.
  async function goLive() {
    if (!bot) return log('Connect to Deriv first.', 'warn');
    if (isReal) return log('Your main connection is already a real account - you are trading live.', 'warn');
    if (bot.manualLive) return bot.goDemo();
    const c = config(); if (!confirm('Switch to your LIVE (real money) account now?\n\nThe bot continues on live from the next trade: base stake ' + c.recovery.stake + ', recovery ' + c.recovery.method + ', stop-loss ' + (c.limits.stopLoss || 'NONE') + '. Press the button again to go back to demo.')) return;
    $('golive').disabled = true;
    try { if (!liveClient && !(await openLiveConn())) return; if (!bot.goLive()) log('Could not switch to live.', 'err'); } finally { $('golive').disabled = false; }
  }
  let lastErr = '';
  async function loadSymbols() {
    try {
      const r = await client.send(client.modern ? { active_symbols: 'brief' } : { active_symbols: 'brief', product_type: 'basic' }), sel = $('symbol'), keep = sel.value, groups = {};
      const sy = s => s.underlying_symbol || s.symbol, sn = s => s.underlying_symbol_name || s.display_name || sy(s);
      r.active_symbols.filter(s => sy(s) && !s.is_trading_suspended && s.exchange_is_open !== false && s.exchange_is_open !== 0).forEach(s => { const m = s.market_display_name || s.market || 'Markets'; (groups[m] = groups[m] || []).push(s); });
      sel.innerHTML = ''; Object.keys(groups).sort().forEach(m => { const g = document.createElement('optgroup'); g.label = m; groups[m].sort((a, b) => sn(a).localeCompare(sn(b))).forEach(s => { const o = document.createElement('option'); o.value = sy(s); o.textContent = sn(s); g.appendChild(o); }); sel.appendChild(g); });
      if ([...sel.options].some(o => o.value === keep)) sel.value = keep; renderMarkets(); renderSummary();
    } catch (e) { log('Could not load the symbol list: ' + e.message, 'warn'); }
  }

  /* ---- bot events ---- */
  function onBot(m) {
    if (m.type === 'log') log(m.text, m.kind);
    else if (m.type === 'pair-direction') { if (N.reportDirection) N.reportDirection(m.direction); }
    else if (m.type === 'mode') { if (m.cycle) { sequenceLossRun = 0; sequenceThresholdCounted = false; } paper.mode = m.mode; renderSequence(); const ac = $('acct'); if (m.mode === 'live' && m.paper) { ac.textContent = 'PAPER LIVE'; ac.className = 'pill demo'; tgSend(m.cycle ? '📝 Back to PAPER LIVE after ' + (m.after || 'N') + (m.why === 'losses' ? ' consecutive Demo losses' : ' consecutive Demo wins') + '. Virtual trades on the Demo account, no real money.' : '📝 PAPER LIVE (virtual, no real money).'); } else if (m.mode === 'live') { ac.textContent = 'LIVE ' + (m.liveId || ''); ac.className = 'pill real'; tgSend('🔴 Switched to LIVE' + (m.manual ? ' (manual).' : m.cycle ? ' after ' + (m.after || 'N') + (m.why === 'losses' ? ' consecutive Demo losses.' : ' consecutive Demo wins.') : ' after ' + (m.after || 'N') + ' demo losses.') + ' Next trade uses real money.', 'tgsession'); } else if (client && client.account) { ac.textContent = 'DEMO ' + client.account.loginid; ac.className = 'pill demo'; tgSend(m.cycle ? '🟢 Switched to DEMO after the configured Paper-Live/Live loss threshold.' : '🟢 Back on DEMO.', 'tgsession'); } $('golive').textContent = bot && bot.manualLive ? 'Back to demo' : 'Go live ↗'; $('golive').title = bot && bot.manualLive ? 'Trading on LIVE - click to go back to demo' : 'Switch to your live account now'; render(); }
    else if (m.type === 'market') { activeMarket = m.symbol === m.home ? null : m.name; renderSummary(); }
    else if (m.type === 'scan') { const nm = { stpRNG: 'Step 100', stpRNG2: 'Step 200', stpRNG3: 'Step 300', stpRNG4: 'Step 400', stpRNG5: 'Step 500' }; $('scanline').innerHTML = 'Scan (trend strength): ' + m.scores.map(r => { const t = nm[r.sym] + ' ' + (r.score == null ? '…' : r.score), cls = r.sym === m.active ? ' <b>' + t + ' ◀ trading</b>' : r.sym === m.home ? t + ' (home)' : t; return cls; }).join(' · '); }
    else if (m.type === 'ticks') { tickData = { ticks: m.ticks, pip: m.pip }; if (!fastMode) drawTicks(); }
    else if (m.type === 'stats') { renderSequence(); if (N.reportPnl) N.reportPnl(m.stats && m.stats.pnl || 0, !!(bot && bot.running)); render(m.stats, m.open); if (!fastMode) { draw(); drawTicks(); } }
    else if (m.type === 'candles') { candles = m.candles; if (!fastMode) draw(); }
    else if (m.type === 'digit-repeat') { const last = digitRepeats[digitRepeats.length - 1]; if (last && last.run === m.run) { last.count = m.count; } else digitRepeats.push({ run: m.run, digit: m.digit, count: m.count, time: m.time }); if (digitRepeats.length > 500) digitRepeats.shift(); scheduleDR(); }
    else if (m.type === 'tick') { if (candles.length && candles[candles.length - 1].t === m.candle.t) candles[candles.length - 1] = m.candle; if (!fastMode) draw(); }
    else if (m.type === 'signal') { lastSig = m.sig; showSignal(m.sig); const b = $('sigbadge'); b.textContent = m.sig.dir ? 'Signal: ' + (m.sig.label || m.sig.dir) : 'No signal'; b.className = m.sig.dir || ''; }
    else if (m.type === 'evenodd-ai') { const r = m.result || {}; $('eo-ai-status').textContent = r.ok ? 'READY · ' + r.label + ' · confidence ' + r.confidence.toFixed(1) + '% · walk-forward accuracy ' + r.accuracy.toFixed(1) + '% (' + r.tested + ' tests)' : 'NO TRADE · ' + (r.reason || 'waiting for data') + (r.accuracy != null ? ' · validation ' + r.accuracy.toFixed(1) + '%' : ''); }
    else if (m.type === 'result') { const tr = m.trade || {}; advancePaper(!!m.won, +m.profit || 0, tr); const outcome = m.won ? 'WIN' : 'LOSS'; outcomeSequence.push(outcome); outcomeSequence = outcomeSequence.slice(-40); sessionHistory.push({ outcome, profit: +m.profit || 0, time: Date.now(), trade: { label: tr.label, dir: tr.dir, stake: tr.stake, payout: tr.payout, id: tr.id, mode: tr.mode, paper: tr.paper, kind: tr.kind, entryQ: tr.entryQ, exitQ: tr.exitQ, startEpoch: tr.startEpoch, exitEpoch: tr.exitEpoch, path: tr.path } }); if (sessionHistory.length > 300) sessionHistory[sessionHistory.length - 301].trade.path = null; updateSequenceCounter(outcome, tr); renderSequence(); recent.unshift({ label: tr.label || tr.dir || 'Trade', up: tr.up !== false && tr.dir !== 'PUT', stake: tr.stake || 0, profit: +m.profit, live: tr.mode === 'live', time: new Date().toTimeString().slice(0, 8) }); recent = recent.slice(0, 50); renderRecent(); marks.push({ t: Math.floor(Date.now() / 1000), won: m.won }); marks = marks.slice(-40); tgSendTradeResult(m, tr); }
    else if (m.type === 'stopped') { activeMarket = null; $('scanline').textContent = ''; $('sigchip').hidden = true; $('sigchip').dataset.k = ''; $('start').disabled = false; $('stop').disabled = true; startLabel(); lockInputs(false); tgSessionSummary('Session ended' + (m.reason ? ' · ' + m.reason : '')); render(); }
  }
  function lockInputs(on) { document.querySelectorAll('#token,#remember,#appid,#acctid,#endpoint,#livetoken,#liveacct').forEach(e => { e.disabled = on; }); setTimeout(updateTypeUI, 0); }
  const START_TEXT = $('start').textContent;
  function startLabel() { $('start').textContent = bot && bot.running ? (bot.paused ? '▶ RESUME BOT' : '⏸ PAUSE BOT') : START_TEXT; }
  async function start() {
    if (!bot) return false; const c = config(), err = validate(c); if (err) { log(err, 'warn'); return false; }
    if (isReal && !$('realok').checked) { log('Real-money account: tick the confirmation box first.', 'warn'); return false; }
    if (c.accountSwitch === 'live-demo-cycle') {
      const cyclePrompt = c.realLive
        ? 'Start the Live → Demo cycle with REAL LIVE money?\\n\\nThe Live state will trade your connected REAL LIVE account. After ' + c.cycleLiveLosses + ' consecutive Live losses the bot switches to Demo. After ' + c.cycleDemoWins + ' consecutive Demo wins' + (c.cycleDemoLosses > 0 ? ' (or ' + c.cycleDemoLosses + ' consecutive Demo losses)' : '') + ' it switches back to Live. Real-money losses are possible.'
        : 'Start the Live → Demo cycle in PAPER LIVE?\\n\\nPaper LIVE is virtual: no real money and no Live account needed. Its trades run on your Demo account and are counted as virtual Live trades (profit/loss, stake, Martingale). After ' + c.cycleLiveLosses + ' consecutive Paper-Live losses the bot switches to Demo; Demo results do not count toward Paper LIVE. After ' + c.cycleDemoWins + ' consecutive Demo wins' + (c.cycleDemoLosses > 0 ? ' (or ' + c.cycleDemoLosses + ' consecutive Demo losses)' : '') + ' it returns to Paper LIVE and continues the Martingale.';
      if (!confirm(cyclePrompt)) return false;
    }
    if (isReal && !confirm('Start the bot on your REAL account?\n\nStake ' + c.recovery.stake + ', recovery ' + c.recovery.method + ' (max stake ' + (c.recovery.maxStake || 'none') + '), stop-loss ' + (c.limits.stopLoss || 'NONE') + '.')) return false;
    $('start').disabled = true; marks = []; outcomeSequence = []; sessionHistory = []; digitRepeats = []; renderDigitRepeats(); outcomeLast = null; currentSequenceCount = 0; highestSequenceCount = 0; sequenceLossRun = 0; sequenceThresholdCounted = false; resetTgTotals(); lastDailyReportDate = new Date().toLocaleDateString(); resetPaper(); renderSequence();
    try { await bot.start(c); paper.mode = bot.mode || 'demo'; renderSequence(); if (bot.isPaper()) { const ac = $('acct'); ac.textContent = 'PAPER LIVE'; ac.className = 'pill demo'; } $('stop').disabled = false; $('start').disabled = false; startLabel(); lockInputs(true); save(); if (N.reportPnl) N.reportPnl(bot.stats.pnl || 0, !!bot.running); tgSessionSummary('Bot started'); return true; } catch (e) { log('Could not start: ' + e.message, 'err'); $('start').disabled = false; return false; }
  }
  $('aiconfidence').addEventListener('input', save); $('entrydelay').addEventListener('change', () => { save(); if (bot && bot.running) bot.updateCfg(config()); }); ['eo-lookback','eo-validation','eo-minaccuracy','eo-minconfidence'].forEach(id => $(id).addEventListener('input', () => { save(); if (bot && bot.running && bot.cfg && bot.cfg.tradeType === 'evenodd' && bot.cfg.side === 'ai') bot.updateCfg(config()); })); $('ttype').addEventListener('change', () => { updateTypeUI(); save(); }); $('digitmode').addEventListener('change', () => { updateTypeUI(); save(); }); $('dualmode').addEventListener('change', () => { updateTypeUI(); save(); }); ['dover', 'dunder', 'dhigh', 'dlow'].forEach(id => $(id).addEventListener('input', updateTypeUI)); $('connect').onclick = connect; $('start').onclick = () => { if (bot && bot.running) { if (bot.paused) bot.resume(); else bot.pause(); startLabel(); } else start(); }; $('stop').onclick = () => bot && bot.stop('stopped by you');
  $('opensecond').onclick = () => N.openSecond ? N.openSecond() : log('Second windows are available in the desktop app.', 'warn');
  $('startboth').onclick = async () => {
    if (pairState.show) {
      if (bot && bot.running) await bot.stop('stopped by STOP BOTH');
      if (N.stopBoth) N.stopBoth();
      return;
    }
    if (!bot || !bot.running) { const ok = await start(); if (!ok) return; }
    if (N.startBoth) N.startBoth();
    if (N.reportPnl && bot) N.reportPnl(bot.stats.pnl || 0, !!bot.running);
  };
  if (N.onStartBoth) N.onStartBoth(() => { if (!bot || bot.running) return; start(); });
  if (N.onStopBoth) N.onStopBoth(() => { if (bot && bot.running) bot.stop('stopped by STOP BOTH'); });
  if (N.onPairState) N.onPairState(applyPairState);
  if (N.onPairDirection) N.onPairDirection(direction => { if (bot && typeof bot.setPeerDirection === 'function') bot.setPeerDirection(direction); });
  function applyPairState(state) {
    pairState = state || pairState;
    const visible = !!pairState.show, total = Number(pairState.total) || 0;
    const title = $('combined-title'), titleValue = $('combined-title-value'), score = $('combined-score'), scoreValue = $('combined-score-value'), btn = $('startboth');
    if (title) title.hidden = !visible;
    if (score) score.hidden = !visible;
    [titleValue, scoreValue].forEach(el => { if (el) { el.textContent = (total >= 0 ? '+' : '') + total.toFixed(2); el.className = total > 0 ? 'pos' : total < 0 ? 'neg' : ''; } });
    if (btn) { btn.textContent = visible ? '■ STOP BOTH' : '▶ START BOTH'; btn.className = visible ? 'btn stop' : 'lime'; btn.title = visible ? 'Stop trading in both windows immediately' : 'Start trading in both configured windows'; }
  }
  if (N.reportPnl) setInterval(() => { if (bot && bot.stats) N.reportPnl(bot.stats.pnl || 0, !!bot.running); }, 1000);
  $('tgtest').onclick = async () => { const r = await N.telegram($('tgtoken').value.trim(), 'sendMessage', { chat_id: $('tgchat').value.trim(), text: 'Deap Ai Deriv Bot: test message ✅' }); log(r.ok ? 'Telegram test sent.' : 'Telegram: ' + r.error, r.ok ? 'ok' : 'warn'); };
  $('tgfind').onclick = async () => { const r = await N.telegram($('tgtoken').value.trim(), 'getUpdates', {}); if (!r.ok) return log('Telegram: ' + r.error, 'warn'); const u = (r.result || []).reverse().find(x => x.message && x.message.chat); if (u) { $('tgchat').value = u.message.chat.id; save(); log('Chat ID found: ' + u.message.chat.id, 'ok'); } else log('Send "hi" to your bot in Telegram, then try again.', 'warn'); };
  let liveT; function applyLive() { clearTimeout(liveT); liveT = setTimeout(() => { if (!bot) return; if (!bot.running) { bot.observe(config()); return; } const c = config(), err = validate(c); if (err) return log('Change not applied: ' + err, 'warn'); if (c.realLive && !(bot.cfg && bot.cfg.realLive) && !confirm('Switch to Live (real money) → Demo now? The next Live-state trade uses REAL money.')) { $('switchmode').value = 'live-demo-cycle'; updateSwitchUI(); save(); return applyLive(); } bot.updateCfg(c); }, 700); }
  $('liveconnect').onclick = connectLive; $('switchmode').addEventListener('change', () => { updateSwitchUI(); save(); applyLive(); }); $('rmethod').addEventListener('change', updateRec); $('rmartmode').addEventListener('change', updateRec); document.addEventListener('input', updateRec); document.addEventListener('change', updateRec);
  ['patdirect', 'patcounter'].forEach(id => $(id).addEventListener('input', updateTypeUI));
  document.addEventListener('input', save); document.addEventListener('change', save); document.addEventListener('input', applyLive); document.addEventListener('change', applyLive);
  const syncLP = () => { $('lpsec').disabled = !$('lptime').checked; $('dlpsec').disabled = !$('dlptime').checked; }; document.addEventListener('change', syncLP);
  load().then(() => { syncLP(); log('Welcome. Connect with a DEMO token and let it run for a while before risking real money.'); draw(); window.__ready = true; });
  window.__rdb = { get anim() { return A; }, config, connect, onBot, get bot() { return bot; }, get client() { return client; }, get isReal() { return isReal; }, get lastErr() { return lastErr; }, get balance() { return balance; } };
  $('seq-list').addEventListener('scroll', () => { const s = $('seq-list'); chipsStick = s.scrollTop + s.clientHeight >= s.scrollHeight - 30; }, { passive: true });
  $('seq-list').addEventListener('click', e => { const b = e.target.closest('.seq-chip'); if (b) showTradeDetail(+b.dataset.i); });
})();
