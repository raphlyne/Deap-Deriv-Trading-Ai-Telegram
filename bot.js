// The trading bot: candle-close entries on a Deriv symbol, one trade at a time, with recovery, cooldown and hard limits.
(function (root) {
  const S = typeof module !== 'undefined' && module.exports ? require('./strategy.js') : root.RafStrategy;
  // Tick-driven = trades start on every tick (digit types, accumulators, and Rise/Fall with a tick expiry). No candles, no signals.
  // Follow forecast = Rise/Fall (any expiry) that forecasts the price over the chosen expiry and opens the forecast direction.
  const forecastMode = c => (c.tradeType || 'risefall') === 'risefall' && c.side === 'forecast';
  // Follow last digit: Even/Odd side follows the parity of the last digit; Match/Differ trades the last digit itself.
  const followLastMode = c => ((c.tradeType === 'evenodd' && c.side === 'last') || (c.tradeType === 'matchdiff' && c.digitMode === 'last'));
  const tickDriven = c => ((c.tradeType || 'risefall') !== 'risefall') || c.durationUnit === 't' || forecastMode(c);
  // Signal mode = Rise/Fall that follows the detected trend (EMA / RSI / candle). Always on for seconds/minutes expiry; optional for tick expiry (Side = Follow signals).
  const sigMode = c => (c.tradeType || 'risefall') === 'risefall' && !forecastMode(c) && (c.durationUnit !== 't' || c.side === 'signal');
  // Follow tick direction = Rise/Fall with a tick expiry that copies the direction of every tick (up -> RISE, down -> FALL; optional counter = the opposite).
  const STEPS = ['stpRNG', 'stpRNG2', 'stpRNG3', 'stpRNG4', 'stpRNG5'], STEP_NAMES = { stpRNG: 'Step Index 100', stpRNG2: 'Step Index 200', stpRNG3: 'Step Index 300', stpRNG4: 'Step Index 400', stpRNG5: 'Step Index 500' }, isSteps = s => STEPS.includes(s);
  const followTick = c => (c.tradeType || 'risefall') === 'risefall' && c.durationUnit === 't' && c.side === 'tick';
  const isRateLimit = e => { const code = String(e && e.code || '').toLowerCase(), msg = String(e && e.message || '').toLowerCase(); return code.includes('rate') || msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('request limit'); };
  class Bot {
    constructor(client, notify) {
      this.c = client; this.n = notify || (() => {}); this.running = false; this.candles = []; this.cur = null; this.open = null; this.busy = false; this.sym = null; this.switching = false; this.scanOn = false; this.buf = {}; this.pips = {}; this.scanSubs = {}; this.scanBad = new Set(); this.stepLossRun = 0; this.stepTried = new Set();
      this.stats = this.freshStats(); this.peerDirection = null; this.crossDirRemaining = 0; this.lastTradePlan = null; this.lastTradeSignal = null; this.pendingCandleClose = false;
      this.c.handle('ohlc', m => this.onOhlc(m.ohlc)); this.c.handle('tick', m => this.onTick(m.tick)); this.sinceClose = 0; this.altFlip = false; this.ticks = []; this.lastTickUiAt = 0; this.fastUi = false; this.watching = false; this.watchQ = Promise.resolve(); this.pip = 2; this.live = null; this.mode = 'demo'; this.c.handle('proposal_open_contract', m => this.onContract(m.proposal_open_contract, m.subscription && m.subscription.id));
    }
    setPeerDirection(direction) { if (!['CALL', 'PUT'].includes(direction)) return; this.peerDirection = direction; if (this.running && !this.open && !this.busy && !tickDriven(this.cfg || {})) this.next(); }
    freshStats() { return { trades: 0, wins: 0, losses: 0, pnl: 0, pnlDemo: 0, pnlLive: 0, pnlPaper: 0, demoRun: 0, demoLossRun: 0, liveRun: 0, lossRun: 0, lossRunAmt: 0, maxLossRun: 0, maxLossRunAmt: 0, winRun: 0, maxWinRun: 0, streak: 0, step: 0, rs: S.freshRide(), recoveryLive: { step: 0, rs: S.freshRide() }, recoveryDemo: { step: 0, rs: S.freshRide() }, legRec: { all: this.freshLegRec(), live: this.freshLegRec(), demo: this.freshLegRec() }, cooldownUntil: 0, peak: 0 }; }
    // Even + Odd pair: each leg (a = EVEN, b = ODD) has its own recovery state (step for Martingale/Fibonacci/Paroli, rs for Win-Ride).
    freshLegRec() { return { a: { step: 0, rs: S.freshRide() }, b: { step: 0, rs: S.freshRide() } }; }
    legRecKey(mode) { return this.cfg && this.cfg.accountSwitch === 'live-demo-cycle' ? (mode || this.mode) : 'all'; }
    legStakes() {
      const lr = this.cfg.legRecovery || {}, st = this.stats.legRec[this.legRecKey()], out = {};
      ['a', 'b'].forEach(k => { const rc = lr[k] || this.cfg.recovery, s = st[k];
        if (rc.method === 'winride') { const r = S.rideStake(rc, s.rs, null); out[k] = { stake: r.stake, kind: r.kind }; }
        else out[k] = { stake: S.nextStake(rc, s.step), kind: s.step > 0 ? 'recovery' : 'base' }; });
      return out;
    }
    // Keep Live and Demo recovery progress independent during the Live → Demo cycle. Demo results must never erase or advance Live Martingale.
    recoveryState(mode) { if (this.cfg && this.cfg.accountSwitch === 'live-demo-cycle') return mode === 'live' ? this.stats.recoveryLive : this.stats.recoveryDemo; return this.stats; }
    syncRecoveryDisplay() { const r = this.recoveryState(this.mode); this.stats.step = r.step; this.stats.rs = r.rs; }
    // Attach a dedicated settlement stream to the exact contract as soon as the buy is confirmed.
    async subscribeContract(o) {
      if (!o || this.open !== o) return;
      const tc = this.clientFor(o.mode, o.paper), targets = o.pair ? o.legs.filter(x => !x.done) : [o];
      try {
        await Promise.all(targets.map(async x => {
          const r = await tc.send({ proposal_open_contract: 1, contract_id: x.id, subscribe: 1 }, 10000);
          const sid = r && r.subscription && r.subscription.id;
          if (sid && this.open === o && !x.done) x.subId = sid;
          else if (sid) tc.send({ forget: sid }).catch(() => {});
        }));
        if (this.open === o) {
          o.streamReadyAt = Date.now();
          this.log('Contract result stream active [subscription ' + (o.streamReadyAt - o.buyAcceptedAt) + ' ms after buy].', 'info');
        }
      } catch (e) {
        if (this.open === o) this.log('Contract result stream could not start: ' + e.message + '. Safety checks remain active.', 'warn');
      }
    }
    // After reconnect, the old socket subscription no longer exists. Recreate it immediately.
    async resync(mode) {
      const o = this.open; if (!this.running || !o || (mode && o.mode !== mode)) return;
      o.subId = null; if (o.pair) o.legs.forEach(x => { x.subId = null; }); o.last = Date.now(); o.lastPollAt = 0;
      await this.subscribeContract(o);
      if (this.open === o) this.log('Reconnected - open contract stream restored.', 'info');
    }
    // Safety net: only poll when the push stream has gone quiet. This is not the normal result path.
    watch() {
      const o = this.open, now = Date.now();
      if (!this.running || !o || o.polling || now - (o.last || o.start) < 6000 || now - (o.lastPollAt || 0) < 5000) return;
      o.polling = true; o.lastPollAt = now;
      const tc = this.clientFor(o.mode, o.paper), ids = o.pair ? o.legs.filter(x => !x.done).map(x => x.id) : [o.id];
      Promise.all(ids.map(id => tc.send({ proposal_open_contract: 1, contract_id: id }, 8000).catch(() => {}))).finally(() => {
        if (this.open === o) o.polling = false;
      });
    }
    // Optional second connection to the live (real-money) account. It is only used after N losses in a row on demo.
    setLive(client) {
      this.live = client;
      if (client) client.handle('proposal_open_contract', m => this.onContract(m.proposal_open_contract, m.subscription && m.subscription.id));
      // Returning from DEMO to (paper) LIVE never waits for a Live connection any more, so there is nothing to catch up on here.
      if (client && this.running && this.cfg && this.cfg.accountSwitch === 'live-demo-cycle') this.log(this.cfg.realLive === true ? 'Real LIVE account connected and authorised. Live-state trades from the next trade on will use REAL money.' : 'Live account connected, but not authorised for the cycle yet. Paper LIVE keeps running on the Demo account (no real money).', 'warn');
    }
    // Manual switch (Go live button): trade on the live account from the next trade on, and stay there until switched back.
    goLive() {
      if (!this.live) return false; const st = this.stats, cfg = this.cfg || {}, cont = cfg.liveStake === 'continue';
      this.manualLive = true; this.mode = 'live'; st.demoRun = 0; st.demoLossRun = 0; st.liveRun = 0; if (!cont) { st.step = 0; st.rs = S.freshRide(); }
      this.log('SWITCHED TO LIVE. ' + (this.open && this.open.mode === 'demo' ? 'The open demo trade finishes on demo; the ' : 'The ') + 'next trade uses REAL money, ' + (cont ? 'continuing step ' + st.step : 'starting at the base stake') + '.', 'warn');
      this.n({ type: 'mode', mode: 'live', manual: true, liveId: this.live.account && this.live.account.loginid }); this.emitStats(); this.next(); return true;
    }
    // Pause keeps the session (totals, recovery step, open trade); it only holds back new orders.
    pause() { if (!this.running || this.paused) return false; this.paused = true; this.pendingCandleClose = false; this.disarm(); this.log('Bot paused. An open trade still finishes; no new trade until you resume.', 'warn'); this.emitStats(); return true; }
    resume() { if (!this.running || !this.paused) return false; this.paused = false; this.usedSeq = -1; this.log('Bot resumed.', 'ok'); this.emitStats(); this.next(); return true; }
    goDemo() {
      const st = this.stats; this.manualLive = false; this.mode = 'demo'; st.demoRun = 0; st.demoLossRun = 0; st.liveRun = 0;
      this.log('Back to DEMO. The next trade is on the demo account.', 'ok'); this.n({ type: 'mode', mode: 'demo', manual: true }); this.emitStats(); this.next();
    }
    // PAPER LIVE: in the Live → Demo cycle the 'live' state is a virtual account. It never needs a real Live connection.
    // Its orders run on the connected DEMO account (no real money). Real Live is used only when a Live account is connected
    // AND explicitly authorised (cfg.realLive === true, set by the UI from the REAL-money confirmation box).
    realLiveOn() { return !!(this.live && this.cfg && !(this.cfg.accountSwitch === 'demo-paper' && !this.manualLive) && (this.cfg.accountSwitch !== 'live-demo-cycle' || this.cfg.realLive === true)); }
    paperOn() { return !!(this.cfg && (this.cfg.accountSwitch === 'live-demo-cycle' || this.cfg.accountSwitch === 'demo-paper')); }
    isPaper() { return this.paperOn() && this.mode === 'live' && !this.realLiveOn(); }
    clientFor(mode, paper) { return mode === 'live' && !paper && this.live ? this.live : this.c; }
    log(t, kind) { this.n({ type: 'log', text: t, kind: kind || 'info' }); }
    emitStats() { this.n({ type: 'stats', stats: this.stats, open: this.open, mode: this.mode }); }
    async start(cfg) {
      this.usedSeq = -1; this.usedAccuSeq = -1; this.followState = null; this.followSeq = -1; this.patPos = 0; this.crossDirRemaining = 0; this.crossDirectionWaitLogged = false; this.lastTradePlan = null; this.lastTradeSignal = null; this.pendingCandleClose = false;
      if (this.running) return; await this.watchQ.catch(() => {});
      const prev = this.cfg, reuse = !this.sym && this.watching && prev && prev.symbol === cfg.symbol && sigMode(prev) === sigMode(cfg) && (!sigMode(cfg) || prev.granularity === cfg.granularity);
      this.cfg = cfg; this.running = true; this.paused = false; this.wonTick = 0; this.sym = null; this.switching = false; this.stepLossRun = 0; this.stepTried = new Set(); this.sinceClose = 0; this.altFlip = false; this.digit09Flip = false; if (cfg.accountSwitch === 'live-demo-cycle') { this.manualLive = false; } this.mode = cfg.accountSwitch === 'live-demo-cycle' ? 'live' : (this.manualLive && this.live ? 'live' : 'demo'); if (this.mode === 'demo') this.manualLive = false; clearInterval(this.wd); this.wd = setInterval(() => this.watch(), 1000); if (this.wd && this.wd.unref) this.wd.unref(); this.stats = this.freshStats(); this.syncRecoveryDisplay();
      if (!reuse) { // streams are already live (watching) when the market did not change - no waiting
        await this.unsub(); this.candles = []; this.cur = null; this.ticks = [];
        try { await this.subscribe(); } catch (e) { this.running = false; this.watching = false; throw e; }
      }
      this.watching = true; if (this.stepOn()) this.startScan();
      this.disarm(); if (+cfg.entryDelay > 0) { await this.measurePing(); await this.measurePing(); clearInterval(this.pingTimer); this.pingTimer = setInterval(() => this.measurePing(), 10000); if (this.pingTimer.unref) this.pingTimer.unref(); this.log('Entry delay ' + (+cfg.entryDelay).toFixed(1) + 's: every trade is bought at that point of Deriv’s second (ping ' + (this.rtt == null ? 'unknown' : this.rtt + ' ms') + ').', 'info'); }
      this.log('Bot started on ' + cfg.symbol + (this.mode === 'live' ? (this.isPaper() ? ' (PAPER LIVE - virtual Live trades run on the Demo account, no real money)' : ' (LIVE account)') : '') + ' - ' + (forecastMode(cfg) ? 'Rise/Fall following the FORECAST: on every tick the price is forecast over the ' + cfg.duration + cfg.durationUnit + ' expiry; trades open in the forecast direction when confidence is at least ' + (cfg.forecastMinConf || 55) + '%.' : tickDriven(cfg) ? (cfg.tradeType === 'evenodd' && cfg.side === 'ai' ? 'Even/Odd AI, 1-tick contracts; trades only when walk-forward accuracy and confidence pass.' : sigMode(cfg) ? 'Rise/Fall (' + cfg.duration + ' tick), trades on every tick in the direction of the signals (' + cfg.signal.methods.join(' + ') + ' on ' + cfg.granularity / 60 + 'm candles).' : this.typeName() + ', trades on every tick (no signals, no candles).') : 'Rise/Fall (' + cfg.granularity / 60 + 'm candles). Waiting for the next candle close.'), 'ok'); this.emitStats();
    }
    async unsub() {
      const a = this.subId, b = this.tickSubId; this.subId = this.tickSubId = null;
      if (a) await this.c.send({ forget: a }).catch(() => {}); if (b) await this.c.send({ forget: b }).catch(() => {});
    }
    // Read the market (chart, ticks, signals) from the moment you connect, without trading. Start then takes over the same streams.
    observe(cfg) {
      if (this.running) return this.updateCfg(cfg);
      const prev = this.cfg; this.cfg = cfg; const key = c => c.symbol + '|' + (sigMode(c) ? c.granularity : 0);
      if (this.watching && prev && key(prev) === key(cfg) && sigMode(prev) === sigMode(cfg)) return Promise.resolve();
      this.watchQ = this.watchQ.then(async () => {
        if (this.running) return; await this.unsub(); this.candles = []; this.cur = null; this.ticks = []; this.watching = true;
        try { await this.subscribe(); this.log('Watching ' + this.cfg.symbol + ' - the chart is live (no trades until you press START).', 'info'); }
        catch (e) { this.watching = false; this.log('Could not read the market: ' + e.message, 'err'); }
      });
      return this.watchQ;
    }
    preview() { const c = this.cfg; if (!c || !sigMode(c) || !c.signal || !c.signal.methods.length) return; this.n({ type: 'signal', sig: S.signal(this.candles.concat(this.cur ? [this.cur] : []), c.signal) }); }
    // Settings can be changed while the bot runs. Market/candle/type-mode changes re-subscribe; everything else applies from the next trade.
    updateCfg(cfg) {
      const old = this.cfg; if (!old || JSON.stringify(old) === JSON.stringify(cfg)) return; this.cfg = cfg;
      if (this.running && cfg.accountSwitch === 'live-demo-cycle' && old.accountSwitch !== 'live-demo-cycle') { this.manualLive = false; this.mode = 'live'; this.stats.liveRun = 0; this.stats.demoRun = 0; this.stats.demoLossRun = 0; this.syncRecoveryDisplay(); this.log('Live → Demo cycle enabled. The next trade is ' + (this.isPaper() ? 'PAPER LIVE (virtual, runs on the Demo account).' : 'LIVE (real money).'), 'warn'); this.n({ type: 'mode', mode: 'live', paper: this.isPaper(), liveId: this.live && this.live.account && this.live.account.loginid }); }
      // Changing the switching strategy mid-session must never turn a virtual Live state into real-money trading.
      if (old.accountSwitch !== cfg.accountSwitch && cfg.accountSwitch !== 'live-demo-cycle' && this.mode === 'live' && !this.manualLive) { this.mode = 'demo'; this.stats.demoRun = 0; this.stats.liveRun = 0; this.n({ type: 'mode', mode: 'demo' }); }
      const tm = tickDriven;
      if (old.entryDelay !== cfg.entryDelay || old.symbol !== cfg.symbol) { this.disarm(); this.lags = []; }
      if (this.running && +cfg.entryDelay > 0 && !(+old.entryDelay > 0)) { this.measurePing(); clearInterval(this.pingTimer); this.pingTimer = setInterval(() => this.measurePing(), 10000); if (this.pingTimer.unref) this.pingTimer.unref(); }
      if (this.running && (old.symbol !== cfg.symbol || old.granularity !== cfg.granularity || tm(old) !== tm(cfg) || sigMode(old) !== sigMode(cfg))) this.resubscribe();
      else if (this.running) { if (this.stepOn() && !this.scanOn) this.startScan(); else if (!this.stepOn() && this.scanOn) this.stopScan(true); }
      if (this.mode === 'live' && !this.manualLive && cfg.accountSwitch !== 'live-demo-cycle' && !(cfg.liveAfter > 0)) { this.mode = 'demo'; this.stats.demoRun = 0; this.stats.liveRun = 0; this.log('Live switching turned off - next trade is on DEMO.', 'warn'); this.n({ type: 'mode', mode: 'demo' }); }
      this.log('Settings updated - they apply from the next trade.', 'info'); this.emitStats();
    }
    async resubscribe() {
      if (this.resub) return; this.resub = true;
      try { if (this.subId) await this.c.send({ forget: this.subId }).catch(() => {}); if (this.tickSubId) await this.c.send({ forget: this.tickSubId }).catch(() => {}); this.subId = this.tickSubId = null; this.candles = []; this.cur = null; this.ticks = []; await this.stopScan(false); await this.subscribe(); this.log('Now watching ' + this.cfg.symbol + '.', 'ok'); if (this.running && this.stepOn()) this.startScan(); }
      catch (e) { this.log('Could not switch market: ' + e.message, 'err'); }
      finally { this.resub = false; }
    }
    async subscribe() {
      const tickMode = tickDriven(this.cfg);
      const sm = sigMode(this.cfg);
      if (sm) { // candles are only needed when Rise/Fall follows signals
        const g = this.cfg.granularity;
        const r = await this.c.send({ ticks_history: this.cfg.symbol, adjust_start_time: 1, count: 120, end: 'latest', style: 'candles', granularity: g, subscribe: 1 });
        this.candles = (r.candles || []).map(k => ({ t: k.epoch, open: +k.open, high: +k.high, low: +k.low, close: +k.close }));
        this.cur = this.candles.pop() || null; // last one is still forming
        if (r.subscription) this.subId = r.subscription.id;
      }
      try { const h = await this.c.send({ ticks_history: this.cfg.symbol, count: 2000, end: 'latest', style: 'ticks' }); if (h.history && h.history.prices) { this.ticks = h.history.prices.map((q, i) => ({ t: h.history.times[i], q: +q })); if (h.pip_size != null) this.pip = +h.pip_size; } } catch (_) {}
      try { const t = await this.c.send({ ticks: this.cfg.symbol, subscribe: 1 }); if (t.subscription) this.tickSubId = t.subscription.id; } catch (e) { if (tickMode) throw e; }
      this.n({ type: 'ticks', ticks: this.ticks, pip: this.pip });
      if (sm) this.n({ type: 'candles', candles: this.candles.concat(this.cur ? [this.cur] : []) });
    }
    // ---------- Steps market switching ----------
    // While the bot runs on a Steps index it keeps ALL Steps markets streaming (the scan). After N losses in a row on your own (home) market
    // it jumps to the best other Steps market; if that one loses too it hops to the next best, until one wins, then it returns home.
    activeSym() { return this.sym || (this.cfg && this.cfg.symbol); }
    stepOn() { const c = this.cfg; return !!(c && c.stepSwitch && isSteps(c.symbol)); }
    bufPush(s, t) { const b = this.buf[s] || (this.buf[s] = []); b.push({ t: t.epoch, q: +t.quote }); if (b.length > 700) b.splice(0, 100); if (t.pip_size != null) this.pips[s] = +t.pip_size; }
    // Trend strength of the last 40 ticks, 0-100: |up ticks - down ticks| / ticks. Steps indices move one fixed step per tick, so this is comparable across all five markets.
    scanScores() {
      return STEPS.filter(s => !this.scanBad.has(s)).map(s => { const b = this.buf[s] || [], n = Math.min(40, b.length - 1); if (n < 20) return { sym: s, score: null }; let up = 0, dn = 0; for (let i = b.length - n; i < b.length; i++) { const d = b[i].q - b[i - 1].q; if (d > 0) up++; else if (d < 0) dn++; } return { sym: s, score: Math.round(Math.abs(up - dn) / n * 100) }; });
    }
    pickMarket(exclude) {
      const rows = this.scanScores().filter(r => r.score != null && !exclude.has(r.sym)); if (!rows.length) return null;
      const top = Math.max(...rows.map(r => r.score)), best = rows.filter(r => r.score === top); return best[Math.floor(Math.random() * best.length)].sym; // ties: random
    }
    async startScan() {
      if (this.scanOn || !this.stepOn()) return; this.scanOn = true; const home = this.cfg.symbol; this.buf = {}; this.pips = {}; this.scanBad = new Set(); this.scanSubs = {};
      await Promise.all(STEPS.map(async sym => {
        if (sym !== home) { try { const t = await this.c.send({ ticks: sym, subscribe: 1 }); if (t.subscription) { if (this.scanOn) this.scanSubs[sym] = t.subscription.id; else this.c.send({ forget: t.subscription.id }).catch(() => {}); } } catch (e) { this.scanBad.add(sym); return; } } // the home market already streams on the main subscription
        try { const h = await this.c.send({ ticks_history: sym, count: 600, end: 'latest', style: 'ticks' }); if (h.history && h.history.prices && this.scanOn) { const hist = h.history.prices.map((q, i) => ({ t: h.history.times[i], q: +q })), last = hist.length ? hist[hist.length - 1].t : 0; this.buf[sym] = hist.concat((this.buf[sym] || []).filter(x => x.t > last)); if (h.pip_size != null) this.pips[sym] = +h.pip_size; } } catch (_) {}
      }));
      if (this.scanOn) this.log('Scanning the Steps markets (' + STEPS.filter(s => !this.scanBad.has(s)).map(s => STEP_NAMES[s]).join(', ') + '). After ' + this.cfg.stepLosses + ' loss' + (this.cfg.stepLosses > 1 ? 'es' : '') + ' in a row on ' + STEP_NAMES[home] + ' the bot jumps to the best market, hops again after each loss, and comes back home after a win.', 'ok');
    }
    async stopScan(revert) {
      if (revert && this.sym) this.switchStep(this.cfg.symbol, 'market switching stopped'); // put the chart and trades back on the home market first
      const subs = this.scanSubs || {}; this.scanSubs = {}; this.scanOn = false; this.buf = {}; this.sym = null; this.stepLossRun = 0; this.stepTried = new Set();
      Object.values(subs).forEach(id => this.c.send({ forget: id }).catch(() => {}));
    }
    stepAfterResult(won) {
      if (!this.stepOn() || !this.scanOn) return; const cfg = this.cfg, home = cfg.symbol, cur = this.activeSym();
      if (cur === home) {
        this.stepLossRun = won ? 0 : (this.stepLossRun || 0) + 1;
        if (!won && this.stepLossRun >= cfg.stepLosses) { this.stepTried = new Set([home]); const to = this.pickMarket(this.stepTried); if (to) this.switchStep(to, this.stepLossRun + ' loss' + (this.stepLossRun > 1 ? 'es' : '') + ' in a row on ' + STEP_NAMES[home]); else this.log('Market switch skipped: the other Steps markets are not ready yet.', 'warn'); }
      } else if (won) { this.switchStep(home, 'won on ' + STEP_NAMES[cur] + ' - back to your market'); this.stepLossRun = 0; this.stepTried = new Set(); }
      else { this.stepTried.add(cur); let to = this.pickMarket(this.stepTried); if (!to) { this.stepTried = new Set([cur]); to = this.pickMarket(this.stepTried); } if (to) this.switchStep(to, 'lost on ' + STEP_NAMES[cur]); }
    }
    switchStep(sym, why) {
      if (!sym || sym === this.activeSym()) return; const from = this.activeSym(), home = this.cfg.symbol; this.sym = sym === home ? null : sym;
      this.ticks = (this.buf[sym] || []).slice(); this.tickSeq = (this.tickSeq || 0) + 1; this.usedSeq = this.tickSeq; this.usedAccuSeq = this.tickSeq; if (this.pips[sym] != null) this.pip = this.pips[sym]; // wait for a fresh tick of the new market
      this.log('MARKET SWITCH: ' + (STEP_NAMES[from] || from) + ' → ' + (STEP_NAMES[sym] || sym) + ' (' + why + ')', 'warn');
      this.n({ type: 'market', symbol: sym, home, from, why, name: STEP_NAMES[sym] || sym }); this.n({ type: 'ticks', ticks: this.ticks, pip: this.pip });
      if (sigMode(this.cfg)) this.loadCandlesFor(sym);
    }
    async loadCandlesFor(sym) { // candle signals need that market's candles: no trade is placed until they are loaded (about a second)
      this.switching = true;
      try {
        if (this.subId) await this.c.send({ forget: this.subId }).catch(() => {}); this.subId = null; this.candles = []; this.cur = null;
        const r = await this.c.send({ ticks_history: sym, adjust_start_time: 1, count: 120, end: 'latest', style: 'candles', granularity: this.cfg.granularity, subscribe: 1 });
        this.candles = (r.candles || []).map(k => ({ t: k.epoch, open: +k.open, high: +k.high, low: +k.low, close: +k.close })); this.cur = this.candles.pop() || null; if (r.subscription) this.subId = r.subscription.id;
        this.n({ type: 'candles', candles: this.candles.concat(this.cur ? [this.cur] : []) });
      } catch (e) { this.log('Could not load candles for ' + sym + ': ' + e.message, 'err'); }
      finally { this.switching = false; }
    }
    async stop(reason) {
      if (!this.running) return; this.running = false; this.paused = false; this.disarm(); clearInterval(this.pingTimer); clearInterval(this.wd); // market streams stay on (watching)
      if (this.scanOn) this.stopScan(true); // back to your own market, scan streams off
      this.log('Bot stopped' + (reason ? ': ' + reason : '') + '.', reason ? 'warn' : 'info'); this.emitStats(); this.n({ type: 'stopped', reason });
    }
    onOhlc(o) {
      const osym = o && (o.underlying_symbol || o.symbol); if (!(this.running || this.watching) || !o || (osym && osym !== this.activeSym())) return;
      const k = { t: +o.open_time, open: +o.open, high: +o.high, low: +o.low, close: +o.close };
      if (this.cur && k.t > this.cur.t) { this.candles.push(this.cur); if (this.candles.length > 300) this.candles.shift(); this.cur = k; this.n({ type: 'candles', candles: this.candles.concat([k]) }); if (this.running && !tickDriven(this.cfg)) this.onClose(); }
      else { this.cur = k; this.n({ type: 'tick', candle: k }); }
    }
    async onClose() {
      const cfg = this.cfg, st = this.stats;
      if (this.open || this.busy || this.switching) { if (this.open || this.busy) this.pendingCandleClose = true; return; }
      if (Date.now() < st.cooldownUntil) { this.log('Cooldown active (' + Math.ceil((st.cooldownUntil - Date.now()) / 1000) + 's left) - skipping this candle.'); return; }
      const sig = S.signal(this.candles, cfg.signal);
      this.n({ type: 'signal', sig });
      if (!sig.dir) { this.log('Candle closed: no trade (' + sig.reason + ').'); return; }
      const stake = this.stakeFor(sig);
      await this.trade({ type: sig.dir, label: sig.dir === 'CALL' ? 'RISE' : 'FALL', up: sig.dir === 'CALL' }, stake, sig);
    }
    // Stake for the next trade (all recovery methods). sig = the signal that triggered it, if any.
    stakeFor(sig) {
      const rc = this.cfg.recovery, st = this.recoveryState(this.mode); this.lastKind = 'base';
      if (this.cfg.tradeType === 'accu') { this.lastKind = 'base'; return +rc.stake; }
      if (rc.method !== 'winride') return S.nextStake(rc, st.step);
      const r = S.rideStake(rc, st.rs, sig && typeof sig.agree === 'number' ? sig.agree : null); this.lastKind = r.kind; return r.stake;
    }
    typeName() { return { dual: 'Paired trades', touchnotouch: 'Touch/No Touch', higherlower: 'Higher/Lower', accu: 'Accumulators', multiplier: 'Multipliers', turbo: 'Turbos', vanilla: 'Vanillas', matchdiff: 'Matches/Differs', overunder: 'Over/Under', evenodd: 'Even/Odd' }[this.cfg.tradeType] || 'Rise/Fall'; }
    // Tick-driven types (digits, accumulators): a new trade starts as soon as the previous one settled.
    onTick(t) {
      const tsym = t && (t.underlying_symbol || t.symbol), tt = this.cfg && (this.cfg.tradeType || 'risefall');
      if (this.scanOn && tsym && isSteps(tsym) && isFinite(+t.quote)) { this.bufPush(tsym, t); const nw = Date.now(); if (nw - (this.lastScanUi || 0) > 1000) { this.lastScanUi = nw; this.n({ type: 'scan', scores: this.scanScores(), active: this.activeSym(), home: this.cfg.symbol }); } }
      if (!(this.running || this.watching) || !t || (tsym && tsym !== this.activeSym())) return;
      const q = +t.quote, okQ = isFinite(q); if (okQ) { this.ticks.push({ t: t.epoch, q }); this.tickSeq = (this.tickSeq || 0) + 1; if (this.ticks.length > 2048) this.ticks.splice(0, 256); if (t.pip_size != null) this.pip = +t.pip_size; if (this.open) { this.open.tickN = (this.open.tickN || 0) + 1; if (this.open.dir === 'ACCU') this.open.ticks = Math.max(this.open.ticks || 0, this.open.tickN); if (this.open.dir === 'ACCU' && this.cfg.accuMax > 0 && this.open.tickN >= this.cfg.accuMax) this.requestAccumulatorExit('maximum ' + this.cfg.accuMax + ' ticks reached'); } }
      if (okQ && isFinite(+t.epoch)) { this.lags = (this.lags || []).concat(Date.now() - t.epoch * 1000).slice(-30); }
      if (okQ) { this.lastTickAt = Date.now(); this.fastSettle(); }
      if (this.running && tickDriven(this.cfg)) this.next(); // decide and SEND the order first - screen updates come after
      if (okQ) { const now = Date.now(), uiInterval = this.fastUi ? 1000 : 250; if (now - this.lastTickUiAt >= uiInterval) { this.lastTickUiAt = now; this.n({ type: 'ticks', ticks: this.ticks, pip: this.pip }); } }
      if (!this.running) return this.preview();
    }
    // ---------- Timed entry: digit trades, 1 tick, on 1-second markets ----------
    // Buys at a fixed point of each second on Deriv's clock (estimated from tick times and ping), and reads the result from the deciding tick.
    // Entry timing applies to every trade mode.
    timedOn() { return !!(this.cfg && +this.cfg.entryDelay > 0); }
    fastOn() {
      const c = this.cfg; if (!c || !(+c.entryDelay > 0) || +c.duration !== 1) return false;
      const digits = ['evenodd', 'overunder', 'matchdiff'].includes(c.tradeType) || (c.tradeType === 'dual' && ['eo', 'ou'].includes(c.dualMode));
      if (!digits) return false;
      const t = this.ticks.slice(-11); if (t.length < 3) return false;
      const gaps = t.slice(1).map((x, i) => x.t - t[i].t).sort((a, b) => a - b); return gaps[Math.floor(gaps.length / 2)] === 1;
    }
    serverNow() { return this.lags && this.lags.length ? Date.now() - Math.min(...this.lags) + (this.rtt || 0) / 2 : null; }
    async measurePing() {
      const t0 = Date.now(); try { await this.c.send({ ping: 1 }, 5000); } catch (_) { return; }
      this.pings = (this.pings || []).concat(Date.now() - t0).slice(-6); this.rtt = Math.min(...this.pings);
    }
    disarm() { clearTimeout(this.entryTimer); this.entryTimer = null; this.armed = null; }
    tickGap() { const t = this.ticks.slice(-11); if (t.length < 2) return 1; const g = t.slice(1).map((x, i) => x.t - t[i].t).sort((a, b) => a - b); return Math.max(1, g[Math.floor(g.length / 2)]); }
    // Buy entryDelay after the latest tick's second on Deriv's clock. If that moment has passed, wait for the next tick.
    arm(options) {
      if (this.armed || !this.running) return; const now = this.serverNow(), tick = this.ticks[this.ticks.length - 1]; if (now == null || !tick) return;
      let at = tick.t * 1000 + Math.round(+this.cfg.entryDelay * 1000);
      if (at < now) { if (Date.now() - (this.lastTickAt || 0) > 100 || now - at > (this.rtt || 0) / 2 + 100) return; at = now; } // delay shorter than the ping: buy as the tick lands
      const armed = this.armed = { sec: tick.t, at, reentry: !!(options && options.expiryReentry) };
      const fire = () => {
        if (this.armed !== armed || !this.running) return;
        const left = armed.at - this.serverNow();
        if (left > 4) { this.entryTimer = setTimeout(fire, left - 3); return; }
        while (this.serverNow() < armed.at) { /* last few milliseconds */ }
        const last = this.ticks[this.ticks.length - 1];
        this.armed = null;
        if (!last || last.t !== armed.sec) return; // a newer digit is already in: skip, it arms again
        this.entryInfo = { sec: armed.sec, gap: this.tickGap(), offset: Math.round(this.serverNow() - armed.sec * 1000) };
        this.next({ timed: true, expiryReentry: armed.reentry });
      };
      this.entryTimer = setTimeout(fire, Math.max(0, at - now - 3));
    }
    // Candle strategies: after the signal, hold the order until the entry point of the second.
    async waitEntry() {
      const now = this.serverNow(); if (now == null) return;
      let sec = Math.floor(now / 1000); const delay = Math.round(+this.cfg.entryDelay * 1000); if (sec * 1000 + delay < now) sec++;
      await new Promise(r => setTimeout(r, Math.max(0, sec * 1000 + delay - now)));
      this.entryInfo = { sec, gap: 1, offset: Math.round(this.serverNow() - sec * 1000) };
    }
    // Over/Under filter: trade only when the last digit is one you picked. Nothing picked = no filter.
    overUnderAllows() { const list = this.cfg.triggerDigits || []; return !list.length || list.includes(this.lastDigit()); }
    // Even/Odd filter: trade only when the last digit has the chosen parity. Unless "count the winning digit" is on,
    // the digit that just won a trade is ignored and a newer one is needed.
    evenOddAllows() {
      const c = this.cfg, want = c.eoTrigger; if (want !== 'even' && want !== 'odd') return true;
      const last = this.ticks[this.ticks.length - 1], d = this.lastDigit(); if (!last || d == null) return false;
      if (!c.countWinDigit && this.wonTick && last.t <= this.wonTick) return false;
      return d % 2 === (want === 'even' ? 0 : 1);
    }
    digitWon(type, barrier, d) {
      return { DIGITEVEN: d % 2 === 0, DIGITODD: d % 2 === 1, DIGITOVER: d > +barrier, DIGITUNDER: d < +barrier, DIGITMATCH: d === +barrier, DIGITDIFF: d !== +barrier }[type];
    }
    // The deciding tick of a 1-tick digit contract is the first tick after its start time.
    fastSettle() {
      const o = this.open; if (!o || !o.fast) return;
      const tick = this.ticks.find(x => x.t > o.startEpoch); if (!tick) return;
      const s = (+tick.q).toFixed(this.pip), d = +s[s.length - 1], legs = o.pair ? o.legs : [o];
      if (legs.some(x => this.digitWon(o.pair ? x.type : o.dir, x.barrier, d) === undefined)) return;
      legs.forEach(x => {
        const won = this.digitWon(o.pair ? x.type : o.dir, x.barrier, d);
        x.profit = Math.round((won ? x.payout - x.buyPrice : -x.buyPrice) * 100) / 100; x.done = true; x.subId = null; // keep the subscription open for Deriv's confirmation
        this.verifyResult(o, x.id, x.profit);
      });
      this.log('Deciding digit ' + d + ' (fast result, checking with Deriv).', 'info');
      if (o.pair) return this.settlePair();
      this.settle({ profit: o.profit, contract_id: o.id, exit_spot: tick.q, exit_tick_time: tick.t });
    }
    // One subscription per contract: Deriv pushes the result itself as soon as it settles. No polling, so it stays inside the request limit.
    watchResult(o) {
      if (!this.checks) this.checks = new Map(); const tc = this.clientFor(o.mode, o.paper);
      (o.pair ? o.legs : [o]).forEach(x => {
        const chk = { o, tc, profit: null, sid: null, since: 0, timer: null }; this.checks.set(x.id, chk);
        tc.send({ proposal_open_contract: 1, contract_id: x.id, subscribe: 1 }, 10000).catch(e => { if (this.checks.get(x.id) === chk) this.log('Could not watch contract ' + x.id + ': ' + e.message, 'warn'); });
      });
    }
    verifyResult(o, id, profit) {
      const chk = this.checks && this.checks.get(id); if (!chk) return; chk.profit = profit; chk.since = Date.now();
      chk.timer = setTimeout(() => { this.dropCheck(id, chk); this.log('Deriv has not confirmed contract ' + id + ' yet. Check your statement.', 'warn'); }, 15000);
      if (chk.timer.unref) chk.timer.unref();
    }
    dropCheck(id, chk) { clearTimeout(chk.timer); this.checks.delete(id); if (chk.sid) chk.tc.send({ forget: chk.sid }).catch(() => {}); }
    // Returns true when this message belongs to a trade that was already settled from the tick.
    onCheck(c, sid) {
      const chk = this.checks && this.checks.get(c.contract_id); if (!chk) return false; if (sid) chk.sid = sid;
      const final = c.is_sold || c.status === 'won' || c.status === 'lost';
      if (chk.profit == null) { if (final) { clearTimeout(chk.timer); this.checks.delete(c.contract_id); } return false; } // still open here: the normal path handles it
      if (!final) return true;
      this.dropCheck(c.contract_id, chk);
      const o = chk.o, diff = Math.round((+c.profit - chk.profit) * 100) / 100;
      if (Math.abs(diff) < 0.02) { this.log('Deriv confirmed the result ' + (Date.now() - chk.since) + ' ms after the digit.', 'info'); return true; }
      const st = this.stats, pk = o.mode === 'live' ? 'pnlLive' : 'pnlDemo'; st.pnl = Math.round((st.pnl + diff) * 100) / 100; st[pk] = Math.round((st[pk] + diff) * 100) / 100;
      this.log('Deriv result differs from the fast result on contract ' + c.contract_id + ' (Deriv: ' + (+c.profit).toFixed(2) + '). Totals corrected; win/loss counts and recovery step may be wrong.', 'err');
      this.emitStats(); this.stop('fast result did not match Deriv'); return true;
    }
    // Tick-driven types: start the next trade right now (no waiting for a tick, no gap).
    next(options) {
      const expiryReentry = !!(options && options.expiryReentry);
      if (!this.running || this.paused || !this.cfg || !tickDriven(this.cfg) || this.open || this.busy || this.switching || Date.now() < this.stats.cooldownUntil) return;
      const cfg = this.cfg;
      // Timed entry: only the timer may place the trade.
      if (!(options && options.timed) && this.timedOn()) { this.arm(options); return; }
      // Normal accumulator entries are limited to one per market tick. An expiry-triggered
      // continuation is intentional and must not wait for another tick.
      if (cfg.tradeType === 'accu') { const seq = this.tickSeq || 0; if (this.usedAccuSeq === seq && !expiryReentry) return; this.usedAccuSeq = seq; }
      if (cfg.tradeType === 'dual') { this.tradePair(cfg.dualMode === 'eo' ? this.legStakes() : this.stakeFor({ parts: {} })); return; }
      // Over/Under and Match/Differ with "start counting on the winning digit" off: ignore the digit that just won and wait for a new one.
      if ((cfg.tradeType === 'overunder' || cfg.tradeType === 'matchdiff') && cfg.countWinDigit === false) { const last = this.ticks[this.ticks.length - 1]; if (this.wonTick && last && last.t <= this.wonTick) return; }
      let plan = null, sig = { parts: {} };
      const altWas = this.altFlip, flip09Was = this.digit09Flip;
      if (cfg.tradeType === 'evenodd' && cfg.side === 'ai') {
        const seq = this.tickSeq || 0;
        if (seq <= (this.evenOddAISeq || 0)) return;
        const ai = S.evenOddAI(this.ticks, this.pip, cfg.evenOddAI || {});
        this.n({ type: 'evenodd-ai', result: ai });
        if (!ai.ok) { if (!this.lastEvenOddSkipAt || Date.now() - this.lastEvenOddSkipAt > 15000) { this.lastEvenOddSkipAt = Date.now(); this.log('Even/Odd AI skipped: ' + ai.reason + '.', 'info'); } this.evenOddAISeq = seq; return; }
        plan = { type: ai.type, label: ai.label, up: ai.even, aiConfidence: ai.confidence, aiReason: ai.reason, aiAccuracy: ai.accuracy };
        sig = { parts: { evenOddAI: ai.label + ' ' + ai.confidence.toFixed(1) + '%; test ' + ai.accuracy.toFixed(1) + '%' }, agree: ai.confidence };
        this.evenOddAISeq = seq;
      } else if (cfg.tradeType === 'touchnotouch') {
        plan = this.touchSignalPlan();
        if (plan) {
          sig = { parts: { touchAi: plan.aiReason }, agree: plan.aiConfidence };
          this.n({ type: 'signal', sig: { dir: plan.up ? 'CALL' : 'PUT', label: plan.label, reason: plan.aiReason, confidence: plan.aiConfidence, parts: sig.parts } });
        }
      } else if (followTick(cfg)) {
        const n = this.ticks.length, hasFreshTick = n >= 2 && this.usedSeq !== this.tickSeq;
        if (hasFreshTick) {
          const d = this.ticks[n - 1].q - this.ticks[n - 2].q;
          if (d !== 0) {
            const up = cfg.tickCounter ? d < 0 : d > 0; this.usedSeq = this.tickSeq;
            plan = { type: up ? 'CALL' : 'PUT', label: (cfg.tickCounter ? 'COUNTER ' : 'TICK ') + (up ? 'RISE' : 'FALL'), up };
            sig = { parts: { tick: (d > 0 ? '▲' : '▼') + Math.abs(d).toFixed(this.pip || 2) } };
          }
        }
      } else if (forecastMode(cfg)) {
        const fc = S.forecast(this.ticks, { duration: cfg.duration, unit: cfg.durationUnit }), need = Math.max(50, Math.min(99, Math.round(+cfg.forecastMinConf || 55)));
        if (fc.ok && fc.confidence >= need) {
          const dec = this.pip >= 0 ? Math.min(this.pip, 4) : 2;
          plan = { type: fc.dir, label: 'FORECAST ' + (fc.up ? 'RISE' : 'FALL') + ' ' + fc.confidence + '%', up: fc.up };
          sig = { parts: { forecast: (fc.up ? '▲' : '▼') + Math.abs(fc.change).toFixed(dec) + ' in ' + fc.approx + ' (' + fc.horizon + ' ticks)' } };
        } else if (!expiryReentry) {
          if (!this.lastFcSkipAt || Date.now() - this.lastFcSkipAt > 15000) { this.lastFcSkipAt = Date.now(); this.log('Forecast waiting: ' + (fc.ok ? 'confidence ' + fc.confidence + '% is below ' + need + '%' : fc.reason) + '.', 'warn'); }
          return;
        }
      } else if (sigMode(cfg)) {
        sig = S.signal(this.candles.concat(this.cur ? [this.cur] : []), cfg.signal); this.n({ type: 'signal', sig });
        if (sig.dir) plan = { type: sig.dir, label: sig.dir === 'CALL' ? 'RISE' : 'FALL', up: sig.dir === 'CALL' };
      } else if (followLastMode(cfg)) {
        const fl = this.followLastPlan(); if (!fl) return; // waiting for the next tick / for the N ticks to pass; never replays an old digit
        plan = fl.plan; sig = fl.sig;
      } else plan = this.plan();
      // At expiry, if the strategy cannot form a fresh direction without a new tick,
      // continue with its last accepted direction instead of leaving a gap.
      if (!plan && expiryReentry && !(cfg.tradeType === 'evenodd' && cfg.side === 'ai') && !followLastMode(cfg) && this.lastTradePlan) { plan = Object.assign({}, this.lastTradePlan); sig = this.lastTradeSignal || sig; }
      if (!plan) return;
      if (cfg.tradeType === 'evenodd' && !this.evenOddAllows()) {
        this.altFlip = altWas;
        if (Date.now() - (this.eoWaitAt || 0) > 15000) { this.eoWaitAt = Date.now(); this.log(plan.label + ': waiting for a new ' + cfg.eoTrigger + ' last digit.', 'info'); }
        return;
      }
      if (cfg.tradeType === 'overunder' && !this.overUnderAllows()) {
        this.altFlip = altWas; this.digit09Flip = flip09Was; // a skipped digit must not move the Alternate order
        if (Date.now() - (this.ouWaitAt || 0) > 15000) { this.ouWaitAt = Date.now(); this.log(plan.label + ': waiting for last digit ' + cfg.triggerDigits.join(', ') + '.', 'info'); }
        return;
      }
      if (plan.aiConfidence != null && cfg.tradeType !== 'touchnotouch') { sig = { parts: { ai: plan.aiReason }, agree: plan.aiConfidence }; this.n({ type: 'signal', sig: { dir: plan.up ? 'CALL' : 'PUT', label: plan.label, reason: plan.aiReason, confidence: plan.aiConfidence, parts: sig.parts } }); }
      this.trade(plan, this.stakeFor(sig), sig);
    }
    // Last digit of the most recent tick, using the market's own decimal places. null until a tick is known.
    lastDigit() {
      const t = this.ticks && this.ticks[this.ticks.length - 1]; if (!t || !isFinite(+t.q)) return null;
      const pip = Number.isInteger(+this.pip) && +this.pip >= 0 && +this.pip <= 8 ? +this.pip : 2, s = (+t.q).toFixed(pip), d = +s[s.length - 1];
      return d >= 0 && d <= 9 ? d : null;
    }
    // Follow last digit. 'now': trade the digit just seen. 'after': remember the digit, wait N more digit ticks, then trade THAT digit.
    // Every tick is looked at once; a trade is only built from a digit that was actually seen in this cycle.
    followLastPlan() {
      const c = this.cfg, seq = this.tickSeq || 0, tt = c.tradeType;
      if (seq === this.followSeq) return null; this.followSeq = seq;
      const d = this.lastDigit(); if (d == null) return null;
      const n = Math.max(1, Math.min(50, Math.round(+c.followTicks || 1))), wait = c.followTiming === 'after';
      let f = this.followState;
      if (!f) { f = this.followState = { digit: d, left: wait ? n : 0 }; if (wait) this.log('Follow last digit: saw ' + d + ' - waiting ' + n + ' digit tick' + (n > 1 ? 's' : '') + ' before entering.', 'info'); }
      else if (f.left > 0) f.left--;
      if (f.left > 0) return null;
      const digit = f.digit; this.followState = null;
      if (tt === 'evenodd') {
        const even = digit % 2 === 0;
        return { plan: { type: even ? 'DIGITEVEN' : 'DIGITODD', label: (even ? 'EVEN' : 'ODD') + ' (follows last digit ' + digit + ')', up: even }, sig: { parts: { lastDigit: String(digit) + (wait ? ' (after ' + n + ' ticks)' : '') } } };
      }
      let side = c.side || 'a'; if (side === 'alt') { side = this.altFlip ? 'b' : 'a'; this.altFlip = !this.altFlip; } else if (side === 'rand') side = Math.random() < 0.5 ? 'a' : 'b';
      const differ = side === 'b';
      return { plan: { type: differ ? 'DIGITDIFF' : 'DIGITMATCH', label: (differ ? 'DIFFER ' : 'MATCH ') + digit + ' (last digit)', up: !differ, barrier: String(digit) }, sig: { parts: { lastDigit: String(digit) + (wait ? ' (after ' + n + ' ticks)' : '') } } };
    }
    // Touch/No Touch AI: 100-tick drift + momentum + realised volatility model.
    // It estimates first-passage probability to each relative barrier over the selected expiry.
    touchSignalPlan() {
      const c = this.cfg, ticks = this.ticks.slice(-100), minConfidence = Math.max(1, Math.min(99, Math.round(+c.minAiConfidence || 70)));
      if (ticks.length < 100 || !(+c.priceBarrier > 0)) return null;
      const changes = [];
      for (let i = 1; i < ticks.length; i++) changes.push(ticks[i].q - ticks[i - 1].q);
      const mean = changes.reduce((a, b) => a + b, 0) / changes.length;
      const recent = changes.slice(-20), momentum = recent.reduce((a, b) => a + b, 0) / recent.length;
      const drift = mean * 0.65 + momentum * 0.35;
      const alignment = mean === 0 || momentum === 0 || Math.sign(mean) === Math.sign(momentum) ? 1 : 0.5;
      const variance = changes.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, changes.length - 1);
      const sigma = Math.sqrt(variance);
      if (!isFinite(sigma) || sigma <= 0) return null;
      const intervals = [];
      for (let i = 1; i < ticks.length; i++) { const dt = (+ticks[i].t || 0) - (+ticks[i - 1].t || 0); if (dt > 0 && dt < 60) intervals.push(dt); }
      intervals.sort((a, b) => a - b);
      const medianInterval = intervals.length ? intervals[Math.floor(intervals.length / 2)] : 1;
      const ticksPerSecond = Math.max(0.1, Math.min(20, 1 / medianInterval));
      const unitSeconds = { t: 1 / ticksPerSecond, s: 1, m: 60, h: 3600, d: 86400 }[c.durationUnit] || 1;
      const horizon = Math.max(1, Math.min(20000, Math.round((+c.duration || 1) * unitSeconds * ticksPerSecond)));
      const distance = Math.abs(+c.priceBarrier);
      const cdf = x => { const z = Math.abs(x) / Math.sqrt(2), t = 1 / (1 + 0.3275911 * z); const erf = 1 - (((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-z*z); return 0.5 * (1 + (x < 0 ? -erf : erf)); };
      const hitProbability = drift => {
        const scale = sigma * Math.sqrt(horizon);
        if (!(scale > 0)) return Math.abs(mean * horizon) >= distance ? 1 : 0;
        // Brownian first-passage approximation with drift; bounded to a probability.
        const z = (distance - drift * horizon) / scale;
        return Math.max(0, Math.min(1, 2 * (1 - cdf(z))));
      };
      const upHit = hitProbability(drift), downHit = hitProbability(-drift);
      const isTouch = c.side !== 'b'; // side is still the contract selector: A=Touch, B=No Touch
      const up = isTouch ? upHit >= downHit : upHit <= downHit;
      const selectedHit = up ? upHit : downHit;
      const confidence = Math.round((isTouch ? selectedHit : 1 - selectedHit) * (0.8 + 0.2 * alignment) * 100);
      const kind = isTouch ? 'ONETOUCH' : 'NOTOUCH';
      const label = (isTouch ? 'TOUCH' : 'NO TOUCH') + ' ' + (up ? '+' : '-') + distance + ' (AI ' + confidence + '%)';
      const reason = '100-tick combined drift/momentum/volatility estimate (trend alignment ' + Math.round(alignment*100) + '%); upper hit ' + Math.round(upHit*100) + '%, lower hit ' + Math.round(downHit*100) + '%; selected ' + confidence + '%';
      if (confidence < minConfidence) {
        if (!this.lastTouchSkipAt || Date.now() - this.lastTouchSkipAt > 15000) { this.lastTouchSkipAt = Date.now(); this.log('Touch/No Touch AI waiting: confidence ' + confidence + '% is below ' + minConfidence + '%. ' + reason, 'warn'); }
        return null;
      }
      return { type: kind, label, up, barrier: (up ? '+' : '-') + String(distance), aiConfidence: confidence, aiReason: reason };
    }
    // Higher/Lower AI: use the measured 100-tick trend to choose the signed barrier,
    // just as Touch/No Touch does. The side selector does not lock the direction.
    higherLowerSignalPlan() {
      const c = this.cfg, ticks = this.ticks.slice(-100), minConfidence = Math.max(1, Math.min(99, Math.round(+c.minAiConfidence || 70)));
      if (ticks.length < 100 || !(+c.priceBarrier > 0)) return null;
      const changes = [];
      for (let i = 1; i < ticks.length; i++) changes.push(ticks[i].q - ticks[i - 1].q);
      const mean = changes.reduce((a, b) => a + b, 0) / changes.length;
      const recent = changes.slice(-20), momentum = recent.reduce((a, b) => a + b, 0) / recent.length;
      const drift = mean * 0.65 + momentum * 0.35;
      const variance = changes.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, changes.length - 1);
      const sigma = Math.sqrt(variance);
      if (!isFinite(sigma) || sigma <= 0) return null;
      const raw = Math.min(48, 48 * Math.abs(drift) / Math.max(sigma * 0.5, 1e-12));
      const confidence = Math.round(50 + raw);
      const higher = drift >= 0;
      const direction = higher ? 'HIGHER' : 'LOWER';
      const reason = '100-tick combined drift/momentum estimate; automatically selected ' + direction + ' from the ' + (higher ? 'positive' : 'negative') + ' trend; confidence ' + confidence + '%';
      if (confidence < minConfidence) {
        if (!this.lastHigherLowerSkipAt || Date.now() - this.lastHigherLowerSkipAt > 15000) { this.lastHigherLowerSkipAt = Date.now(); this.log('Higher/Lower AI waiting: confidence ' + confidence + '% is below ' + minConfidence + '%. ' + reason, 'warn'); }
        return null;
      }
      return { type: higher ? 'CALL' : 'PUT', label: direction + ' (AI ' + confidence + '%)', up: higher, barrier: (higher ? '+' : '-') + Math.abs(+c.priceBarrier), aiConfidence: confidence, aiReason: reason };
    }
    // Smart Accumulator: require a stable, non-directional tape before opening a contract.
    // Uses relative changes so the filter works across symbols with different price scales.
    accumulatorMarket() {
      const ticks = (this.ticks || []).slice(-100);
      if (ticks.length < 100) {
        if (!this.lastAccuSkipAt || Date.now() - this.lastAccuSkipAt > 15000) { this.lastAccuSkipAt = Date.now(); this.log('Smart Accumulator waiting: collecting 100 recent ticks (' + ticks.length + '/100).', 'info'); }
        return null;
      }
      const changes = [];
      for (let i = 1; i < ticks.length; i++) changes.push(ticks[i].q - ticks[i - 1].q);
      const absSeries = changes.map(Math.abs).filter(Number.isFinite);
      const abs = absSeries.slice().sort((a, b) => a - b);
      if (abs.length < 90) return null;
      const median = a => a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0;
      const med = median(abs), mean = abs.reduce((a, b) => a + b, 0) / abs.length;
      if (!(med > 0)) return null;
      const drift = Math.abs(changes.reduce((a, b) => a + b, 0)) / Math.max(changes.reduce((a, b) => a + Math.abs(b), 0), 1e-12);
      const zeroRatio = changes.filter(x => x === 0).length / changes.length;
      const spikeRatio = Math.max(...abs) / med;
      const baseVol = median(absSeries.slice(0, 79).sort((a, b) => a - b));
      const recentVol = median(absSeries.slice(-20).sort((a, b) => a - b));
      const volatilityRatio = baseVol > 0 ? recentVol / baseVol : 99;
      const stable = drift <= 0.28 && zeroRatio <= 0.45 && spikeRatio <= 8 && volatilityRatio <= 2.5 && mean <= med * 2.8;
      // Wider permitted range is used in quieter conditions; reduce growth as volatility rises.
      let growth = 1;
      if (stable) {
        if (volatilityRatio <= 0.85 && drift <= 0.12 && spikeRatio <= 4) growth = 5;
        else if (volatilityRatio <= 1.0 && drift <= 0.16 && spikeRatio <= 5) growth = 4;
        else if (volatilityRatio <= 1.25 && drift <= 0.20) growth = 3;
        else if (volatilityRatio <= 1.6 && drift <= 0.24) growth = 2;
      }
      const result = { stable, growth, drift, zeroRatio, spikeRatio, volatilityRatio, meanMove: mean, medianMove: med };
      if (!stable && (!this.lastAccuSkipAt || Date.now() - this.lastAccuSkipAt > 15000)) {
        this.lastAccuSkipAt = Date.now(); this.log('Smart Accumulator skipped: market is not stable (drift ' + drift.toFixed(2) + ', volatility ' + volatilityRatio.toFixed(2) + 'x, spike ' + spikeRatio.toFixed(1) + 'x).', 'warn');
      }
      return result;
    }
    plan() {
      const c = this.cfg, tt = c.tradeType || 'risefall';
      if (tt === 'accu') {
        const market = this.accumulatorMarket();
        if (!market || !market.stable) return null;
        const growth = c.growth === 'adaptive' ? market.growth : Math.max(1, Math.min(5, +c.growth || 1));
        this.accuMarket = market; this.accuGrowth = growth;
        return { type: 'ACCU', label: 'ACCUMULATOR ' + growth + '%', up: true, growth, market };
      }
      if (tt === 'touchnotouch') return this.touchSignalPlan();
      if (tt === 'higherlower') return this.higherLowerSignalPlan();
      if (tt === 'multiplier') return { type: c.side === 'b' ? 'MULTDOWN' : 'MULTUP', label: c.side === 'b' ? 'MULTIPLIER DOWN' : 'MULTIPLIER UP', up: c.side !== 'b' };
      if (tt === 'turbo') return { type: c.side === 'b' ? 'TURBOSSHORT' : 'TURBOSLONG', label: c.side === 'b' ? 'TURBO DOWN' : 'TURBO UP', up: c.side !== 'b', barrier: (c.side === 'b' ? '+' : '-') + Math.abs(+c.priceBarrier || 1) };
      if (tt === 'vanilla') return { type: c.side === 'b' ? 'VANILLALONGPUT' : 'VANILLALONGCALL', label: c.side === 'b' ? 'VANILLA PUT' : 'VANILLA CALL', up: c.side !== 'b', barrier: ((+c.strikeBarrier || 0) >= 0 ? '+' : '') + (+c.strikeBarrier || 0).toFixed(2) };
      const sides = { risefall: [['CALL', 'RISE'], ['PUT', 'FALL']], evenodd: [['DIGITEVEN', 'EVEN'], ['DIGITODD', 'ODD']], overunder: [['DIGITOVER', 'OVER'], ['DIGITUNDER', 'UNDER']], matchdiff: [['DIGITMATCH', 'MATCH'], ['DIGITDIFF', 'DIFFER']] }[tt];
      let side = c.side || 'a';
      const digitMode = c.digitMode || 'fixed';
      // Over/Under alternation is explicitly paired by digit:
      // digit 0 => DIGITOVER (OVER 0); digit 9 => DIGITUNDER (UNDER 9).
      // This avoids invalid edge combinations such as OVER 9 or UNDER 0.
      let altOverUnderDigit = null;
      if (tt === 'overunder' && digitMode === 'alt09') {
        altOverUnderDigit = this.digit09Flip ? 9 : 0;
        this.digit09Flip = !this.digit09Flip;
        side = altOverUnderDigit === 0 ? 'a' : 'b';
      } else if (side === 'alt') { side = this.altFlip ? 'b' : 'a'; this.altFlip = !this.altFlip; }
      else if (side === 'rand') side = Math.random() < 0.5 ? 'a' : 'b';
      const [type, name] = sides[side === 'b' ? 1 : 0], hasDigit = tt !== 'evenodd' && tt !== 'risefall';
      let d = Math.min(9, Math.max(0, Math.round(+c.digit || 0)));
      if (altOverUnderDigit !== null) d = altOverUnderDigit;
      if (hasDigit && digitMode === 'random') d = Math.floor(Math.random() * 10);
      if (hasDigit && digitMode === 'alt09' && tt === 'matchdiff') { d = this.digit09Flip ? 9 : 0; this.digit09Flip = !this.digit09Flip; }
      if (type === 'DIGITOVER') d = Math.min(d, 8);
      if (type === 'DIGITUNDER') d = Math.max(d, 1);
      return { type, label: name + (hasDigit ? ' ' + d : ''), up: side !== 'b', barrier: hasDigit ? String(d) : undefined };
    }
    async trade(plan, stake, sig) {
      if (this.paused) return;
      const sourcePlan = plan && Object.assign({}, plan);
      const cfg = this.cfg, tt = cfg.tradeType || 'risefall', digit = ['evenodd', 'overunder', 'matchdiff'].includes(tt), multiplier = tt === 'multiplier'; this.busy = true;
      if (this.timedOn() && !tickDriven(cfg)) { await this.waitEntry(); if (!this.running || this.paused || this.open) { this.busy = false; return; } }
      let mode = this.mode; const paper = this.isPaper();
      if (mode === 'live' && !paper && !this.live) { this.busy = false; this.log('Live account is not connected. No trade was placed.', 'warn'); return; }
      const tc = this.clientFor(mode, paper), t0 = Date.now();
      if (tc.orderCooldownUntil > Date.now()) { this.busy = false; if (!this.rateLimitNoticeAt || Date.now() - this.rateLimitNoticeAt > 10000) { this.rateLimitNoticeAt = Date.now(); this.log('Deriv request limit hit: waiting ' + Math.ceil((tc.orderCooldownUntil - Date.now()) / 1000) + 's, then trading continues automatically (the app now paces itself to the limit). Scanner stays active; no stale signal is replayed.', 'warn'); } return; }
      try {
        // Direct / counter pattern for every Rise/Fall direction: N direct trades, then M counter (opposite) trades, then repeat. M = 0 means always direct.
        if (tt === 'risefall') { const dN = Math.max(0, Math.round(+cfg.patternDirect || 0)), cN = Math.max(0, Math.round(+cfg.patternCounter || 0));
          if (cN > 0 && (this.patPos || 0) % (dN + cN) >= dN) { const up = plan.type !== 'CALL'; plan = Object.assign({}, plan, { type: up ? 'CALL' : 'PUT', up, label: 'COUNTER ' + (up ? 'RISE' : 'FALL') }); } }
        // When Arm After Next Win has activated cross-window direction following,
        // copy the peer window's latest CALL/PUT for exactly N accepted trades.
        let copiedPeerDirection = false;
        if (tt === 'risefall' && this.crossDirRemaining > 0) {
          if (!this.peerDirection) { this.busy = false; if (!this.crossDirectionWaitLogged) { this.crossDirectionWaitLogged = true; this.log('Cross-window direction is armed; waiting for the other window’s first CALL/PUT signal.', 'warn'); } return; }
          plan = Object.assign({}, plan, { type: this.peerDirection, up: this.peerDirection === 'CALL', label: 'CROSS-WINDOW ' + (this.peerDirection === 'CALL' ? 'RISE' : 'FALL') });
          copiedPeerDirection = true; this.crossDirectionWaitLogged = false;
        }
        if (tt === 'risefall' && ['CALL', 'PUT'].includes(plan.type)) this.n({ type: 'pair-direction', direction: plan.type });
        const base = { amount: stake, basis: 'stake', contract_type: plan.type, currency: tc.account.currency, [tc.modern ? 'underlying_symbol' : 'symbol']: this.activeSym() };
        // The new Deriv API has dedicated HIGHER/LOWER contract types. Keep CALL/PUT for the legacy API.
        if (tt === 'higherlower' && tc.modern) base.contract_type = plan.up ? 'HIGHER' : 'LOWER';
        if (tt === 'accu') { const growth = Math.max(1, Math.min(5, +(plan.growth || (cfg.growth === 'adaptive' ? this.accuGrowth : cfg.growth)) || 1)); base.growth_rate = growth / 100; base.limit_order = { take_profit: +cfg.accuTp }; }
        else if (multiplier) { base.multiplier = Math.max(1, Math.min(4000, +cfg.multiplier || 10)); base.duration_unit = 's'; base.limit_order = {}; if (+cfg.multTp > 0) base.limit_order.take_profit = +cfg.multTp; if (+cfg.multSl > 0) base.limit_order.stop_loss = +cfg.multSl; }
        else { base.duration = digit ? Math.min(10, Math.max(1, cfg.duration)) : cfg.duration; base.duration_unit = digit ? 't' : (['turbo'].includes(tt) ? 's' : cfg.durationUnit); }
        if (plan.barrier != null) base.barrier = plan.barrier;
        if (tt === 'vanilla' && base.barrier == null) base.barrier = '+0.00';
        let b;
        // Fast path: one round trip (buy with parameters + live contract stream). A proposal first is only used when the minimum-payout filter needs the price.
        if (!(tt === 'risefall' && cfg.minPayout > 0 && !followTick(cfg)) && !this.noDirect) { // Follow tick direction never waits for a price quote
          try { b = await tc.send({ buy: 1, price: stake, parameters: base }); }
          catch (e) { if (isRateLimit(e) || !e.code || e.code === 'InsufficientBalance') throw e; this.log('Direct buy refused (' + e.message + ') - using proposal.', 'warn'); }
          if (!b) { b = await this.viaProposal(tc, base, stake, tt, cfg); if (b === null) return; this.noDirect = true; }
        } else { b = await this.viaProposal(tc, base, stake, tt, cfg); if (b === null) return; }
        const buyAcceptedAt = Date.now();
        const opened = { id: b.buy.contract_id, symbol: this.activeSym(), dir: plan.type, label: plan.label, growth: plan.growth || this.accuGrowth || null, up: plan.up, stake, buyPrice: +b.buy.buy_price, payout: +b.buy.payout, start: buyAcceptedAt, buyAcceptedAt, buyLatencyMs: buyAcceptedAt - t0, entry: null, ticks: 0, selling: false, mode, kind: this.lastKind || 'base', last: buyAcceptedAt, lastPollAt: 0, subId: null, paper };
        if (this.fastOn()) { opened.startEpoch = +b.buy.start_time; opened.barrier = plan.barrier; opened.fast = opened.startEpoch > 0; }
        if (this.timedOn()) this.logTiming(+b.buy.start_time);
        this.open = opened; this.lastTradePlan = sourcePlan; this.lastTradeSignal = sig || { parts: {} }; if (copiedPeerDirection && this.crossDirRemaining > 0) { this.crossDirRemaining--; this.log('Cross-window direction trade placed (' + (this.crossDirRemaining) + ' copied trade' + (this.crossDirRemaining === 1 ? '' : 's') + ' remaining).', 'info'); } if (tt === 'risefall') this.patPos = (this.patPos || 0) + 1; // next slot of the direct/counter pattern
        // Do not wait for this request before returning control to the trading loop/UI. The push stream is the result path.
        if (opened.fast) this.watchResult(opened); else this.subscribeContract(opened);
        this.busy = false;
        this.log((mode === 'live' ? (paper ? 'PAPER LIVE ' : 'LIVE ') : '') + plan.label + ' ' + stake.toFixed(2) + (this.lastKind === 'recovery' ? ' [RECOVERY]' : this.lastKind === 'boost' ? ' [WIN-RIDE]' : '') + ' ' + tc.account.currency + ' on ' + this.activeSym() + ' [order ' + (Date.now() - t0) + ' ms' + (b && b._timing ? ': ' + b._timing.queueMs + ' ms queue + ' + b._timing.networkMs + ' ms network' : '') + ']' + (tt === 'risefall' && Object.keys(sig.parts || {}).length ? ' (' + Object.entries(sig.parts).map(([k, v]) => k + ':' + (v || '-')).join(' ') + ')' : digit ? ' (' + base.duration + ' tick' + (base.duration > 1 ? 's' : '') + ')' : (multiplier ? ' (' + base.multiplier + 'x)' : '')), 'trade');
        this.emitStats(); this.fastSettle();
      } catch (e) { this.log('Trade not placed: ' + e.message, isRateLimit(e) || e.code === 'RateLimitCooldown' ? 'warn' : 'err'); if (!isRateLimit(e) && e.code !== 'RateLimitCooldown') this.sinceClose = 0; }
      finally { this.busy = false; }
    }
    logTiming(startEpoch) {
      const i = this.entryInfo; if (!i || !(startEpoch > 0)) return; this.entryInfo = null; const late = startEpoch >= i.sec + i.gap;
      this.log('Order sent ' + (i.offset / 1000).toFixed(3) + 's into the second' + (late ? ' but reached Deriv after the next digit - choose a smaller delay.' : ', before the next digit.'), late ? 'warn' : 'info');
    }
    // Paired trades: the barriers come from your settings. TOUCH + NO TOUCH (signed offsets, + above the entry, - below) or NO TOUCH above + NO TOUCH below.
    pairLegs() {
      const c = this.cfg, fmt = v => (v < 0 ? '-' : '+') + String(Math.abs(v));
      if (c.dualMode === 'eo') return [{ type: 'DIGITEVEN', label: 'EVEN', key: 'a' }, { type: 'DIGITODD', label: 'ODD', key: 'b' }];
      if (c.dualMode === 'hl') return [{ type: 'CALL', hl: 'HIGHER', label: 'HIGHER ' + fmt(+c.dualHigh), barrier: fmt(+c.dualHigh) }, { type: 'PUT', hl: 'LOWER', label: 'LOWER ' + fmt(+c.dualLow), barrier: fmt(+c.dualLow) }];
      if (c.dualMode === 'ou') { const o = Math.max(0, Math.min(8, Math.round(+c.dualOver))), u = Math.max(1, Math.min(9, Math.round(+c.dualUnder))); return [{ type: 'DIGITUNDER', label: 'UNDER ' + u, barrier: String(u) }, { type: 'DIGITOVER', label: 'OVER ' + o, barrier: String(o) }]; }
      if (c.dualMode === 'tt') return [{ type: 'ONETOUCH', label: 'TOUCH ' + fmt(Math.abs(+c.dualTouchUp)), barrier: fmt(Math.abs(+c.dualTouchUp)) }, { type: 'ONETOUCH', label: 'TOUCH ' + fmt(-Math.abs(+c.dualTouchDown)), barrier: fmt(-Math.abs(+c.dualTouchDown)) }];
      if (c.dualMode === 'nono') return [{ type: 'NOTOUCH', label: 'NO TOUCH ' + fmt(Math.abs(+c.dualUp)), barrier: fmt(Math.abs(+c.dualUp)) }, { type: 'NOTOUCH', label: 'NO TOUCH ' + fmt(-Math.abs(+c.dualDown)), barrier: fmt(-Math.abs(+c.dualDown)) }];
      return [{ type: 'ONETOUCH', label: 'TOUCH ' + fmt(+c.dualTouch), barrier: fmt(+c.dualTouch) }, { type: 'NOTOUCH', label: 'NO TOUCH ' + fmt(+c.dualNoTouch), barrier: fmt(+c.dualNoTouch) }];
    }
    // Both contracts are bought at the same moment (in parallel). stake = money on EACH leg.
    async tradePair(stake) {
      const cfg = this.cfg; this.busy = true; const per = stake && typeof stake === 'object' ? stake : null, amtOf = l => per ? per[l.key].stake : stake; const mode = this.mode, paper = this.isPaper(), tc = this.clientFor(mode, paper), t0 = Date.now();
      if (tc.orderCooldownUntil > Date.now()) { this.busy = false; if (!this.rateLimitNoticeAt || Date.now() - this.rateLimitNoticeAt > 10000) { this.rateLimitNoticeAt = Date.now(); this.log('Deriv request limit hit: waiting ' + Math.ceil((tc.orderCooldownUntil - Date.now()) / 1000) + 's.', 'warn'); } return; }
      try {
        const legs = this.pairLegs(), sym = tc.modern ? 'underlying_symbol' : 'symbol';
        const buyOne = async l => {
          const amt = amtOf(l), base = { amount: amt, basis: 'stake', contract_type: l.hl && tc.modern ? l.hl : l.type, currency: tc.account.currency, [sym]: this.activeSym(), duration: cfg.duration, duration_unit: cfg.durationUnit, barrier: l.barrier };
          if (!this.noDirect) { try { return await tc.send({ buy: 1, price: amt, parameters: base }); } catch (e) { if (isRateLimit(e) || !e.code || e.code === 'InsufficientBalance') throw e; this.log(l.label + ': direct buy refused (' + e.message + ') - using proposal.', 'warn'); } }
          return this.viaProposal(tc, base, amt, 'dual', cfg);
        };
        let res;
        if (!this.noDirect && typeof tc.sendGroup === 'function') {
          // Both buy orders leave in the same instant. A leg the broker refuses falls back to the proposal route on its own.
          const mk = l => { const amt = amtOf(l); return { amt, base: { amount: amt, basis: 'stake', contract_type: l.hl && tc.modern ? l.hl : l.type, currency: tc.account.currency, [sym]: this.activeSym(), duration: cfg.duration, duration_unit: cfg.durationUnit, barrier: l.barrier } }; };
          const rq = legs.map(mk), direct = await tc.sendGroup(rq.map(r => ({ buy: 1, price: r.amt, parameters: r.base })));
          res = await Promise.all(direct.map(async (d, i) => {
            if (d.status === 'fulfilled') return d;
            const e = d.reason; if (isRateLimit(e) || !e.code || e.code === 'InsufficientBalance') return d;
            this.log(legs[i].label + ': direct buy refused (' + e.message + ') - using proposal.', 'warn');
            try { return { status: 'fulfilled', value: await this.viaProposal(tc, rq[i].base, rq[i].amt, 'dual', cfg) }; } catch (err) { return { status: 'rejected', reason: err }; }
          }));
        } else res = await Promise.allSettled(legs.map(buyOne));
        const bought = [];
        res.forEach((r, i) => { if (r.status === 'fulfilled' && r.value && r.value.buy) bought.push({ l: legs[i], b: r.value.buy }); else this.log(legs[i].label + ' was NOT placed: ' + (r.status === 'rejected' ? r.reason.message : 'cancelled') + '.', 'err'); });
        if (!bought.length) throw new Error('neither trade of the pair was placed');
        if (bought.length < legs.length) this.log('Only ' + bought.length + ' of ' + legs.length + ' trades were placed - this pair is NOT complete and runs as a single trade.', 'warn');
        const t1 = Date.now(), lg = bought.map(({ l, b }) => ({ key: l.key, stake: amtOf(l), kind: per ? per[l.key].kind : undefined, id: b.contract_id, type: l.type, label: l.label, barrier: l.barrier, buyPrice: +b.buy_price, payout: +b.payout, entry: null, profit: null, done: false, subId: null }));
        const total = lg.reduce((a, x) => a + x.buyPrice, 0), opened = { pair: true, id: lg[0].id, legs: lg, dir: 'DUAL', label: lg.map(x => x.label).join(' + '), up: true, stake: Math.round(total * 100) / 100, legStake: per ? per.a.stake : stake, perLeg: !!per, buyPrice: total, payout: lg.reduce((a, x) => a + x.payout, 0), start: t1, buyAcceptedAt: t1, buyLatencyMs: t1 - t0, entry: null, ticks: 0, selling: false, mode, kind: this.lastKind || 'base', last: t1, lastPollAt: 0, subId: null, paper };
        const starts = bought.map(x => +x.b.start_time); if (this.fastOn() && starts.every(v => v > 0 && v === starts[0])) { opened.fast = true; opened.startEpoch = starts[0]; }
        if (this.timedOn()) this.logTiming(starts[0]);
        this.open = opened; if (opened.fast) this.watchResult(opened); else this.subscribeContract(opened); this.busy = false;
        this.log((mode === 'live' ? (paper ? 'PAPER LIVE ' : 'LIVE ') : '') + 'PAIR ' + (per ? lg.map(x => x.label + ' ' + x.stake.toFixed(2) + (x.kind === 'recovery' ? ' [RECOVERY]' : x.kind === 'boost' ? ' [WIN-RIDE]' : '')).join(' / ') : opened.label + ' ' + stake.toFixed(2) + ' each' + (this.lastKind === 'recovery' ? ' [RECOVERY]' : this.lastKind === 'boost' ? ' [WIN-RIDE]' : '')) + ' (' + opened.stake.toFixed(2) + ' ' + tc.account.currency + ' total) on ' + this.activeSym() + ' [order ' + (t1 - t0) + ' ms] (' + cfg.duration + cfg.durationUnit + ')', 'trade');
        this.emitStats(); this.fastSettle();
      } catch (e) { this.log('Trade not placed: ' + e.message, isRateLimit(e) || e.code === 'RateLimitCooldown' ? 'warn' : 'err'); if (!isRateLimit(e) && e.code !== 'RateLimitCooldown') this.sinceClose = 0; }
      finally { this.busy = false; }
    }
    async viaProposal(tc, base, stake, tt, cfg) {
      const p = await tc.send({ proposal: 1, ...base });
      if (+p.proposal.ask_price > stake + 0.001) throw new Error('Price moved: ask ' + p.proposal.ask_price + ' > stake ' + stake);
      const payoutPct = (p.proposal.payout / p.proposal.ask_price - 1) * 100;
      if (tt === 'risefall' && cfg.minPayout && payoutPct < cfg.minPayout) { this.log('Skipped: payout ' + payoutPct.toFixed(0) + '% is below your minimum ' + cfg.minPayout + '%.', 'warn'); this.sinceClose = 0; return null; }
      if (!this.running) return null;
      return tc.send({ buy: p.proposal.id, price: stake });
    }
    requestAccumulatorExit(reason) {
      const o = this.open; if (!o || o.dir !== 'ACCU' || o.selling) return;
      o.selling = true; this.log('Accumulator exit: ' + reason + ' - requesting sale.', 'info');
      this.clientFor(o.mode, o.paper).send({ sell: o.id, price: 0 }).catch(e => {
        if (this.open === o) { o.selling = false; this.log('Accumulator sale request failed: ' + e.message + '. Will retry while the contract remains open.', 'err'); }
      });
    }
    onContract(c, subscriptionId) {
      if (!c || this.onCheck(c, subscriptionId) || !this.open) return;
      if (this.open.pair) return this.onPairContract(c, subscriptionId);
      if (c.contract_id !== this.open.id) return;
      const o = this.open; o.last = Date.now(); if (subscriptionId) o.subId = subscriptionId;
      if (c.entry_spot != null) o.entry = +c.entry_spot; if (c.current_spot != null) o.spot = +c.current_spot; if (c.profit != null) o.profit = +c.profit;
      if (c.is_sold || c.is_expired || c.status === 'won' || c.status === 'lost' || c.status === 'sold') return this.settle(c, subscriptionId);
      if (this.open.dir === 'ACCU' && !this.open.selling) {
        const tc = +c.tick_count || +c.tick_passed; if (tc > 0) this.open.ticks = Math.max(this.open.ticks || 0, tc);
        else this.open.ticks = Math.max(this.open.tickN || 0, (this.open.ticks || 0) + 1);
        if (+c.profit >= +this.cfg.accuTp && +this.cfg.accuTp > 0) this.requestAccumulatorExit('profit target reached (' + (+c.profit).toFixed(2) + ')');
        else if (+this.cfg.accuMax > 0 && this.open.ticks >= this.cfg.accuMax) this.requestAccumulatorExit('maximum ' + this.cfg.accuMax + ' ticks reached');
      }
      this.emitStats();
    }
    // Paired trades: each leg settles on its own; the pair is one result (the net of both legs) once every leg is done.
    onPairContract(c, sid) {
      const o = this.open, leg = o.legs.find(x => x.id === c.contract_id); if (!leg || leg.done) return;
      o.last = Date.now(); if (sid) leg.subId = sid;
      if (c.entry_spot != null) { leg.entry = +c.entry_spot; if (o.entry == null) o.entry = leg.entry; }
      if (c.profit != null) leg.profit = +c.profit;
      if (c.is_sold || c.is_expired || c.status === 'won' || c.status === 'lost' || c.status === 'sold') {
        leg.done = true; leg.profit = Number.isFinite(+c.profit) ? +c.profit : 0; leg.sellTime = +(c.sell_time || c.date_expiry || 0);
        const id = sid || leg.subId; if (id) this.clientFor(o.mode, o.paper).send({ forget: id }).catch(() => {});
      }
      o.profit = Math.round(o.legs.reduce((a, x) => a + (x.profit || 0), 0) * 100) / 100;
      if (o.legs.every(x => x.done)) return this.settlePair();
      this.emitStats();
    }
    settlePair() {
      const o = this.open, net = Math.round(o.legs.reduce((a, x) => a + x.profit, 0) * 100) / 100;
      this.log('Pair result: ' + o.legs.map(x => x.label + ' ' + (x.profit > 0 ? 'WIN +' : 'LOSS ') + x.profit.toFixed(2)).join(' | ') + ' | net ' + (net > 0 ? '+' : '') + net.toFixed(2), net > 0 ? 'ok' : 'err');
      this.settle({ profit: net, sell_time: Math.max(0, ...o.legs.map(x => x.sellTime || 0)) });
    }
    // Continue at the expiry boundary. Candle strategies consume a candle that closed while
    // the previous contract was open; if none closed, they reuse the last valid direction.
    // Tick-driven strategies are also allowed to submit on the settlement event itself.
    continueAtExpiry(previousTrade, result) {
      if (!this.running || !this.cfg || this.open || this.busy || this.switching || Date.now() < this.stats.cooldownUntil) return;
      const closeSpot = result && (result.exit_spot != null ? result.exit_spot : result.current_spot);
      this.log('Expiry confirmed' + (closeSpot == null ? '' : ' at closing price ' + closeSpot) + (this.timedOn() ? ' - next trade at your entry delay.' : ' - submitting the next trade immediately without waiting for another tick.'), 'info');
      if (tickDriven(this.cfg)) { this.next({ expiryReentry: true }); return; }
      let plan = null, sig = null;
      if (this.pendingCandleClose) {
        this.pendingCandleClose = false;
        sig = S.signal(this.candles, this.cfg.signal);
        this.n({ type: 'signal', sig });
        if (sig.dir) plan = { type: sig.dir, label: sig.dir === 'CALL' ? 'RISE' : 'FALL', up: sig.dir === 'CALL' };
      }
      if (!plan && this.lastTradePlan) { plan = Object.assign({}, this.lastTradePlan); sig = this.lastTradeSignal || { parts: {} }; }
      if (!plan && previousTrade && ['CALL', 'PUT'].includes(previousTrade.dir)) {
        plan = { type: previousTrade.dir, label: previousTrade.dir === 'CALL' ? 'RISE' : 'FALL', up: previousTrade.dir === 'CALL' }; sig = { parts: { expiryContinuation: 'last direction' } };
      }
      if (!plan) return;
      sig = sig || { parts: { expiryContinuation: 'last direction' } };
      this.trade(plan, this.stakeFor(sig), sig);
    }
    settle(c, subscriptionId) {
      // Remember which digit won, so the Even/Odd filter can skip it.
      if (c && this.open && (this.open.pair ? 0 : +c.profit) > 0) { const last = this.ticks[this.ticks.length - 1]; this.wonTick = +(c.exit_tick_time || c.exit_spot_time) || (last ? last.t : 0); }
      const st = this.stats, cfg = this.cfg, o = this.open; if (!o) return;
      const profit = Number.isFinite(+c.profit) ? +c.profit : 0, won = profit > 0;
      if (!o.fast || subscriptionId) (o.pair ? o.legs : [o]).forEach(x => { const k = this.checks && this.checks.get(x.id); if (k && k.profit == null) this.checks.delete(x.id); });
      const sid = subscriptionId || o.subId; if (sid) this.clientFor(o.mode, o.paper).send({ forget: sid }).catch(() => {});
      const receivedAt = Date.now(), serverEnd = +(c.sell_time || c.date_expiry || 0), resultLagMs = serverEnd > 0 ? Math.max(0, receivedAt - serverEnd * 1000) : null;
      let recoveryCapStop = false;
      const timing = { buyLatencyMs: o.buyLatencyMs, streamReadyMs: o.streamReadyAt ? o.streamReadyAt - o.buyAcceptedAt : null, resultLagMs };
      this.open = null; this.sinceClose = 0;
      const m = o.mode || 'demo', pk = m === 'live' ? 'pnlLive' : 'pnlDemo'; if (o.paper) st.pnlPaper = Math.round((st.pnlPaper + profit) * 100) / 100;
      const rideStateBefore = this.recoveryState(m), hadRideLosses = !!(rideStateBefore && rideStateBefore.rs && rideStateBefore.rs.losses > 0); st[pk] = Math.round((st[pk] + profit) * 100) / 100;
      st.trades++; st.pnl = Math.round((st.pnl + profit) * 100) / 100; st.peak = Math.max(st.peak, st.pnl);
      if (won) { st.wins++; st.winRun++; if (st.winRun > st.maxWinRun) st.maxWinRun = st.winRun; st.streak = 0; st.lossRun = 0; st.lossRunAmt = 0; } else { st.losses++; st.winRun = 0; st.streak++; st.lossRun++; st.lossRunAmt = Math.round((st.lossRunAmt - profit) * 100) / 100; if (st.lossRun > st.maxLossRun) st.maxLossRun = st.lossRun; st.maxLossRunAmt = Math.max(st.maxLossRunAmt, st.lossRunAmt); }
      if (o.pair && o.perLeg) {
        // Even + Odd pair: every leg advances ITS OWN recovery from ITS OWN result.
        if (cfg.accountSwitch === 'live-demo-cycle' || o.mode === this.mode || !this.manualLive) {
          const lst = st.legRec[this.legRecKey(m)];
          o.legs.forEach(lg => {
            const rc = (cfg.legRecovery && cfg.legRecovery[lg.key]) || cfg.recovery, s = lst[lg.key], lw = lg.profit > 0;
            if (rc.method === 'winride') S.rideAdvance(rc, s.rs, lw, lg.stake, lg.profit, lg.kind);
            else { s.step = S.advance(rc, s.step, lw); if (s.step < 0) { s.step = 0; recoveryCapStop = true; } }
            const nx = rc.method === 'winride' ? S.rideStake(rc, s.rs, null).stake : S.nextStake(rc, s.step);
            this.log(lg.label + ' leg ' + (lw ? 'WIN +' : 'LOSS ') + lg.profit.toFixed(2) + ' [' + rc.method + '] | next ' + lg.label + ' stake ' + nx.toFixed(2) + (rc.method === 'winride' ? ' | pool ' + s.rs.pool.toFixed(2) : ' | step ' + s.step), lw ? 'ok' : 'err');
          });
        }
      } else if (cfg.tradeType !== 'accu') {
        if (cfg.accountSwitch === 'live-demo-cycle') {
          const recovery = this.recoveryState(m);
          if (cfg.recovery.method === 'winride') S.rideAdvance(cfg.recovery, recovery.rs, won, o.legStake || o.stake, profit, o.kind, o.pair ? Math.max(0, -profit) : undefined);
          else { recovery.step = S.advance(cfg.recovery, recovery.step, won); if (recovery.step < 0) { recovery.step = 0; recoveryCapStop = true; } }
        } else if (o.mode === this.mode || !this.manualLive) {
          if (cfg.recovery.method === 'winride') S.rideAdvance(cfg.recovery, st.rs, won, o.legStake || o.stake, profit, o.kind, o.pair ? Math.max(0, -profit) : undefined);
          else { st.step = S.advance(cfg.recovery, st.step, won); if (st.step < 0) { st.step = 0; recoveryCapStop = true; } }
        }
      }
      if (won && !o.perLeg && hadRideLosses && cfg.recovery && cfg.recovery.method === 'winride' && cfg.recovery.entry === 'win' && cfg.recovery.crossWindowDirection) {
        this.crossDirRemaining = Math.max(1, Math.min(100, Math.round(+cfg.recovery.crossWindowTrades || 1)));
        this.crossDirectionWaitLogged = false;
        this.log('Arm After Next Win triggered: the next ' + this.crossDirRemaining + ' trade' + (this.crossDirRemaining === 1 ? '' : 's') + ' will copy the other window’s latest direction.', 'warn');
      }
      this.syncRecoveryDisplay();
      const displayRecovery = this.recoveryState(this.mode);
      this.log((m === 'live' ? (o.paper ? 'PAPER LIVE ' : 'LIVE ') : (cfg.accountSwitch === 'live-demo-cycle' ? 'DEMO ' : '')) + (won ? 'WIN +' : 'LOSS ') + profit.toFixed(2) + ' | total ' + st.pnl.toFixed(2) + (st.pnlLive ? ' (live ' + st.pnlLive.toFixed(2) + ')' : '') + (cfg.recovery.method === 'winride' ? ' | pool ' + displayRecovery.rs.pool.toFixed(2) + ' | win-ride ' + displayRecovery.rs.wins : ' | next step ' + displayRecovery.step) + (resultLagMs == null ? '' : ' | result received ' + resultLagMs + ' ms after contract end'), won ? 'ok' : 'err');
      this.n({ type: 'result', won, profit, trade: o, time: receivedAt, timing });
      if (cfg.accountSwitch === 'live-demo-cycle' && !this.manualLive) {
        if (m === 'live') {
          st.liveRun = won ? 0 : st.liveRun + 1; st.demoRun = 0; st.demoLossRun = 0;
          if (!won && st.liveRun >= cfg.cycleLiveLosses) { this.mode = 'demo'; st.liveRun = 0; st.demoRun = 0; st.demoLossRun = 0; this.syncRecoveryDisplay(); this.log('SWITCHING TO DEMO after ' + cfg.cycleLiveLosses + ' consecutive ' + (o.paper ? 'PAPER LIVE' : 'LIVE') + ' losses. The next trade is a real DEMO trade; its results do not count toward the Live Martingale.', 'warn'); this.n({ type: 'mode', mode: 'demo', after: cfg.cycleLiveLosses, cycle: true }); }
        } else {
          st.demoRun = won ? st.demoRun + 1 : 0; st.demoLossRun = won ? 0 : (st.demoLossRun || 0) + 1; st.liveRun = 0;
          const byWin = won && st.demoRun >= cfg.cycleDemoWins, byLoss = !won && cfg.cycleDemoLosses > 0 && st.demoLossRun >= cfg.cycleDemoLosses;
          if (byWin || byLoss) { const n = byWin ? cfg.cycleDemoWins : cfg.cycleDemoLosses; this.mode = 'live'; st.demoRun = 0; st.demoLossRun = 0; st.liveRun = 0; this.syncRecoveryDisplay(); const real = this.realLiveOn(), lr = this.recoveryState('live'); this.log('SWITCHING BACK TO ' + (real ? 'LIVE (real money)' : 'PAPER LIVE (virtual, runs on the Demo account)') + ' after ' + n + ' consecutive DEMO ' + (byWin ? 'wins' : 'losses') + '. ' + (cfg.recovery.method === 'winride' ? 'Win-ride recovery continues.' : 'Martingale continues at step ' + lr.step + '.'), 'warn'); this.n({ type: 'mode', mode: 'live', paper: !real, liveId: real && this.live.account && this.live.account.loginid, after: n, why: byWin ? 'wins' : 'losses', cycle: true }); }
        }
      } else if (m === 'demo') {
        st.demoRun = won ? 0 : st.demoRun + 1;
        if (!this.manualLive && cfg.liveAfter > 0 && (this.live || cfg.accountSwitch === 'demo-paper') && st.demoRun >= cfg.liveAfter) { this.mode = 'live'; st.liveRun = 0; const cont = cfg.liveStake === 'continue'; if (!cont) { st.step = 0; st.rs = S.freshRide(); } const virtual = cfg.accountSwitch === 'demo-paper'; this.log('SWITCHING TO ' + (virtual ? 'PAPER LIVE' : 'LIVE') + ' after ' + st.demoRun + ' demo losses in a row. The next trade ' + (virtual ? 'is virtual (no real money), ' : 'uses REAL money, ') + (cont ? 'continuing demo step ' + st.step : 'starting at the base stake') + '.', 'warn'); st.demoRun = 0; this.n({ type: 'mode', mode: 'live', paper: virtual, liveId: !virtual && this.live.account && this.live.account.loginid, after: cfg.liveAfter }); }
      } else if (won) { st.liveRun = 0; st.liveStreak = 0; if (!this.manualLive) { this.mode = 'demo'; st.demoRun = 0; this.log((o.paper ? 'Paper Live' : 'Live') + ' win - back to DEMO.', 'ok'); this.n({ type: 'mode', mode: 'demo' }); } }
      else {
        // liveRun counts towards going back to Demo; liveStreak counts towards stopping and survives that switch (only a Live win resets it).
        st.liveRun++; st.liveStreak = (st.liveStreak || 0) + 1;
        if (cfg.liveMax > 0 && st.liveStreak >= cfg.liveMax) { this.mode = 'demo'; this.manualLive = false; st.liveRun = 0; this.n({ type: 'mode', mode: 'demo' }); return this.stop('max live losses in a row (' + cfg.liveMax + '), live P/L ' + st.pnlLive.toFixed(2)); }
        if (cfg.liveBack > 0 && st.liveRun >= cfg.liveBack) { this.mode = 'demo'; this.manualLive = false; st.liveRun = 0; st.demoRun = 0; this.log('SWITCHING TO DEMO after ' + cfg.liveBack + ' ' + (o.paper ? 'Paper Live' : 'Live') + ' losses in a row.', 'warn'); this.n({ type: 'mode', mode: 'demo', after: cfg.liveBack, cycle: true }); }
      }
      this.stepAfterResult(won);
      const L = cfg.limits, lp = m === 'live' ? st.pnlLive : st.pnlDemo;
      if (L.takeProfit > 0 && lp >= L.takeProfit) return this.stop('take-profit reached (' + (m === 'live' ? 'live ' : '') + lp.toFixed(2) + ')');
      if (L.stopLoss > 0 && lp <= -L.stopLoss) return this.stop('stop-loss reached (' + (m === 'live' ? 'live ' : '') + lp.toFixed(2) + ')');
      if (L.maxTrades > 0 && st.trades >= L.maxTrades) return this.stop('max trades reached');
      if (recoveryCapStop) return this.stop('Martingale limit reached - stopped as configured.');
      if (L.cooldownAfter > 0 && st.streak >= L.cooldownAfter) { st.cooldownUntil = Date.now() + L.cooldownSec * 1000; st.streak = 0; this.log('Loss cooldown: no trades for ' + L.cooldownSec + 's.', 'warn'); }
      this.emitStats();
      this.continueAtExpiry(o, c);
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = Bot; else root.Bot = Bot;
})(typeof window !== 'undefined' ? window : globalThis);
