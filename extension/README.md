# Axion Wallet browser extension

A Manifest V3 extension for Chromium browsers (Chrome, Edge, Brave, Arc, Opera). The popup frames the Axion app's `/popup` route, so it runs the same wallet as the site: create or import a key, unlock, run AI agents, swap, read activity and manage keys, at 375×600.

## Files

| File | What it does |
|---|---|
| `manifest.json` | Popup, icons, host permission and frame permission for one app origin |
| `config.js` | The app origin the popup opens |
| `popup.html`, `popup.css`, `popup.js` | Frames `<origin>/popup`. If the app can't be reached, it shows a retry button and a link to open the app in a tab |
| `content.js` | Runs only on the app origin. It answers the install page's "is it installed?" message with the extension's version |
| `build.mjs` | Packs the files above for one origin into `frontend/public/downloads/axion-wallet-extension.zip` |

The files in the repository use `http://localhost:3000`, so you can load this folder directly during development.

## Load it during development

1. Run the backend and `cd frontend && npm run dev`.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick this folder.
3. Pin Axion from the puzzle-piece menu and click the icon.

## Build the download

```bash
node extension/build.mjs                    # origin from the environment, else https://axion-wallet.vercel.app
node extension/build.mjs --dev              # http://localhost:3000
AXION_APP_URL=https://example.com node extension/build.mjs
```

The origin comes from the first of these that is set: `AXION_APP_URL`, `NEXT_PUBLIC_APP_URL`, then Vercel's `VERCEL_PROJECT_PRODUCTION_URL`. If none is set, it uses the hosted app. The frontend runs the build on its own: `predev` runs it with `--dev` and `prebuild` runs it for production. The zip is generated, so git ignores it.

## How the app knows it is in the popup

`/popup` sets a flag in that frame's `sessionStorage` and opens `/dashboard`. The flag only counts while the page is inside a frame, so a tab opened with **Expand** gets the full layout. In popup mode:

- `AppShell` renders `ExtensionShell`, with a compact header, one scrolling page and bottom tabs. The unlock screen is smaller.
- `<html>` gets `surface-ext`, which tightens a few styles in `globals.css`.
- Links to pages that don't fit a popup, such as the landing page, the verifier and `/extension`, open in a new tab.

## Security notes

- The extension holds no keys or wallet data, and it has no background worker or `chrome.storage`. The vault stays encrypted in the app's `localStorage`. The secret key exists only in the app's signing worker while the popup is open.
- Because the extension has host permission for the app origin, the framed page gets the same storage as a normal tab (Chrome does not partition it). That is why the popup and the site share one vault.
- Closing the popup ends the frame and the signing worker, so the wallet is locked the next time it opens.

## Publishing to the Chrome Web Store

Build for the production origin, upload the zip, then set `NEXT_PUBLIC_EXTENSION_STORE_URL` on the frontend to the listing URL. After that, **Add to browser** on `/extension` installs from the store in one click.
