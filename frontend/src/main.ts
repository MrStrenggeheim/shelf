import { initializeServiceStatus, type ServiceHealth } from './service-status';
import './style.css';
import { createSplit, mountSplit, type OpenTab, type Pane } from './split';
import { folderPage, folderTitle } from './folders';
import { initializePwa } from './pwa';
import { initializeSidebarResize } from './sidebars';
import { initializePanels } from './panels';
import { initializeSearch } from './search';
import { initializePageView, migrateTabPositions } from './page-view';
import {
  Search,
  PanelLeft,
  Plus,
  ChevronRight,
  ChevronDown,
  FileText,
  Folder,
  Star,
  Sun,
  Moon,
  X,
  Pencil,
  Eye,
  Code,
  Save,
  CheckCheck,
  Network,
  RefreshCw,
  ArrowUpRight,
  Link,
  List,
  CircleAlert,
  ChevronLeft,
  PanelRight,
  ArrowLeftRight,
  Filter,
  Ellipsis,
  Copy,
} from 'lucide';
import { el, icon, button, dismissOnBackdrop } from './ui';
import { api, post, ApiError, noteUrl, pathFromUrl, generated, titleFor, appUrl } from './api';
import type {
  Note,
  TreeNode,
  Config,
  Validation,
  Diagnostic,
  Heading,
  Graph,
} from './api';
import { read, write, storageFailure } from './storage';
import { openLinkMenu } from './link-menu';
import type { Draft } from './storage';
import { htmlInto, updateFigureTheme } from './render';
import type { EditorView } from '@codemirror/view';

function linkTo(path: string, title: string, className = '') {
  const a = el('a', className);
  if (className.includes('nav-note') || className.includes('tab-link')) {
    a.append(el('span', 'node-title', title));
    a.title = title;
  } else a.textContent = title;
  a.href = noteUrl(path);
  return a;
}
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
<header class="topbar">
  <div class="window-start"><button id="toggle-sidebar" class="icon-button" aria-label="Toggle left sidebar" aria-controls="sidebar" title="Toggle left sidebar"></button><div class="window-context"><a id="brand-title" href="${appUrl('/')}">Shelf</a><span class="context-divider">/</span><span id="window-title"></span></div></div>
  <div class="window-center"><nav class="history-controls" aria-label="Page history"><button id="history-back" class="icon-button" aria-label="Back" title="Back" disabled></button><button id="history-forward" class="icon-button" aria-label="Forward" title="Forward" disabled></button></nav>
    <div class="search-wrap"><button id="open-search" class="search-box" type="button" aria-label="Search Shelf" aria-haspopup="dialog" aria-controls="search-dialog" aria-expanded="false"><span id="search-icon"></span><span class="search-placeholder">Search</span><kbd>Ctrl K</kbd></button></div><button id="theme" class="icon-button search-theme" aria-label="Toggle theme" title="Toggle theme"></button>
  </div>
  <div id="window-actions" class="window-actions"><button id="toggle-reading-width" class="icon-button" aria-label="Limit content width" aria-pressed="false" title="Limit content width"></button><button id="toggle-outline" class="icon-button" aria-label="Toggle right sidebar" aria-controls="page-rail" title="Toggle right sidebar (Ctrl+I)"></button></div>
</header>
<aside id="sidebar" class="sidebar" aria-label="Left sidebar"><div id="left-panels" class="panel-stack"><div id="explorer-content">
  <div id="explorer-actions" class="pane-actions"><span id="note-count" class="panel-count"></span><button id="filter-tree" class="icon-button" aria-label="Filter explorer" title="Filter explorer"></button><details class="pane-menu"><summary aria-label="Explorer actions" title="Explorer actions" id="explorer-menu"></summary><div class="pane-menu-items"><button id="new-note-menu" type="button">New note</button><button id="collapse-tree" type="button">Collapse folders</button><button id="show-generated" type="button">Show generated pages</button></div></details></div>
  <input id="tree-filter" type="search" placeholder="Filter files…" aria-label="Filter files" hidden />
  <div class="sidebar-scroll"><section id="favorites-section" hidden><div class="section-label">Favorites</div><nav id="favorites" aria-label="Favorites"></nav></section>
  <section><nav id="tree" aria-label="Page tree"><p class="muted small">Loading library…</p></nav></section>
  <section id="draft-section" hidden><div class="section-label">Unsaved drafts</div><nav id="drafts" aria-label="Unsaved drafts"></nav></section></div>
  </div></div>
