import {
  type ComponentWhiteboardMark,
  type ConceptualWhiteboardMark,
  type WhiteboardMark,
  type WhiteboardPoint,
} from '@/shared/domain';

import { type CalloutRect } from './calloutLayout';

type Size = Pick<CalloutRect, 'width' | 'height'>;

export type WhiteboardLayoutInput = {
  readonly marks: readonly WhiteboardMark[];
  readonly viewport: Size;
  readonly robotBounds: CalloutRect | null;
  readonly componentBounds: Readonly<Record<string, CalloutRect>>;
  readonly uiObstacles: readonly CalloutRect[];
  readonly measureText: (text: string, maxWidth: number) => Size;
  readonly retainedBoxes?: ReadonlyMap<string, CalloutRect>;
};

export type WhiteboardConceptualNode = {
  readonly mark: ConceptualWhiteboardMark;
  readonly box: CalloutRect;
  readonly textBox: CalloutRect | null;
};

export type WhiteboardConceptualConnector = {
  readonly mark: ConceptualWhiteboardMark;
  readonly points: readonly WhiteboardPoint[];
  readonly startMarkId: string | null;
  readonly endMarkId: string | null;
};

export type WhiteboardFreehandStroke = {
  readonly mark: ConceptualWhiteboardMark;
  readonly points: readonly WhiteboardPoint[];
};

export type WhiteboardComponentAnnotation = {
  readonly mark: ComponentWhiteboardMark;
  readonly wrap: CalloutRect;
  readonly wrapKind: 'rectangle' | 'ellipse';
  readonly labelBox: CalloutRect | null;
  readonly labelTextBox: CalloutRect | null;
  readonly leaderPoints: readonly WhiteboardPoint[];
};

export type WhiteboardLayout = {
  readonly conceptualNodes: readonly WhiteboardConceptualNode[];
  readonly conceptualConnectors: readonly WhiteboardConceptualConnector[];
  readonly freehandStrokes: readonly WhiteboardFreehandStroke[];
  readonly componentAnnotations: readonly WhiteboardComponentAnnotation[];
  readonly retainedBoxes: ReadonlyMap<string, CalloutRect>;
};

type RouteEndpoint = { readonly box: CalloutRect; readonly ellipse: boolean };
type Port = { readonly edge: WhiteboardPoint; readonly outer: WhiteboardPoint };
type Visit = { readonly state: number; readonly cost: number };

const layoutGap = 12;
const routeClearance = 8;
const epsilon = 1e-6;

function right(rect: CalloutRect): number {
  return rect.x + rect.width;
}

function bottom(rect: CalloutRect): number {
  return rect.y + rect.height;
}

function center(rect: CalloutRect): WhiteboardPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function expand(rect: CalloutRect, amount: number): CalloutRect {
  return {
    x: rect.x - amount,
    y: rect.y - amount,
    width: rect.width + amount * 2,
    height: rect.height + amount * 2,
  };
}

function overlaps(a: CalloutRect, b: CalloutRect): boolean {
  return (
    a.x < right(b) - epsilon &&
    right(a) > b.x + epsilon &&
    a.y < bottom(b) - epsilon &&
    bottom(a) > b.y + epsilon
  );
}

function fits(box: CalloutRect, bounds: CalloutRect, obstacles: readonly CalloutRect[]): boolean {
  return (
    box.x >= bounds.x &&
    box.y >= bounds.y &&
    right(box) <= right(bounds) + epsilon &&
    bottom(box) <= bottom(bounds) + epsilon &&
    obstacles.every((obstacle) => !overlaps(box, obstacle))
  );
}

function positiveSize(size: Size): boolean {
  return (
    Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0
  );
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(value, upper));
}

function manhattan(a: WhiteboardPoint, b: WhiteboardPoint): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function authoredBox(mark: ConceptualWhiteboardMark, viewport: Size): CalloutRect {
  return {
    x: mark.x * viewport.width,
    y: mark.y * viewport.height,
    width: mark.width * viewport.width,
    height: mark.height * viewport.height,
  };
}

function measureNodeText(
  text: string,
  width: number,
  ellipse: boolean,
  measureText: WhiteboardLayoutInput['measureText'],
): Size | null {
  if (!text.trim()) return null;
  const maxWidth = Math.max(1, width * (ellipse ? 0.8 : 1) - 20);
  const textSize = measureText(text, maxWidth);
  return positiveSize(textSize) && textSize.width <= maxWidth + epsilon ? textSize : null;
}

