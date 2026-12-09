import { Search, X, FileText, ArrowUpRight } from 'lucide';
import { api, noteUrl, type Note, type SearchResult, type SearchResponse } from './api';
import { el, icon, button, dismissOnBackdrop } from './ui';
import { appendMatchExcerpt, renderSearchPage } from './search-preview';

export function initializeSearch(suggestions: () => SearchResult[]) {
  const launcher = document.getElementById('open-search')!;
  const dialog = el('dialog', 'search-dialog');
  dialog.id = 'search-dialog';
  dialog.setAttribute('aria-label', 'Search Shelf');
  const header = el('header', 'search-dialog-header');
  const input = el('input');
  input.id = 'search'; input.type = 'search'; input.placeholder = 'Search Shelf…';
  input.autocomplete = 'off'; input.setAttribute('aria-label', 'Search Shelf');
  input.setAttribute('aria-controls', 'search-results');
  header.append(icon(Search), input, button('Close search', X, () => dialog.close(), 'icon-button'));
  const label = el('div', 'search-label'); label.setAttribute('role', 'status');
  const panes = el('div', 'search-panes');
  const list = el('nav', 'search-results');
  list.id = 'search-results'; list.setAttribute('aria-label', 'Search results');
  const preview = el('section', 'search-page-preview');
  preview.setAttribute('aria-label', 'Page preview'); preview.tabIndex = 0;
  panes.append(list, preview); dialog.append(header, label, panes);
  document.body.append(dialog); dismissOnBackdrop(dialog);

  let results: SearchResult[] = [];
  let selected = -1;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let searchAbort: AbortController | undefined;
  let previewAbort: AbortController | undefined;
  let previewVersion = 0;
  // Cache only during one opening so later searches see saved edits.
  const pages = new Map<string, Note>();

  function resetPreview(message: string) {
    clearTimeout(previewTimer); previewAbort?.abort(); previewVersion++;
    preview.replaceChildren(el('p', 'search-message', message)); preview.scrollTop = 0;
  }
  function select(index: number, immediate = false) {
    if (!results[index] || index === selected) return;
    selected = index;
    const links = [...list.querySelectorAll<HTMLAnchorElement>('.search-result')];
    links.forEach((link, i) => {
      link.classList.toggle('selected', i === index);
      if (i === index) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current');
    });
    input.setAttribute('aria-activedescendant', links[index].id);
    links[index].scrollIntoView({ block: 'nearest' });
    resetPreview('Loading preview…');
    const version = previewVersion;
    previewTimer = setTimeout(() => { void showPreview(results[index], version); }, immediate ? 0 : 100);
  }
  async function showPreview(result: SearchResult, version: number) {
    const controller = new AbortController(); previewAbort = controller;
    try {
      const note = pages.get(result.path) || await api<Note>(`note?path=${encodeURIComponent(result.path)}`, { signal: controller.signal });
      if (controller.signal.aborted || version !== previewVersion || !dialog.open) return;
      pages.set(result.path, note);
      const toolbar = el('div', 'search-preview-toolbar');
      toolbar.append(el('span', 'search-path', result.path));
      const open = el('a', 'search-open-page', 'Open page');
      open.href = noteUrl(result.path); open.append(icon(ArrowUpRight)); toolbar.append(open);
      const article = el('article', 'prose search-page');
      preview.replaceChildren(toolbar, article);
      renderSearchPage(article, note.html, input.value.trim(), noteUrl(result.path));
      const firstMatch = article.querySelector<HTMLElement>('mark');
      if (firstMatch) preview.scrollTop = Math.max(0, firstMatch.getBoundingClientRect().top - preview.getBoundingClientRect().top - 80);
    } catch (error) {
      if (!controller.signal.aborted && version === previewVersion)
        preview.replaceChildren(el('p', 'search-message', `Preview failed. ${error instanceof Error ? error.message : 'Try again.'}`));
    }
  }
  function showResults(items: SearchResult[], status: string) {
    results = items; selected = -1; input.removeAttribute('aria-activedescendant');
    label.textContent = status; list.replaceChildren();
    if (!items.length) {
      list.append(el('p', 'search-message', 'No matching pages. Try another phrase.'));
      resetPreview('Select a result to preview its page.'); return;
    }
    items.forEach((result, index) => {
      const link = el('a', 'search-result');
      link.id = `search-result-${index}`; link.href = noteUrl(result.path);
      const title = el('strong'); title.append(icon(FileText), el('span', '', result.title));
      const metadata = el('div', 'search-result-meta');
      const fields = result.metadata || {};
      if (fields.type) metadata.append(el('span', 'type-badge', String(fields.type)));
      if (fields.status) metadata.append(el('span', '', String(fields.status)));
      if (Array.isArray(fields.tags)) for (const tag of fields.tags.slice(0, 2)) metadata.append(el('span', 'search-tag', `#${tag}`));
      if (result.modified && !Number.isNaN(Date.parse(result.modified)))
        metadata.append(el('span', '', new Date(result.modified).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })));
      const excerpt = el('div', 'search-excerpt');
      appendMatchExcerpt(excerpt, result.snippet, input.value.trim());
      link.append(title, metadata, el('span', 'search-path', result.path), excerpt);
      link.addEventListener('mouseenter', () => select(index));
      link.addEventListener('focus', () => select(index)); list.append(link);
    });
    select(0, true);
  }
  async function runSearch(query: string) {
    const controller = new AbortController(); searchAbort = controller;
    try {
      const response = await api<SearchResponse>(`search?q=${encodeURIComponent(query)}&limit=20`, { signal: controller.signal });
      if (controller.signal.aborted || query !== input.value.trim() || !dialog.open) return;
      showResults(response.results, response.available ? `Basic Memory · Hybrid search · ${response.results.length} results` : 'Search unavailable');
      if (!response.available) list.replaceChildren(el('p', 'search-message', response.message || 'Search is unavailable. Try again later.'));
    } catch (error) {
      if (!controller.signal.aborted && dialog.open) {
        showResults([], 'Search unavailable');
        list.replaceChildren(el('p', 'search-message', `Search failed. ${error instanceof Error ? error.message : 'Try again.'}`));
      }
    }
  }
  function update() {
    clearTimeout(searchTimer); searchAbort?.abort();
    results = []; selected = -1; input.removeAttribute('aria-activedescendant');
    const query = input.value.trim();
    label.classList.toggle('announce-only', !query);
    if (!query) { showResults(suggestions(), 'Recent and suggested pages'); return; }
    label.textContent = 'Searching Basic Memory…';
    list.replaceChildren(el('p', 'search-message', 'Searching…'));
    resetPreview('Select a result to preview its page.');
    searchTimer = setTimeout(() => { void runSearch(query); }, 220);
  }
  function open() {
    if (!dialog.open) { pages.clear(); dialog.showModal(); launcher.setAttribute('aria-expanded', 'true'); update(); }
    input.focus(); input.select();
  }
  launcher.onclick = open; input.addEventListener('input', update);
  dialog.addEventListener('close', () => {
    clearTimeout(searchTimer); searchAbort?.abort(); resetPreview('Select a result to preview its page.');
    launcher.setAttribute('aria-expanded', 'false');
  });
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dialog.close(); }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (event.target === input || list.contains(event.target as Node))) {
      event.preventDefault();
      const index = event.key === 'ArrowDown' ? Math.min(selected + 1, results.length - 1) : Math.max(0, selected - 1);
      select(index, true);
      if (event.target !== input) list.querySelectorAll<HTMLAnchorElement>('.search-result')[index]?.focus();
    }
    if (event.key === 'Enter' && event.target === input && selected >= 0) {
      event.preventDefault(); list.querySelectorAll<HTMLAnchorElement>('.search-result')[selected]?.click();
    }
  });
  return {
    open,
    close: () => { if (dialog.open) dialog.close(); },
    refreshSuggestions: () => { if (dialog.open && !input.value.trim()) update(); },
  };
}
