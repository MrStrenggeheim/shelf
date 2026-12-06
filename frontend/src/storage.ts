export function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`kb:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
let onFailure: (() => void) | undefined;
export function storageFailure(handler: () => void) {
  onFailure = handler;
}
export function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(`kb:${key}`, JSON.stringify(value));
    return true;
  } catch {
    onFailure?.();
    return false;
  }
}
export interface Draft {
  content: string;
  checksum: string | null;
  updated: number;
  summary?: string;
}