function textRect(box: CalloutRect, textSize: Size | null): CalloutRect | null {
  return textSize === null
    ? null
    : {
        x: box.x + (box.width - textSize.width) / 2,
        y: box.y + (box.height - textSize.height) / 2,
        width: textSize.width,
        height: textSize.height,
      };
}

function placementCandidates(
  size: Size,
  preferred: WhiteboardPoint,
  bounds: CalloutRect,
  obstacles: readonly CalloutRect[],
): { readonly box: CalloutRect; readonly score: number }[] {
  if (!positiveSize(size) || size.width > bounds.width || size.height > bounds.height) return [];
  const maxX = right(bounds) - size.width;
  const maxY = bottom(bounds) - size.height;
  const xs = new Set([bounds.x, maxX, clamp(preferred.x, bounds.x, maxX)]);
  const ys = new Set([bounds.y, maxY, clamp(preferred.y, bounds.y, maxY)]);
  for (const obstacle of obstacles) {
    xs.add(clamp(obstacle.x - size.width, bounds.x, maxX));
    xs.add(clamp(right(obstacle), bounds.x, maxX));
    ys.add(clamp(obstacle.y - size.height, bounds.y, maxY));
    ys.add(clamp(bottom(obstacle), bounds.y, maxY));
  }
  const candidates: { readonly box: CalloutRect; readonly score: number }[] = [];
  for (const y of ys) {
    for (const x of xs) {
      const box = { x, y, width: size.width, height: size.height };
      if (!fits(box, bounds, obstacles)) continue;
      candidates.push({
        box,
        score: Math.abs(x - preferred.x) + 2 * Math.abs(y - preferred.y),
      });
    }
  }
  return candidates.sort((a, b) => a.score - b.score);
}

function placeConceptualNode(
  mark: ConceptualWhiteboardMark,
  input: WhiteboardLayoutInput,
  bounds: CalloutRect,
  obstacles: readonly CalloutRect[],
): WhiteboardConceptualNode | undefined {
  const authored = authoredBox(mark, input.viewport);
  const desiredWidth = Math.min(bounds.width, Math.max(96, authored.width));
  const ellipse = mark.kind === 'ellipse';
  const widths = new Set([
    desiredWidth,
    desiredWidth * 0.75,
    desiredWidth * 0.5,
    Math.min(desiredWidth, 72),
  ]);
  let best: WhiteboardConceptualNode | undefined;
  let score = Infinity;
  for (const width of widths) {
    const textSize = measureNodeText(mark.text, width, ellipse, input.measureText);
    if (mark.text.trim() && textSize === null) continue;
    const minimumHeight = Math.max(36, ((textSize?.height ?? 0) + 20) / (ellipse ? 0.6 : 1));
    const desiredHeight = Math.max(minimumHeight, authored.height);
    for (const height of new Set([desiredHeight, minimumHeight])) {
      const candidate = placementCandidates({ width, height }, authored, bounds, obstacles)[0];
      if (candidate === undefined) continue;
      const cost = candidate.score + (desiredWidth - width) * 1.5 + desiredHeight - height;
      if (cost < score) {
        best = { mark, box: candidate.box, textBox: textRect(candidate.box, textSize) };
        score = cost;
      }
    }
  }
  return best;
}

function proximity(point: WhiteboardPoint, box: CalloutRect): number {
  return Math.hypot(
    Math.max(box.x - point.x, point.x - right(box), 0),
    Math.max(box.y - point.y, point.y - bottom(box), 0),
  );
}

function attachment(
  point: WhiteboardPoint,
  shapes: readonly WhiteboardConceptualNode[],
  viewport: Size,
  excludedId?: string,
): WhiteboardConceptualNode | undefined {
  let best: WhiteboardConceptualNode | undefined;
  let closest = 32;
  let centerDistance = Infinity;
  for (const shape of shapes) {
    if (shape.mark.id === excludedId) continue;
    const box = authoredBox(shape.mark, viewport);
    const distance = proximity(point, box);
    const middle = center(box);
    const nextCenterDistance = Math.hypot(point.x - middle.x, point.y - middle.y);
    if (distance < closest || (distance === closest && nextCenterDistance < centerDistance)) {
      best = shape;
      closest = distance;
      centerDistance = nextCenterDistance;
    }
  }
  return best;
}

function pointInInterior(point: WhiteboardPoint, box: CalloutRect): boolean {
  return (
    point.x > box.x + epsilon &&
    point.x < right(box) - epsilon &&
    point.y > box.y + epsilon &&
    point.y < bottom(box) - epsilon
  );
}

