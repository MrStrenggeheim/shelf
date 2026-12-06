import { ChevronRight } from 'lucide';
import { el, icon } from './ui';
import { read, write } from './storage';
import { attachDragLayout } from './drag-layout';
import { panelHeights } from './panel-heights';

export type PanelId = 'explorer' | 'toc' | 'backlinks' | 'connections';
type Side = 'left' | 'right';
type Spec = { id: PanelId; title: string; content: HTMLElement; actions?: HTMLElement; collapsed?: boolean; onToggle?: (open: boolean) => void };

/** The four panels share collapse, movement, ordering and persistence. */
export function initializePanels(specs: Spec[]) {
  const stacks = { left: document.getElementById('left-panels')!, right: document.getElementById('right-panels')! };
  const sizePanels = panelHeights(Object.values(stacks));
  const defaults = { left: ['explorer'], right: ['toc', 'backlinks', 'connections'] };
  const saved = read<Partial<Record<Side, unknown>>>('panel-layout', {});
  const layout: Record<Side, PanelId[]> = { left: [], right: [] };
  const seen = new Set<string>();
  for (const side of ['left', 'right'] as const) {
    const values = Array.isArray(saved?.[side]) ? saved[side] as unknown[] : defaults[side];
    for (const value of values) {
      if (typeof value === 'string' && specs.some(s => s.id === value) && !seen.has(value)) {
        layout[side].push(value as PanelId); seen.add(value);
      }
    }
  }
  for (const spec of specs) if (!seen.has(spec.id)) layout[spec.id === 'explorer' ? 'left' : 'right'].push(spec.id);
  const collapsed = read<Partial<Record<PanelId, boolean>>>('panel-collapsed', {});
  const panels = new Map<PanelId, { element: HTMLElement; body: HTMLElement; toggle: HTMLButtonElement; count: HTMLElement; spec: Spec }>();

  function open(id: PanelId) {
    const panel = panels.get(id)!;
    return !(typeof collapsed[id] === 'boolean' ? collapsed[id] : panel.spec.collapsed);
  }
  function toggle(id: PanelId, force?: boolean) {
    const panel = panels.get(id)!;
    const expanded = force ?? !open(id);
    collapsed[id] = !expanded;
    panel.body.hidden = !expanded;
    panel.toggle.setAttribute('aria-expanded', String(expanded));
    panel.element.classList.toggle('panel-collapsed', !expanded);
    write('panel-collapsed', collapsed);
    sizePanels();
    panel.spec.onToggle?.(expanded);
  }
  for (const spec of specs) {
    const section = el('section', 'sidebar-panel'); section.dataset.panel = spec.id;
    const header = el('header', 'panel-header');
    header.title = `Click to expand or collapse; drag ${spec.title} to either sidebar`;
    const disclosure = el('button', 'panel-toggle'); disclosure.type = 'button';
    disclosure.setAttribute('aria-label', spec.title); disclosure.setAttribute('aria-controls', `panel-body-${spec.id}`);
    disclosure.append(icon(ChevronRight));
    const label = el('span', 'panel-label');
    const title = el('span', 'panel-title', spec.title);
    const count = el('span', 'panel-count'); count.hidden = true;
    label.append(title, count);
    disclosure.append(label);
    header.append(disclosure);
    if (spec.actions) { spec.actions.classList.add('pane-actions'); header.append(spec.actions); }
    const body = el('div', 'panel-body'); body.id = `panel-body-${spec.id}`;
    body.append(spec.content); section.append(header, body);
    panels.set(spec.id, { element: section, body, toggle: disclosure, count, spec });
    body.hidden = !open(spec.id); disclosure.setAttribute('aria-expanded', String(open(spec.id)));
    section.classList.toggle('panel-collapsed', !open(spec.id));
    header.addEventListener('click', event => {
      if ((event.target as Element).closest('.pane-actions button, .pane-actions summary, .pane-menu-items')) return;
      toggle(spec.id);
    });
  }
  for (const side of ['left', 'right'] as const) {
    const hint = el('p', 'panel-empty', 'Drag a panel here');
    stacks[side].replaceChildren(...layout[side].map(id => panels.get(id)!.element), hint);
  }
  sizePanels();
  attachDragLayout({
    containers: Object.values(stacks), axis: 'y', item: '.sidebar-panel', handle: '.panel-header', exclude: '.pane-actions',
    onCommit() {
      for (const side of ['left', 'right'] as const) {
        layout[side] = Array.from(stacks[side].querySelectorAll<HTMLElement>(':scope > [data-panel]'), node => node.dataset.panel as PanelId);
      }
      write('panel-layout', layout);
      sizePanels();
    },
  });
  return {
    body: (id: PanelId) => panels.get(id)!.spec.content,
    isOpen: open,
    toggle,
    count: (id: PanelId, value: number) => {
      const count = panels.get(id)!.count;
      count.textContent = String(value);
      count.hidden = !value;
    },
  };
}