</aside>
<button id="scrim" class="scrim" aria-label="Close navigation" hidden></button>
<div class="workspace"><main id="main" tabindex="-1"><div id="notice" class="notice" hidden></div><div id="page"></div></main><span id="footer-status" hidden></span></div>
<aside id="page-rail" class="page-rail" aria-label="Right sidebar"><div id="right-panels" class="panel-stack"></div></aside>
<div id="toast" class="toast" role="status" hidden></div>
<dialog id="new-dialog" aria-labelledby="new-title"><form id="new-form"><div class="dialog-header"><h2 id="new-title">New note</h2><button type="button" id="close-new" class="icon-button" aria-label="Close dialog"></button></div><p class="muted">Enter a Markdown path. Folders are created when you save.</p><label for="new-path">Note path</label><input id="new-path" placeholder="projects/my-note.md" required autocomplete="off"/><p id="new-error" class="form-error" role="alert"></p><div class="dialog-footer"><button type="button" id="cancel-new" class="quiet">Cancel</button><button type="submit" class="primary">Create draft</button></div></form></dialog>`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function sidebarIcon(side: 'left' | 'right') {
  const left = side === 'left';
  return icon([
    ['path', {
      class: 'sidebar-icon-fill',
      stroke: 'none',
      d: left ? 'M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4Z'
              : 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4Z',
    }],
    ...(left ? PanelLeft : PanelRight),
  ]);
}
$('toggle-sidebar').append(sidebarIcon('left'));
$('toggle-outline').append(sidebarIcon('right'));
$('toggle-reading-width').append(icon(ArrowLeftRight));
$('toggle-sidebar').title = 'Toggle left sidebar (Ctrl+B)';
$('toggle-sidebar').setAttribute('aria-keyshortcuts', 'Control+B Meta+B');
$('toggle-outline').setAttribute('aria-keyshortcuts', 'Control+I Meta+I');
$('history-back').append(icon(ChevronLeft));
$('history-forward').append(icon(ChevronRight));
$('filter-tree').append(icon(Filter));
$('explorer-menu').append(icon(Ellipsis));
$('search-icon').append(icon(Search));
$('close-new').append(icon(X));
const phoneActions = el('details', 'pane-menu phone-actions');
const moreActions = el('summary', 'icon-button');
moreActions.setAttribute('aria-label', 'More actions');
moreActions.append(icon(Ellipsis));
const phoneItems = el('div', 'pane-menu-items');
phoneActions.append(moreActions, phoneItems);
$('window-actions').append(phoneActions);
const phoneQuery = matchMedia('(max-width: 600px)');
const secondaryActions = ['history-back', 'history-forward', 'theme', 'toggle-reading-width'].map(id => {
  const control = $(id);
  const position = document.createComment(id);
  control.before(position);
  return { control, position };
});
function arrangePhoneActions() {
  phoneActions.open = false;
  for (const { control, position } of secondaryActions) {
    if (phoneQuery.matches) phoneItems.append(control);
    else position.after(control);
  }
  phoneActions.hidden = !phoneQuery.matches;
}
phoneItems.addEventListener('click', event => {
  if (!(event.target instanceof Element) || !event.target.closest('button')) return;
  phoneActions.open = false;
  moreActions.focus();
});
phoneQuery.addEventListener('change', arrangePhoneActions);
arrangePhoneActions();
initializePwa();
const serviceStatus = initializeServiceStatus($('window-actions'));
let tree: TreeNode[] = [];
let revision = '';
let currentPath = '';
const savedTabs = read<unknown>('tabs', []);
const legacyTabs: OpenTab[] = (Array.isArray(savedTabs) ? savedTabs : []).flatMap(value => {
  if (typeof value === 'string') return [{ id: crypto.randomUUID(), path: value }];
  return value && typeof value.id === 'string' && typeof value.path === 'string' ? [value as OpenTab] : [];
});
let activeTabId = read<string>('active-tab', '');
const split = createSplit(legacyTabs, activeTabId);
migrateTabPositions(split.all());
const closedTabs: { tab: OpenTab; index: number; paneId: string }[] = [];
let favorites = read<string[]>('favorites', []).filter((path) => typeof path === 'string');
let expanded = new Set(read<string[]>('expanded', []));
let showGenerated = read<boolean>('show-generated', false);
let drafts = read<Record<string, Draft>>('drafts', {});
const notes = new Map<string, Note>();
const staleNotes = new Set<string>();
const busyNotes = new Set<string>();
const savingNotes = new Set<string>();
const pages = new Map<string, ReturnType<typeof createPanePage>>();
const focusedPage = () => pages.get(activeTabId);
function updateEditorStatus() {
  for (const page of pages.values()) page.updateEditorStatus();
}
let graphCleanup: (() => void) | undefined;
let graphOpen = false;
const connectionsContent = el('div', 'graph-panel');
connectionsContent.id = 'graph-panel';
const tocContent = el('div', 'toc-content');
const backlinkContent = el('div', 'backlinks-content');
const panels = initializePanels([
  { id: 'explorer', title: 'Explorer', content: $('explorer-content'), actions: $('explorer-actions') },
  { id: 'toc', title: 'TOC', content: tocContent },
  { id: 'backlinks', title: 'Backlinks', content: backlinkContent },
  { id: 'connections', title: 'Connections', content: connectionsContent, collapsed: true,
    onToggle: open => { graphOpen = open; if (open) void loadGraph(); else { graphCleanup?.(); graphCleanup = undefined; } } },
]);
const search = initializeSearch(() => {
  const files = allFiles().filter(file => !generated(file.path));
  const paths = [...new Set([...split.all().map(tab => tab.path).reverse(), ...favorites, ...files.map(file => file.path)])];
  return paths.flatMap(path => {
    const file = files.find(file => file.path === path);
    return file ? [{ path, title: file.title, snippet: '', score: 0, metadata: { type: file.type, status: file.status } }] : [];
  }).slice(0, 20);
});
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let storageWarned = false;
function toast(message: string) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $('toast').hidden = true;
  }, 5500);
}
storageFailure(() => {
  if (!storageWarned) {
    storageWarned = true;
    toast(
      'Browser storage is full or unavailable. Keep this tab open and save your draft to the server.',
    );
  }
});
const storedTheme = read<string>('theme', 'system');
let theme =
  storedTheme === 'dark' || storedTheme === 'light'
    ? storedTheme
    : matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
function applyTheme() {
  document.documentElement.dataset.theme = theme;
  updateFigureTheme(document);
  $('theme').replaceChildren(icon(theme === 'dark' ? Sun : Moon));
  $('theme').setAttribute('aria-label', `Use ${theme === 'dark' ? 'light' : 'dark'} theme`);
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta =>
    meta.setAttribute('content', theme === 'dark' ? '#202124' : '#f4f4f4'));
}
applyTheme();
$('theme').onclick = () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  write('theme', theme);
  applyTheme();
  for (const page of pages.values()) page.themeChanged();

};
const mobileQuery = matchMedia('(max-width: 900px)');
const syncPaneSizes = initializeSidebarResize();
function syncNavigation() {
  const open = document.body.classList.contains('sidebar-open');
  const rightOpen = document.body.classList.contains('right-open');
  $('sidebar').inert = mobileQuery.matches
    ? !open
    : document.body.classList.contains('sidebar-collapsed');
  $('page-rail').inert = mobileQuery.matches ? !rightOpen : document.body.classList.contains('right-collapsed');
  (document.querySelector('.workspace') as HTMLElement).inert = mobileQuery.matches && (open || rightOpen);
  $('scrim').hidden = !mobileQuery.matches || (!open && !rightOpen);
  $('toggle-sidebar').setAttribute(
    'aria-expanded',
    String(mobileQuery.matches ? open : !document.body.classList.contains('sidebar-collapsed')),
  );
  $('toggle-outline').setAttribute('aria-expanded', String(mobileQuery.matches ? rightOpen : !document.body.classList.contains('right-collapsed')));
  syncPaneSizes();
}
function toggleSidebar(force?: boolean) {
  const wasOpen = document.body.classList.contains('sidebar-open');
  const open = force ?? !wasOpen;
  document.body.classList.toggle('sidebar-open', open);
  if (open) document.body.classList.remove('right-open');
  syncNavigation();
  if (mobileQuery.matches && open) $('sidebar').querySelector<HTMLElement>('a,button')?.focus();
  else if (mobileQuery.matches && wasOpen) $('toggle-sidebar').focus();
}
mobileQuery.addEventListener('change', syncNavigation);
$('toggle-sidebar').onclick = () => {
  if (mobileQuery.matches) toggleSidebar();
  else {
    document.body.classList.toggle('sidebar-collapsed');
    write('sidebar-collapsed', document.body.classList.contains('sidebar-collapsed'));
    syncNavigation();
  }
};
if (read('sidebar-collapsed', false)) document.body.classList.add('sidebar-collapsed');
if (read('right-collapsed', false)) document.body.classList.add('right-collapsed');
$('toggle-outline').onclick = () => {
  if (mobileQuery.matches) {
    document.body.classList.toggle('right-open');
    document.body.classList.remove('sidebar-open');
  } else {
    document.body.classList.toggle('right-collapsed');
    write('right-collapsed', document.body.classList.contains('right-collapsed'));
  }
  syncNavigation();
};
syncNavigation();
$('toggle-reading-width').onclick = () => {
  const constrained = !document.body.classList.contains('content-width-limited');
  document.body.classList.toggle('content-width-limited', constrained);
  $('toggle-reading-width').setAttribute('aria-pressed', String(constrained));
  write('content-width-limited', constrained);
};
if (read('content-width-limited', false)) {
  document.body.classList.add('content-width-limited');
  $('toggle-reading-width').setAttribute('aria-pressed', 'true');
}
$('scrim').onclick = () => { toggleSidebar(false); document.body.classList.remove('right-open'); syncNavigation(); };
$('new-note-menu').onclick = () => { ($('explorer-menu').parentElement as HTMLDetailsElement).open = false; openNew(); };
$('collapse-tree').onclick = () => { expanded.clear(); write('expanded', []); renderSidebar(); ($('explorer-menu').parentElement as HTMLDetailsElement).open = false; };
$('show-generated').onclick = () => {
  showGenerated = !showGenerated;
  write('show-generated', showGenerated);
  $('show-generated').textContent = showGenerated ? 'Hide generated pages' : 'Show generated pages';
  $('show-generated').setAttribute('aria-pressed', String(showGenerated));
  renderSidebar();
  ($('explorer-menu').parentElement as HTMLDetailsElement).open = false;
};
$('show-generated').textContent = showGenerated ? 'Hide generated pages' : 'Show generated pages';
$('show-generated').setAttribute('aria-pressed', String(showGenerated));
$('filter-tree').onclick = () => {
  const input = $<HTMLInputElement>('tree-filter');
  input.hidden = !input.hidden;
  if (!input.hidden) input.focus();
  else { input.value = ''; renderSidebar(); }
};
$('tree-filter').oninput = () => renderSidebar();
let historyIndex = typeof history.state?.kbIndex === 'number' ? history.state.kbIndex : 0;
let historyMax = historyIndex;
try { historyMax = Math.max(historyIndex, Number(sessionStorage.getItem('kb:history-max')) || 0); } catch { /* Browsing still works without session storage. */ }
history.replaceState({ ...history.state, kbIndex: historyIndex }, '');
function syncHistory() {
  $<HTMLButtonElement>('history-back').disabled = historyIndex <= 0;
  $<HTMLButtonElement>('history-forward').disabled = historyIndex >= historyMax;
}
$('history-back').onclick = () => history.back();
$('history-forward').onclick = () => history.forward();
syncHistory();
function findFolder(nodes: TreeNode[], path: string): TreeNode | undefined {
  for (const node of nodes) {
    if (node.path === path && node.directory) return node;
    const found = node.directory ? findFolder(node.children || [], path) : undefined;
    if (found) return found;
  }
}
function allFiles(nodes = tree): TreeNode[] {
  return nodes.flatMap((node) => (node.directory ? allFiles(node.children || []) : [node]));
}
function pageTitle(path: string) {
  const note = notes.get(path);
  return String(
    note?.metadata?.title || allFiles().find((item) => item.path === path)?.title || titleFor(path),
  );
}
function dirty(path = currentPath) {
  return !!drafts[path] && (!notes.has(path) || drafts[path].content !== notes.get(path)!.content);
}
function persistDraft(path: string, content: string, origin: string) {
  const base = notes.get(path);
  if (base?.checksum && content === base.content && !drafts[path]?.summary && !savingNotes.has(path)) delete drafts[path];
  else
    drafts[path] = {
      content,
      checksum: drafts[path] ? drafts[path].checksum : (base?.checksum ?? null),
      updated: Date.now(),
      summary: drafts[path]?.summary,
    };
  write('drafts', drafts);
  renderTabs();
  renderDrafts();
  syncPeers(path, origin);
  updateEditorStatus();
}
function renderDrafts() {
  const paths = Object.keys(drafts).filter((path) => !generated(path));
  $('draft-section').hidden = !paths.length;
  $('drafts').replaceChildren(
    ...paths.map((path) => {
      const link = linkTo(path, pageTitle(path), 'nav-note');
      link.prepend(icon(Pencil));
      return link;
    }),
  );
}
function renderSidebar() {
  const files = allFiles();
  $('note-count').textContent = String(files.length);
  $('favorites').replaceChildren(
    ...favorites.map((path) => {
      const link = linkTo(
        path,
        pageTitle(path),
        `nav-note ${path === currentPath ? 'active' : ''}`,
      );
      link.prepend(icon(Star));
      if (path === currentPath) link.setAttribute('aria-current', 'page');
      return link;
    }),
  );
  $('favorites-section').hidden = !favorites.length;
  const query = $<HTMLInputElement>('tree-filter').value.trim().toLowerCase();
  const filtered = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap(node => {
    if (!query || node.title.toLowerCase().includes(query) || node.path.toLowerCase().includes(query)) return [node];
    if (node.directory) {
      const children = filtered(node.children || []);
      return children.length ? [{ ...node, children }] : [];
    }
    return [];
  });
  const build = (nodes: TreeNode[], depth = 0): HTMLElement => {
    const list = el('ul', 'tree-list');
    for (const node of nodes) {
      const li = el('li');
      if (node.directory) {
        const isOpen = !!query || expanded.has(node.path);
        const row = el('div', 'tree-folder');
        row.style.setProperty('--depth', String(depth));
        const folder = findFolder(tree, node.path) || node;
        const title = folderTitle(folder);
        const disclosure = button(
          title,
          ChevronRight,
          (event) => {
            const open = !expanded.has(node.path);
            const setFolder = (folder: TreeNode) => {
              if (open) expanded.add(folder.path); else expanded.delete(folder.path);
              if (event.shiftKey) (folder.children || []).filter(child => child.directory).forEach(setFolder);
            };
            const original = findFolder(tree, node.path) || node;
            setFolder(original);
            write('expanded', [...expanded]);
            renderSidebar();
            [...$('tree').querySelectorAll<HTMLButtonElement>('button')]
              .find((b) => b.dataset.path === node.path)
              ?.focus();
          },
          'icon-button tree-disclosure',
        );
        disclosure.dataset.path = node.path;
        disclosure.setAttribute('aria-expanded', String(isOpen));
        const chevron = disclosure.querySelector('svg')!;
        chevron.classList.add('chevron');
        if (isOpen) chevron.classList.add('rotated');
        const overview = folderPage(folder);
        const label = overview ? linkTo(overview.path, title, 'folder-label') : el('span', 'folder-label', title);
        if (overview?.path === currentPath) { label.setAttribute('aria-current', 'page'); row.classList.add('active'); }
        row.append(disclosure, icon(Folder), label);
        li.append(row);
        if (isOpen) li.append(build(node.children || [], depth + 1));
      } else {
        if (node.path.endsWith('/overview.md')) continue;
        if (!showGenerated && !query && (node.path.endsWith('/index.md') || node.path === 'index.md' || node.path.endsWith('/log.md'))) continue;
        const a = linkTo(
          node.path,
          node.path === 'log.md' ? 'Log' : node.title,
          `nav-note tree-note ${currentPath === node.path ? 'active' : ''}`,
        );
        a.style.setProperty('--depth', String(depth));
        a.prepend(icon(FileText));
        if (currentPath === node.path) a.setAttribute('aria-current', 'page');
        li.append(a);
      }
      list.append(li);
    }
    return list;
  };
  $('tree').replaceChildren(build(filtered(tree)));
  if (query && !$('tree').textContent?.trim()) $('tree').append(el('p', 'empty-hint', 'No matching files.'));
  if (!tree.length)
    $('tree').append(el('p', 'empty-hint', 'Your library is ready for its first note.'));
  renderDrafts();
}
function syncPeers(path: string, origin: string) {
  for (const [id, page] of pages) if (id !== origin && page.path === path) page.syncDraft();
}
function activateTab(tab: OpenTab) {
  void navigate(tab.path, true, false, tab.id);
}
const splitView = mountSplit(document.querySelector('.workspace')!, split, {
  activate: activateTab, changed: renderTabs,
  page(host, tab, focused) {
    let page = pages.get(tab.id);
    if (!page) {
      page = createPanePage(tab);
      pages.set(tab.id, page);
      host.append(page.main);
      page.ready = page.load();
    } else if (page.main.parentElement !== host) host.append(page.main);
    page.focused(focused);
  },
});
function tabActions(item: OpenTab, pane: Pane) {
  const dialog = el('dialog', 'tab-actions-dialog');
  dialog.setAttribute('aria-label', 'Move tab');
  const index = pane.tabs.indexOf(item);
  const control = (label: string, run: () => void) => dialog.append(button(label, null, () => {
    dialog.close(); run();
  }, 'quiet'));
  if (index > 0) control('Move tab left', () => splitView.move(item.id, pane, 'center', index - 1));
  if (index + 1 < pane.tabs.length) control('Move tab right', () => splitView.move(item.id, pane, 'center', index + 1));
  for (const edge of ['left', 'right', 'top', 'bottom'] as const)
    control(`Split ${edge}`, () => splitView.move(item.id, pane, edge));
  split.panes().forEach((other, i) => {
    if (other !== pane) control(`Move to pane ${i + 1}`, () => splitView.move(item.id, other, 'center'));
  });
  control('Cancel', () => {});
  dialog.onclose = () => {
    dialog.remove();
    document.querySelector<HTMLElement>(`.tab-link[data-tab-id="${CSS.escape(item.id)}"]`)?.focus();
  };
  document.body.append(dialog); dismissOnBackdrop(dialog); dialog.showModal();
}
function renderTabs() {
  const visible = new Set(split.panes().map(pane => pane.selected));
  for (const [id, page] of pages) if (!visible.has(id) || page.path !== split.all().find(tab => tab.id === id)?.path) {
    page.destroy();
    pages.delete(id);
  }
  const focus = document.activeElement;
  const tabFocus = focus instanceof HTMLElement ? focus.closest<HTMLElement>('.tab')?.dataset.tabId : undefined;
  const editorFocus = focus instanceof HTMLElement && focus.closest('main') ? focus : undefined;
  const views = splitView.render();
  for (const pane of split.panes()) {
    const strip = views.get(pane.id)!.strip;
    strip.replaceChildren(...pane.tabs.map(item => {
      const path = item.path;
      const title = path === 'index.md' ? 'Home' : pageTitle(path);
      const tab = el('div', `tab ${item.id === pane.selected ? 'active' : ''}`);
      tab.dataset.tabId = item.id;
      const a = linkTo(path, title, 'tab-link');
      a.dataset.tabId = item.id;
      a.prepend(icon(FileText));
      if (item.id === pane.selected) a.setAttribute('aria-current', 'page');
      if (dirty(path)) {
        const dot = el('span', 'draft-dot');
        dot.title = 'Unsaved draft';
        a.append(dot);
      }
      tab.append(
        a,
        button(`Close ${title}`, X, () => closeTab(item.id), 'icon-button tab-close'),
      );
      tab.addEventListener('mousedown', event => {
        if (event.button === 1) event.preventDefault();
      });
      tab.addEventListener('auxclick', event => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        closeTab(item.id);
      });
      tab.oncontextmenu = event => { event.preventDefault(); tabActions(item, pane); };
      a.onkeydown = event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault(); tabActions(item, pane);
        }
      };
      return tab;
    }));
    strip.append(button('New tab', Plus, () => newHomeTab(pane), 'icon-button tab-new'));
    const active = strip.querySelector<HTMLElement>('.tab.active');
    if (active && active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft;
    else if (active && active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth;
    strip.parentElement!.classList.toggle('tabs-overflow-right', strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
  }
  if (tabFocus) {
    const selector = focus?.classList.contains('tab-close') ? '.tab-close' : '.tab-link';
    document.querySelector<HTMLElement>(`.tab[data-tab-id="${CSS.escape(tabFocus)}"] ${selector}`)?.focus({ preventScroll: true });
  } else if (editorFocus?.isConnected && document.activeElement !== editorFocus) editorFocus.focus({ preventScroll: true });
  split.persist();
  write('tabs', split.all());
  write('active-tab', activeTabId);
}
function newHomeTab(pane = split.focused()) {
  const tab = { id: crypto.randomUUID(), path: 'index.md' };
  pane.tabs.push(tab);
  void navigate(tab.path, true, false, tab.id);
}
function closeTab(id: string) {
  const pane = split.owner(id);
  if (!pane) return;
  const index = pane.tabs.findIndex(tab => tab.id === id);
  const tab = pane.tabs[index];
  closedTabs.push({ tab, index, paneId: pane.id });
  if (closedTabs.length > 20) closedTabs.shift();
  split.remove(id);
  if (dirty(tab.path)) toast('Draft retained in Unsaved drafts.');
  if (activeTabId === id) {
    const next = split.focused().tabs.find(t => t.id === split.focused().selected);
    if (next) void navigate(next.path, true, false, next.id); else newHomeTab();
  } else renderTabs();
}

// Capture app navigation before CodeMirror handles the delivered key event.
// Browser-reserved accelerators may never reach ordinary web pages.
document.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey) return;
  const primary = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (dialog && !(primary && !event.shiftKey && key === 'w')) return;
  const tabs = split.focused().tabs;
  let action: (() => void) | undefined;
  if (primary && !event.shiftKey && (key === 'b' || key === 'i')) {
    const target = event.target as HTMLElement;
    // Keep text editing shortcuts (including rich-text bold and italic) with the editor.
    if (target.closest('input, textarea, select') || target.isContentEditable) return;
    action = () => { if (!event.repeat) $(key === 'b' ? 'toggle-sidebar' : 'toggle-outline').click(); };
  } else if (primary && !event.shiftKey && key === 'w') {
    action = () => { if (!event.repeat) { if (dialog) dialog.close(); else closeTab(activeTabId); } };
  } else if (primary && key === 't' && event.shiftKey) {
    action = () => {
      if (event.repeat) return;
      const closed = closedTabs.pop();
      if (!closed) return;
      const dest = split.panes().find(p => p.id === closed.paneId) ?? split.focused();
      dest.tabs.splice(Math.min(closed.index, dest.tabs.length), 0, closed.tab);
      void navigate(closed.tab.path, true, false, closed.tab.id);
    };
  } else if (primary && !event.shiftKey && key === 't') {
    action = () => { if (!event.repeat) newHomeTab(); };
  } else if (event.ctrlKey && (key === 'tab' || key === 'pageup' || key === 'pagedown')) {
    action = () => {
      if (!tabs.length) return;
      const step = key === 'pageup' || (key === 'tab' && event.shiftKey) ? -1 : 1;
      const next = tabs[(tabs.findIndex(tab => tab.id === activeTabId) + step + tabs.length) % tabs.length];
      void navigate(next.path, true, false, next.id);
    };
  } else if (primary && !event.shiftKey && /^[1-9]$/.test(key)) {
    action = () => {
      const tab = key === '9' ? tabs.at(-1) : tabs[Number(key) - 1];
      if (tab) void navigate(tab.path, true, false, tab.id);
    };
  }
  if (!action) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  action();
}, { capture: true });
function createBreadcrumbs(path: string) {
  const nav = el('nav', 'breadcrumbs');
  nav.setAttribute('aria-label', 'Breadcrumbs');
  fillBreadcrumbs(nav, path);
  return nav;
}
function updateWindowTitle() {
  $('window-title').textContent = currentPath ? pageTitle(currentPath) : '';
}
function fillBreadcrumbs(nav: HTMLElement, path: string) {
  nav.replaceChildren(linkTo('index.md', 'Home'));
  if (path === 'index.md') return;
  const parts = path.replace(/\.md$/i, '').split('/');
  if (parts.length > 1 && ['overview', 'index'].includes(parts.at(-1)!)) parts.pop();
  parts.forEach((part, index) => {
    nav.append(icon(ChevronRight));
    const folder = findFolder(tree, parts.slice(0, index + 1).join('/'));
    const title = folder ? folderTitle(folder) : index === parts.length - 1 ? pageTitle(path) : titleFor(part);
    const item = index === parts.length - 1
      ? el('span', 'crumb-current', title)
      : linkTo(folder ? folderPage(folder)?.path || `${folder.path}/index.md` : parts.slice(0, index + 1).join('/') + '/index.md', title);
    nav.append(item);
  });
}
async function navigate(path: string, push = true, refresh = false, tabId?: string, hash?: string, pane = split.focused()) {
  if (!path || /[\x00-\x1f]/.test(path)) return;
  if (path.endsWith('/index.md')) {
    const folder = findFolder(tree, path.slice(0, -9));
    if (folder) path = folderPage(folder)?.path || path;
  }
  const previousTabId = activeTabId;
  const tabs = pane.tabs;
  let tab = tabId ? split.all().find(tab => tab.id === tabId) : tabs.find(tab => tab.id === pane.selected);
  if (!tab) { tab = { id: crypto.randomUUID(), path }; tabs.push(tab); }
  const openingPage = pages.get(tab.id)?.path !== path;
  if (tab.path !== path) { delete tab.fragment; delete tab.mode; delete tab.scroll; }
  tab.path = path;
  activeTabId = tab.id;
  currentPath = path;
  const pageFragment = hash ?? (!push ? location.hash : tab.fragment ?? '');
  tab.fragment = pageFragment;
  document.querySelector('.workspace > #main')?.remove();
  split.select(tab.id);
  if (push && (location.pathname !== noteUrl(path) || previousTabId !== activeTabId || hash !== undefined && location.hash !== hash)) {
    historyIndex++;
    historyMax = historyIndex;
    history.pushState({ kbIndex: historyIndex, kbTabId: activeTabId }, '', noteUrl(path) + pageFragment);
    try { sessionStorage.setItem('kb:history-max', String(historyMax)); } catch { /* Optional state. */ }
  }
  if (!push) history.replaceState({ ...history.state, kbTabId: activeTabId }, '', noteUrl(path) + location.hash);
  syncHistory();
  path
    .split('/')
    .slice(0, -1)
    .reduce((prefix, part) => {
      const directory = prefix ? `${prefix}/${part}` : part;
      expanded.add(directory);
      return directory;
    }, '');
  renderSidebar();
  renderTabs();
  updateWindowTitle();
  toggleSidebar(false);
  document.body.classList.remove('right-open');
  syncNavigation();
  const page = pages.get(tab.id)!;
  await (refresh ? page.load(true) : page.ready);
  if (activeTabId === tab.id) {
    page.sharedChrome();
    if (pageFragment && (hash !== undefined || !push || openingPage)) page.fragment(pageFragment);
  }
}
function message(error: unknown) {
  return error instanceof Error ? error.message : 'An unexpected error occurred. Try again.';
}
function renderDiagnostics(items: Diagnostic[], container: HTMLElement) {
  container.replaceChildren();
  container.hidden = !items.length;
  if (!items.length) return;
  const details = el('details', 'diagnostics');
  details.open = items.some((item) => item.severity === 'error');
  details.append(
    el('summary', '', `${items.length} validation ${items.length === 1 ? 'message' : 'messages'}`),
  );
  const list = el('ul');
  for (const item of items) {
    const li = el('li', item.severity);
    li.append(
      el('strong', '', `${item.severity}${item.line ? ` · line ${item.line}` : ''}: `),
      document.createTextNode(item.message),
    );
    if (item.rule) li.append(el('code', 'diagnostic-rule', item.rule));
    list.append(li);
  }
  details.append(list);
  container.append(details);
}
async function copyText(text: string, success: string) {
  try { await navigator.clipboard.writeText(text); toast(success); }
  catch { toast('Clipboard access was blocked. Select the text and copy it instead.'); }
}

function sourcesPanel(value: unknown): HTMLElement | null {
  const sources = Array.isArray(value) ? value : value ? [value] : [];
  if (!sources.length) return null;
  const details = el('details', 'supplementary sources-panel');
  details.append(el('summary', '', `Sources (${sources.length})`));
  const list = el('ol');
  for (const source of sources) {
    const item = el('li');
    const record = typeof source === 'object' && source ? source as Record<string, unknown> : {};
    const resource = String(record.resource || source);
    const label = String(record.title || resource);
    if (/^https?:\/\//i.test(resource)) {
      const a = el('a', '', label); a.href = resource; a.rel = 'noopener noreferrer'; item.append(a);
    } else item.append(el('span', '', label));
    if (record.title && resource !== label) item.append(el('code', 'source-resource', resource));
    list.append(item);
  }
  details.append(list);
  return details;
}

function metadataPanel(metadata: Record<string, unknown>) {
  const panel = el('details', 'metadata-panel');
  const summary = el('summary', '', 'Metadata');
  summary.append(icon(ChevronRight));
  panel.append(summary);
  const dl = el('dl');
  for (const [key, value] of Object.entries(metadata)) {
    if (key === 'sources') continue;
    dl.append(el('dt', '', key));
    const dd = el('dd');
    const values = Array.isArray(value) ? value : [value];
    const list = el('ul', 'metadata-values');
    for (const item of values) {
      const row = el('li');
      if (typeof item === 'string' && /^https?:\/\//i.test(item)) {
        const a = el('a', '', item);
        a.href = item;
        a.rel = 'noopener noreferrer';
        a.append(icon(ArrowUpRight));
        row.append(a);
      } else
        row.textContent =
          typeof item === 'string' ? item : (JSON.stringify(item, null, 2) ?? String(item));
      list.append(row);
    }
    dd.append(list);
    dl.append(dd);
  }
  if (!dl.childElementCount)
    panel.append(
      el(
        'p',
        'small muted',
        'No metadata on this page. Add YAML frontmatter in the Markdown editor.',
      ),
    );
  else panel.append(dl);
  return panel;
}
function createPanePage(tab: OpenTab) {
  const path = tab.path;
  const isFocused = () => split.focused().selected === tab.id;
  const main = el('main');
  main.tabIndex = -1;
  main.dataset.pageId = 'main';
  const notice = el('div', 'notice');
  notice.dataset.pageId = 'notice';
  notice.hidden = true;
  const page = el('div');
  page.dataset.pageId = 'page';
  main.append(notice, page);
  const pageView = initializePageView(main, page);
  const $ = (name: string) => main.querySelector<HTMLElement>(`[data-page-id="${name}"]`)!;
  let disposed = false;
  let toc: Heading[] = [];
  let current: Note | undefined;
  let mode = generated(path) && tab.mode === 'edit' ? 'read' : tab.mode ?? (!generated(path) && drafts[path] ? 'source' : 'read');
  let editor: EditorView | undefined;
  let richEditor: { destroy(): void; focus(): void; markdown(): string } | undefined;
  let editorVersion = 0;
  let syncingEditor = false;
  let noteAbort: AbortController | undefined;
  let previewAbort: AbortController | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let pageError = '';
  let externalChange = false;
  function editableContent() {
    return drafts[path]?.content ?? current?.content ?? '';
  }
  function focusPane() {
    if (!isFocused()) activateTab(tab);
  }
  for (const event of ['pointerdown', 'focusin', 'click']) main.addEventListener(event, focusPane, true);
  function labelLandmark() {
    const panes = split.panes();
    const ordinal = panes.findIndex(pane => pane.selected === tab.id) + 1;
    main.setAttribute('aria-label', panes.length > 1 ? `${pageTitle(path)}, pane ${ordinal}` : pageTitle(path));
  }
  function scopeIds() {
    const active = isFocused();
    for (const node of [main, ...main.querySelectorAll<HTMLElement>('[data-page-id]')]) {
      const id = node.dataset.pageId!;
      node.id = active ? id : `${tab.id}-${id}`;
    }
    for (const node of main.querySelectorAll<HTMLElement>('[data-anchor]')) {
      const id = node.dataset.anchor!;
      const existing = document.getElementById(id);
      node.id = active && (!existing || existing === node || existing.hasAttribute('data-anchor'))
        ? id : `${tab.id}-anchor-${id}`;
    }
  }
  function sharedChrome() {
    if (!isFocused() || disposed || !current) return;
    document.title = `${pageTitle(path)} · ${document.getElementById('brand-title')!.textContent}`;
    document.getElementById('footer-status')!.textContent = mode === 'read' ? 'Markdown · Basic Memory' : 'Drafts stay in this browser';
    updateWindowTitle();
    renderOutline(toc);
    graphOpen = panels.isOpen('connections');
    void loadGraph();
  }
  async function load(refresh = false) {
    noteAbort?.abort();
    const controller = new AbortController();
    noteAbort = controller;
    externalChange = false;
    pageError = '';
    setNotice('');
    if (!current) page.replaceChildren(el('div', 'loading-page', 'Opening note…'));
    try {
      const cached = notes.get(path);
      const loaded =
        !refresh && !staleNotes.has(path) && cached
          ? cached
          : await api<Note>(`note?path=${encodeURIComponent(path)}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const latest = notes.get(path);
      const note = latest && latest !== cached ? latest : loaded;
      notes.set(path, note);
      staleNotes.delete(path);
      current = note;
      if (drafts[path] && !savingNotes.has(path) && !drafts[path].summary && drafts[path].content === note.content) {
        delete drafts[path];
        write('drafts', drafts);
        mode = tab.mode ?? 'read';
      }
      if (drafts[path] && drafts[path].checksum !== note.checksum) externalChange = true;
      renderPage();
      if (refresh) syncPeers(path, tab.id);
      if (isFocused()) { renderSidebar(); updateWindowTitle(); }
      if (externalChange) showExternalChange();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === 'AbortError')
      )
        return;
      if (drafts[path] && !generated(path)) {
        current = {
          path,
          content: '',
          body: '',
          html: '',
          metadata: {},
          checksum: drafts[path].checksum,
          diagnostics: [],
          toc: [],
          backlinks: [],
          modified: null,
        };
        mode = 'source';
        // Keep the original checksum: a failed fetch must never turn an existing draft into a new page.
        if (!(error instanceof ApiError && error.status === 404 && drafts[path].checksum === null))
          setNotice(`Could not load the server version. Your draft is available. ${message(error)}`);
        renderPage();
      } else {
        const empty = el('div', 'empty-page');
        const shelf = el('img');
        shelf.src = appUrl('/favicon.svg?shelf=4');
        shelf.alt = '';
        shelf.width = shelf.height = 24;
        empty.append(
          shelf,
          el(
            'h1',
            '',
            error instanceof ApiError && error.status === 404
              ? 'This page is still unwritten.'
              : 'Could not open this page.',
          ),
          el('p', 'muted', message(error)),
        );
        const actions = el('div', 'empty-actions');
        actions.append(
          button(
            'Try again',
            RefreshCw,
            () => {
              void load(true);
            },
            'quiet',
          ),
          button('New note', Plus, openNew, 'primary'),
        );
        empty.append(actions);
        $('page').replaceChildren(empty);
      }
    }
  }
  function setNotice(message: string, action?: { label: string; run: () => void }) {
    const node = $('notice');
    node.replaceChildren();
    node.hidden = !message;
    if (!message) return;
    node.append(icon(CircleAlert), el('span', '', message));
    if (action) node.append(button(action.label, RefreshCw, action.run, 'quiet'));
  }
  function showExternalChange() {
    externalChange = true;
    setNotice(
      dirty(path)
        ? 'This page changed on the server. Your draft is preserved. Save may require resolving a conflict.'
        : 'The library has changed. Refresh to see the latest version.',
      dirty(path)
        ? undefined
        : {
            label: 'Refresh',
            run: () => {
              void load(true);
            },
          },
    );
  }
  function pageFacts(note: Note) {
    const facts = el('div', 'page-facts');
    facts.append(el('span', 'type-badge', String(note.metadata?.type || (generated(path) ? 'Index' : 'Note'))));
    if (note.metadata?.status) facts.append(el('span', 'lifecycle', String(note.metadata.status)));
    const verification = note.metadata?.verified;
    const records = (Array.isArray(verification) ? verification : verification ? [verification] : []).filter(v => v && typeof v === 'object' && typeof v.by === 'string' && v.by && v.at && !Number.isNaN(new Date(v.at).valueOf()));
    if (records.length) {
      const trust = el('span', 'verification', records.some(v => v.by.startsWith('human:')) ? 'Human-reviewed' : 'Machine-confirmed');
      trust.title = 'Recorded verification metadata; authorship alone does not establish review.';
      facts.append(trust);
    }
    if (typeof note.metadata?.stale_after === 'string' && Date.parse(note.metadata.stale_after) <= Date.now()) facts.append(el('span', 'stale-label', 'Stale'));
    if (note.modified) {
      const date = new Date(note.modified);
      if (!Number.isNaN(date.valueOf())) facts.append(el('span', 'edited-date', `Edited ${new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date)}`));
    }
    const tags = note.metadata?.tags;
    for (const tag of Array.isArray(tags) ? tags : typeof tags === 'string' ? [tags] : []) {
      if (typeof tag === 'string' && tag.trim()) facts.append(el('span', 'page-tag', tag));
    }
    facts.append(metadataPanel(note.metadata || {}));
    if (generated(path)) facts.append(el('span', 'read-only', 'Generated page · read only'));
    if (mode === 'read' && dirty(path)) facts.append(el('span', 'draft-label', 'Unsaved draft'));
    return facts;
  }
  function renderPage(focusEditor = false) {
    if (!current) return;
    pageView.leave();
    editorVersion++;
    editor?.destroy();
    editor = undefined;
    richEditor?.destroy();
    richEditor = undefined;
    const page = $('page');
    page.replaceChildren();
    const layout = el('div', `page-layout ${mode !== 'read' ? 'editing-layout' : ''}`);
    const column = el('div', 'reading-column');
    const header = el('header', 'page-header');
    const breadcrumbs = createBreadcrumbs(path);
    breadcrumbs.dataset.pageId = 'breadcrumbs';
    header.append(breadcrumbs);
    const title = pageTitle(path);
    header.append(el('h1', '', title));
    const toolbar = el('div', 'page-toolbar');
    const facts = pageFacts(current);
    const controls = el('div', 'page-controls');
    const favorite = button(favorites.includes(path) ? 'Remove from favorites' : 'Add to favorites', Star, () => {
      favorites = favorites.includes(path) ? favorites.filter(favoritePath => favoritePath !== path) : [...favorites, path];
      write('favorites', favorites);
      renderSidebar();
      for (const page of pages.values()) page.syncFavorite();
    }, `icon-button favorite ${favorites.includes(path) ? 'is-favorite' : ''}`);
    favorite.setAttribute('aria-pressed', String(favorites.includes(path)));
    controls.append(favorite, button('Copy link', Link, () => void copyText(location.origin + noteUrl(path) + (tab.fragment ?? ''), 'Link copied.'), 'icon-button'));
    controls.append(button('Copy', Copy, () => void copyText(editableContent(), 'Copied.'), 'icon-button copy-note'));
    const picker = el('details', 'pane-menu view-mode-menu');
    const trigger = el('summary');
    const labels = { read: 'Preview', edit: 'Edit', source: 'Source' } as const;
    const shapes = { read: Eye, edit: Pencil, source: Code };
    trigger.setAttribute('aria-label', 'View mode');
    trigger.title = 'View mode';
    trigger.append(icon(shapes[mode]), el('span', '', labels[mode]), icon(ChevronDown));
    const choices = el('div', 'pane-menu-items');
    choices.setAttribute('role', 'menu');
    for (const value of ['read', 'edit', 'source'] as const) {
      const choice = button(labels[value], shapes[value], () => { picker.open = false; changeMode(value); });
      choice.setAttribute('role', 'menuitemradio');
      choice.setAttribute('aria-checked', String(mode === value));
      choice.disabled = generated(path) && value === 'edit';
      choices.append(choice);
    }
    picker.append(trigger, choices); controls.append(picker);
    toolbar.append(facts, controls);
    header.append(toolbar);
    if (mode !== 'read' && !generated(path)) {
      const editing = el('div', 'editor-toolbar');
      editing.dataset.pageId = 'editor-toolbar';
      editing.setAttribute('role', 'toolbar');
      editing.setAttribute('aria-label', mode === 'edit' ? 'Markdown formatting' : 'Editing controls');
      if (mode === 'edit') {
        const formatting = el('div', 'editor-formatting');
        formatting.dataset.pageId = 'editor-formatting';
        editing.append(formatting);
      }
      const actions = el('div', 'editor-actions');
      const cancel = button('Cancel', X, cancelEdit, 'quiet cancel-action');
      cancel.title = 'Discard this page’s draft and return to Preview';
      actions.append(cancel,
        button('Validate', CheckCheck, () => void validate(), 'quiet validate-action'),
        button('Save', Save, () => void save(), 'primary save-action'));
      editing.append(actions);
      header.append(editing);
    }
    column.append(header);
    if (mode === 'read') {
      const mobileOutline = el('details', 'mobile-outline');
      mobileOutline.dataset.pageId = 'mobile-outline';
      const summary = el('summary');
      summary.append(icon(List), document.createTextNode('On this page'), icon(ChevronRight));
      mobileOutline.append(summary, outlineNav(current.toc || [], 'Mobile page outline'));
      column.append(mobileOutline);
    }
    const error = el('div', 'page-error');
    error.dataset.pageId = 'page-error';
    error.setAttribute('role', 'alert');
    error.hidden = !pageError;
    error.textContent = pageError;
    column.append(error);
    const diagnostics = el('div');
    diagnostics.dataset.pageId = 'diagnostics';
    renderDiagnostics(current.diagnostics || [], diagnostics);
    column.append(diagnostics);
    if (mode !== 'read' && !generated(path)) {
      const summary = el('input', 'change-summary');
      summary.dataset.pageId = 'change-summary';
      summary.placeholder = 'Brief change description (optional)';
      summary.maxLength = 160;
      summary.setAttribute('aria-label', 'Change summary');
      summary.value = drafts[path]?.summary || '';
      summary.oninput = () => {
        drafts[path] ??= { content: editableContent(), checksum: current?.checksum ?? null, updated: Date.now() };
        drafts[path].summary = summary.value;
        write('drafts', drafts);
        syncPeers(path, tab.id);
      };
      column.append(summary);
    }
    if (mode !== 'read') {
      const host = el('div', 'editor-host');
      host.dataset.pageId = 'editor';
      column.append(host);
      const status = el('div', 'editor-status');
      status.dataset.pageId = 'editor-status';
      column.append(status);
    } else {
      const article = el('article', 'prose');
      article.dataset.pageId = 'article';
      if (!dirty(path))
        renderArticle(article, current.html, header.querySelector('h1'));
      else article.append(el('p', 'muted', 'Rendering preview…'));
      column.append(article);
      if (!dirty(path) && !article.querySelector('details.sources-panel')) {
        const legacy = sourcesPanel(current.metadata?.sources);
        if (legacy) column.append(legacy);
      }
    }
    toc = current.toc || [];
    layout.append(column);
    page.append(layout);
    labelLandmark();
    scopeIds();
    if (isFocused()) sharedChrome();
    if (mode !== 'read') void mountEditor(focusEditor);
    if (mode === 'read' && dirty(path)) void preview();
    updateEditorStatus();
    pageView.show(`${tab.id}:${path}:${mode}`, '', `${path}:${mode}`, mode === 'read' ? tab.scroll : undefined);
    delete tab.scroll;
  }
  function renderOutline(toc: Heading[]) {
    panels.body('toc').replaceChildren(outlineNav(toc));
    panels.body('backlinks').replaceChildren(backlinksPanel());
    panels.count('backlinks', current?.backlinks?.length || 0);
  }
  function outlineNav(toc: Heading[], label = 'On this page') {
    const nav = el('nav', 'outline');
    nav.setAttribute('aria-label', label);
    for (const heading of toc) {
      const a = el('a', '', heading.title);
      const fragment = `#${encodeURIComponent(heading.id)}`;
      a.href = noteUrl(path) + fragment;
      a.style.setProperty('--depth', String(Math.max(0, heading.level - 1)));
      a.onclick = (event) => {
        event.preventDefault();
        const target = pageView.findAnchor(heading.id);
        if (!target) return;
        tab.fragment = fragment;
        history.replaceState(history.state, '', noteUrl(path) + fragment);
        split.persist();
        pageView.anchor(heading.id);
        target?.setAttribute('tabindex', '-1');
        target?.focus({ preventScroll: true });
      };
      nav.append(a);
    }
    if (!toc.length) nav.append(el('p', 'small muted', 'Headings appear here.'));
    return nav;
  }
  function renderArticle(
    container: HTMLElement,
    html: string,
    title: HTMLElement | null = main.querySelector('.page-header h1'),
  ) {
    htmlInto(container, html);
    for (const node of container.querySelectorAll<HTMLElement>('[data-page-id], [data-anchor]')) {
      delete node.dataset.pageId;
      delete node.dataset.anchor;
    }
    for (const node of container.querySelectorAll<HTMLElement>('[id]')) {
      node.dataset.anchor = node.id;
      node.removeAttribute('id');
    }
    for (const link of container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
      link.href = noteUrl(path) + link.getAttribute('href');
    }
    const first = container.firstElementChild;
    if (first instanceof HTMLHeadingElement && first.tagName === 'H1' && first.textContent?.trim() === (title?.textContent || '').trim()) {
      if (first.dataset.anchor && title) title.dataset.anchor = first.dataset.anchor;
      first.remove();
    }
    const footnotes = container.querySelector('section.footnotes');
    if (footnotes) {
      const details = el('details', 'supplementary');
      details.append(el('summary', '', `Footnotes (${footnotes.querySelectorAll('li').length})`));
      footnotes.before(details);
      details.append(footnotes);
      container.querySelector('.footnotes-sep')?.remove();
    }
  }

  function backlinksPanel() {
    const section = el('section', 'backlinks');
    if (!current?.backlinks?.length)
      section.append(el('p', 'small muted', 'Notes that link to this page will appear here.'));
    else {
      const list = el('ul');
      for (const back of current.backlinks) {
        const a = linkTo(back.path, back.title);
        a.append(icon(ArrowUpRight));
        const li = el('li');
        li.append(a);
        list.append(li);
      }
      section.append(list);
    }
    return section;
  }
  async function mountEditor(focusEditor: boolean) {
    const version = ++editorVersion;
    const focusAtStart = document.activeElement;
    const shouldFocus = () => focusEditor && isFocused() && document.activeElement === focusAtStart;
    try {
      const changed = (content: string) => {
        if (syncingEditor || disposed) return;
        persistDraft(path, content, tab.id);
        if (externalChange) showExternalChange();
        pageError = '';
        $('page-error').hidden = true;
      };
      if (mode === 'edit') {
        const { createRichEditor } = await import('./rich-editor');
        if (version !== editorVersion || mode !== 'edit') return;
        richEditor = createRichEditor($('editor'), $('editor-formatting'), editableContent(), changed);
        if (shouldFocus()) richEditor.focus();
      } else {
        const { createEditor } = await import('./editor');
        if (version !== editorVersion || mode !== 'source') return;
        editor = createEditor($('editor'), editableContent(), changed, () => { void save(); }, !generated(path));
        if (shouldFocus()) editor.focus();
      }
      pageView.show(`${tab.id}:${path}:${mode}`, '', `${path}:${mode}`);
    } catch (error) {
      if (version === editorVersion) showPageError(`Editor could not load. ${message(error)}`);
    }
  }
  function changeMode(next: typeof mode) {
    if (next === mode || next === 'edit' && generated(path)) return;
    mode = next;
    tab.mode = next === 'read' ? undefined : next;
    split.persist();
    previewAbort?.abort();
    clearTimeout(previewTimer);
    renderPage(true);
  }
  function cancelEdit() {
    if (busyNotes.has(path)) return;
    const isNew = current?.checksum === null;
    delete drafts[path];
    write('drafts', drafts);
    tab.mode = 'read';
    mode = 'read';
    syncPeers(path, tab.id);
    renderDrafts();
    renderTabs();
    if (isNew) closeTab(tab.id);
    else void load(true);
  }
  function updateStatus() {
    const node = $('editor-status');
    if (node) {
      const content = editableContent();
      node.textContent = `${content.split('\n').length} lines · ${content.length.toLocaleString()} characters · ${dirty(path) ? (storageWarned ? 'Draft in memory; browser storage unavailable' : 'Draft saved in this browser') : 'All changes saved'}`;
    }
    main.querySelectorAll<HTMLButtonElement>('.save-action, .validate-action, .cancel-action').forEach((node) => {
      node.disabled = busyNotes.has(path);
    });
  }
  function showPageError(text: string) {
    pageError = text;
    const error = $('page-error');
    if (error) {
      error.textContent = text;
      error.hidden = false;
    }
  }
  async function preview() {
    previewAbort?.abort();
    const controller = new AbortController();
    previewAbort = controller;
    // The same debounced server renderer is used each time preview is selected.
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      try {
        const result = await post<{ html: string; toc: Heading[] }>(
          'preview',
          { path, content: editableContent() },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          mode !== 'read'
        )
          return;
        const article = $('article');
        article.parentElement?.querySelector(':scope > details.sources-panel')?.remove();
        renderArticle(article, result.html);
        toc = result.toc;
        scopeIds();
        pageView.show(`${tab.id}:${path}:${mode}`, '', `${path}:${mode}`);
        if (isFocused()) renderOutline(toc);
        const mobileOutline = main.querySelector('.mobile-outline nav');
        mobileOutline?.replaceWith(outlineNav(result.toc, 'Mobile page outline'));
      } catch (error) {
        if (!controller.signal.aborted)
          showPageError(`Preview failed. ${message(error)}`);
      }
    }, 280);
  }
  async function validate() {
    if (busyNotes.has(path) || !current || generated(path)) return;
    const content = editableContent();
    busyNotes.add(path);
    updateEditorStatus();
    try {
      const result = await post<Validation>('validate', { path, content, fix: true });
      if (disposed || content !== editableContent()) {
        toast('Validation finished for an earlier draft. Validate the latest version again.');
        return;
      }
      if (result.changed) {
        persistDraft(path, result.content, tab.id);
        if (editor)
          editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: result.content },
          });
      }
      current.diagnostics = result.diagnostics;
      for (const peer of pages.values()) if (peer.path === path && peer.main !== main) peer.diagnostics(result.diagnostics);
      renderDiagnostics(result.diagnostics, $('diagnostics'));
      if (result.changed && mode === 'read') void preview();
      if (result.changed && mode === 'edit') renderPage();
      toast(
        result.errors > 0
          ? 'Validation found errors. Review the messages above.'
          : result.changed
            ? 'Safe fixes applied to your draft. Ready to save.'
            : 'Validation complete. Your draft is ready to save.',
      );
    } catch (error) {
      if (!disposed) showPageError(`Validation failed. ${message(error)}`);
    } finally {
      busyNotes.delete(path);
      updateEditorStatus();
    }
  }
  async function save() {
    if (busyNotes.has(path) || !current || generated(path)) return;
    const content = editableContent();
    const checksum = drafts[path] ? drafts[path].checksum : current.checksum;
    const summary = drafts[path]?.summary ?? '';
    busyNotes.add(path);
    savingNotes.add(path);
    updateEditorStatus();
    try {
      const saved = await post<Note>('note', { path, content, checksum, ...(summary ? { summary } : {}) });
      notes.set(path, saved);
      staleNotes.delete(path);
      const latest = drafts[path]?.content ?? content;
      if (latest === content && (drafts[path]?.summary ?? '') === summary) {
        delete drafts[path];
      } else drafts[path] = { content: latest, checksum: saved.checksum, updated: Date.now(), summary: drafts[path]?.summary };
      write('drafts', drafts);
      if (!disposed) {
        pageError = '';
        externalChange = false;
        setNotice('');
        if (drafts[path]) syncDraft();
        else {
          mode = tab.mode = 'read';
          current = saved;
          renderPage();
        }
      }
      syncPeers(path, disposed ? '' : tab.id);
      renderTabs();
      renderDrafts();
      toast('Note saved.');
      void loadTree();
    } catch (error) {
      if (!drafts[path]) {
        drafts[path] = { content, checksum, updated: Date.now() };
        write('drafts', drafts);
        renderDrafts();
        renderTabs();
      }
      if (!disposed) {
        if (error instanceof ApiError && error.status === 409) {
          showPageError(
            `${error.message} Your draft is preserved. Copy your draft, then use “Discard draft & reload” to compare with the server version.`,
          );
          addDiscardAction();
        } else {
          showPageError(`Save failed. Your draft is preserved. ${message(error)}`);
          if (error instanceof ApiError && error.detail?.diagnostics)
            renderDiagnostics(error.detail.diagnostics, $('diagnostics'));
        }
      } else toast(`Could not save ${pageTitle(path)}. The draft is preserved.`);
    } finally {
      busyNotes.delete(path);
      savingNotes.delete(path);
      updateEditorStatus();
    }
  }
  function addDiscardAction() {
    $('page-error').append(
      button(
        'Copy draft',
        null,
        () => {
          void navigator.clipboard.writeText(editableContent()).then(
            () => toast('Draft copied.'),
            () => toast('Could not copy. Select the source in the editor and copy it.'),
          );
        },
        'quiet',
      ),
      button(
        'Discard draft & reload',
        RefreshCw,
        () => {
          if (
            !confirm(
              'Discard this browser draft and load the server version? Copy your changes first.',
            )
          )
            return;
          delete drafts[path];
          write('drafts', drafts);
          syncPeers(path, tab.id);
          mode = tab.mode = 'read';
          renderDrafts();
          renderTabs();
          void load(true);
        },
        'quiet',
      ),
    );
  }
  let lastFocus: boolean | undefined;
  function focused(active: boolean) {
    labelLandmark();
    if (lastFocus === active) return;
    lastFocus = active;
    scopeIds();
  }
  function syncFavorite() {
    const favorite = main.querySelector<HTMLButtonElement>('.favorite');
    if (!favorite) return;
    const active = favorites.includes(path);
    favorite.classList.toggle('is-favorite', active);
    favorite.setAttribute('aria-pressed', String(active));
    favorite.title = active ? 'Remove from favorites' : 'Add to favorites';
    favorite.setAttribute('aria-label', favorite.title);
  }
  function syncDraft() {
    if (!current) return;
    if (externalChange) showExternalChange();
    const previous = current;
    current = notes.get(path) ?? current;
    const summary = main.querySelector<HTMLInputElement>('.change-summary');
    if (summary) summary.value = drafts[path]?.summary ?? '';
    if (previous !== current && mode !== 'read') {
      main.querySelector('.page-facts')?.replaceWith(pageFacts(current));
      const title = main.querySelector('h1');
      if (title) title.textContent = pageTitle(path);
      fillBreadcrumbs($('breadcrumbs'), path);
      renderDiagnostics(current.diagnostics || [], $('diagnostics'));
      toc = current.toc || [];
      if (isFocused()) sharedChrome();
    }
    if (mode === 'read' && (previous !== current || !dirty(path))) {
      renderPage();
    } else if (mode === 'read') {
      const facts = main.querySelector('.page-facts');
      if (!facts?.querySelector('.draft-label')) facts?.append(el('span', 'draft-label', 'Unsaved draft'));
      void preview();
    } else if (editor && editor.state.doc.toString() !== editableContent()) {
      syncingEditor = true;
      try {
        editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: editableContent() } });
      } finally { syncingEditor = false; }
    } else if (richEditor && richEditor.markdown() !== editableContent()) {
      renderPage();
    }
    updateStatus();
  }
  function destroy() {
    disposed = true;
    pageView.destroy();
    noteAbort?.abort();
    previewAbort?.abort();
    clearTimeout(previewTimer);
    editorVersion++;
    editor?.destroy();
    richEditor?.destroy();
    main.remove();
  }
  return { path, main, ready: Promise.resolve(), load, destroy, focused, syncFavorite, syncDraft,
    diagnostics(items: Diagnostic[]) {
      if (!current) return;
      current.diagnostics = items;
      renderDiagnostics(items, $('diagnostics'));
    },
    updateEditorStatus: updateStatus, sharedChrome, showExternalChange, save,
    fragment(hash: string) { pageView.show(`${tab.id}:${path}:${mode}`, hash); },
    themeChanged() { if (mode === 'read') renderPage(); },
  };
}
async function loadGraph() {
  const panel = $('graph-panel');
  const path = currentPath;
  panels.count('connections', 0);
  graphCleanup?.();
  graphCleanup = undefined;
  panel.replaceChildren();
  const host = el('div', 'graph-host', 'Loading connections…');
  panel.append(host);
  try {
    const data = await api<Graph>(`graph?path=${encodeURIComponent(path)}`);
    if (path !== currentPath || !host.isConnected) return;
    panels.count('connections', data.edges.length);
    if (!graphOpen) return;
    const module = await import('./graph');
    if (path !== currentPath || !graphOpen || !panel.isConnected || !host.isConnected) return;
    graphCleanup = module.mountGraph(host, data, (next) => {
      void navigate(next);
    }, path);
  } catch (error) {
    if (panel.isConnected) host.textContent = `Could not load connections. ${message(error)}`;
  }
}
function openNew() {
  const parent = currentPath.includes('/')
    ? currentPath.slice(0, currentPath.lastIndexOf('/') + 1)
    : '';
  $<HTMLInputElement>('new-path').value = parent;
  $('new-error').textContent = '';
  $<HTMLDialogElement>('new-dialog').showModal();
  $<HTMLInputElement>('new-path').focus();
}
$('close-new').onclick = $('cancel-new').onclick = () => $<HTMLDialogElement>('new-dialog').close();
dismissOnBackdrop($<HTMLDialogElement>('new-dialog'));
$('new-form').onsubmit = (event) => {
  event.preventDefault();
  let path = $<HTMLInputElement>('new-path').value.trim();
  if (!path.endsWith('.md')) path += '.md';
  if (
    path.startsWith('/') ||
    path.split('/').some((part) => !part || part === '.' || part === '..') ||
    /[\\\x00-\x1f?#]/.test(path) ||
    path === '.md'
  ) {
    $('new-error').textContent =
      'Use a relative path such as subject/my-note.md, without empty, . or .. segments.';
    return;
  }
  if (generated(path)) {
    $('new-error').textContent = 'index.md and log.md are generated. Choose another filename.';
    return;
  }
  if (allFiles().some((node) => node.path === path) || drafts[path]) {
    $('new-error').textContent =
      'This note already exists. Open it from the library or choose another path.';
    return;
  }
  drafts[path] = {
    content: `---\ntitle: ${JSON.stringify(titleFor(path))}\ntype: note\ndescription: ${JSON.stringify(`Notes about ${titleFor(path)}.`)}\nstatus: draft\n---\n\n# ${titleFor(path)}\n\n`,
    checksum: null,
    updated: Date.now(),
  };
  write('drafts', drafts);
  $<HTMLDialogElement>('new-dialog').close();
  const tab = { id: crypto.randomUUID(), path };
  split.focused().tabs.push(tab);
  void navigate(path, true, false, tab.id);
};
document.addEventListener('click', event => {
  for (const popup of document.querySelectorAll<HTMLDetailsElement>('.pane-menu[open], .metadata-panel[open]')) {
    const origin = (event.target as Element).closest('.split-pane');
    const owner = popup.closest('.split-pane');
    if ((!owner || !origin || owner === origin) && !popup.contains(event.target as Node)) popup.open = false;
  }
}, { capture: true });
function noteLink(event: Event) {
  const target = event.target;
  if (!(target instanceof Element) || target.closest('.rich-editor, [download]')) return;
  const element = target.closest<HTMLElement>('a[href], .graph-node[data-note-path]');
  if (!element) return;
  const href = element.dataset.notePath ? noteUrl(element.dataset.notePath) : element.getAttribute('href');
  if (!href || href.startsWith('#')) return;
  const url = new URL(href, location.href);
  if (url.origin !== location.origin || !(url.pathname === appUrl('/') || url.pathname.startsWith(appUrl('/notes/')))) return;
  const pane = split.panes().find(p => p.id === element.closest<HTMLElement>('.split-pane')?.dataset.paneId) ?? split.focused();
  return { element, url, pane, path: pathFromUrl(url) };
}
function openBackgroundTab(path: string, hash: string, pane: Pane) {
  const index = pane.tabs.findIndex(tab => tab.id === pane.selected);
  pane.tabs.splice(index + 1, 0, { id: crypto.randomUUID(), path, fragment: hash });
  renderTabs();
}
document.addEventListener('click', event => {
  const target = event.target as Element;
  if (target.closest('.rich-editor a')) { event.preventDefault(); return; }
  if (event.defaultPrevented || event.button || target.closest('.graph-node')) return;
  const link = noteLink(event);
  if (!link) return;
  event.preventDefault();
  if (!link.path) { toast('This note link has an invalid path.'); return; }
  search.close();
  const id = link.element.dataset.tabId;
  void navigate(link.path, true, false, id, id ? undefined : link.url.hash, link.pane);
});
document.addEventListener('auxclick', event => {
  if (event.button !== 1 || event.defaultPrevented) return;
  const link = noteLink(event);
  if (!link || link.element.closest('.tab')) return;
  event.preventDefault();
  if (link.path) openBackgroundTab(link.path, link.url.hash, link.pane);
});
function showNoteLinkMenu(event: MouseEvent | KeyboardEvent) {
  if (event.defaultPrevented) return;
  const link = noteLink(event);
  if (!link || !link.path || link.element.closest('.tab')) return;
  event.preventDefault();
  const { path, url, pane } = link;
  openLinkMenu(link.element, event, [
    {label: 'Open in new tab', run: () => openBackgroundTab(path, url.hash, pane)},
    {label: 'Open in split view', run: () => {
      search.close();
      const tab = { id: crypto.randomUUID(), path, fragment: url.hash };
      pane.tabs.push(tab);
      splitView.move(tab.id, pane, matchMedia('(max-width: 600px)').matches ? 'bottom' : 'right');
    }},
    {label: 'Copy link', run: () => void copyText(url.href, 'Link copied.')},
  ]);
}
document.addEventListener('contextmenu', showNoteLinkMenu);
document.addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showNoteLinkMenu(event);
});
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    search.open();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void focusedPage()?.save();
  }
  if (event.key === 'Escape') {
    if (serviceStatus.dismiss()) return;
    if (phoneActions.open) {
      phoneActions.open = false;
      moreActions.focus();
      return;
    }
    document.querySelectorAll<HTMLDetailsElement>('.pane-menu[open], .metadata-panel[open]').forEach(popup => { popup.open = false; });
    search.close();
    toggleSidebar(false);
    document.body.classList.remove('right-open');
    syncNavigation();
  }
});
window.addEventListener('popstate', () => {
  historyIndex = typeof history.state?.kbIndex === 'number' ? history.state.kbIndex : 0;
  syncHistory();
  const path = pathFromUrl();
  if (path) void navigate(path, false, false, history.state?.kbTabId);
  else toast('This URL has an invalid note path.');
});
window.addEventListener('pagehide', () => split.persist());
window.addEventListener('beforeunload', (event) => {
  if (storageWarned && Object.keys(drafts).length) {
    event.preventDefault();
    event.returnValue = '';
  }
});
async function loadTree() {
  try {
    const result = await api<{ nodes: TreeNode[]; revision: string }>('tree');
    tree = result.nodes;
    revision = result.revision;
    renderSidebar();
    search.refreshSuggestions();
  } catch (error) {
    if (!tree.length) {
      $('tree').replaceChildren(
        el('p', 'empty-hint', `Library unavailable. ${message(error)}`),
        button(
          'Retry',
          RefreshCw,
          () => {
            void loadTree();
          },
          'quiet',
        ),
      );
    } else toast(`Could not refresh library. ${message(error)}`);
  }
}
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let pollAbort: AbortController | undefined;
let pollGeneration = 0;
async function poll() {
  if (document.hidden) return;
  const generation = pollGeneration;
  pollAbort = new AbortController();
  try {
    const result = await api<ServiceHealth & { revision: string; changed: boolean }>(
      `changes?since=${encodeURIComponent(revision)}`,
      { signal: pollAbort.signal },
    );
    if (result.changed) {
      for (const path of notes.keys()) staleNotes.add(path);
      revision = result.revision;
      for (const page of pages.values()) page.showExternalChange();
      await loadTree();
      renderTabs();
    }
    serviceStatus.update(result);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      serviceStatus.unreachable(error);
    }
  } finally {
    if (!document.hidden && generation === pollGeneration)
      pollTimer = setTimeout(() => {
        void poll();
      }, 10000);
  }
}
document.addEventListener('visibilitychange', () => {
  pollGeneration++;
  clearTimeout(pollTimer);
  if (document.hidden) pollAbort?.abort();
  else
    pollTimer = setTimeout(() => {
      void poll();
    }, 10000);
});
async function init() {
  const settings = api<Config & ServiceHealth>('config')
    .then((result) => {
      $('brand-title').textContent = result.title && !/^(kb|knowledge(?: base)?)$/i.test(result.title) ? result.title : 'Shelf';
      serviceStatus.update(result);
    })
    .catch(error => serviceStatus.unreachable(error));
  await Promise.all([settings, loadTree()]);
  const path = pathFromUrl();
  if (path) await navigate(path, false, false, split.all().find(t => t.id === activeTabId && t.path === path)?.id);
  else {
    $('page').replaceChildren(
      el(
        'div',
        'empty-page',
        'This URL contains an invalid note path. Use the library to open a page.',
      ),
    );
  }
  pollTimer = setTimeout(() => {
    void poll();
  }, 10000);
}
void init();