function crossesBox(a: WhiteboardPoint, b: WhiteboardPoint, box: CalloutRect): boolean {
  if (a.x === b.x) {
    return (
      a.x > box.x + epsilon &&
      a.x < right(box) - epsilon &&
      Math.max(a.y, b.y) > box.y + epsilon &&
      Math.min(a.y, b.y) < bottom(box) - epsilon
    );
  }
  return (
    a.y > box.y + epsilon &&
    a.y < bottom(box) - epsilon &&
    Math.max(a.x, b.x) > box.x + epsilon &&
    Math.min(a.x, b.x) < right(box) - epsilon
  );
}

function inside(point: WhiteboardPoint, box: CalloutRect): boolean {
  return point.x >= box.x && point.x <= right(box) && point.y >= box.y && point.y <= bottom(box);
}

function sharedMiddle(a: number, aEnd: number, b: number, bEnd: number): number | undefined {
  const lower = Math.max(a, b);
  const upper = Math.min(aEnd, bEnd);
  return lower < upper ? (lower + upper) / 2 : undefined;
}

function routePorts(
  endpoint: RouteEndpoint | undefined,
  other: RouteEndpoint | undefined,
  fallback: WhiteboardPoint,
  obstacles: readonly CalloutRect[],
  padded: readonly CalloutRect[],
  bounds: CalloutRect,
): readonly Port[] {
  if (endpoint === undefined) {
    const desired = {
      x: clamp(fallback.x, bounds.x, right(bounds)),
      y: clamp(fallback.y, bounds.y, bottom(bounds)),
    };
    if (padded.every((box) => !pointInInterior(desired, box)))
      return [{ edge: desired, outer: desired }];
    const xs = [
      desired.x,
      bounds.x,
      right(bounds),
      ...padded.flatMap((box) => [box.x, right(box)]),
    ];
    const ys = [
      desired.y,
      bounds.y,
      bottom(bounds),
      ...padded.flatMap((box) => [box.y, bottom(box)]),
    ];
    let nearest: WhiteboardPoint | undefined;
    let best = Infinity;
    for (const y of ys) {
      for (const x of xs) {
        const point = { x, y };
        const cost = manhattan(desired, point);
        if (
          cost < best &&
          inside(point, bounds) &&
          padded.every((box) => !pointInInterior(point, box))
        ) {
          best = cost;
          nearest = point;
        }
      }
    }
    return nearest === undefined ? [] : [{ edge: nearest, outer: nearest }];
  }
  const { box, ellipse } = endpoint;
  const middle = center(box);
  const target = other?.box;
  const x =
    ellipse || target === undefined
      ? middle.x
      : (sharedMiddle(box.x, right(box), target.x, right(target)) ?? middle.x);
  const y =
    ellipse || target === undefined
      ? middle.y
      : (sharedMiddle(box.y, bottom(box), target.y, bottom(target)) ?? middle.y);
  const portSites = [
    { edge: { x, y: box.y }, offset: { x: 0, y: -routeClearance } },
    { edge: { x, y: bottom(box) }, offset: { x: 0, y: routeClearance } },
    { edge: { x: box.x, y }, offset: { x: -routeClearance, y: 0 } },
    { edge: { x: right(box), y }, offset: { x: routeClearance, y: 0 } },
  ];
  return portSites
    .map(({ edge, offset }) => ({ edge, outer: { x: edge.x + offset.x, y: edge.y + offset.y } }))
    .filter(
      ({ edge, outer }) =>
        inside(edge, bounds) &&
        inside(outer, bounds) &&
        padded.every(
          (obstacle, index) => obstacles[index] === box || !crossesBox(edge, outer, obstacle),
        ),
    );
}

class RouteQueue {
  private readonly visits: Visit[] = [];

  push(visit: Visit): void {
    let index = this.visits.length;
    this.visits.push(visit);
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.visits[parentIndex];
      if (parent === undefined || parent.cost <= visit.cost) break;
      this.visits[index] = parent;
      index = parentIndex;
    }
    this.visits[index] = visit;
  }

  pop(): Visit | undefined {
    const first = this.visits[0];
    const last = this.visits.pop();
    if (last === undefined || this.visits.length === 0) return first;
    let index = 0;
    while (true) {
      const leftIndex = index * 2 + 1;
      const left = this.visits[leftIndex];
      if (left === undefined) break;
      const right = this.visits[leftIndex + 1];
      const useRight = right !== undefined && right.cost < left.cost;
      const child = useRight ? right : left;
      if (child.cost >= last.cost) break;
      this.visits[index] = child;
      index = useRight ? leftIndex + 1 : leftIndex;
    }
    this.visits[index] = last;
    return first;
  }
}

