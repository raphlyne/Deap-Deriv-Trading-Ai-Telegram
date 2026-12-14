# Deap Ai Telegram Mini App — v2.6.20

This folder is the static HTTPS website build of Deap Ai Deriv Bot v2.6.20, prepared for Telegram Mini Apps. It is built from the desktop project's `app/` files using its existing mobile build process, so it includes the current app scripts and styles rather than the older prebuilt mobile copy.

## Publish it with GitHub Pages

1. Create a new **public** GitHub repository, for example `deap-ai-telegram`.
2. Extract this ZIP on your computer.
3. Upload **the contents of this folder** to the repository's top level. `index.html` must be in the repository root (not inside another nested folder). Commit the upload.
4. In GitHub, open **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**; select branch `main` and folder `/(root)`, then Save.
6. Wait for GitHub Pages to publish. Your app URL will look like:
   `https://YOUR-GITHUB-USERNAME.github.io/deap-ai-telegram/`
7. Open that URL in an ordinary browser first and confirm the page loads over HTTPS. Then open it inside Telegram after connecting it to your bot.

## Connect the URL in BotFather

1. Open **@BotFather** in Telegram.
2. Send `/mybots` and choose your bot.
3. Open **Bot Settings → Configure Mini App** (the exact menu wording can vary).
4. Enable/configure the Mini App and paste your GitHub Pages HTTPS URL.
5. If you want a persistent button in the bot chat, configure the bot's **Menu Button** to open the Mini App. Use the same HTTPS URL.
6. Open your bot and tap the Mini App button to test it.

You can also configure the Mini App through BotFather's Mini App settings / main app URL option if those are what your BotFather menu displays.

## Important notes

- This is a **client-side trading app**. It connects directly to Deriv from the user's browser. A stable internet connection is required.
- Test with a Deriv **demo** account first. The app does not guarantee profits. Keep Telegram open and the app in the foreground while trading; mobile operating systems may suspend background activity.
- The Telegram Web Apps SDK is loaded from Telegram's official `https://telegram.org/js/telegram-web-app.js` endpoint. The local bootstrap calls `ready()` and `expand()` when the app is opened inside Telegram; it does nothing in a normal browser.
- The app's Telegram reporting feature currently asks for a Telegram bot token and sends Bot API requests from the browser. **Do not share a bot token in screenshots, chats, or a public repository.** For a public multi-user Mini App, move Telegram Bot API calls behind a private server/Cloudflare Worker rather than exposing a bot token in the browser.
- GitHub Pages provides static hosting only; it does not provide a private backend or protect client-side secrets.
- The `sw.js` service worker caches the app shell. When publishing a new version, increment the cache version in `sw.js` or clear the Telegram/browser site cache if an older build remains visible.

## Files

`index.html`, `style.css`, `strategy.js`, `deriv.js`, `bot.js`, `ui.js`, `layout.js`, `logo.png`, `pwa.js`, `telegram-webapp.js`, `manifest.webmanifest`, `sw.js`, and `icons/` are the app files. Keep their relative folder structure unchanged.

## What's new in v2.6.20
- **Paired: 2 trades at once → Even + Odd (digits)**: opens an EVEN and an ODD contract together, each with its own recovery panel (Fixed, Paroli, Martingale, Fibonacci or Win-Ride, with its own stakes). Each leg advances only from its own win or loss.
- **Pairs are placed at the same instant**: both legs of any paired trade are now sent together instead of 1.5 s apart.
- **Rate-limit pauses are short and self-correcting**: the app learns Deriv's real request allowance after the first rejection and paces itself, instead of stopping trading for 10-60 seconds.
- **Follow last digit** (Even / Odd and Matches / Differs): the trade follows the last digit, either immediately or after N digit ticks (the digit is read first, then traded after N ticks).
- **Faster orders**: the 1.5 s wait between orders is now 0.25 s, and the order log shows queue time vs network time.
