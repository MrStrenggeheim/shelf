# Using Shelf

## Plots and columns

Render numeric charts at authoring time with `uv run --script scripts/render-plot.py path/to/chart.vl.json`.
Embed the exported SVG using ordinary Markdown and keep the specification beside it.
Run the [plot renderer](../scripts/render-plot.py) with `--help` for theme variants and PDF export.

In Source, use a quoted `[!COLUMNS]` marker and a horizontal rule on its own quoted line between adjacent columns.
Leave a blank quoted line around the rule so Markdown recognizes it as a divider.
Each additional divider starts another column, and the columns wrap in reading order when the pane narrows.

```markdown
> [!COLUMNS]
>
> ![Figure description](assets/figure.png)
>
> ---
>
> Explain the observation here.
```

## Browser workspace

The browser uses compact three-pane chrome with centered search and history controls, a filterable Explorer, inline metadata/actions, and a TOC/backlink pane. Install it as a Chrome app using its install control or the browser's installation menu. App icons, a manifest, standalone/window-controls-overlay display, and an offline connection page are included. Live knowledge is not cached by the service worker. See [installation details](install.md).

Explorer, TOC, Backlinks and Connections use one collapsible panel component. Click anywhere on a header to expand or collapse it, except its action controls. Drag headers to reorder them or move them to either sidebar. Only panels with specific actions show a menu; click outside a menu or dialog to dismiss it. Layout and collapse state persist in browser storage. Shared CSS variables set spacing, control and icon sizes, row heights, type sizes and insets; the small `ui.ts` helpers build consistent elements, icons and buttons. Connections uses single visible node dots, readable labels that fit the pane, a current-page marker and directed arrows; reciprocal links share one straight line with arrowheads at both ends. Its connection count appears beside the header title, including while collapsed, and there is no graph footer. Shift-clicking an Explorer expander recursively opens/closes all descendant folders. The theme button sits directly beside search. Copy copies the page's Markdown without an agent wrapper.

Folder labels open their authored `overview.md`, falling back to generated `index.md` only when no overview exists. Explorer represents the overview as its folder rather than a duplicate child page. Breadcrumbs use overview titles (including capitalization) and omit overview/index filename segments. Folder-index links route to the authored overview when available; the Markdown files and generated navigation remain unchanged.

Desktop sidebar edges can be dragged, resized by keyboard, or double-clicked to reset. Dragging within ten pixels of the responsive default width snaps back to that default. Snapped defaults continue adapting to viewport size. The six-pixel drag target highlights with a faint two-pixel line. Widths persist in browser storage. Each sidebar has its own visibility toggle; mobile uses drawers with the same panels. The shared `limits.title_words` rule defaults to five words and emits a warning only. Authoring guidance prefers 2–3 words; generated navigation is exempt.

Ctrl/Cmd+B and Ctrl/Cmd+I toggle the left and right sidebar through their existing controls; text fields, editors and open dialogs retain their own shortcuts. The top-right horizontal-arrows button toggles a centered 800px maximum content width independently of sidebar visibility. Its pressed state and browser-local preference persist after reload, and the column shrinks to fit narrow screens.

Scrollbars are thin throughout the viewer. The tab strip hides its horizontal scrollbar while retaining scrolling and automatic visibility of the active tab. A subtle shadow on its right edge indicates remaining tabs and disappears at the end; it updates when panes resize.

Tabs have stable IDs independent of page paths, allowing multiple Home tabs. The plus button and Ctrl/Cmd+T open Home; New note remains in the Explorer menu. Legacy saved path-only tabs migrate on load. Tabs close with middle-click or delivered Ctrl/Cmd+W, reopen with Ctrl/Cmd+Shift+T, and cycle with Ctrl+Tab/Shift+Tab or Ctrl+PageUp/PageDown. Ctrl/Cmd+1–8 selects a numbered tab and 9 selects the last. Closing retains unsaved drafts and activates a neighboring tab; the final tab returns to Home. A New note dialog closes first on Ctrl/Cmd+W. Chrome app windows deliver these accelerators; ordinary browser windows reserve some of them, including Ctrl+W. No keyboard lock or fullscreen is requested.

Click the centered search control or press Ctrl/Cmd+K to open a centered modal. The left pane keeps Basic Memory's ranked results with title, type/status/tags, modified date, path and a single-line highlighted match excerpt. Hover or arrow-key selection loads the full rendered page on the right; Enter or a result click opens it. The preview uses the shared Markdown/math/diagram renderer, scopes heading IDs to the preview, and highlights literal terms without changing code or TeX. Empty queries suggest recent tabs, favorites and library pages; narrow screens stack results above the preview. Requests are debounced and canceled, and preview pages are cached only during one opening. Escape, the close control or a backdrop click dismisses the modal. Search uses Basic Memory's index; no separate search service is added.