function compactPath(path: readonly WhiteboardPoint[]): readonly WhiteboardPoint[] {
  const compact: WhiteboardPoint[] = [];
  for (const point of path) {
    const previous = compact.at(-1);
    if (previous?.x === point.x && previous.y === point.y) continue;
    const before = compact.at(-2);
    if (
      before !== undefined &&
      previous !== undefined &&
      ((before.x === previous.x &&
        previous.x === point.x &&
        (previous.y - before.y) * (point.y - previous.y) >= 0) ||
        (before.y === previous.y &&
          previous.y === point.y &&
          (previous.x - before.x) * (point.x - previous.x) >= 0))
    ) {
      compact.pop();
    }
    compact.push(point);
  }
  return compact;
}

function routeOnGrid(
  starts: readonly Port[],
  ends: readonly Port[],
  vertexBounds: CalloutRect,
  obstacles: readonly CalloutRect[],
): readonly WhiteboardPoint[] {
  if (starts.length === 0 || ends.length === 0) return [];
  const ports = [...starts, ...ends];
  const axisCoordinates = (min: number, max: number, edges: number[], portCoordinates: number[]) =>
    [
      ...new Set([
        min,
        max,
        ...edges.filter((edge) => edge >= min && edge <= max),
        ...portCoordinates,
      ]),
    ].sort((a, b) => a - b);
  const xs = axisCoordinates(
    vertexBounds.x,
    right(vertexBounds),
    obstacles.flatMap((r) => [r.x, right(r)]),
    ports.map((p) => p.outer.x),
  );
  const ys = axisCoordinates(
    vertexBounds.y,
    bottom(vertexBounds),
    obstacles.flatMap((r) => [r.y, bottom(r)]),
    ports.map((p) => p.outer.y),
  );
  const cells = xs.length * ys.length;
  const pointAt = (cell: number) => ({
    x: xs[cell % xs.length] ?? vertexBounds.x,
    y: ys[Math.floor(cell / xs.length)] ?? vertexBounds.y,
  });
  const portCell = (port: Port) => ys.indexOf(port.outer.y) * xs.length + xs.indexOf(port.outer.x);
  const costs = new Float64Array(cells * 3).fill(Infinity);
  const previous = new Int32Array(cells * 3).fill(-1);
  const origins = new Map<number, Port>();
  const targets = new Map(ends.map((port) => [portCell(port), port]));
  const queue = new RouteQueue();
  for (const port of starts) {
    const state = portCell(port) * 3;
    const cost = manhattan(port.edge, port.outer);
    costs[state] = cost;
    origins.set(state, port);
    queue.push({ state, cost });
  }

  let bestEnd: { readonly state: number; readonly cost: number; readonly port: Port } | undefined;
  for (let visit = queue.pop(); visit !== undefined; visit = queue.pop()) {
    const { state, cost } = visit;
    if (cost >= (bestEnd?.cost ?? Infinity)) break;
    if (cost > (costs[state] ?? Infinity)) continue;
    const cell = Math.floor(state / 3);
    const target = targets.get(cell);
    if (target !== undefined) {
      const total = cost + manhattan(target.edge, target.outer);
      if (total < (bestEnd?.cost ?? Infinity)) bestEnd = { state, cost: total, port: target };
    }
    const column = cell % xs.length;
    const adjacent = [
      column > 0 ? cell - 1 : -1,
      column < xs.length - 1 ? cell + 1 : -1,
      cell - xs.length,
      cell + xs.length,
    ];
    const from = pointAt(cell);
    for (const [index, neighbor] of adjacent.entries()) {
      if (neighbor < 0 || neighbor >= cells) continue;
      const to = pointAt(neighbor);
      const axis = index < 2 ? 1 : 2;
      const incoming = state % 3;
      const nextState = neighbor * 3 + axis;
      const total = cost + manhattan(from, to) + (incoming !== 0 && incoming !== axis ? 6 : 0);
      if (
        total >= (costs[nextState] ?? Infinity) ||
        obstacles.some((box) => crossesBox(from, to, box))
      )
        continue;
      costs[nextState] = total;
      previous[nextState] = state;
      queue.push({ state: nextState, cost: total });
    }
  }

  if (bestEnd === undefined) return [];
  const path = [bestEnd.port.edge];
  for (let state = bestEnd.state; state >= 0; state = previous[state] ?? -1) {
    path.push(pointAt(Math.floor(state / 3)));
    const start = origins.get(state);
    if (start !== undefined) path.push(start.edge);
  }
  return compactPath(path.reverse());
}

