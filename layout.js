// Tiles layout (default) + iOS-style pop-up sheet + guided connection wizard. Moves the existing cards (ids/listeners intact) in and out of the sheet.
(function () {
  const $ = id => document.getElementById(id), side = $('side'), store = $('store'), wrap = $('wrap'), sheet = $('sheet'), body = $('sh-body');
  const N = window.__native, R = () => window.__rdb;
  const cards = [...side.querySelectorAll(':scope>details.card')];
  const META = [
    { ico: '🔌', c: ['#0a84ff', '#5e5ce6'], sub: () => R().client && R().client.account ? (R().isReal ? 'REAL ' : 'Demo ') + R().client.account.loginid : 'Not connected' },
    { ico: '📈', c: ['#30d158', '#00b894'], sub: () => $('symbol').selectedOptions[0]?.textContent.replace(/ Index$/, '') + ' · ' + $('gran').selectedOptions[0].textContent.replace(' minutes', 'm').replace(' minute', 'm') + ' · ' + $('stake').value },
    { ico: '🎯', c: ['#bf5af2', '#ff2d92'], sub: () => $('ttype').value === 'risefall' && $('tside').value === 'forecast' ? 'Not used (forecast mode)' : $('ttype').value === 'risefall' && $('dunit').value === 't' && $('tside').value !== 'signal' ? 'Not used (tick expiry)' : [...document.querySelectorAll('.meth:checked')].map(x => x.value.toUpperCase()).join('+') || 'none' },
    { ico: '♻️', c: ['#ff9f0a', '#ff6a3d'], sub: () => $('rmethod').selectedOptions[0].textContent + (['fixed', 'winride'].includes($('rmethod').value) ? '' : ' ×' + $('rsteps').value) },
    { ico: '🛡️', c: ['#ff453a', '#d92d6f'], sub: () => 'TP ' + $('tp').value + ' · SL ' + $('sl').value },
    { ico: '✈️', c: ['#32ade6', '#0a84ff'], sub: () => $('tgon').checked ? 'On' : 'Off' },
    { ico: '🔁', c: ['#ff453a', '#ff9f0a'], sub: () => +$('liveafter').value > 0 ? 'Live after ' + $('liveafter').value + ' losses' : 'Off' }
  ];
  const titleOf = c => c.querySelector('summary').textContent.replace(/^\S+\s*/, '').trim();
  let mode = 'tiles', openOwner = null, tilesEl, wizTile;

  /* ---------- guided wizard ---------- */
  const wiz = document.createElement('div'); wiz.id = 'wizard'; wiz.className = 'card'; let step = 0;
  const STEPS = [
    { t: 'Get a Deriv DEMO account', h: () => `<p>You trade with virtual money first, so nothing real is at risk.</p><ol><li>Open Deriv and sign in (or create a free account).</li><li>Switch to your <b>Demo</b> account (the account selector at the top says <i>Demo</i>, ID starts with <b>VRT</b>).</li></ol><button class="btn ghost" data-open="https://app.deriv.com">Open Deriv ↗</button>`, ok: () => true },
    { t: 'Create an API token', h: () => `<p>The token lets the bot place trades for you. Create it while the <b>Demo</b> account is selected.</p><ol><li>Deriv → <b>Settings</b> → <b>API token</b>.</li><li>Tick only <b>Read</b> and <b>Trade</b>. Leave Payments, Admin and Trading information unticked.</li><li>Give it a name like <i>Deap Ai</i>, press <b>Create</b>, then <b>copy</b> the token.</li></ol><button class="btn ghost" data-open="https://app.deriv.com/account/api-token">Open the token page ↗</button>`, ok: () => true },
    { t: 'Paste your token', h: () => `<label>API token<input id="w-token" type="password" autocomplete="off" placeholder="paste the token here" value="${$('token').value.replace(/"/g, '')}"></label><label class="row"><input id="w-rem" type="checkbox" ${$('remember').checked ? 'checked' : ''}> Remember it on this computer (encrypted)</label><label>App ID <small>(new pat_ tokens: the App ID of your PAT app)</small><input id="w-app" value="${$('appid').value.replace(/"/g, '')}"></label><p class="hint" id="w-hint">Old tokens are letters and numbers; new tokens start with pat_. Never share it with anyone.</p>`, ok: () => /^(pat_[A-Za-z0-9_.-]{4,400}|[A-Za-z0-9]{8,64})$/.test($('token').value.trim()) && !(/^pat_/i.test($('token').value.trim()) && !/^[A-Za-z0-9_-]{1,64}$/.test($('appid').value.trim() === '1089' ? '' : $('appid').value.trim())), bind() { const t = $('w-token'), h = $('w-hint'), r = $('w-rem'), ap = $('w-app'); const sync = () => { $('token').value = t.value.trim(); $('appid').value = ap.value.trim(); $('remember').checked = r.checked; $('token').dispatchEvent(new Event('input', { bubbles: true })); const ok = STEPS[2].ok(), needApp = /^pat_/i.test(t.value.trim()) && (!ap.value.trim() || ap.value.trim() === '1089'); h.textContent = needApp ? '⚠ New pat_ token: enter the App ID of your own Deriv app below (not 1089). It comes from developers.deriv.com, where you registered the app.' : !t.value ? 'Old tokens are letters and numbers; new tokens start with pat_. Never share it with anyone.' : ok ? '✓ Looks like a valid token.' : '✗ That does not look like a Deriv token (letters and numbers, or starting with pat_).'; h.className = 'hint ' + (!t.value ? '' : ok ? 'okc' : 'errc'); nav(); }; t.oninput = r.onchange = ap.oninput = sync; sync(); } },
    { t: 'Connect', h: () => `<p>Press connect. The bot signs in to Deriv and shows your account and balance.</p><button class="btn" id="w-go">Connect now</button><div id="w-res" class="res"></div>`, ok: () => !!(R().client && R().client.account), bind() { const res = $('w-res'), show = () => { const a = R().client && R().client.account; res.className = 'res ' + (a ? 'good' : ''); res.innerHTML = a ? `✅ Connected: <b>${R().isReal ? 'REAL' : 'DEMO'} ${a.loginid}</b><br>Balance ${(R().balance || 0).toFixed(2)} ${a.currency}` + (R().isReal ? '<br><b class="errc">This is a REAL account. Go back and use a Demo token for testing.</b>' : '') : ''; nav(); }; $('w-go').onclick = async () => { res.className = 'res'; res.textContent = 'Connecting…'; const ok = await R().connect(); if (ok) show(); else { res.className = 'res bad'; res.innerHTML = '❌ ' + (R().lastErr || 'Could not connect') + '<br><small>Check the token is correct, has Read + Trade, and your internet works. If it keeps failing, try App ID / Endpoint in Connection settings.</small>'; nav(); } }; show(); } },
    { t: 'Pick a market & go', h: () => `<label>Market<select id="w-sym"></select></label><div class="grid2"><label>Stake<input id="w-stake" type="number" min="0.35" step="0.01" value="${$('stake').value}"></label><label>Candle<select id="w-gran">${$('gran').innerHTML}</select></label></div><p class="hint">Safe defaults are set (Martingale capped, stop-loss 10, take-profit 10). You can fine-tune everything from the tiles. Press <b>Finish</b>, then <b>START BOT</b>.</p>`, ok: () => true, bind() { const s = $('w-sym'); s.innerHTML = $('symbol').innerHTML; s.value = $('symbol').value; $('w-gran').value = $('gran').value; const push = (a, b) => { $(a).value = b.value; $(a).dispatchEvent(new Event('change', { bubbles: true })); }; s.onchange = () => push('symbol', s); $('w-stake').oninput = () => push('stake', $('w-stake')); $('w-gran').onchange = () => push('gran', $('w-gran')); } }
  ];
  function drawWiz() {
    const S = STEPS[step];
    wiz.innerHTML = `<div class="dots">${STEPS.map((_, i) => `<i class="${i < step ? 'done' : i === step ? 'cur' : ''}"></i>`).join('')}</div><div class="wz-step">Step ${step + 1} of ${STEPS.length}</div><h3>${S.t}</h3><div class="wz-body">${S.h()}</div><div class="wz-nav"><button class="btn ghost" id="w-back" ${step ? '' : 'disabled'}>Back</button><button class="btn" id="w-next"></button></div>`;
    wiz.querySelectorAll('[data-open]').forEach(b => b.onclick = () => window.open(b.dataset.open, '_blank'));
    $('w-back').onclick = () => { step--; drawWiz(); }; $('w-next').onclick = () => { if (step === STEPS.length - 1) { closeSheet(); return; } step++; drawWiz(); };
    S.bind && S.bind(); nav(); wizTileUpdate();
  }
  function nav() { const n = $('w-next'); if (!n) return; n.textContent = step === STEPS.length - 1 ? 'Finish ✓' : 'Next →'; n.disabled = !STEPS[step].ok(); }
  function wizTileUpdate() { if (!wizTile) return; const done = R().client && R().client.account; wizTile.querySelector('small').textContent = done ? 'Connected · tap to review' : 'Step ' + (step + 1) + ' of ' + STEPS.length + ' · tap to continue'; wizTile.classList.toggle('done', !!done); }

  /* ---------- tiles ---------- */
  function buildTiles() {
    tilesEl = document.createElement('div'); tilesEl.id = 'tiles';
    wizTile = tile('🧭', ['#ff9f0a', '#ff375f'], 'Guided setup', '', () => openSheet('Guided setup', wiz, wizTile, drawWiz)); wizTile.classList.add('wide'); tilesEl.appendChild(wizTile);
    cards.forEach((c, i) => { const m = META[i], t = tile(m.ico, m.c, titleOf(c), '', () => openSheet(titleOf(c), c, t)); t.dataset.i = i; tilesEl.appendChild(t); });
    [...tilesEl.children].forEach((t, i) => t.style.setProperty('--i', i));
  }
  function tile(ico, c, title, sub, fn) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tile'; b.style.setProperty('--ic1', c[0]); b.style.setProperty('--ic2', c[1]);
    b.innerHTML = `<span class="ico">${ico}</span><span class="tx"><b>${title}</b><small>${sub}</small></span>`; b.onclick = fn; return b;
  }
  function refreshTiles() { if (!tilesEl) return; tilesEl.querySelectorAll('.tile[data-i]').forEach(t => { try { t.querySelector('small').textContent = META[+t.dataset.i].sub(); } catch (_) {} }); wizTileUpdate(); }
  document.addEventListener('input', () => setTimeout(refreshTiles, 0)); document.addEventListener('change', () => setTimeout(refreshTiles, 0)); document.addEventListener('rdb-conn', refreshTiles); setInterval(refreshTiles, 2000);

  /* ---------- sheet ---------- */
  let cur = null, homeTile = null, closing = false;
  function setOrigin(t) { const r = t.getBoundingClientRect(); sheet.style.setProperty('--ox', (r.left + r.width / 2) + 'px'); sheet.style.setProperty('--oy', (r.top + r.height / 2) + 'px'); }
  function openSheet(title, el, from, before) {
    if (cur) return; cur = el; $('sh-title').textContent = title; if (el.tagName === 'DETAILS') el.open = true; body.appendChild(el); before && before();
    wrap.className = 'on open'; sheet.style.transform = ''; sheet.style.translate = ''; setOrigin(from);
  }
  function closeSheet() {
    if (!cur || closing) return; closing = true; wrap.className = ''; const el = cur; store.appendChild(el); cur = null; closing = false; sheet.style.translate = ''; sheet.style.opacity = ''; refreshTiles();
  }
  $('sh-done').onclick = closeSheet; wrap.querySelector('.scrim').onclick = closeSheet; document.addEventListener('keydown', e => e.key === 'Escape' && closeSheet());


  /* ---------- layout switch ---------- */
  function arrange(m) {
    mode = m; document.body.dataset.layout = m; $('layoutbtn').textContent = m === 'tiles' ? '▦ Tiles' : '☰ Classic';
    if (m === 'tiles') { if (!tilesEl) buildTiles(); cards.forEach(c => store.appendChild(c)); side.appendChild(tilesEl); refreshTiles(); }
    else { closeSheetNow(); if (tilesEl && tilesEl.parentNode) tilesEl.remove(); cards.forEach(c => side.appendChild(c)); }
    try { N ? N.set({ derivLayout: m }) : localStorage.setItem('rdb_derivLayout', JSON.stringify(m)); } catch (_) {}
    window.dispatchEvent(new Event('resize'));
  }
  function closeSheetNow() { if (cur) { store.appendChild(cur); cur = null; } wrap.className = ''; closing = false; }
  $('layoutbtn').onclick = () => arrange(mode === 'tiles' ? 'classic' : 'tiles');

  (async () => {
    let saved = 'tiles', tok = '';
    try { const g = N ? await N.get(['derivLayout', 'derivToken']) : { derivLayout: JSON.parse(localStorage.getItem('rdb_derivLayout') || 'null') }; saved = g.derivLayout || 'tiles'; tok = g.derivToken || ''; } catch (_) {}
    while (!window.__ready) await new Promise(r => setTimeout(r, 30));
    arrange(saved);
    if (saved === 'tiles' && !tok && !(R().client && R().client.account)) setTimeout(() => openSheet('Guided setup', wiz, wizTile, drawWiz), 500);
  })();
  window.__rdbLayout = { arrange, openSheet, closeSheet };
})();
