import { htmlInto } from './render';
import { revealFragment } from './page-view';

const stopwords = new Set('a an and are as at be by for from how i in is it of on or that the this to was what when where which who why with'.split(' '));
let previewId = 0;

function queryPattern(query: string): RegExp | null {
  const terms = [...query.slice(0, 1000).matchAll(/"([^"]+)"|\S+/g)]
    .map(match => (match[1] || match[0]).replace(/^[".,;:!?()[\]{}]+|[".,;:!?()[\]{}]+$/g, ''))
    .filter(term => term.length > 1 && !stopwords.has(term.toLowerCase()));
  if (!terms.length) return null;
  const escaped = [...new Set(terms)].sort((a, b) => b.length - a.length)
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${escaped.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
}

function highlightedText(text: string, pattern: RegExp): DocumentFragment {
  const result = document.createDocumentFragment();
  const urls = [...text.matchAll(/(?:https?:\/\/|mailto:|www\.)\S+/gi)];
  let start = 0;
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index!;
    if (urls.some(url => index < url.index! + url[0].length && index + match[0].length > url.index!)) continue;
    result.append(document.createTextNode(text.slice(start, index)));
    const mark = document.createElement('mark'); mark.textContent = match[0];
    result.append(mark); start = index + match[0].length;
  }
  result.append(document.createTextNode(text.slice(start)));
  return result;
}

/** A short text window around the match; render the full page separately. */
export function appendMatchExcerpt(container: HTMLElement, text: string, query: string) {
  text = text.replace(/\s+/g, ' ').trim();
  const pattern = queryPattern(query);
  const match = pattern?.exec(text);
  const words = [...text.matchAll(/\S+/g)];
  const anchor = match ? Math.max(0, words.findIndex(word => word.index! + word[0].length > match.index)) : 0;
  const first = Math.max(0, anchor - 7), last = Math.min(words.length, anchor + 12);
  const excerpt = (first ? '… ' : '') + words.slice(first, last).map(word => word[0]).join(' ') + (last < words.length ? ' …' : '');
  if (pattern) container.append(highlightedText(excerpt, pattern));
  else container.textContent = excerpt;
}

export function renderSearchPage(container: HTMLElement, html: string, query: string, pageUrl: string) {
  htmlInto(container, html);
  // Preview headings must not shadow the open document's anchors.
  const prefix = `search-page-${++previewId}-`;
  const ids = new Map<string, string>();
  container.querySelectorAll<HTMLElement>('[id]').forEach(node => {
    if (!node.closest('svg')) { ids.set(node.id, prefix + node.id); node.id = prefix + node.id; }
  });
  container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach(link => {
    let fragment: string;
    try { fragment = decodeURIComponent(link.hash.slice(1)); } catch { return; }
    const target = ids.get(fragment);
    if (!target) return;
    link.href = pageUrl + link.hash;
    link.onclick = event => {
      event.preventDefault(); event.stopPropagation();
      const destination = container.querySelector<HTMLElement>(`[id="${CSS.escape(target)}"]`);
      if (!destination) return;
      revealFragment(destination);
      destination.scrollIntoView({ block: 'start' });
    };
  });
  const pattern = queryPattern(query);
  if (!pattern) return;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement?.closest('code, pre, .math, svg, mark')) nodes.push(node);
  }
  for (const node of nodes) node.replaceWith(highlightedText(node.data, pattern));
}
