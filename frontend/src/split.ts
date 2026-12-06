import './split.css';
import { read, write } from './storage';
import { el } from './ui';
import { attachDragLayout } from './drag-layout';
import { bisect, dividers, fillVacancy, limits, relocate, restoreGeometry, treeGeometry,
  type Divider, type Geometry } from './split-geometry';

const stacked = matchMedia('(max-width: 600px)');

export type OpenTab = { id: string; path: string; scroll?: number; fragment?: string; mode?: 'read' | 'edit' | 'source' };
export type Pane = { id: string; tabs: OpenTab[]; selected: string };
type Branch = { axis: 'x' | 'y'; children: [Node, Node] };
type Node = Pane | Branch;
type Edge = 'left' | 'right' | 'top' | 'bottom';
type Zone = Edge | 'center';
const edges: Edge[] = ['left', 'right', 'top', 'bottom'];
const makePane = (tabs: OpenTab[]): Pane => ({ id: crypto.randomUUID(), tabs, selected: tabs[0]?.id ?? '' });
const leaves = (node: Node): Pane[] => 'tabs' in node ? [node] : node.children.flatMap(leaves);

function restore(value: unknown, ids: Set<string>): Node | undefined {
  if (!value || typeof value !== 'object') return;
  if ('tabs' in value && Array.isArray(value.tabs) && typeof (value as Pane).id === 'string') {
    const pane = value as Pane;
    if (ids.has(pane.id) || !pane.tabs.length) return;
    ids.add(pane.id);
    for (const tab of pane.tabs) {
      if (!tab || typeof tab.path !== 'string' || typeof tab.id !== 'string' || ids.has(tab.id)) return;
      ids.add(tab.id);
    }
    const selected = pane.tabs.some(tab => tab.id === pane.selected) ? pane.selected : pane.tabs[0].id;
    return { id: pane.id, tabs: pane.tabs, selected };
  }
  if ('axis' in value && (value.axis === 'x' || value.axis === 'y') &&
      'children' in value && Array.isArray(value.children) && value.children.length === 2) {
    const a = restore(value.children[0], ids), b = restore(value.children[1], ids);
    if (a && b) return { axis: value.axis, children: [a, b] };
  }
}

export function createSplit(legacy: OpenTab[], selected: string) {
  const saved = read<{ desktop?: unknown; phone?: unknown } | null>('split-layout', null);
  let root = restore(saved, new Set()) ?? makePane(legacy);
  const layouts = {
    desktop: restoreGeometry(root, false, saved?.desktop),
    phone: restoreGeometry(root, true, saved?.phone)
  };
  const panes = () => leaves(root);
  const owner = (id: string) => panes().find(p => p.tabs.some(t => t.id === id));
  let focused = owner(selected) ?? panes()[0];
  const all = () => panes().flatMap(pane => pane.tabs);
  function replace(node: Node, target: Node, replacement?: Node): Node | undefined {
    if (node === target) return replacement;
    if ('tabs' in node) return node;
    const a = replace(node.children[0], target, replacement), b = replace(node.children[1], target, replacement);
    if (a && b) { node.children = [a, b]; return node; }
    return a ?? b;
  }
  function remove(id: string) {
    const pane = owner(id);
    if (!pane) return;
    const index = pane.tabs.findIndex(tab => tab.id === id);
    pane.tabs.splice(index, 1);
    if (pane.selected === id) pane.selected = pane.tabs[Math.min(index, pane.tabs.length - 1)]?.id ?? '';
    if (!pane.tabs.length && pane !== root) {
      root = replace(root, pane)!;
      for (const mode of ['desktop', 'phone'] as const) {
        if (!fillVacancy(layouts[mode], pane.id)) layouts[mode] = treeGeometry(root, mode === 'phone');
      }
      if (focused === pane) focused = panes()[0];
    }
  }
  function move(id: string, dest: Pane, zone: Zone, index = dest.tabs.length) {
    const source = owner(id);
    let tab = source?.tabs.find(item => item.id === id);
    if (!tab || !source || !panes().includes(dest)) return;
    if (source === dest && zone === 'center') {
      const old = source.tabs.indexOf(tab);
      source.tabs.splice(old, 1);
      source.tabs.splice(index, 0, tab);
      return;
    }
    if (source === dest && source.tabs.length === 1) tab = { ...tab, id: crypto.randomUUID() };
    else remove(id);
    if (zone === 'center') dest.tabs.splice(index, 0, tab);
    else {
      const next = makePane([tab]);
      const first = zone === 'left' || zone === 'top';
      const axis = zone === 'left' || zone === 'right' ? 'x' : 'y';
      for (const mode of ['desktop', 'phone'] as const) {
        const layout = layouts[mode];
        const halves = bisect(layout.get(dest.id)!, mode === 'phone' ? 'y' : axis);
        layout.set(dest.id, halves[first ? 1 : 0]);
        layout.set(next.id, halves[first ? 0 : 1]);
      }
      root = replace(root, dest, { axis,
        children: first ? [next, dest] : [dest, next] })!;
    }
    return tab;
  }
  return { root: () => root, panes, all, owner, focused: () => focused, move, remove, layouts,
    select(id: string) { const pane = owner(id); if (pane) { pane.selected = id; focused = pane; } },
    persist() { write('split-layout', { ...root, desktop: Object.fromEntries(layouts.desktop), phone: Object.fromEntries(layouts.phone) }); }
  };
}

