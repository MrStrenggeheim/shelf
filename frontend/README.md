# Knowledge browser

A TypeScript/Vite frontend for `docs/frontend-contract.md`. All data, search, preview, validation, and saves use the same-origin backend API. Browser storage retains tabs, favorites, theme, folder expansion, and unsaved drafts. Generated `index.md` and `log.md` pages are read-only.

```sh
npm ci
npm run typecheck
npm run build
```

The production build writes to `../src/kb/static`. Build output and `node_modules` must not be committed. For local development, `npm run dev` proxies `/api` and `/healthz` to `127.0.0.1:8765`; change the proxy target in `vite.config.ts` if the backend runs elsewhere.

```sh
npx playwright install chromium
npm test
```

Browser tests mock the authoritative API contract. They cover navigation, source editing, preview, validation, draft recovery, concurrent saves, failed saves, external updates, search, graphs, Mermaid, HTML sanitization, keyboard shortcuts, and mobile layout. They do not verify the backend implementation.

CodeMirror, the D3 graph layout, and strict-security Mermaid rendering load on demand. All dependencies are bundled locally. HTML returned by the server is additionally sanitized with DOMPurify. `Ctrl/Cmd+K` focuses search; `Ctrl/Cmd+S` saves. Search results support arrow keys, and Escape closes search or mobile navigation.

Middle-click closes the pointed tab. In the installed Chrome app, Ctrl/Cmd+W closes, Ctrl/Cmd+Shift+T restores, Ctrl+Tab/Shift+Tab cycles, Ctrl+PageUp/PageDown selects the previous/next tab, Ctrl/Cmd+1–8 selects numbered tabs, 9 selects the last, and Ctrl/Cmd+T opens a new Home tab. New note is in the Explorer menu. Shortcuts capture delivered key events before the editor; browser-reserved events may not reach an ordinary browser tab. Closing a note preserves its draft.

`panels.ts` owns the common collapsible/draggable sidebar component and saved layout. `search-preview.ts` renders sanitized matched Markdown with literal query highlights and neutralizes links/IDs inside result links. No new frontend libraries are required.

A conflict keeps the original draft and checksum. Copy the draft before choosing the explicit discard-and-reload action to compare it with the server version. If browser storage is unavailable, a warning asks the reader to keep the tab open and save to the server.
