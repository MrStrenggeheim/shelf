import { read, write } from './storage';

export function revealFragment(target: HTMLElement) {
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  if (!target.matches('a[href], button, input, [tabindex]')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

type Position = { top: number; block?: number; id?: string; offset?: number; open: boolean[] };

const stored = read<Record<string, Position>>('page-positions', {});
const positions = new Map(Object.entries(stored && typeof stored === 'object' ? stored : {})
    .filter(([, value]) => value && Number.isFinite(value.top) && value.top >= 0));

export function migrateTabPositions(tabs: { id: string; path: string }[]) {
  for (const { id, path } of tabs) for (const mode of ['read', 'edit', 'source']) {
    const old = id + ':' + mode;
    const position = positions.get(old);
    if (position) {
      positions.set(id + ':' + path + ':' + mode, position);
      positions.delete(old);
    }
  }
}

/** Persist the page scroller independently of tabs, sidebars and search previews. */
export function initializePageView(scroller: HTMLElement, page: HTMLElement) {
  let key = '';
  let restoring = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const blocks = () => [...page.querySelectorAll<HTMLElement>('.prose > *')];
  const disclosures = () => [...page.querySelectorAll<HTMLDetailsElement>('.prose details, .sources-panel')];
  function persist() {
    clearTimeout(saveTimer);
    while (positions.size > 100) positions.delete(positions.keys().next().value!);
    write('page-positions', Object.fromEntries(positions));
  }
  function capture() {
    if (!key || restoring) return;
    const top = scroller.getBoundingClientRect().top;
    const candidates = blocks();
    const block = candidates.findIndex(node => node.getBoundingClientRect().bottom > top);
    const node = candidates[block];
    const position: Position = { top: scroller.scrollTop, open: disclosures().map(node => node.open) };
    if (node) Object.assign(position, { block, id: node.dataset.anchor || undefined, offset: node.getBoundingClientRect().top - top });
    positions.delete(key); positions.set(key, position);
  }
  const observer = new ResizeObserver(() => restore());
  let target: Position | undefined;
  let fragment = '';
  const findAnchor = (id: string) => page.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(id)}"]`);
  function restore() {
    if (!restoring || !key) return;
    const nodes = blocks();
    const anchor = fragment ? findAnchor(fragment)
      : target?.id ? findAnchor(target.id) : nodes[target?.block ?? -1];
    const safeAnchor = anchor && page.contains(anchor) ? anchor : undefined;
    const top = safeAnchor ? scroller.scrollTop + safeAnchor.getBoundingClientRect().top
      - scroller.getBoundingClientRect().top - (fragment ? 12 : target?.offset ?? 0) : target?.top ?? 0;
    scroller.scrollTo({ top, behavior: 'instant' });
  }
  function release() {
    restoring = false; observer.disconnect();
  }
  // Late math, diagrams and images may change page height; stop restoring as soon as the reader interacts.
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
    scroller.addEventListener(event, release, { passive: true, capture: true });
  scroller.addEventListener('scroll', () => {
    if (!key || restoring) return;
    capture(); clearTimeout(saveTimer); saveTimer = setTimeout(persist, 200);
  }, { passive: true });
  page.addEventListener('toggle', () => {
    if (!key || restoring) return;
    capture(); clearTimeout(saveTimer); saveTimer = setTimeout(persist, 200);
  }, true);
  function leave() {
    capture(); release(); key = ''; persist();
  }
  const flush = () => { capture(); persist(); };
  window.addEventListener('pagehide', flush);
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  return {
    leave, findAnchor,
    destroy() { leave(); window.removeEventListener('pagehide', flush); },
    show(next: string, hash = '', fallback = '', previewTop?: number) {
      key = next; target = positions.get(key) ?? positions.get(fallback); fragment = '';
      if (previewTop !== undefined) target = { top: previewTop, open: target?.open ?? [] };
      try { fragment = decodeURIComponent(hash.replace(/^#/, '')); } catch { /* Ignore invalid fragments. */ }
      restoring = true;
      disclosures().forEach((node, index) => { if (typeof target?.open?.[index] === 'boolean') node.open = target.open[index]; });
      const destination = fragment && findAnchor(fragment);
      if (destination) revealFragment(destination);
      restore(); observer.observe(page);
    },
    anchor(id: string) { release(); findAnchor(id)?.scrollIntoView({ block: 'start' }); capture(); persist(); },
  };
}
