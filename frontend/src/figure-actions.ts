import { Copy, Download } from 'lucide';
import { button, el } from './ui';

type Visual = SVGSVGElement | HTMLImageElement;

function vectorFile(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...svg.querySelectorAll<SVGElement>('*')];
  const clones = [copy, ...copy.querySelectorAll<SVGElement>('*')];
  const properties = ['fill', 'stroke', 'color', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width',
    'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight',
    'font-style', 'text-anchor', 'dominant-baseline', 'paint-order', 'visibility'];
  originals.forEach((element, index) => {
    const styles = getComputedStyle(element);
    for (const property of properties) clones[index].style.setProperty(property, styles.getPropertyValue(property));
  });
  const bounds = svg.getBoundingClientRect();
  copy.setAttribute('width', String(bounds.width));
  copy.setAttribute('height', String(bounds.height));
  return new Blob([new XMLSerializer().serializeToString(copy)], {type: 'image/svg+xml'});
}

async function png(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = blob.type === 'image/svg+xml' ? 2 : 1;
    canvas.width = image.naturalWidth * scale;
    canvas.height = image.naturalHeight * scale;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('PNG export failed.')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

export function figureActions(content: Element, getVisual: () => Visual | null, label: string) {
  const image = content instanceof HTMLImageElement;
  const frame = el('span', 'figure-frame' + (image ? ' figure-inline' : ''));
  const anchor = image && content.parentElement?.tagName === 'A' && content.parentElement.childNodes.length === 1
    ? content.parentElement : content;
  anchor.replaceWith(frame);
  frame.append(anchor);
  const actions = el('span', 'figure-actions');
  const status = el('span', 'figure-status');
  status.setAttribute('role', 'status');
  async function file() {
    const visual = getVisual();
    if (visual instanceof SVGSVGElement) return {blob: vectorFile(visual), name: label + '.svg'};
    if (!(visual instanceof HTMLImageElement)) throw new Error('Figure is still loading.');
    const url = new URL(visual.currentSrc || visual.src);
    const response = await fetch(url);
    if (!response.ok) throw new Error('Image download failed.');
    const blob = await response.blob();
    const name = (url.searchParams.get('path') || url.pathname).split('/').pop();
    return {blob, name: name && name.includes('.') ? name : 'image.' + (blob.type.split('/')[1] || 'png')};
  }
  async function run(copy: boolean) {
    try {
      if (copy) {
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Image copying is unavailable in this browser.');
        await navigator.clipboard.write([new ClipboardItem({'image/png': file().then(f => png(f.blob))})]);
        status.textContent = 'Copied';
      } else {
        const {blob, name} = await file();
        const url = URL.createObjectURL(blob);
        const link = el('a');
        link.download = name;
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.textContent = 'Downloaded';
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Figure export failed.';
    }
  }
  actions.append(button('Copy image', Copy, () => void run(true), 'icon-button'),
    button('Download image', Download, () => void run(false), 'icon-button'));
  frame.append(actions, status);
  frame.addEventListener('pointerleave', () => { status.textContent = ''; });
  return frame;
}
