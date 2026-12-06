import { read, write } from './storage';

/** Grid overlays keep the drag targets on the inner pane edges. */
export function initializeSidebarResize() {
  const root = document.documentElement;
  const workspace = document.querySelector<HTMLElement>('.workspace')!;
  const desktop = () => matchMedia('(min-width: 901px)').matches;
  const panes = [
    { id: 'sidebar', name: 'Left sidebar', variable: '--explorer-width', defaultVariable: '--explorer-default-width', key: 'explorer-width', min: 180 },
    { id: 'page-rail', name: 'Right sidebar', variable: '--outline-width', defaultVariable: '--outline-default-width', key: 'outline-width', min: 160 },
  ].map((spec, index) => {
    const pane = document.getElementById(spec.id)!;
    const handle = document.createElement('div');
    handle.className = `resize-divider pane-resizer ${index === 0 ? 'explorer-resizer' : 'outline-resizer'}`;
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', `Resize ${spec.name.toLowerCase()}`);
    handle.setAttribute('aria-controls', spec.id);
    handle.title = `Drag to resize ${spec.name}; double-click to reset`;
    document.getElementById('app')!.append(handle);
    const stored = read<unknown>(spec.key, null);
    if (typeof stored === 'number' && Number.isFinite(stored)) {
      root.style.setProperty(spec.variable, `${Math.max(spec.min, Math.min(600, stored))}px`);
    }
    return { ...spec, pane, handle };
  });

  function maximum(item: typeof panes[number]) {
    const other = panes.find(p => p !== item)!;
    return Math.max(item.min, Math.min(600, innerWidth - other.pane.getBoundingClientRect().width - 320));
  }
  function width(item: typeof panes[number], requested: number) {
    const value = Math.round(Math.max(item.min, Math.min(maximum(item), requested)));
    root.style.setProperty(item.variable, `${value}px`);
    item.handle.setAttribute('aria-valuenow', String(value));
    return value;
  }
  function sync() {
    if (!desktop()) return;
    for (const item of panes) {
      const current = item.pane.getBoundingClientRect().width;
      if (current > maximum(item)) width(item, current);
      item.handle.setAttribute('aria-valuemin', String(item.min));
      item.handle.setAttribute('aria-valuemax', String(maximum(item)));
      item.handle.setAttribute('aria-valuenow', String(Math.round(item.pane.getBoundingClientRect().width)));
    }
  }

  for (const item of panes) {
    let drag: { pointer: number; x: number; width: number; direction: number; defaultWidth: number } | undefined;
    const direction = () => item.pane.getBoundingClientRect().left < workspace.getBoundingClientRect().left ? 1 : -1;
    item.handle.addEventListener('pointerdown', event => {
      if (!desktop() || event.button !== 0) return;
      event.preventDefault();
      item.handle.focus({ preventScroll: true });
      drag = { pointer: event.pointerId, x: event.clientX, width: item.pane.getBoundingClientRect().width, direction: direction(),
        defaultWidth: parseFloat(getComputedStyle(root).getPropertyValue(item.defaultVariable)) };
      item.handle.setPointerCapture(event.pointerId);
      item.handle.classList.add('is-resizing');
      document.body.classList.add('resizing-pane');
    });
    item.handle.addEventListener('pointermove', event => {
      if (drag?.pointer !== event.pointerId) return;
      const requested = drag.width + (event.clientX - drag.x) * drag.direction;
      width(item, Math.abs(requested - drag.defaultWidth) <= 10 ? drag.defaultWidth : requested);
    });
    function finish(cancel = false) {
      if (!drag) return;
      if (cancel) width(item, drag.width);
      else if (Math.round(item.pane.getBoundingClientRect().width) === drag.defaultWidth) reset();
      else write(item.key, Math.round(item.pane.getBoundingClientRect().width));
      drag = undefined;
      item.handle.classList.remove('is-resizing');
      document.body.classList.remove('resizing-pane');
      sync();
    }
    item.handle.addEventListener('pointerup', () => finish());
    item.handle.addEventListener('pointercancel', () => finish(true));
    item.handle.addEventListener('lostpointercapture', () => finish());
    function reset() {
      root.style.removeProperty(item.variable);
      write(item.key, null);
      sync();
    }
    item.handle.addEventListener('dblclick', reset);
    item.handle.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); reset(); }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const step = (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10) * direction();
      write(item.key, width(item, item.pane.getBoundingClientRect().width + step));
      sync();
    });
  }
  window.addEventListener('resize', sync);
  sync();
  return sync;
}