function route(
  start: RouteEndpoint | undefined,
  end: RouteEndpoint | undefined,
  from: WhiteboardPoint,
  to: WhiteboardPoint,
  obstacles: readonly CalloutRect[],
  viewport: CalloutRect,
): readonly WhiteboardPoint[] {
  const padded = obstacles.map((box) => expand(box, routeClearance));
  return routeOnGrid(
    routePorts(start, end, from, obstacles, padded, viewport),
    routePorts(end, start, to, obstacles, padded, viewport),
    viewport,
    padded,
  );
}

function getWraps(input: WhiteboardLayoutInput, viewport: CalloutRect) {
  return input.marks.flatMap((mark) => {
    if (mark.layer !== 'component' || !Object.hasOwn(input.componentBounds, mark.componentId))
      return [];
    const part = input.componentBounds[mark.componentId];
    if (part === undefined || !positiveSize(part) || !overlaps(part, viewport)) return [];
    return [{ mark, wrap: expand(part, 5) }];
  });
}

function placeComponentAnnotations(
  wraps: ReturnType<typeof getWraps>,
  input: WhiteboardLayoutInput,
  nodes: readonly WhiteboardConceptualNode[],
  viewport: CalloutRect,
  bounds: CalloutRect,
): readonly WhiteboardComponentAnnotation[] {
  const wrappedRects = wraps.map(({ wrap }) => wrap);
  const leaderObstacles = [...input.uiObstacles, ...nodes.map(({ box }) => box)];
  const labelObstacles = [
    ...leaderObstacles,
    ...wrappedRects,
    ...(input.robotBounds === null ? [] : [input.robotBounds]),
  ].map((box) => expand(box, layoutGap));

  return wraps.map(({ mark, wrap }) => {
    const ellipse = mark.kind !== 'rectangle';
    const wrapKind = ellipse ? 'ellipse' : 'rectangle';
    const annotation = {
      mark,
      wrap,
      wrapKind,
      labelBox: null,
      labelTextBox: null,
      leaderPoints: [],
    } satisfies WhiteboardComponentAnnotation;
    const text = measureNodeText(mark.text, Math.min(200, bounds.width), false, input.measureText);
    if (text === null) return annotation;

    const width = text.width + 20;
    const height = text.height + 16;
    const anchor = center(wrap);
    const preferred = {
      x: anchor.x < viewport.width / 2 ? right(wrap) + layoutGap : wrap.x - width - layoutGap,
      y: anchor.y - height / 2,
    };
    const candidates = placementCandidates({ width, height }, preferred, bounds, labelObstacles);
    for (const { box } of candidates) {
      const leaderPoints = route(
        { box: wrap, ellipse },
        { box, ellipse: false },
        anchor,
        center(box),
        [...leaderObstacles, wrap, box],
        viewport,
      );
      if (leaderPoints.length < 2) continue;
      leaderObstacles.push(box);
      labelObstacles.push(expand(box, layoutGap));
      for (const [index, point] of leaderPoints.entries()) {
        const next = leaderPoints[index + 1];
        if (next === undefined) break;
        labelObstacles.push(
          expand(
            {
              x: Math.min(point.x, next.x),
              y: Math.min(point.y, next.y),
              width: Math.abs(point.x - next.x),
              height: Math.abs(point.y - next.y),
            },
            routeClearance,
          ),
        );
      }
      return { ...annotation, labelBox: box, labelTextBox: textRect(box, text), leaderPoints };
    }
    return annotation;
  });
}

