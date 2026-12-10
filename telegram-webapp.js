/* Telegram Mini App bootstrap. Also works when opened in a normal browser. */
(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    if (typeof tg.setHeaderColor === 'function') tg.setHeaderColor('#041210');
    if (typeof tg.setBackgroundColor === 'function') tg.setBackgroundColor('#041210');
  } catch (e) {
    console.warn('Telegram Mini App setup:', e);
  }
})();
