import { figureActions } from './figure-actions';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';

interface GraphNode {
  id: string;
  title: string;
  type?: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: { source: string; target: string }[];
}

interface PositionedNode extends GraphNode, SimulationNodeDatum {}
interface GraphLink extends SimulationLinkDatum<PositionedNode> {}

const namespace = 'http://www.w3.org/2000/svg';

function element<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

/** Mount a local graph. Call the returned cleanup before removing its container. */
export function mountGraph(
  container: HTMLElement,
  data: GraphData,
  onOpen: (path: string) => void,
  currentPath?: string,
): () => void {
  container.replaceChildren();
  const ids = new Set<string>();
  const nodes: PositionedNode[] = data.nodes
    .filter((node) => {
      if (ids.has(node.id)) return false;
      ids.add(node.id);
      return true;
    })
    .map((node) => ({ ...node }));

  if (!nodes.length) {
    const empty = document.createElement('p');
    empty.className = 'graph-empty';
    empty.textContent = 'No connections to explore yet.';
    container.append(empty);
    return () => empty.remove();
  }

  // The force library mutates nodes and edges; keep the API response intact.
  const links: GraphLink[] = data.edges
    .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    .map((edge) => ({ ...edge }));
  const simulation = forceSimulation(nodes)
    .force(
      'link',
      forceLink<PositionedNode, GraphLink>(links)
        .id((node) => node.id)
        .distance(104),
    )
    .force('charge', forceManyBody().strength(-280))
    .force('collision', forceCollide<PositionedNode>(42))
    .force('center', forceCenter(0, 0))
    .stop();

  // A settled graph avoids moving targets for keyboard and pointer navigation.
  simulation.tick(180);

  const positions = new Map(nodes.map(node => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }]));
  const left = Math.min(...[...positions.values()].map(point => point.x));
  const top = Math.min(...[...positions.values()].map(point => point.y));
  const right = Math.max(...[...positions.values()].map(point => point.x));
  const bottom = Math.max(...[...positions.values()].map(point => point.y));
  const height = Math.min(300, Math.max(180, nodes.length * 32));
  const svg = element('svg', {
    width: '100%',
    height: String(height),
    role: 'group',
    'aria-label': `Connections graph with ${nodes.length} notes and ${links.length} directed connections. Arrows point from the linking note to the linked note. Tab to a note and press Enter to open it.`,
    class: 'knowledge-graph',
  });
  const arrowId = `graph-arrow-${crypto.randomUUID()}`;
  const defs = element('defs');
  const arrow = element('marker', {
    id: arrowId, viewBox: '0 0 6 6', refX: '6', refY: '3',
    markerWidth: '6', markerHeight: '6', markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse',
  });
  arrow.append(element('path', { d: 'M0,0 L6,3 L0,6 Z', fill: 'context-stroke' }));
  defs.append(arrow);
  svg.append(defs);
  const edges = element('g', { 'aria-hidden': 'true' });
  const directions = new Set(links.map(link => JSON.stringify([(link.source as PositionedNode).id, (link.target as PositionedNode).id])));
  const edgeElements = links.filter(link => {
    const source = (link.source as PositionedNode).id;
    const target = (link.target as PositionedNode).id;
    return !directions.has(JSON.stringify([target, source])) || source < target;
  }).map((link) => {
    const source = link.source as PositionedNode;
    const target = link.target as PositionedNode;
    const reciprocal = directions.has(JSON.stringify([target.id, source.id]));
    const line = element('path', {
      class: 'graph-edge',
      'stroke-width': '1',
      'vector-effect': 'non-scaling-stroke',
      'marker-end': `url(#${arrowId})`,
      'data-source': source.id,
      'data-target': target.id,
    });
    if (reciprocal) line.setAttribute('marker-start', `url(#${arrowId})`);
    edges.append(line);
    return { line, source: source.id, target: target.id, reciprocal };
  });
  svg.append(edges);

  const nodeElements = new Map<string, SVGGElement>();
  function highlight(id?: string): void {
    const connected = new Set(id ? [id] : []);
    for (const edge of edgeElements) {
      const active = !id || edge.source === id || edge.target === id;
      edge.line.style.opacity = active ? '1' : '0.16';
      if (id && active) {
        connected.add(edge.source);
        connected.add(edge.target);
      }
      edge.line.classList.toggle('graph-edge-active', !!id && active);
    }
    for (const [nodeId, node] of nodeElements) {
      node.style.opacity = !id || connected.has(nodeId) ? '1' : '0.28';
    }
  }

  for (const node of nodes) {
    const group = element('g', {
      transform: `translate(${node.x ?? 0},${node.y ?? 0})`,
      role: 'link',
      tabindex: '0',
      'aria-label': `Open ${node.title || node.id}`,
      class: `graph-node${node.id === currentPath ? ' graph-node-current' : ''}`,
    });
    const title = element('title');
    group.dataset.notePath = node.id;
    title.textContent = `${node.title || node.id}\n${node.id}`;
    const hit = element('circle', { r: '18', class: 'graph-hit', 'aria-hidden': 'true' });
    const dot = element('circle', {
      r: node.id === currentPath ? '5.5' : '4',
      class: 'graph-dot',
      'vector-effect': 'non-scaling-stroke',
    });
    const label = element('text', {
      y: '21',
      'text-anchor': 'middle',
      class: 'graph-label',
    });
    const name = node.title || node.id.replace(/\.md$/, '').split('/').at(-1) || node.id;
    label.dataset.title = name;
    group.append(title, hit, dot, label);
    group.addEventListener('click', () => onOpen(node.id));
    group.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onOpen(node.id);
      }
    });
    group.addEventListener('pointerenter', () => highlight(node.id));
    group.addEventListener('pointerleave', () => highlight());
    group.addEventListener('focus', () => highlight(node.id));
    group.addEventListener('blur', () => highlight());
    nodeElements.set(node.id, group);
    svg.append(group);
  }

  // Fit settled positions to the pane, keeping labels and dots at their CSS size.
  function fit() {
    const width = Math.max(140, container.clientWidth);
    const inset = Math.min(64, width / 3);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const fitted = new Map([...positions].map(([id, point]) => [id, {
      x: inset + (right === left ? .5 : (point.x - left) / (right - left)) * (width - 2 * inset),
      y: 24 + (bottom === top ? .5 : (point.y - top) / (bottom - top)) * (height - 64),
    }]));
    for (const [id, point] of fitted) {
      const group = nodeElements.get(id)!;
      group.setAttribute('transform', `translate(${point.x},${point.y})`);
      const label = group.querySelector('text')!;
      const name = label.dataset.title!;
      const maxChars = Math.max(8, Math.floor((2 * Math.min(point.x, width - point.x) - 8) / 6));
      label.textContent = name.length > maxChars ? `${name.slice(0, maxChars - 1)}…` : name;
      const crowdedBelow = [...fitted].some(([otherId, other]) => otherId !== id && other.y > point.y
        && other.y - point.y < 32 && Math.abs(other.x - point.x) < maxChars * 3 + 18);
      label.setAttribute('y', crowdedBelow ? '-12' : '21');
    }
    for (const edge of edgeElements) {
      const source = fitted.get(edge.source)!;
      const target = fitted.get(edge.target)!;
      const dx = target.x - source.x, dy = target.y - source.y;
      const length = Math.hypot(dx, dy) || 1;
      const startGap = (edge.source === currentPath ? 5.5 : 4) + (edge.reciprocal ? 3 : 2);
      const endGap = (edge.target === currentPath ? 5.5 : 4) + 3;
      const start = { x: source.x + dx / length * startGap, y: source.y + dy / length * startGap };
      const end = { x: target.x - dx / length * endGap, y: target.y - dy / length * endGap };
      edge.line.setAttribute('d', `M${start.x},${start.y} L${end.x},${end.y}`);
    }
  }

  container.append(svg);
  const frame = figureActions(svg, () => svg, 'connections');
  fit();
  const resize = new ResizeObserver(fit);
  resize.observe(container);
  return () => {
    resize.disconnect();
    simulation.stop();
    frame.remove();
  };
}
