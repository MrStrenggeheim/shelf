import DOMPurify from 'dompurify';
import { figureActions } from './figure-actions';
let diagramId = 0;
// Keep the image as the sizing and export source. SVG text needs its own document for native selection.
function selectableSvg(img: HTMLImageElement, frame: HTMLElement) {
  let version = 0;
  const load = async () => {
    const request = ++version;
    const src = img.currentSrc || img.src;
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error('SVG unavailable');
      const clean = DOMPurify.sanitize(await response.text(), {
        USE_PROFILES: {svg: true, svgFilters: true}, FORBID_TAGS: ['a', 'foreignObject', 'image', 'animate', 'set'],
      });
      if (request !== version || src !== img.src) return;
      if (!/<text[\s>]/i.test(clean)) return;
      const panel = document.createElement('iframe');
      panel.className = 'selectable-svg';
      panel.setAttribute('sandbox', '');
      panel.title = img.alt || 'Figure with selectable text';
      panel.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
        html,body,svg{margin:0;width:100%;height:100%;display:block;overflow:hidden}
        text,tspan{pointer-events:all!important;user-select:text!important;cursor:text}
        </style>${clean}`;
      panel.addEventListener('load', () => {
        if (request === version) img.style.visibility = 'hidden';
      }, {once: true});
      frame.querySelector('.selectable-svg')?.remove();
      frame.prepend(panel);
    } catch {
      if (request === version) {
        frame.querySelector('.selectable-svg')?.remove();
        img.style.visibility = '';
      }
    }
  };
  img.addEventListener('load', load);
  if (img.complete && img.naturalWidth) void load();
}
export function updateFigureTheme(root: ParentNode) {
  for (const img of root.querySelectorAll<HTMLImageElement>('img[data-light-src]')) {
    img.src = document.documentElement.dataset.theme === 'dark' ? img.dataset.darkSrc! : img.dataset.lightSrc!;
  }
}
export function htmlInto(container: HTMLElement, html: string) {
  const fragment = DOMPurify.sanitize(html, {
    ADD_TAGS: ['details', 'summary'],
    ADD_ATTR: ['target'],
    FORBID_TAGS: ['style', 'form', 'button', 'iframe'],
    RETURN_DOM_FRAGMENT: true,
  });
  // Retain only the reader's disabled task checkboxes, never interactive form fields.
  fragment.querySelectorAll('input').forEach(input => {
    if (input.type !== 'checkbox' || !input.disabled || !input.classList.contains('task-list-item-checkbox')
      || !input.closest('li.task-list-item')) input.remove();
  });
  for (const quote of fragment.querySelectorAll('blockquote')) {
    const marker = quote.firstElementChild;
    if (marker?.tagName !== 'P' || marker.children.length || marker.textContent?.trim() !== '[!COLUMNS]') continue;
    const blocks = Array.from(quote.children).slice(1);
    const groups: Element[][] = [[]];
    for (const block of blocks) {
      if (block.tagName === 'HR') groups.push([]);
      else groups[groups.length - 1].push(block);
    }
    if (groups.length < 2 || groups.some(group => !group.length)) continue;
    const layout = document.createElement('div');
    layout.className = 'note-columns';
    for (const children of groups) {
      const column = document.createElement('div');
      column.append(...children);
      layout.append(column);
    }
    quote.replaceWith(layout);
  }
  container.replaceChildren(fragment);
  for (const img of container.querySelectorAll('img')) {
    const url = new URL(img.src, location.href);
    const path = url.searchParams.get('path');
    if (url.origin === location.origin && url.pathname.endsWith('/api/asset') && path?.endsWith('.light.svg')) {
      img.dataset.lightSrc = img.src;
      url.searchParams.set('path', path.slice(0, -10) + '.dark.svg');
      img.dataset.darkSrc = url.href;
      img.addEventListener('error', () => {
        if (img.src === img.dataset.darkSrc) img.src = img.dataset.lightSrc!;
      });
    }
    const linked = Boolean(img.closest('a'));
    const frame = figureActions(img, () => img, 'image');
    if (!linked && url.origin === location.origin && url.pathname.endsWith('/api/asset') && path?.endsWith('.svg')) {
      selectableSvg(img, frame);
    }
  }
  updateFigureTheme(container);
  container.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
    if (link.matches('.kb-citation[title]') && !link.textContent?.includes(link.title)) {
      link.classList.add('citation-number');
    }
    if (link.origin !== location.origin) {
      link.removeAttribute('target');
      link.rel = 'noopener noreferrer';
    }
  });
  void renderMath(container);
  void renderDiagrams(container);
}

async function renderMath(container: HTMLElement) {
  const blocks = [...container.querySelectorAll<HTMLElement>('.math')];
  if (!blocks.length) return;
  try {
    const { typesetMath } = await import('./math');
    if (container.isConnected) typesetMath(blocks);
  } catch {
    for (const block of blocks) {
      block.classList.add('math-error');
      block.title = 'Math renderer could not load. Reload to try again.';
    }
  }
}
export async function renderDiagrams(container: HTMLElement) {
  const blocks = [
    ...container.querySelectorAll<HTMLElement>(
      'pre > code.language-mermaid, pre.mermaid, div.mermaid',
    ),
  ];
  if (!blocks.length) return;
  try {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'neutral',
      suppressErrorRendering: true,
      htmlLabels: false,
      secure: [
        'secure',
        'securityLevel',
        'startOnLoad',
        'maxTextSize',
        'suppressErrorRendering',
        'maxEdges',
        'htmlLabels',
      ],
    });
    for (const block of blocks) {
      if (!container.contains(block)) continue;
      const source = block.textContent || '';
      const holder = block.closest('pre') || block;
      try {
        const result = await mermaid.render(`kb-diagram-${++diagramId}`, source);
        if (!container.contains(block)) continue;
        const diagram = document.createElement('div');
        diagram.className = 'diagram';
        diagram.setAttribute('role', 'img');
        diagram.setAttribute('aria-label', 'Mermaid diagram');
        diagram.innerHTML = DOMPurify.sanitize(result.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        holder.replaceWith(diagram);
        figureActions(diagram, () => diagram.querySelector('svg'), 'diagram');
      } catch {
        if (!holder.parentElement) continue;
        const error = document.createElement('p');
        error.className = 'diagram-error';
        error.textContent =
          'This diagram could not be rendered. View the Markdown source to check its syntax.';
        holder.after(error);
      }
    }
  } catch {
    const error = document.createElement('p');
    error.className = 'diagram-error';
    error.textContent = 'Diagram renderer could not load. Reload to try again.';
    container.append(error);
  }
}
