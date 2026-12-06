# Install the browser app

After [setting up the server](setup.md), open Shelf in Chrome over HTTPS or trusted loopback. Use Chrome's address-bar install control or its Install app menu item. When Chrome offers installation, Shelf also shows an **Install** button in the window actions. Chrome controls when it offers installation; engagement checks and an existing installation can suppress the offer. See [Chrome's install criteria](https://web.dev/articles/install-criteria) and [custom install prompts](https://web.dev/articles/customize-install).

The app is named **Shelf**, opens at the configured base path, and stays within that scope. Desktop Chrome can use window controls overlay when supported and enabled; other installations use a standalone window. The page starts with the system theme and remembers manual changes: `#f4f4f4` in light mode and `#202124` in dark mode. The manifest uses the light color for its launch background and default theme.

iOS users can use Safari's Share → Add to Home Screen action. Browsers without `beforeinstallprompt` receive no custom install banner. A missing Install button does not prevent ordinary browser access.

## Connection and offline behavior

The shared `ios-home-screen.css` stylesheet supplies a clipped 11px top surface for iOS Home Screen standalone mode, addressing the iOS 27 progressive blur without adding visible UI.
Both the application and offline shell include the surface, and the service worker caches the stylesheet with the public shell.
Its colour follows the app's chrome theme; regular browser tabs keep it hidden.
After updating, reload the installed app, accept any available shell update, and check its top edge on the affected iPhone during scrolling and theme changes.

Installation adds a launcher and an offline app shell. It does **not** copy the knowledge base to the device. Reading notes or attachments, searching, and saving edits need a live connection to the server.

Once the production service worker has installed successfully, an unavailable network produces an explicit offline page on the next navigation. Reconnect to the Shelf server, then choose **Try again**. An already open page may still show content in memory; that does not make the KB available offline. The worker never stores Markdown, API responses, search results, drafts, or MCP traffic. Any existing editor draft storage is separate from the service worker.

Navigations always try the network and are never saved in Cache Storage. The worker precaches the offline page, manifest, and icons, and caches only fingerprinted UI assets as they load. It does not replace server error responses with the offline page. Removing the installed app does not necessarily remove browser site storage; use Chrome's site settings to clear it if needed.

## Frontend integration and updates

After creating `#window-actions`, initialize the independent module once:

```ts
import { initializePwa } from './pwa';

initializePwa();
```

The module inserts `button#install-app.install-app` only after `beforeinstallprompt`, and removes it after it is used or the app is installed. Its SVG is decorative; the text and accessible name identify the action. The module sets `data-window-controls-overlay="true"` or `"false"` on `<html>` and updates it on overlay geometry changes. The parent UI owns layout with `env(titlebar-area-x)`, `env(titlebar-area-y)`, `env(titlebar-area-width)`, and `env(titlebar-area-height)`, plus any drag regions. No drag CSS is added by this module. See [Chrome's window controls overlay guide](https://web.dev/articles/window-controls-overlay).

Service worker registration runs only in production and in a secure context; HTTPS and trusted loopback origins qualify. Vite development does not register it. Build with `npm ci && npm run build` in `frontend` before running the backend or building the wheel. Vite copies `frontend/public` into `src/kb/static`; the existing wheel configuration includes that directory. Do not commit generated `src/kb/static` files.

The backend serves `/sw.js` as JavaScript with `Cache-Control: no-cache`, scope permission for the configured base path, and a version derived from the built index, worker source, and public assets. A changed bundle changes worker bytes automatically. New workers wait for existing tabs/windows to close, then delete old Shelf shell caches when activated. Close all Shelf tabs/windows and reopen to finish a pending update. Public metadata and icons revalidate; fingerprinted build assets have immutable HTTP caching. Unknown public assets return 404 instead of SPA HTML.

## Icons

`frontend/public/favicon.svg` is the vector source. The PNG/ICO derivatives include 192px and 512px standard and maskable icons and a 180px Apple touch icon. All variants use slate-blue strokes on transparent pixels. Maskable versions keep the three Shelf spines inside the central safe circle, following [Chrome's maskable icon guidance](https://web.dev/articles/maskable-icon).

Regenerate from the repository root without adding runtime dependencies:

```sh
uv run --no-project --with cairosvg --with pillow frontend/scripts/generate-icons.py
```

## Verify a production build

1. Run `uv run pytest tests/test_pwa.py` after building the frontend.
2. In Chrome DevTools → Application → Manifest, confirm the app identity, configured start URL/scope, 192px/512px icons, maskable safe area, and standalone display fallback.
3. In Application → Service workers, confirm the worker controls the app at the configured base path. Reload once after first registration if necessary. Wait for any installing worker to finish.
4. In Application → Cache Storage, inspect the `knowledge-shell-…` cache. It should contain only the public offline shell and loaded fingerprinted UI assets. Open a note and run a search; API responses and note content must not appear there.
5. Enable DevTools Network → Offline and navigate to the app start URL or a deep note URL. Confirm the explicit offline page. A direct `/api/…` request must fail rather than return cached knowledge or fallback HTML. Disable Offline and retry to recover.
6. Install from Chrome, launch Shelf, and check the standalone window. On supported desktop systems, toggle title-bar controls overlay and verify the parent chrome stays clear of native window buttons. Actual installation and native title-bar behavior require this manual check.