The shared page toolbar has a Preview/Edit/Source dropdown. Preview uses the existing sanitized renderer; Edit uses the same pinned Tiptap engine and formatting-toolbar order as Omnigent, without its React/session wrapper; Source uses CodeMirror for the complete Markdown including YAML. Cancel, Validate and Save appear only on the right of the editing row in Edit and Source. Cancel discards the active page draft and reloads the saved version; it closes a new unsaved note. Editing content has no outer border and rich text aligns with the page. The rich editor loads lazily and does not create a draft when merely opened. It preserves frontmatter and original unchanged blocks; syntax outside the rich schema (math, wiki links, citations, HTML and reference definitions) is shown as preserved Markdown editable in Source. Generated navigation offers read-only Source. Mode switches retain drafts and summaries; existing revision checks apply to both editors.

The shared checker warns when a prose paragraph exceeds 35 words, a list item's own prose exceeds 25, or a table cell exceeds 15. Configure `limits.paragraph_words`, `limits.list_item_words` and `limits.table_cell_words` in `.kb/config.yaml`. The checks use Markdown tokens: metadata, code, math, image descriptions and link destinations are excluded; link labels count. Nested items count independently, and a list/cell does not also get a paragraph warning. Generated navigation is exempt. Warnings identify source lines and never rewrite or block saving content. Format choice and comparison-dimension design remain authoring instructions, not mechanical checks.

## Commands

```bash
kb check path/to/page.md
kb fix path/to/page.md
kb finish path/to/page.md
kb check --all
kb status --json
```

The running application supplies its cached catalog to CLI checks. Offline checks read the same files with the same rules. `--root DIR` selects a separate KB for offline checking. Rules live in the content repository's `.kb/config.yaml`.

Normal `kb finish` runs the shared checks and actual safe fixes before returning, then queues navigation/log refresh in the existing server. Submit all changed paths in one invocation. Requests arriving within 250 ms share a refresh; edits during an active refresh request one follow-up, with only one rebuild running at a time. `kb status` reports pending work and the last refresh error, also exposed through `/healthz` and the header warning when a service needs attention. A successful check does not claim that navigation or semantic indexing has finished. The application queues a recovery refresh on startup; no separate queue service is needed. Explicit offline `--root` completion still runs its refresh synchronously.

`kb finish` needs loopback access to the running application. When an agent execution sandbox blocks local networking, use its network-enabled execution permission. A blocked connection fails promptly rather than claiming a refresh was queued. `kb check` remains available offline. Online check/fix/finish commands use the standard-library HTTP client and avoid importing the renderer, server, or MCP SDK.

Markdown task lists (`- [ ]` and `- [x]`) render as disabled checkboxes in reading, editing previews and search previews. The backend preserves only the task plugin's fixed checkbox markup; the browser retains only disabled task checkboxes inside task items. Authored form fields remain blocked, and checkbox state is changed in Markdown source.

## Agent integration

Textbook callouts use blockquote markers such as `> [!DEFINITION] Gradient`, followed by quoted body paragraphs.
Supported types are Definition (blue), Theorem (green), Example (beige), Algorithm (violet), and Remark (gray), with corresponding dark-theme colors.
Proof is a sixth type, with a teal tint and a native disclosure closed by default.
Click its header or focus it and press Enter or Space to reveal its paragraphs, equations and other Markdown content.
The optional title sits at the top left and the type label at the top right, above a full-width body, with compact padding, no border, and no shadow.
The common Markdown parser handles body equations, lists, links and headings in reading, previews and search.
Rich editing preserves callout blocks unchanged; edit their Markdown in Source.

Reading and preview support inline `$...$` / `\(...\)` math and display `$$...$$` / `\[...\]` / fenced `math` blocks. Markdown parsing preserves TeX in escaped math elements; a lazy local KaTeX bundle typesets them with HTML plus accessible MathML. Code blocks and inline code remain literal. Invalid TeX stays visible with a parse-error tooltip. TeX trust commands are disabled, and math rendering requires no remote service. KaTeX fonts and CSS are bundled with the application.

MCP clients such as Codex and Claude can connect to the shared loopback Basic Memory service. Agents search and update canonical pages during substantive work, then run `kb finish` on changed paths. They do not write generated navigation directly.

## Recovery

Preserve the knowledge repository and its `.kb/config.yaml`. The SQLite index and browser assets are rebuildable. Use `bm project index PROJECT` to rebuild search, then `kb finish` on affected content pages to refresh navigation with the configured log behavior. Back up the content repository separately, including hidden `.kb` files.

