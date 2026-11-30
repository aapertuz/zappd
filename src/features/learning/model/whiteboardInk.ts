import { type WhiteboardMark, type WhiteboardPoint } from '@/shared/domain';

import { type CalloutRect } from './calloutLayout';

export type ArcLengthStroke = {
  readonly points: readonly WhiteboardPoint[];
  readonly distances: readonly number[];
  readonly length: number;
};

export type ArcLengthStrokeSample = {
  readonly points: readonly WhiteboardPoint[];
  readonly tip: WhiteboardPoint | null;
};

const inkSpeed = 580;
const penLiftMs = 70;
const catchUpMs = 3200;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function unit(value: number): number {
  return Number.isNaN(value) ? 0 : clamp(value, 0, 1);
}

function distance(a: WhiteboardPoint, b: WhiteboardPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function boundedControl(
  start: WhiteboardPoint,
  end: WhiteboardPoint,
  point: WhiteboardPoint,
): WhiteboardPoint {
  return {
    x: clamp(point.x, Math.min(start.x, end.x), Math.max(start.x, end.x)),
    y: clamp(point.y, Math.min(start.y, end.y), Math.max(start.y, end.y)),
  };
}

export function smoothPolyline(points: readonly WhiteboardPoint[]): readonly WhiteboardPoint[] {
  const [first] = points;
  if (first === undefined || points.length < 3) return points;

  const result = [first];
  for (const [index, start] of points.entries()) {
    const end = points[index + 1];
    if (end === undefined) break;
    const previous = points[index - 1] ?? start;
    const next = points[index + 2] ?? end;
    const control1 = boundedControl(start, end, {
      x: start.x + (end.x - previous.x) / 8,
      y: start.y + (end.y - previous.y) / 8,
    });
    const control2 = boundedControl(start, end, {
      x: end.x - (next.x - start.x) / 8,
      y: end.y - (next.y - start.y) / 8,
    });
    const steps = clamp(Math.floor(distance(start, end) / 5), 4, 24);
    for (let step = 1; step < steps; step += 1) {
      const t = step / steps;
      const s = 1 - t;
      result.push({
        x:
          s ** 3 * start.x +
          3 * s ** 2 * t * control1.x +
          3 * s * t ** 2 * control2.x +
          t ** 3 * end.x,
        y:
          s ** 3 * start.y +
          3 * s ** 2 * t * control1.y +
          3 * s * t ** 2 * control2.y +
          t ** 3 * end.y,
      });
    }
    result.push(end);
  }
  return result;
}

export function buildArcLengthStroke(points: readonly WhiteboardPoint[]): ArcLengthStroke {
  let length = 0;
  const distances = points.map((point, index) => {
    const previous = points[index - 1];
    if (previous !== undefined) length += distance(previous, point);
    return length;
  });
  return { points: [...points], distances, length };
}

export function sampleArcLengthStroke(
  stroke: ArcLengthStroke,
  fraction: number,
): ArcLengthStrokeSample {
  const progress = unit(fraction);
  const [first] = stroke.points;
  if (first === undefined) return { points: [], tip: null };
  if (progress === 0) return { points: [], tip: first };
  if (progress === 1 || stroke.length === 0) {
    return { points: stroke.points, tip: stroke.points.at(-1) ?? first };
  }

  const target = stroke.length * progress;
  if (target === 0) return { points: [], tip: first };
  let low = 1;
  let high = stroke.distances.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((stroke.distances[middle] ?? Infinity) < target) low = middle + 1;
    else high = middle;
  }
  const start = stroke.points[low - 1] ?? first;
  const end = stroke.points[low] ?? start;
  const startDistance = stroke.distances[low - 1] ?? 0;
  const endDistance = stroke.distances[low] ?? target;
  const t = (target - startDistance) / (endDistance - startDistance);
  const tip = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
  return { points: [...stroke.points.slice(0, low), tip], tip };
}

function roundedRectangle(rect: CalloutRect): readonly WhiteboardPoint[] {
  const radius = Math.min(12, rect.width / 2, rect.height / 2);
  const corners = [
    { x: rect.x + rect.width - radius, y: rect.y + radius },
    { x: rect.x + rect.width - radius, y: rect.y + rect.height - radius },
    { x: rect.x + radius, y: rect.y + rect.height - radius },
    { x: rect.x + radius, y: rect.y + radius },
  ];
  const points = corners.flatMap((center, corner) =>
    Array.from({ length: 13 }, (_, step) => {
      const angle = ((corner - 1 + step / 12) * Math.PI) / 2;
      return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
    }),
  );
  const [first] = points;
  return first === undefined ? points : [...points, first];
}