function placeConceptualNodes(
  input: WhiteboardLayoutInput,
  marks: readonly ConceptualWhiteboardMark[],
  bounds: CalloutRect,
  obstacles: CalloutRect[],
): readonly WhiteboardConceptualNode[] {
  const byId = new Map<string, WhiteboardConceptualNode>();
  const candidates = marks.filter(
    ({ kind }) => kind === 'rectangle' || kind === 'ellipse' || kind === 'text',
  );
  for (const mark of candidates) {
    const box = input.retainedBoxes?.get(mark.id);
    if (box === undefined || !positiveSize(box) || !fits(box, bounds, obstacles)) continue;
    const ellipse = mark.kind === 'ellipse';
    const textSize = measureNodeText(mark.text, box.width, ellipse, input.measureText);
    if (
      mark.text.trim() &&
      (textSize === null || textSize.height + 20 > box.height * (ellipse ? 0.6 : 1) + epsilon)
    )
      continue;
    byId.set(mark.id, { mark, box, textBox: textRect(box, textSize) });
    obstacles.push(expand(box, layoutGap));
  }
  for (const mark of candidates) {
    if (byId.has(mark.id)) continue;
    const node = placeConceptualNode(mark, input, bounds, obstacles);
    if (node === undefined) continue;
    byId.set(mark.id, node);
    obstacles.push(expand(node.box, layoutGap));
  }
  return [...byId.values()];
}

function placeFreehand(
  points: readonly WhiteboardPoint[],
  viewport: CalloutRect,
  obstacles: readonly CalloutRect[],
): readonly WhiteboardPoint[] {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const extent = expand({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, 2);
  if (fits(extent, viewport, obstacles)) return points;
  const placed = placementCandidates(extent, extent, viewport, obstacles)[0];
  if (placed === undefined) return [];
  const dx = placed.box.x - extent.x;
  const dy = placed.box.y - extent.y;
  return points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
}

export function computeWhiteboardLayout(input: WhiteboardLayoutInput): WhiteboardLayout {
  const { width, height } = input.viewport;
  const viewport = { x: 0, y: 0, width, height };
  const baseObstacles = [
    ...input.uiObstacles,
    ...(input.robotBounds === null ? [] : [input.robotBounds]),
  ];
  const marks = input.marks.filter((mark) => mark.layer === 'conceptual');
  const bounds = expand(viewport, -Math.min(12, viewport.width / 8, viewport.height / 8));
  const wraps = getWraps(input, viewport);
  const conceptualNodes = placeConceptualNodes(
    input,
    marks,
    bounds,
    [...baseObstacles, ...wraps.map(({ wrap }) => wrap)].map((box) => expand(box, layoutGap)),
  );
  const componentAnnotations = placeComponentAnnotations(
    wraps,
    input,
    conceptualNodes,
    viewport,
    bounds,
  );
  const routeObstacles = [
    ...baseObstacles,
    ...conceptualNodes.map(({ box }) => box),
    ...componentAnnotations.flatMap(({ wrap, labelBox }) =>
      labelBox === null ? [wrap] : [wrap, labelBox],
    ),
  ];
  const shapes = conceptualNodes.filter(({ mark }) => mark.kind !== 'text');
  const scalePoint = (point: WhiteboardPoint): WhiteboardPoint => ({
    x: point.x * viewport.width,
    y: point.y * viewport.height,
  });
  const conceptualConnectors: WhiteboardConceptualConnector[] = [];
  const freehandStrokes: WhiteboardFreehandStroke[] = [];
  for (const mark of marks) {
    if (mark.kind === 'stroke' && mark.points.length > 2) {
      const points = placeFreehand(mark.points.map(scalePoint), viewport, routeObstacles);
      if (points.length >= 2) freehandStrokes.push({ mark, points });
      continue;
    }
    if (mark.kind !== 'arrow' && mark.kind !== 'stroke') continue;
    const [from, to] =
      mark.kind === 'arrow'
        ? [scalePoint(mark), scalePoint({ x: mark.endX, y: mark.endY })]
        : mark.points.map(scalePoint);
    if (from === undefined || to === undefined || !positiveSize(viewport)) continue;
    const start = attachment(from, shapes, viewport);
    const end = attachment(to, shapes, viewport, start?.mark.id);
    const endpointFor = (node: WhiteboardConceptualNode | undefined): RouteEndpoint | undefined =>
      node === undefined ? undefined : { box: node.box, ellipse: node.mark.kind === 'ellipse' };
    const points = route(endpointFor(start), endpointFor(end), from, to, routeObstacles, viewport);
    if (points.length >= 2) {
      conceptualConnectors.push({
        mark,
        points,
        startMarkId: start?.mark.id ?? null,
        endMarkId: end?.mark.id ?? null,
      });
    }
  }

  return {
    conceptualNodes,
    conceptualConnectors,
    freehandStrokes,
    componentAnnotations,
    retainedBoxes: new Map(conceptualNodes.map(({ mark, box }) => [mark.id, box])),
  };
}
