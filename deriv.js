// Thin Deriv WebSocket API client: request/response by req_id, streaming handlers by msg_type, auto-reconnect.
(function (root) {
  class Deriv {
    constructor(opts) {
      this.url = opts.url; this.appId = opts.appId; this.getUrl = opts.getUrl || null; this.modern = !!opts.getUrl;
      this.WS = opts.WebSocket || WebSocket; this.ws = null; this.rid = 1; this.pending = new Map(); this.on = {};
      this.token = null; this.closed = false; this.status = 'idle'; this.subs = []; this.lastMsg = Date.now();
      this.staleMs = opts.staleMs || 60000; this.watchMs = opts.watchMs || 10000;
      this.retryTimer = null; this.retry = 0; this.pinger = null; this.watch = null;
      // Serialize order requests and back off after broker rate-limit responses.
      this.orderQueue = Promise.resolve(); this.lastOrderAt = 0; this.orderCooldownUntil = 0; this.rateLimitCount = 0; this.orderSpacingMs = 250; this.lastLimitAt = 0;
      // Request governor: remembers when each request left, learns the broker's real per-minute allowance the first time it is hit,
      // then WAITS for room instead of sending a request that would be rejected (and instead of a long trading pause).
      this.reqLog = []; this.budgetWindowMs = 60000; this.learnedBudget = null; this.budgetWaits = 0; this.budgetRecoverMs = 90000;
    }
    pruneReqLog() { const now = Date.now(); while (this.reqLog.length && now - this.reqLog[0] > this.budgetWindowMs) this.reqLog.shift(); return this.reqLog.length; }
    // Wait until `need` more requests fit inside the learned allowance. No-op until the broker has told us its limit once.
    // A late order is worse than no order: if it cannot leave before the bot's deadline it is dropped (never placed on an old digit).
    staleError() { return Object.assign(new Error('Order dropped: it would have been placed late (waiting for the Deriv request limit), so it was not placed on an old digit. The next fresh digit will trade.'), { code: 'StaleOrder' }); }
    async waitForBudget(need) {
      if (!this.learnedBudget) return;
      if (Date.now() - this.lastLimitAt > this.budgetRecoverMs) { this.learnedBudget = Math.min(360, this.learnedBudget + Math.max(2, Math.round(this.learnedBudget * 0.08))); this.lastLimitAt = Date.now(); }
      for (let guard = 0; guard < 400; guard++) {
        const used = this.pruneReqLog();
        if (!used || used + need <= this.learnedBudget) return;
        const idx = Math.min(used - 1, Math.max(0, used + need - this.learnedBudget - 1));
        this.budgetWaits++;
        const nap = Math.min(5000, Math.max(100, this.reqLog[idx] + this.budgetWindowMs - Date.now() + 30));
        if (this.orderDeadline && Date.now() + nap > this.orderDeadline) throw this.staleError();
        await new Promise(r => setTimeout(r, nap));
      }
    }
    // Called when the broker rejects a request for rate limiting: remember the allowance and use a SHORT pause (the governor does the rest).
    noteRateLimit(e) {
      const used = this.pruneReqLog();
      this.learnedBudget = Math.max(8, Math.min(this.learnedBudget || 1e9, used - 4));
      this.rateLimitCount = Math.min(4, this.rateLimitCount + 1); this.lastLimitAt = Date.now();
      const delay = Math.min(8000, 2000 * Math.pow(2, this.rateLimitCount - 1));
      this.orderCooldownUntil = Date.now() + delay; if (e) e.orderCooldownMs = delay;
    }
    endpoint() { return this.url + (this.url.includes('?') ? '&' : '?') + 'app_id=' + encodeURIComponent(this.appId); }
    handle(type, fn) { (this.on[type] = this.on[type] || []).push(fn); }
    emit(type, d) { (this.on[type] || []).forEach(f => { try { f(d); } catch (e) { console.error(e); } }); }
    async connect() {
      this.closed = false; this.setStatus('connecting');
      let url;
      try { url = this.getUrl ? await this.getUrl() : this.endpoint(); }
      catch (e) { this.setStatus('closed'); throw e; }
      return new Promise((res, rej) => {
        let ws;
        try { ws = this.ws = new this.WS(url); }
        catch (e) { this.setStatus('closed'); rej(e); return; }
        let opened = false, gone = false, pinger = null, watch = null, openTimer = null;
        const clearLocalTimers = () => {
          clearInterval(pinger); clearInterval(watch); clearTimeout(openTimer);
          if (this.pinger === pinger) this.pinger = null;
          if (this.watch === watch) this.watch = null;
        };
        const onClose = (ev) => {
          if (gone) return;
          gone = true; clearLocalTimers();
          const isCurrent = this.ws === ws;
          // A delayed close event from an older socket must never tear down the new socket's timers or requests.
          if (isCurrent) {
            this.pending.forEach(p => { clearTimeout(p.t); p.rej(new Error('Connection closed')); });
            this.pending.clear();
            this.setStatus('closed');
            this.emit('disconnect', { code: ev && ev.code || 0, reason: ev && ev.reason || '', wasClean: !!(ev && ev.wasClean) });
          }
          if (!opened) rej(new Error((ev && ev.reason) || 'Could not connect'));
          if (isCurrent) this.scheduleRetry();
        };
        openTimer = setTimeout(() => {
          if (!opened && !gone) {
            try { ws.close(); } catch (_) {}
            onClose({ code: 0, reason: 'Connection opening timed out' });
          }
        }, 20000);
        ws.onopen = () => {
          if (gone || this.ws !== ws) { try { ws.close(); } catch (_) {} return; }
          opened = true; clearTimeout(openTimer); this.lastMsg = Date.now(); this.setStatus('open');
          pinger = setInterval(() => {
            if (this.ws === ws) this.send({ ping: 1 }, 12000).catch(() => {});
          }, 25000);
          // Detect a silent/dead socket, but keep this watchdog scoped to this socket only.
          watch = setInterval(() => {
            if (this.ws === ws && Date.now() - this.lastMsg > this.staleMs) {
              const silentFor = Math.round((Date.now() - this.lastMsg) / 1000);
              ws.onclose = null; ws.onmessage = null;
              try { ws.close(); } catch (_) {}
              onClose({ code: 0, reason: 'No server messages for ' + silentFor + ' seconds' });
            }
          }, this.watchMs);
          this.pinger = pinger; this.watch = watch;
          res();
        };
        ws.onmessage = ev => {
          if (this.ws !== ws || gone) return;
          this.lastMsg = Date.now();
          let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
          const p = m.req_id && this.pending.get(m.req_id);
          if (p) {
            this.pending.delete(m.req_id); clearTimeout(p.t);
            m.error ? p.rej(Object.assign(new Error(m.error.message), { code: m.error.code, msg: m })) : p.res(m);
          } else if (m.error) this.emit('error', m);
          if (m.msg_type) this.emit(m.msg_type, m);
        };
        ws.onclose = onClose;
        ws.onerror = () => {
          if (!opened && !gone) {
            try { ws.close(); } catch (_) {}
            onClose({ code: 0, reason: 'WebSocket connection error' });
          }
        };
      });
    }
    async reconnect() {
      if (this.closed || this.status === 'connecting') return;
      try {
        await this.connect();
        if (!this.ws || (typeof this.ws.readyState === 'number' && this.ws.readyState !== 1)) throw new Error('Socket closed during reconnect');
        this.retry = 0;
        if (this.token && !this.modern) await this.authorize(this.token);
        this.emit('reconnected', {});
      } catch (_) { this.scheduleRetry(); }
    }
    // Retry with bounded exponential backoff; failed OTP/link requests are retried too.
    scheduleRetry() {
      if (this.closed || this.retryTimer) return;
      this.retry = Math.min((this.retry || 1) * 2, 30);
      const delay = this.retry * 1000;
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.reconnect(); }, delay);
    }
    setStatus(s) { this.status = s; this.emit('status', { status: s }); }
    isOrderRequest(obj) { return !!(obj && (obj.proposal || obj.buy)); }
    isRateLimitError(e) { const code = String(e && e.code || '').toLowerCase(), msg = String(e && e.message || '').toLowerCase(); return code.includes('rate') || msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('request limit'); }
    send(obj, timeout = 15000) {
      if (this.isOrderRequest(obj)) {
        const tq = Date.now();
        const run = async () => {
          const wait = Math.max(0, this.orderSpacingMs - (Date.now() - this.lastOrderAt));
          if (wait) await new Promise(r => setTimeout(r, wait));
          await this.waitForBudget(obj.buy ? 3 : 1); // an order also needs its result stream + cleanup
          if (this.orderDeadline && Date.now() > this.orderDeadline) throw this.staleError();
          if (Date.now() < this.orderCooldownUntil) {
            const left = Math.ceil((this.orderCooldownUntil - Date.now()) / 1000);
            throw Object.assign(new Error('Deriv order rate-limit cooldown: retrying after ' + left + 's; no duplicate order was sent.'), { code: 'RateLimitCooldown' });
          }
          this.lastOrderAt = Date.now(); const queueMs = this.lastOrderAt - tq;
          try { const result = await this._sendNow(obj, timeout); this.rateLimitCount = 0; if (result && typeof result === 'object') { try { Object.defineProperty(result, '_timing', { value: { queueMs, networkMs: Date.now() - this.lastOrderAt }, enumerable: false }); } catch (_) {} } return result; }
          catch (e) {
            if (this.isRateLimitError(e)) this.noteRateLimit(e);
            throw e;
          }
        };
        const task = this.orderQueue.then(run, run);
        this.orderQueue = task.catch(() => {});
        return task;
      }
      return this._sendNow(obj, timeout);
    }
    // Paired orders: ONE queue slot, then every request is written to the socket in the same instant (no 1.5 s spacing between the legs).
    // Returns an array of Promise.allSettled-style results, in the same order as objs.
    sendGroup(objs, timeout = 15000) {
      const run = async () => {
        const wait = Math.max(0, this.orderSpacingMs - (Date.now() - this.lastOrderAt));
        if (wait) await new Promise(r => setTimeout(r, wait));
        try { await this.waitForBudget(objs.length * 3); } catch (e) { return objs.map(() => ({ status: 'rejected', reason: e })); }
        if (Date.now() < this.orderCooldownUntil) {
          const left = Math.ceil((this.orderCooldownUntil - Date.now()) / 1000);
          const reason = Object.assign(new Error('Deriv order rate-limit cooldown: retrying after ' + left + 's; no duplicate order was sent.'), { code: 'RateLimitCooldown' });
          return objs.map(() => ({ status: 'rejected', reason }));
        }
        this.lastOrderAt = Date.now();
        const out = await Promise.allSettled(objs.map(o => this._sendNow(o, timeout)));
        const limited = out.find(r => r.status === 'rejected' && this.isRateLimitError(r.reason));
        if (limited) this.noteRateLimit(limited.reason);
        else if (out.every(r => r.status === 'fulfilled')) this.rateLimitCount = 0;
        return out;
      };
      const task = this.orderQueue.then(run, run);
      this.orderQueue = task.catch(() => {});
      return task;
    }
    _sendNow(obj, timeout = 15000) {
      return new Promise((res, rej) => {
        if (!this.ws || this.ws.readyState !== 1) return rej(new Error('Not connected'));
        const id = this.rid++, ws = this.ws; if (!obj.ping) this.reqLog.push(Date.now());
        const t = setTimeout(() => { this.pending.delete(id); rej(new Error('Request timed out')); }, timeout);
        this.pending.set(id, { res, rej, t });
        try { ws.send(JSON.stringify({ ...obj, req_id: id })); }
        catch (e) { this.pending.delete(id); clearTimeout(t); rej(e); }
      });
    }
    async authorize(token) { const r = await this.send({ authorize: token }); this.token = token; this.account = r.authorize; return r.authorize; }
    close() {
      this.closed = true; clearInterval(this.pinger); clearInterval(this.watch); clearTimeout(this.retryTimer);
      this.retryTimer = null; this.pinger = this.watch = null;
      try { this.ws && this.ws.close(); } catch (_) {}
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = Deriv; else root.Deriv = Deriv;
})(typeof window !== 'undefined' ? window : globalThis);
