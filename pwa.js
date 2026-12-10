/* Mobile helpers: install button, offline cache, keep-screen-on while the bot trades. */
(() => {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const bar = document.querySelector('.bar-r'), btn = document.createElement('button');
  btn.id = 'installbtn'; btn.className = 'pill btnpill'; btn.textContent = '⬇ Install'; btn.hidden = true; if (bar) bar.appendChild(btn);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  let dp = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); dp = e; if (!standalone()) btn.hidden = false; });
  window.addEventListener('appinstalled', () => { btn.hidden = true; });
  btn.onclick = async () => { if (dp) { dp.prompt(); try { await dp.userChoice; } catch (_) {} dp = null; btn.hidden = true; } else alert('To install on iPhone / iPad: tap the Share button in Safari, then "Add to Home Screen".'); };
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone()) btn.hidden = false;

  // Keep the screen on while the bot is running (phones pause apps whose screen is off).
  let wl = null; const bot = () => window.__rdb && window.__rdb.bot;
  async function sync() {
    try {
      const run = !!(bot() && bot().running);
      if (run && !wl && document.visibilityState === 'visible' && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); }
      else if (!run && wl) { await wl.release(); wl = null; }
    } catch (_) {}
  }
  setInterval(sync, 2000);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else { sync(); const b = bot(); if (b && b.running && hiddenAt && Date.now() - hiddenAt > 15000) b.log('The app was in the background for a while - phones can pause it, so trades may have been missed. Keep the app open and the screen on while the bot trades.', 'warn'); hiddenAt = 0; }
  });
})();
