// Coordinates are fractions of the workspace. Neighboring panes share exact endpoints.
export type Axis = 'x' | 'y';
export type Rect = { left: number; right: number; top: number; bottom: number };
export type Geometry = Map<string, Rect>;
type Tree = { id: string } | { axis: Axis; children: [Tree, Tree] };
const unit: Rect = { left: 0, right: 1, top: 0, bottom: 1 };
const bounds = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;

export function bisect(rect: Rect, axis: Axis): [Rect, Rect] {
  const [lo, hi] = bounds[axis];
  const mid = (rect[lo] + rect[hi]) / 2;
  return [{ ...rect, [hi]: mid }, { ...rect, [lo]: mid }];
}

export function treeGeometry(tree: Tree, stacked: boolean): Geometry {
  const panes: Geometry = new Map();
  function visit(node: Tree, rect: Rect) {
    if ('id' in node) { panes.set(node.id, rect); return; }
    const halves = bisect(rect, stacked ? 'y' : node.axis);
    node.children.forEach((child, i) => visit(child, halves[i]));
  }
  visit(tree, unit);
  return panes;
}

// Check every vertical strip for complete, non-overlapping coverage before adopting saved geometry.
export function restoreGeometry(tree: Tree, stacked: boolean, value: unknown): Geometry {
  const fallback = treeGeometry(tree, stacked);
  if (!value || typeof value !== 'object') return fallback;
  const panes: Geometry = new Map();
  for (const id of fallback.keys()) {
    const rect = (value as Record<string, Rect>)[id];
    if (!rect || !Object.keys(unit).every(k => Number.isFinite(rect[k as keyof Rect])) ||
        rect.left < 0 || rect.top < 0 || rect.right > 1 || rect.bottom > 1 ||
        rect.left >= rect.right || rect.top >= rect.bottom ||
        (stacked && (rect.left !== 0 || rect.right !== 1))) return fallback;
    panes.set(id, rect);
  }
  const rectangles = [...panes.values()];
  const columns = [...new Set([0, ...rectangles.flatMap(r => [r.left, r.right])])];
  for (const x of columns) {
    if (x === 1) continue;
    const column = rectangles.filter(r => r.left <= x && x < r.right).sort((a,b) => a.top - b.top);
    let y = 0;
    for (const rect of column) {
      if (rect.top !== y) return fallback;
      y = rect.bottom;
    }
    if (y !== 1) return fallback;
  }
  return panes;
}

type Side = { id: string; side: keyof Rect; start: number; end: number };
export type Divider = { axis: Axis; at: number; start: number; end: number; sides: Side[] };

export function dividers(panes: Geometry): Divider[] {
  const result: Divider[] = [];
  for (const axis of ['x', 'y'] as const) {
    const lines = new Map<number, Side[]>();
    const [start, end] = bounds[axis === 'x' ? 'y' : 'x'];
    for (const [id, rect] of panes) for (const side of bounds[axis]) {
      const at = rect[side];
      if (at === 0 || at === 1) continue;
      if (!lines.has(at)) lines.set(at, []);
      lines.get(at)!.push({ id, side, start: rect[start], end: rect[end] });
    }
    for (const [at, sides] of lines) {
      let segment: Divider | undefined;
      for (const side of sides.sort((a,b) => a.start - b.start)) {
        // Endpoint contact is a crossing. Positive overlap joins both sides of a T.
        if (!segment || side.start >= segment.end) {
          segment = { axis, at, start: side.start, end: side.end, sides: [] };
          result.push(segment);
        }
        segment.end = Math.max(segment.end, side.end);
        segment.sides.push(side);
      }
    }
  }
  return result;
}

export function limits(panes: Geometry, edge: Divider, pixels: number) {
  const [lo, hi] = bounds[edge.axis];
  const minimum = (edge.axis === 'x' ? 120 : 80) / pixels;
  let min = 0, max = 1;
  for (const { id, side } of edge.sides) {
    const rect = panes.get(id)!;
    if (side === hi) min = Math.max(min, Math.min(edge.at, rect[lo] + minimum));
    else max = Math.min(max, Math.max(edge.at, rect[hi] - minimum));
  }
  return { min, max };
}

export function relocate(panes: Geometry, edge: Divider, at: number): Geometry {
  const next = new Map(panes);
  for (const { id, side } of edge.sides) next.set(id, { ...panes.get(id)!, [side]: at });
  return next;
}

// Expand a complete row or column of neighbors into the vacated rectangle.
export function fillVacancy(panes: Geometry, id: string): boolean {
  const hole = panes.get(id)!;
  for (const axis of ['x', 'y'] as const) {
    const [start, end] = bounds[axis === 'x' ? 'y' : 'x'];
    const pair = bounds[axis];
    for (const [i, side] of pair.entries()) {
      const opposite = pair[1-i];
      const neighbors = [...panes.entries()].filter(([, r]) => r[opposite] === hole[side] &&
        r[start] < hole[end] && r[end] > hole[start]);
      if (!neighbors.length || neighbors.some(([, r]) => r[start] < hole[start] || r[end] > hole[end])) continue;
      for (const [key, rect] of neighbors) panes.set(key, { ...rect, [opposite]: hole[opposite] });
      panes.delete(id);
      return true;
    }
  }
  return false;
}
