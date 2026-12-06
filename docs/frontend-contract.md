# Browser API contract

The frontend is a small TypeScript application built with Vite. Build output goes to `../src/kb/static`. All API requests use the same origin and URLs start with `/api/`. The app is hosted at site root on its own HTTPS port. Notes use `/notes/<relative markdown path without .md>`; decode paths safely. Do not use a hosted CDN.

## Endpoints

- `GET /api/config` returns `{title, limits:{page_lines,folder_pages,title_words,paragraph_words,list_item_words,table_cell_words}, basic_memory:{available, message}}`.
- `GET /api/tree` returns `{nodes:[{path,title,directory,children?,type?,status?}], revision}`. File paths include `.md`. Directory paths omit a final slash. The root index is `index.md`.
- `GET /api/note?path=...` returns `{path,content,body,html,metadata,checksum,diagnostics,toc:[{id,title,level}],backlinks:[{path,title}],modified}`. `content` is full editable Markdown including frontmatter. HTML is sanitized server-side. Internal links point to `/notes/...`.
- `POST /api/preview` accepts `{path,content}` and returns `{html,toc}`. Reading and preview use the same renderer. Debounce preview, abort obsolete requests.
- `POST /api/validate` accepts `{path,content,fix:true}` and returns `{content,diagnostics,errors,warnings,changed}`.
- `POST /api/note` accepts `{path,content,checksum,summary?}`. New pages have `checksum:null`. It validates and applies safe fixes before saving, returns the complete note response. Invalid input: HTTP 422 with `{detail:{message,diagnostics,content}}`; concurrent edit: HTTP 409 with `{detail:{message}}`. Preserve unsaved drafts on all errors. Warnings allow save. Do not edit generated index.md/log.md; UI should make them read-only and offer New note instead.
- `GET /api/search?q=...&limit=15` returns `{results:[{path,title,snippet,snippet_html,score,metadata:{type?,status?,tags?},modified}],mode:"hybrid",available,message?}`. Query goes to Basic Memory; do not invent local search. Empty query returns no results. Debounce and cancel previous requests.
- `GET /api/graph?path=...` returns `{nodes:[{id,title,type}],edges:[{source,target}]}`. IDs are relative Markdown paths; click opens that note. SVG graph with an established layout library, lazily loaded, is sufficient.
- `GET /api/changes?since=<revision>` returns `{revision,changed}` for optional lightweight refresh. Poll every 10 seconds only when visible, stop on hidden tab. Never replace a dirty draft on updates; show a refresh notice instead.
- `GET /healthz` returns readiness JSON.

All diagnostics use `{rule,severity:"error"|"warning"|"info",message,path,line?}`. Note metadata is arbitrary YAML-derived JSON; display safely. Error messages should be actionable.

## Required UI

A sparse, polished wiki: collapsible folder tree, breadcrumbs, top search, tabs, favorites, page outline, backlinks, expandable metadata/sources, graph panel, editable Markdown with read/preview modes, responsive desktop/mobile, light/dark theme. Reuse CodeMirror for the source editor and Lucide for icons. Mermaid rendering should be lazy and have strict security. Do not render raw unsanitized HTML. All dependencies bundled at build time. Browser preferences and unsaved drafts use localStorage. One primary reading column and restrained visual design; no dashboard cards for ordinary pages. New note creation supports entering an explicit subject-relative path. Provide accessible keyboard navigation.

Search opens a centered native dialog with ranked title/metadata results and one-line match excerpts on the left, plus a full-page preview on the right. Hover/focus or arrow keys update the preview; Enter/click opens a page. Empty input lists recent tabs, favorites and library suggestions. Debounce/cancel searches and preview requests, ignore stale responses, scope preview heading IDs, and use the shared Markdown/math/diagram renderer. Mobile stacks the panes. Escape, close and backdrop click dismiss the dialog and preserve the open page.

Change descriptions: browser saves accept an optional `summary` of at most 160 characters; the backend falls back to changed section names. Agent completion requests to `/api/check` accept `summaries:{path:description}` with `finish:true`. Descriptions bind to accepted revisions; KB-managed logs retain the latest 256 changes per subtree.

The page toolbar provides one Preview/Edit/Source picker: rendered Preview, rich-text Edit with the Omnigent formatting-toolbar order, and full Markdown Source. Put Cancel/Validate/Save on the right of the Edit/Source control row only; Cancel discards the active page draft, Preview hides the row, and editing content has no enclosing border. Retain drafts and summaries across mode transitions, preserve YAML and unsupported Markdown during rich edits, and make Source read-only for generated navigation. Merely opening Edit must not rewrite the page or create a draft.

Density rules are warning-only: `paragraph.words`, `list-item.words` and `table-cell.words` use shared configurable prose-word limits. Diagnostics include the component source line; they do not alter Markdown or prevent saves.

Authored `type: log` exempts only the aggregate page-line warning. Journals use non-reserved filenames, stay editable and retain component-density, folder, metadata and link checks. Other types retain existing soft limits; generated navigation exemptions are unchanged.

Finish requests accept optional `deferrals:{path:reason}` (1–240 characters), returning `growth:{ok,changes,pending,debt}`. Structural `errors` and completion `growth.ok` are separate; the CLI exits nonzero for either. Non-finish checks and browser saves do not advance checkpoints.
