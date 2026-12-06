import './drag-layout.css';

export interface DragLayoutOptions {
  containers: readonly HTMLElement[] | (() => readonly HTMLElement[]);
  axis: 'x' | 'y';
  /** Selectors for direct children, their handles and optional excluded controls. */
  item: string;
  handle: string;
  exclude?: string;
  /** Read final DOM order here. A cancelled gesture never commits. */
  onCommit: (item: HTMLElement, container: HTMLElement) => void;
  external?: {
    preview: (item: HTMLElement, x: number, y: number) => boolean;
    clear: () => void;
    drop: (item: HTMLElement, x: number, y: number) => void;
  };
}

/** Reorder direct children in place. Handles need touch-action set before pointerdown. */
export function attachDragLayout(options: DragLayoutOptions): () => void {
  const lifetime = new AbortController();
  const listeners = { signal: lifetime.signal };
  const containers = () => typeof options.containers === 'function' ? options.containers() : options.containers;
  const horizontal = options.axis === 'x';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new Map<HTMLElement, Animation>();
  const children = (container: HTMLElement) => Array.from(container.children)
    .filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches(options.item));
  let cancel: (() => void) | undefined;
  let suppressClick = false;

  function move(item: HTMLElement, container: HTMLElement, before: Node | null) {
    if (item.parentNode === container && item.nextSibling === before) return;
    const siblings = reducedMotion.matches ? [] : containers().flatMap(children).filter(node => node !== item);
    const first = siblings.map(node => node.getBoundingClientRect());
    for (const animation of animations.values()) animation.cancel();
    animations.clear();
    container.insertBefore(item, before);
    const last = siblings.map(node => node.getBoundingClientRect());
    siblings.forEach((node, i) => {
      const dx = first[i].left - last[i].left;
      const dy = first[i].top - last[i].top;
      if (!dx && !dy) return;
      const animation = node.animate([
        { transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' },
      ], { duration: 155, easing: 'ease-out' });
      animations.set(node, animation);
      animation.onfinish = () => { if (animations.get(node) === animation) animations.delete(node); };
    });
  }

  document.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { ...listeners, capture: true });

  document.addEventListener('pointerdown', down => {
    if (!down.isPrimary || down.button !== 0 || cancel) return;
    suppressClick = false;
    if (!(down.target instanceof Element) || (options.exclude && down.target.closest(options.exclude))) return;
    const handle = down.target.closest(options.handle);
    const item = handle?.closest<HTMLElement>(options.item);
    const origin = item?.parentElement;
    if (!item || !origin || !containers().includes(origin)) return;
    startDrag(down, item, origin);
  }, { ...listeners, capture: true });

  function startDrag(down: PointerEvent, item: HTMLElement, origin: HTMLElement) {
    const originalNext = item.nextSibling;
    const start = item.getBoundingClientRect();
    const gesture = new AbortController();
    const capture = { capture: true, signal: gesture.signal };
    let ghost: HTMLElement | undefined;
    let external = false;
    let target: HTMLElement | undefined;
    let x = down.clientX;
    let y = down.clientY;
    let frame = 0;

    function restore() {
      if (item.isConnected && origin.isConnected)
        move(item, origin, originalNext?.parentNode === origin ? originalNext : null);
    }

    function preview() {
      ghost!.style.transform = `translate3d(${start.left + x - down.clientX}px, ${start.top + y - down.clientY}px, 0)`;
      const hit = document.elementFromPoint(x, y);
      target = containers().find(container => container.contains(hit));
      if (!target) {
        external = options.external?.preview(item, x, y) ?? false;
        return;
      }
      if (options.external) options.external.clear();
      external = false;
      const peers = children(target).filter(node => node !== item);
      const before = peers.find(node => {
        const rect = node.getBoundingClientRect();
        // Hit-test layout positions while FLIP paints a displaced sibling in transit.
        const matrix = animations.has(node) ? new DOMMatrix(getComputedStyle(node).transform) : null;
        return horizontal
          ? x < rect.left + rect.width / 2 - (matrix?.m41 ?? 0)
          : y < rect.top + rect.height / 2 - (matrix?.m42 ?? 0);
      });
      // Keep trailing controls (e.g. New tab) outside the sortable range.
      const last = peers.at(-1);
      const anchor = before ?? (last ? last.nextSibling : target.firstChild);
      if (anchor !== item) move(item, target, anchor);
    }

    function scroll() {
      frame = 0;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const point = horizontal ? x : y;
      const low = horizontal ? rect.left : rect.top;
      const high = horizontal ? rect.right : rect.bottom;
      const edge = Math.min(32, (high - low) / 4);
      const speed = point < low + edge ? -Math.ceil((low + edge - point) / 3)
        : point > high - edge ? Math.ceil((point - high + edge) / 3) : 0;
      if (!speed) return;
      const prop = horizontal ? 'scrollLeft' : 'scrollTop';
      const old = target[prop];
      target[prop] += speed;
      if (target[prop] !== old) {
        preview();
        frame = requestAnimationFrame(scroll);
      }
    }

    function finish(commit: boolean) {
      gesture.abort();
      cancelAnimationFrame(frame);
      cancel = undefined;
      if (!ghost) return;
      if (origin.hasPointerCapture(down.pointerId)) origin.releasePointerCapture(down.pointerId);
      suppressClick = true;
      ghost.remove();
      item.classList.remove('drag-layout-placeholder');
      document.documentElement.classList.remove('drag-layout-active');
      if (!commit || !target) restore();
      try {
        if (!commit || !item.isConnected) return;
        if (external) options.external?.drop(item, x, y);
        else if (target && (target !== origin || item.nextSibling !== originalNext)) options.onCommit(item, target);
      } finally {
        options.external?.clear();
      }
    }
    cancel = () => finish(false);
    window.addEventListener('pointermove', event => {
      if (event.pointerId !== down.pointerId) return;
      x = event.clientX;
      y = event.clientY;
      if (!item.isConnected || !origin.isConnected) { finish(false); return; }
      if (!ghost) {
        if (Math.hypot(x - down.clientX, y - down.clientY) < (down.pointerType === 'touch' ? 8 : 5)) return;
        origin.setPointerCapture(event.pointerId);
        ghost = item.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id');
        ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        ghost.classList.add('drag-layout-ghost');
        ghost.style.width = `${start.width}px`;
        ghost.style.height = `${start.height}px`;
        document.body.append(ghost);
        item.classList.add('drag-layout-placeholder');
        document.documentElement.classList.add('drag-layout-active');
      }
      event.preventDefault();
      preview();
      if (!frame) frame = requestAnimationFrame(scroll);
    }, capture);
    window.addEventListener('pointerup', event => {
      if (event.pointerId !== down.pointerId) return;
      if (ghost && item.isConnected) { x = event.clientX; y = event.clientY; preview(); }
      finish(item.isConnected);
    }, capture);
    window.addEventListener('pointercancel', event => { if (event.pointerId === down.pointerId) finish(false); }, capture);
    origin.addEventListener('lostpointercapture', event => {
      if (event.target === origin && event.pointerId === down.pointerId) finish(false);
    }, capture);
    // Reparenting a focused handle blurs that control while the window remains active.
    window.addEventListener('blur', cancel, { signal: gesture.signal });
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && ghost) { event.preventDefault(); event.stopImmediatePropagation(); finish(false); }
    }, capture);
    window.addEventListener('dragstart', event => event.preventDefault(), capture);
  }

  return () => {
    cancel?.();
    lifetime.abort();
    for (const animation of animations.values()) animation.cancel();
    animations.clear();
  };
}