export function buildShapeGeometry(
  kind: WhiteboardMark['kind'],
  rect: CalloutRect,
  endPoint?: WhiteboardPoint,
  rawPoints: readonly WhiteboardPoint[] = [],
): readonly ArcLengthStroke[] {
  switch (kind) {
    case 'text':
      return [];
    case 'stroke':
      return rawPoints.length === 0 ? [] : [buildArcLengthStroke(smoothPolyline(rawPoints))];
    case 'rectangle':
      return [buildArcLengthStroke(roundedRectangle(rect))];
    case 'ellipse': {
      const points = Array.from({ length: 100 }, (_, index) => {
        const angle = ((index / 100) * 2 - 0.5) * Math.PI;
        return {
          x: rect.x + (rect.width / 2) * (1 + Math.cos(angle)),
          y: rect.y + (rect.height / 2) * (1 + Math.sin(angle)),
        };
      });
      return [buildArcLengthStroke([...points, { x: rect.x + rect.width / 2, y: rect.y }])];
    }
    case 'arrow': {
      const origin = { x: rect.x, y: rect.y };
      const shaft = buildArcLengthStroke(
        rawPoints.length >= 2 ? rawPoints : [origin, endPoint ?? origin],
      );
      const end = shaft.points.at(-1);
      const previous = shaft.points.findLast(
        (point) => end !== undefined && distance(point, end) > 0,
      );
      if (end === undefined || previous === undefined) return [shaft];
      const angle = Math.atan2(end.y - previous.y, end.x - previous.x);
      const head = Math.min(clamp(shaft.length * 0.16, 7, 16), distance(previous, end));
      return [
        shaft,
        ...[-0.48, 0.48].map((offset) =>
          buildArcLengthStroke([
            {
              x: end.x - head * Math.cos(angle + offset),
              y: end.y - head * Math.sin(angle + offset),
            },
            end,
          ]),
        ),
      ];
    }
  }
}

export type WhiteboardDrawingMark = {
  readonly id: string;
  readonly kind: WhiteboardMark['kind'];
  readonly length: number;
};

type DrawingEntry = { readonly startMs: number; readonly durationMs: number };

export class WhiteboardDrawingClock {
  private readonly entries = new Map<string, DrawingEntry>();
  private pausedAtMs: number | null = null;
  private pausedDurationMs = 0;

  private presentationTime(nowMs: number): number {
    return (this.pausedAtMs ?? nowMs) - this.pausedDurationMs;
  }

  update(marks: readonly WhiteboardDrawingMark[], nowMs: number, reducedMotion = false): void {
    const time = this.presentationTime(nowMs);
    const ids = new Set(marks.map((mark) => mark.id));
    let next = time;
    for (const [id, entry] of this.entries) {
      if (!ids.has(id)) this.entries.delete(id);
      else next = Math.max(next, entry.startMs + entry.durationMs + penLiftMs);
    }
    for (const mark of marks) {
      if (reducedMotion) {
        this.entries.set(mark.id, { startMs: time, durationMs: 0 });
      } else if (!this.entries.has(mark.id)) {
        const durationMs =
          mark.kind === 'text' ? 220 : clamp((mark.length * 1000) / inkSpeed, 260, 2200);
        this.entries.set(mark.id, { startMs: next, durationMs });
        next += durationMs + penLiftMs;
      }
    }

    const remaining = next - penLiftMs - time;
    if (reducedMotion || remaining <= catchUpMs) return;
    const scale = catchUpMs / remaining;
    for (const [id, entry] of this.entries) {
      if (entry.startMs + entry.durationMs <= time) continue;
      this.entries.set(id, {
        startMs: time + (entry.startMs - time) * scale,
        durationMs: entry.durationMs * scale,
      });
    }
  }

  progress(nowMs: number): ReadonlyMap<string, number> {
    const time = this.presentationTime(nowMs);
    return new Map(
      [...this.entries].map(([id, entry]) => [
        id,
        entry.durationMs === 0 ? 1 : unit((time - entry.startMs) / entry.durationMs),
      ]),
    );
  }

  isDrawing(nowMs: number): boolean {
    const time = this.presentationTime(nowMs);
    return [...this.entries.values()].some((entry) => entry.startMs + entry.durationMs > time);
  }

  pause(nowMs: number): void {
    this.pausedAtMs ??= nowMs;
  }

  resume(nowMs: number): void {
    if (this.pausedAtMs === null) return;
    this.pausedDurationMs += Math.max(0, nowMs - this.pausedAtMs);
    this.pausedAtMs = null;
  }

  clear(): void {
    this.entries.clear();
    this.pausedAtMs = null;
    this.pausedDurationMs = 0;
  }
}
