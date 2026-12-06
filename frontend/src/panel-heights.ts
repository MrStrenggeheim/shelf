import { read, write } from './storage';
import { el } from './ui';

export function panelHeights(stacks: HTMLElement[]) {
  const weights = read<Record<string, number>>('panel-heights', {}) || {};
  const handles = new Map<HTMLElement, HTMLElement>();
  const weight = (panel: HTMLElement) => {
    const value = weights[panel.dataset.panel!];
    return Number.isFinite(value) && value > 0 ? value : 1;
  };
  let cancel: (() => void) | undefined;

  function update() {
    cancel?.();
    for (const stack of stacks) {
      const open = Array.from(stack.querySelectorAll<HTMLElement>(':scope > .sidebar-panel:not(.panel-collapsed)'));
      const sum = open.reduce((n, p) => n + weight(p), 0);
      for (const panel of open) panel.style.setProperty('--panel-grow', String(100 * weight(panel) / sum));
      for (const panel of stack.querySelectorAll<HTMLElement>(':scope > .sidebar-panel')) {
        const index = open.indexOf(panel);
        const next = index >= 0 ? open[index + 1] : undefined;
        let handle = handles.get(panel);
        if (!next) { handle?.remove(); handles.delete(panel); continue; }
        if (!handle) {
          handle = el('div', 'resize-divider panel-height-divider');
          handle.tabIndex = 0;
          handle.setAttribute('role', 'separator');
          handle.setAttribute('aria-orientation', 'horizontal');
          panel.append(handle);
          handles.set(panel, handle);
        }
        const divider = handle;
        divider.setAttribute('aria-controls', [panel,next].map(p => p.querySelector('.panel-body')!.id).join(' '));
        divider.setAttribute('aria-label', 'Resize ' + panel.querySelector('.panel-title')!.textContent + ' and ' + next.querySelector('.panel-title')!.textContent);
        const room = (p: HTMLElement) => p.clientHeight - p.querySelector<HTMLElement>('.panel-header')!.offsetHeight;
        function gesture() {
          const first = room(panel), second = room(next!);
          const total = first + second;
          const pair = weight(panel) + weight(next!);
          const minimum = Math.min(24, first, second);
          return (delta: number, save: boolean) => {
            if (total <= 0) return;
            const size = Math.max(minimum, Math.min(total-minimum, first+delta));
            const share = Math.max(.001, Math.min(.999, size / total));
            const a = pair * share, b = pair * (1-share);
            panel.style.setProperty('--panel-grow', String(100 * a/sum));
            next!.style.setProperty('--panel-grow', String(100 * b/sum));
            divider.setAttribute('aria-valuenow', String(Math.round(100*share)));
            if (save) {
              weights[panel.dataset.panel!] = a;
              weights[next!.dataset.panel!] = b;
              write('panel-heights', weights);
            }
          };
        }
        divider.setAttribute('aria-valuenow', String(Math.round(100 * weight(panel)/(weight(panel)+weight(next)))));
        divider.onkeydown = event => {
          if (cancel && event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); cancel(); return;}
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          gesture()((event.key === 'ArrowDown' ? 1 : -1)*(event.shiftKey ? 40 : 10),true);
        };
        divider.onpointerdown = event => {
          if (event.button || !event.isPrimary || cancel) return;
          event.preventDefault();
          const start = event.clientY, resize = gesture(), id = event.pointerId;
          divider.focus({preventScroll:true});
          divider.setPointerCapture(id);
          divider.classList.add('is-resizing');
          function finish(commit: boolean, last?: PointerEvent) {
            if (last && last.pointerId !== id) return;
            cancel = undefined;
            divider.onpointermove = divider.onpointerup = divider.onpointercancel = divider.onlostpointercapture = null;
            if (divider.hasPointerCapture(id)) divider.releasePointerCapture(id);
            if (commit && last) resize(last.clientY-start,true);
            divider.classList.remove('is-resizing');
            update();
          }
          cancel = () => finish(false);
          divider.onpointermove = e => { if (e.pointerId === id) resize(e.clientY-start,false); };
          divider.onpointerup = e => finish(true,e);
          divider.onpointercancel = divider.onlostpointercapture = e => finish(false,e);
        };
      }
    }
  }
  return update;
}
