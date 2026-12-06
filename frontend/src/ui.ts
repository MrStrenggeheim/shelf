import { createElement, type IconNode } from 'lucide';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function icon(shape: IconNode) {
  return createElement(shape, {
    width: 14,
    height: 14,
    'stroke-width': 1.6,
    'aria-hidden': 'true',
  });
}
export function button(label: string, shape: IconNode | null, action: (event: MouseEvent) => void, className = '') {
  const node = el('button', className);
  node.type = 'button';
  node.title = label;
  node.setAttribute('aria-label', label);
  if (shape) node.append(icon(shape));
  if (!className.includes('icon-button')) node.append(el('span', '', label));
  node.addEventListener('click', action);
  return node;
}

export function dismissOnBackdrop(dialog: HTMLDialogElement) {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)
      dialog.close();
  });
}
