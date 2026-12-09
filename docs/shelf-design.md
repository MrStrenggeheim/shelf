# Shelf design

Shelf is a reading workspace for one Markdown library.
Opening a folder, inspecting a search result or checking service health should preserve the reader’s place and any open draft.

## What new features should reuse

| Surface | Contract | Implementation |
| --- | --- | --- |
| Window bar | Center search on desktop, with history beside it and theme immediately to its right. Show service status only when the reader can learn about a problem. | `main.ts`, `service-status.ts` |
| Tabs | Each tab owns its close button and reading position. A new tab opens Home. | `main.ts`, `page-view.ts` |
| Sidebars | Explorer, TOC, Backlinks and Connections share a movable panel. Clicking its header toggles the body. Header actions operate independently. | `panels.ts`, `sidebars.ts` |
| Search | A centered dialog pairs ranked excerpts with a rendered preview. Changing selection previews the page. Opening it navigates. Escape preserves the current page. | `search.ts`, `search-preview.ts` |
| Page modes | Preview, Edit and Source share one picker. Put Cancel, Validate and Save at the right of the edit row. Preserve drafts during background refresh. | `main.ts`, `editor.ts`, `rich-editor.ts` |
| Feedback | Put page diagnostics beside the edit. Use the window-bar status button for service-wide failures, with recovery text in its popup. | `main.ts`, `service-status.ts` |

Source paths above are relative to `frontend/src/`.
Use the shared `button()` and Lucide icon helper in `ui.ts` for standard actions.
Use semantic light/dark colors and spacing from `style.css`.
The window-bar search launcher shares the standard button corner radius on desktop and phone.
Filter and More show the Explorer header’s gray through a transparent background on hover in both themes.
Desktop controls use the existing 26 px window and 24 px compact variants with 14 px icons.
Give primary text actions the existing primary style and secondary actions the quiet style.
Metadata and the page-mode picker share the compact labeled disclosure inset on both sides.
Keep reading content in one column and use drawers at widths of 900 px or less.

## Tabs and sidebar movement

Following a note link replaces the page in its pane’s selected tab. Back and Forward retrace the visit.
Middle-click opens a background Shelf tab. The link menu offers Open in new tab, Open in split view and Copy link.
Middle-clicking a tab header closes that tab.

During a reorder, neighboring tabs or sidebar panels move aside while the pointer is still down.
Both surfaces share the same drag behavior and respect reduced motion.
Dragging a tab to the edge of a reading pane previews where the new pane will open.
Dropping commits the arrangement, while cancelling restores the previous order.
Every visible pane uses the same page component and retains its own mode and reading position.
Selected tabs use the page surface color.
Each tab strip ends in a neutral 1 px divider.
The selected tab owns its 2 px top accent in every pane.
A horizontal split paints its divider above the lower tab strip.
Dragging an internal divider changes only the pane edges sharing that segment.
At a four-pane intersection, dragging the upper vertical segment leaves the lower one in place.
Dragging either sidebar scales the entire reading workspace, preserving every pane’s share.
The sidebar toggles use the same outline in both states.
The narrow strip on the corresponding side fills when that sidebar is open.

## Page components in split panes

| Scope | Contents |
| --- | --- |
| Every loaded page | Breadcrumbs, title, type, metadata disclosure, favorite, copy link, copy Markdown and mode picker |
| When the note supplies them | Tags, lifecycle, recorded verification, stale status and edited date |
| Preview | Rendered note, expandable sources if present, and compact-screen outline |
| Editing an authored note | The chosen editor, change summary, editing status, Cancel, Validate and Save. Rich Edit includes formatting controls. |
| When applicable | Draft or read-only indicators, validation diagnostics, conflict recovery and error messages |
| Workspace | A single window bar, search dialog and set of sidebar panels. TOC, Backlinks and Connections follow the focused pane. |

Sidebar-width, component-height and split-view dividers use a shared visual treatment for their idle stroke and hover, focus and drag feedback.
Their hit areas and drag constraints follow the layout each one resizes.

## Sidebar panel layout

The sidebar owns the available height.
Expanded panels share it; collapsed panels occupy one header row.
The divider between two open panels transfers height between them.
Each panel owns its fixed header and scrollable body, with one shared inset around the content.
The tree, outline, backlinks and graph manage their internal layout in either sidebar.

## Selected states and focus

Selected tabs use the page surface color in each theme.
Explorer selection currently uses a soft blue fill.
The Explorer selection treatment remains open for review.
Keyboard focus in search outlines the query input itself.

## Phone toolbar

At 600 px and below, keep the sidebar toggles and search launcher visible.
Group Back, Forward, theme and reading width under More, using the existing controls so their state survives a resize.
Show a service warning directly in the bar when one exists.
The owner selected the More grouping. Use the existing compact header and control sizes on phones.
Escape dismisses More and returns keyboard focus to its trigger.