type Model = ReturnType<typeof createSplit>;
type View = { host: HTMLElement; strip: HTMLElement };
export function mountSplit(workspace: HTMLElement, model: Model, actions: {
  activate(tab: OpenTab): void;
  changed(): void;
  page(host: HTMLElement, tab: OpenTab, focused: boolean): void;
}) {
  const views = new Map<string, View>();
  const layout = el('div', 'split-layout');
  workspace.prepend(layout);
  let shape = '';
  const indicator = el('div', 'split-indicator');
  function move(id: string, pane: Pane, zone: Zone, index?: number) {
    const tab = model.move(id, pane, zone, index);
    if (tab) actions.activate(tab);
    else actions.changed();
  }
  function target(item: HTMLElement, x: number, y: number) {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('.split-pane');
    const pane = model.panes().find(p => p.id === hit?.dataset.paneId);
    if (!hit || !pane) return;
    const body = hit.querySelector<HTMLElement>(':scope > main')!;
    const rect = body.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
    const horizontal = (x - rect.left) / rect.width, vertical = (y - rect.top) / rect.height;
    const distances = [horizontal, 1 - horizontal, vertical, 1 - vertical];
    const nearest = Math.min(...distances);
    const zone: Zone = nearest <= .25 ? edges[distances.indexOf(nearest)] : 'center';
    if (model.owner(item.dataset.tabId!) === pane && zone === 'center') return;
    return { pane, hit, rect, zone };
  }
  attachDragLayout({ containers: () => [...views.values()].map(view => view.strip), axis: 'x',
    item: '.tab', handle: '.tab-link', exclude: '.tab-close,.tab-new',
    onCommit(item, container) {
      const pane = model.panes().find(p => p.id === container.closest<HTMLElement>('.split-pane')?.dataset.paneId);
      if (pane) move(item.dataset.tabId!, pane, 'center', [...container.querySelectorAll('.tab')].indexOf(item));
    },
    external: {
      preview(item, x, y) {
        const drop = target(item, x, y);
        if (!drop) { indicator.remove(); return false; }
        const { rect } = drop;
        let zone = drop.zone;
        if (stacked.matches && zone === 'left') zone = 'top';
        if (stacked.matches && zone === 'right') zone = 'bottom';
        const w = rect.width, h = rect.height;
        Object.assign(indicator.style, { left: (rect.left + (zone === 'right' ? w / 2 : 0)) + 'px',
          top: (rect.top + (zone === 'bottom' ? h / 2 : 0)) + 'px',
          width: (zone === 'left' || zone === 'right' ? w / 2 : w) + 'px',
          height: (zone === 'top' || zone === 'bottom' ? h / 2 : h) + 'px' });
        indicator.dataset.dropZone = zone;
        document.body.append(indicator);
        return true;
      },
      clear() { indicator.remove(); },
      drop(item, x, y) { const drop = target(item, x, y); if (drop) move(item.dataset.tabId!, drop.pane, drop.zone); }
    }
  });

  function build(node: Pane): HTMLElement {
    const existing = views.get(node.id);
    if (existing) return existing.host;
    const host = el('section', 'split-pane');
    host.id = 'split-pane-' + node.id;
    host.dataset.paneId = node.id;
    const bar = el('div', 'tabs-container');
    const strip = el('nav', 'tabs');
    strip.setAttribute('aria-label', 'Open notes');
    const overflow = () => bar.classList.toggle('tabs-overflow-right', strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
    strip.onscroll = overflow;
    bar.append(strip); host.append(bar);
    views.set(node.id, { host, strip });
    return host;
  }
  function structure(node: Node): string {
    return 'tabs' in node ? node.id : node.axis + '(' + node.children.map(structure).join(',') + ')';
  }
  const mode = () => stacked.matches ? 'phone' : 'desktop';
  const handles = new Map<string, HTMLElement>();
  const percent = (n: number) => `${100 * n}%`;
  let cancelDrag: (() => void) | undefined;

  function refresh(geometry = model.layouts[mode()]) {
    for (const [id, rect] of geometry) {
      const host = views.get(id)?.host;
      if (host) Object.assign(host.style, { left: percent(rect.left), top: percent(rect.top),
        right: percent(1 - rect.right), bottom: percent(1 - rect.bottom) });
    }
    const active = new Set<string>();
    for (const edge of dividers(geometry)) {
      const key = JSON.stringify(edge.sides.map(s => [s.id, s.side]).sort());
      active.add(key);
      let handle = handles.get(key);
      if (!handle) {
        handle = el('div', 'resize-divider split-divider');
        handle.tabIndex = 0;
        handle.setAttribute('role', 'separator');
        handles.set(key, handle);
        layout.append(handle);
      } else if (!handle.isConnected) layout.append(handle);
      const vertical = edge.axis === 'x';
      handle.dataset.axis = edge.axis;
      handle.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
      handle.setAttribute('aria-label', vertical ? 'Resize pane widths' : 'Resize pane heights');
      handle.setAttribute('aria-controls', edge.sides.map(s => views.get(s.id)?.host.id).join(' '));
      const bounds = layout.getBoundingClientRect();
      const size = vertical ? bounds.width : bounds.height;
      const range = limits(geometry, edge, size);
      for (const [attr, value] of Object.entries({ min: range.min, max: range.max, now: edge.at })) {
        handle.setAttribute('aria-value' + attr, String(Math.round(value * 1000) / 10));
      }
      Object.assign(handle.style, { left: percent(vertical ? edge.at : edge.start),
        top: percent(vertical ? edge.start : edge.at), width: vertical ? '' : percent(edge.end - edge.start),
        height: vertical ? percent(edge.end - edge.start) : '' });
      handle.onpointerdown = event => startDrag(event, edge, handle!);
      handle.onkeydown = event => {
        if (cancelDrag) {
          if (event.key === 'Escape') { event.preventDefault(); cancelDrag(); }
          return;
        }
        const step = (event.shiftKey ? 40 : 10) / size;
        let at: number;
        if (event.key === 'Home') at = range.min;
        else if (event.key === 'End') at = range.max;
        else if (event.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) at = edge.at - step;
        else if (event.key === (vertical ? 'ArrowRight' : 'ArrowDown')) at = edge.at + step;
        else return;
        event.preventDefault();
        event.stopPropagation();
        model.layouts[mode()] = relocate(geometry, edge, Math.max(range.min, Math.min(range.max, at)));
        model.persist();
        refresh();
      };
    }
    for (const [key, handle] of handles) if (!active.has(key)) {
      handle.remove();
      handles.delete(key);
    }
  }

  function startDrag(event: PointerEvent, edge: Divider, handle: HTMLElement) {
    if (cancelDrag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const display = mode(), original = model.layouts[display];
    const bounds = layout.getBoundingClientRect();
    const size = edge.axis === 'x' ? bounds.width : bounds.height;
    if (!size) return;
    const range = limits(original, edge, size);
    const coordinate = (e: PointerEvent) => edge.axis === 'x' ? e.clientX : e.clientY;
    const start = coordinate(event);
    let preview: Geometry = original;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-resizing');
    function move(e: PointerEvent) {
      if (e.pointerId !== event.pointerId) return;
      const requested = edge.at + (coordinate(e) - start) / size;
      preview = relocate(original, edge, Math.max(range.min, Math.min(range.max, requested)));
      refresh(preview);
    }
    function finish(commit: boolean) {
      cancelDrag = undefined;
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      handle.classList.remove('is-resizing');
      if (commit && mode() === display) {
        model.layouts[display] = preview;
        model.persist();
      }
      refresh();
    }
    cancelDrag = () => finish(false);
    handle.onpointermove = move;
    handle.onpointerup = e => { if (e.pointerId === event.pointerId) { move(e); finish(true); } };
    handle.onpointercancel = handle.onlostpointercapture = e => { if (e.pointerId === event.pointerId) finish(false); };
  }
  const resized = () => { if (cancelDrag) cancelDrag(); else refresh(); };
  new ResizeObserver(resized).observe(layout);
  stacked.addEventListener('change', resized);
  function render() {
    const key = structure(model.root());
    if (key !== shape) {
      cancelDrag?.();
      layout.replaceChildren(...model.panes().map(build));
      shape = key;
      for (const [id, view] of views) if (!layout.contains(view.host)) views.delete(id);
      refresh();
    }
    for (const pane of model.panes()) {
      const { host, strip } = views.get(pane.id)!;
      const active = model.focused() === pane;
      host.classList.toggle('is-focused', active);
      if (active) strip.id = 'tabs'; else strip.removeAttribute('id');
      const tab = pane.tabs.find(item => item.id === pane.selected);
      if (tab) actions.page(host, tab, active);
    }
    return views;
  }
  return { render, move };
}
