export const basePath = document.querySelector<HTMLMetaElement>('meta[name="kb-base-path"]')?.content || '';
export const appUrl = (path: string) => basePath + path;

export interface Diagnostic {
  rule: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  path: string;
  line?: number;
}
export interface Heading {
  id: string;
  title: string;
  level: number;
}
export interface Note {
  path: string;
  content: string;
  body: string;
  html: string;
  metadata: Record<string, unknown>;
  checksum: string | null;
  diagnostics: Diagnostic[];
  toc: Heading[];
  backlinks: { path: string; title: string }[];
  modified: string | null;
}
export interface TreeNode {
  path: string;
  title: string;
  directory: boolean;
  children?: TreeNode[];
  type?: string;
  status?: string;
}
export interface Config {
  title: string;
  limits: { page_lines: number; folder_pages: number; title_words?: number; paragraph_words?: number; list_item_words?: number; table_cell_words?: number };
  basic_memory: { available: boolean; message: string };
}
export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
  snippet_html?: string;
  score: number;
  metadata?: Record<string, unknown>;
  modified?: string;
}
export interface SearchResponse {
  results: SearchResult[];
  mode: string;
  available: boolean;
  message?: string;
}
export interface Validation {
  content: string;
  diagnostics: Diagnostic[];
  errors: number;
  warnings: number;
  changed: boolean;
}
export interface Graph {
  nodes: { id: string; title: string; type?: string }[];
  edges: { source: string; target: string }[];
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: { diagnostics?: Diagnostic[]; content?: string },
  ) {
    super(message);
  }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(appUrl(`/api/${path}`), {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.detail;
    throw new ApiError(
      response.status,
      typeof detail === 'string'
        ? detail
        : detail?.message || `Request failed (${response.status}). Try again.`,
      detail,
    );
  }
  if (data === null) throw new Error('The server returned an unreadable response. Try again.');
  return data as T;
}
export const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body), signal });
export const noteUrl = (path: string) =>
  appUrl('/notes/') + path.replace(/\.md$/i, '').split('/').map(encodeURIComponent).join('/');
export function pathFromUrl(url: Location | URL = location): string | null {
  if (url.pathname === appUrl('/')) return 'index.md';
  if (!url.pathname.startsWith(appUrl('/notes/'))) return null;
  try {
    const path = url.pathname.slice(basePath.length + 7).split('/').map(decodeURIComponent).join('/');
    if (
      !path ||
      path.split('/').some((part) => !part || part === '.' || part === '..') ||
      /[\\\x00-\x1f]/.test(path)
    )
      return null;
    return path.endsWith('.md') ? path : `${path}.md`;
  } catch {
    return null;
  }
}
export const generated = (path: string) => /(^|\/)(index|log)\.md$/i.test(path);
export const titleFor = (path: string) =>
  path.split('/').pop()!.replace(/\.md$/i, '').replace(/[-_]/g, ' ');