## Page types and maintenance

Authored `type: log` pages may accumulate history without a `page.lines` warning; prefer dated short entries in a filename such as `dev-journal.md`.
They remain editable and retain density, folder-count, metadata, identity and link checks.
Generated `index.md` and `log.md` remain reserved; their automatic 256-entry log policy is separate.
All other content types keep the ordinary soft page-length limit.

Turn-end validation and pass-end organization are distinct: a pass can span multiple turns.
The previous finish supplies the baseline, with no pass-start command or extra lint run. Review accumulated deferrals at pass closure.
Finish records page/folder counts and dated deferrals in `.kb/finish-state.json`. Added excess needs cleanup or `--defer PATH=REASON`; repeated finishes preserve existing reasons. No exact writer attribution or numerical hard ceiling is implemented.
Project-specific intake/journal/overview roles belong in project KB instructions.

## Change logs

KB-managed rebuilds use Basic Memory's native projector with a 256-entry limit per log (root and folder subtrees). `kb.wiki` applies this option only in its rebuild process; installed Basic Memory files are not modified. Direct standalone `bm wiki rebuild` uses upstream defaults; run `kb finish` to restore the KB policy.

Agents supply one concise description per changed page, matching their final change bullets:

```bash
kb finish subject/page.md --summary 'subject/page.md=Correct equation and add source'
```

Repeat `--summary PATH=DESCRIPTION` for multiple pages in a single finish call. Descriptions are limited to 160 characters; prefer at most eight words. Browser editing offers the same optional field. If blank, the backend uses changed section names, or a generic content-update description; it does not invent a semantic summary. `/api/note` accepts `summary`; `/api/check` accepts a `summaries` map for finish requests.

`.kb/change-summaries.json` stores pending descriptions by content checksum and binds them to Basic Memory's accepted journal positions during projection. Keep this file in content history: it is authored change history, unlike the rebuildable search database. Bindings never overwrite an older event description. Historical events without a description remain unchanged. A filesystem lock and atomic writes protect concurrent capture and rebuilding. The native projector retains ownership checks, scope filtering and history order.

## Completion checkpoints

One `kb finish` validates selected pages once and compares their body-line/folder counts with the previous accepted checkpoint. Startup initializes counts once; old excess is recorded as inherited. Browser Save and `kb check` remain warning-permissive and do not consume the baseline. The catalog reconciles filesystem changes before finish; unchanged files are hashed, not re-parsed or linted. New unknown pages start at zero; authored logs skip aggregate length. Folder reports are deduplicated. A missing tracked file can be finished to reconcile deletions.

Additional page/folder excess returns CLI exit 1 until restructured or acknowledged with repeatable `--defer 'page-or-folder=Reason and cleanup trigger'`. Root folders use `.`. The API uses `deferrals:{path:reason}` and reports `growth:{ok,changes,pending,debt}` independently of structural errors. Saved edits still queue navigation even when growth review fails. Failed review never advances checkpoints. Each additional increase needs a new reason; unchanged debt retains its original dated reasons. Decreases retire records when their recorded increase is removed. Only selected page and touched-folder checkpoints advance. Preserve the state file in KB history; do not delete it to suppress debt. A filesystem lock and atomic replacement serialize concurrent finishes; counts do not establish exact agent ownership.

## Reading positions

The viewer remembers its last 100 page/mode positions and expanded reading disclosures locally in the browser. Navigation captures the outgoing position before clearing the page. Restore runs after mounting the destination; a resize observer corrects late math, diagrams and images until the reader interacts. Explicit heading navigation takes priority. Preview, Edit and Source have separate positions; tabs showing the same page/mode share its reading position. Sidebars and search previews keep their independent scroll containers.

## Citing sources

Define references once in a note’s YAML header, then cite the stable keys beside the supported claims.

```markdown
---
title: Instrument calibration
type: reference
description: Calibration evidence for the instrument.
status: stable
sources:
  manual:
    title: Instrument manual
    resource: https://example.org/manual
    notes: Chapter 3 describes the reference procedure.
  ledger: Laboratory notebook, volume 2
---

Follow [@@manual] for the calibration procedure.
The observed value is recorded separately [@ledger].
The same procedure applies on subsequent runs [@manual].
```

Shelf renders the three citations as **Instrument manual [1]**, **[2]** and **[1]**.
Select a citation to open its entry in the same pane.
Entries without inline citations appear under **Further reading**.
The shared checker diagnoses unresolved keys, duplicate source definitions and missing titles for named citations.
