import { button, el } from './ui';
import './link-menu.css';

let dismissMenu: (() => void) | undefined;

export function openLinkMenu(
  anchor: Element,
  event: MouseEvent | KeyboardEvent,
  actions: { label: string, run: () => void }[],
) {
  dismissMenu?.();
  if (!actions.length || !anchor.isConnected) return;
  event.preventDefault();

  const dialog = anchor.closest<HTMLDialogElement>('dialog[open]');
  const previousFocus = document.activeElement;
  const menu = el('div', 'link-menu');
  menu.popover = 'manual';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Link actions');
  const controller = new AbortController();
  const { signal } = controller;

  function close(restoreFocus: boolean) {
    controller.abort();
    dismissMenu = undefined;
    menu.remove();
    if (restoreFocus) {
      const target = anchor.closest<HTMLElement>('a[href], button, [tabindex]') ?? previousFocus;
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    }
  }

  const items = actions.map(({ label, run }) => {
    const item = button(label, null, click => {
      click.stopPropagation();
      close(true);
      run();
    });
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    menu.append(item);
    return item;
  });
  (dialog ?? document.body).append(menu);
  menu.showPopover();
  dismissMenu = () => close(false);

  const pointer = event instanceof MouseEvent && (event.clientX || event.clientY) ? event : null;
  function position() {
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 4;
    const top = (viewport?.offsetTop ?? 0) + 4;
    const width = Math.max(0, (viewport?.width ?? document.documentElement.clientWidth) - 8);
    const height = Math.max(0, (viewport?.height ?? document.documentElement.clientHeight) - 8);
    menu.style.maxWidth = width + 'px';
    menu.style.maxHeight = height + 'px';
    const bounds = anchor.getBoundingClientRect();
    const x = pointer?.clientX ?? bounds.left;
    let y = pointer?.clientY ?? bounds.bottom;
    if (y + menu.offsetHeight > top + height) y = (pointer?.clientY ?? bounds.top) - menu.offsetHeight;
    menu.style.left = Math.max(left, Math.min(x, left + width - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(top, Math.min(y, top + height - menu.offsetHeight)) + 'px';
  }
  position();
  items[0].focus({ preventScroll: true });
  window.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('scroll', position, { signal });
  dialog?.addEventListener('close', () => close(false), { signal });

  function dismissOutside(event: Event) {
    if (!event.composedPath().includes(menu)) close(false);
  }
  for (const type of ['pointerdown', 'click', 'focusin']) {
    document.addEventListener(type, dismissOutside, { capture: true, signal });
  }
  menu.addEventListener('keydown', key => {
    key.stopPropagation();
    if (key.key === 'Tab') {
      close(true);
      return;
    }
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (key.key) {
      case 'Escape':
        key.preventDefault();
        close(true);
        return;
      case 'ArrowDown': next = (index + 1) % items.length; break;
      case 'ArrowUp': next = (index - 1 + items.length) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      default: return;
    }
    key.preventDefault();
    items[next].focus();
  });
}
