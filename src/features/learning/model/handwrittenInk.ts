import { type WhiteboardMark, type WhiteboardPoint } from '@/shared/domain';

import { type CalloutRect } from './calloutLayout';
import {
  type ArcLengthStroke,
  buildArcLengthStroke,
  buildShapeGeometry,
  sampleArcLengthStroke,
  smoothPolyline,
} from './whiteboardInk';

export const HANDWRITTEN_FONT_FAMILY_WEB =
  '"Chalkboard SE", "Bradley Hand", "Segoe Print", "Comic Neue", cursive';
export const HANDWRITTEN_FONT_FAMILY_IOS = 'Chalkboard SE';
export const HANDWRITTEN_FONT_FAMILY_ANDROID = 'casual';

export function hashWhiteboardSeed(id: string): number {
  let hash = 2166136261;
  for (const character of id) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619);
  }
  return hash >>> 0;
}

function unit(fraction: number): number {
  return Number.isNaN(fraction) ? 0 : Math.max(0, Math.min(1, fraction));
}

function penmanship(fraction: number): number {
  return fraction - Math.sin(fraction * Math.PI * 2) * 0.06;
}

export function revealHandwrittenText(text: string, fraction: number): string {
  const letters = Array.from(text);
  return letters.slice(0, Math.ceil(letters.length * penmanship(unit(fraction)))).join('');
}

export function computeStrokeProgress(
  strokes: readonly ArcLengthStroke[],
  fraction: number,
): readonly number[] {
  const progress = unit(fraction);
  if (progress === 1) return strokes.map(() => 1);
  const penLift = 580 * 0.055;
  const total =
    strokes.reduce((length, stroke) => length + stroke.length, 0) +
    Math.max(0, strokes.length - 1) * penLift;
  let distance = progress * total;
  return strokes.map((stroke) => {
    const amount = penmanship(unit(distance / Math.max(1, stroke.length)));
    distance -= stroke.length + penLift;
    return amount;
  });
}

function wobble(fraction: number, phase: number): number {
  return 0.7 * Math.sin(12 * fraction + phase) + 0.3 * Math.sin(29 * fraction - phase);
}

function sketchLine(
  points: readonly WhiteboardPoint[],
  phase: number,
  amplitude: number,
): readonly WhiteboardPoint[] {
  const line = buildArcLengthStroke(points);
  if (line.length === 0) return points;
  return points.flatMap((start, index) => {
    const end = points[index + 1];
    if (end === undefined) return [start];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return [];
    const steps = Math.max(4, Math.min(80, Math.ceil(length / 6)));
    const startDistance = line.distances[index] ?? 0;
    return Array.from({ length: steps }, (_, step) => {
      const t = step / steps;
      const offset =
        Math.min(amplitude, length * 0.06) *
        Math.sin(Math.PI * t) *
        (0.45 + wobble((startDistance + t * length) / line.length, phase));
      return {
        x: start.x + dx * t - (dy / length) * offset,
        y: start.y + dy * t + (dx / length) * offset,
      };
    });
  });
}

function closedSketch(kind: 'rectangle' | 'ellipse', rect: CalloutRect, phase: number) {
  const amplitude = 1.5 + 0.9 * Math.abs(Math.sin(phase));
  if (kind === 'ellipse') {
    return Array.from({ length: 97 }, (_, index) => {
      const fraction = index / 96;
      const angle = ((fraction * 374 - 90) * Math.PI) / 180;
      const offset = amplitude * wobble(fraction, phase);
      return {
        x: rect.x + rect.width / 2 + (rect.width / 2 + offset) * Math.cos(angle),
        y: rect.y + rect.height / 2 + (rect.height / 2 + offset) * Math.sin(angle),
      };
    });
  }

  const [outline] = buildShapeGeometry('rectangle', rect);
  if (outline === undefined || outline.length === 0) return [];
  const overlap = Math.min(8, outline.length / 8);
  const count = Math.max(32, Math.min(160, Math.ceil(outline.length / 5)));
  return Array.from({ length: count + 1 }, (_, index) => {
    const fraction = index / count;
    const distance = (fraction * (outline.length + overlap) + outline.length / 7) % outline.length;
    const sample = sampleArcLengthStroke(outline, distance / outline.length).tip;
    const next = sampleArcLengthStroke(
      outline,
      ((distance + 1) % outline.length) / outline.length,
    ).tip;
    if (sample === null || next === null) return { x: rect.x, y: rect.y };
    const angle = Math.atan2(next.y - sample.y, next.x - sample.x);
    const offset = amplitude * wobble(fraction, phase);
    return { x: sample.x - Math.sin(angle) * offset, y: sample.y + Math.cos(angle) * offset };
  });
}

export function buildHandwrittenShapeStrokes(
  kind: WhiteboardMark['kind'],
  rect: CalloutRect,
  endPoint?: WhiteboardPoint,
  rawPoints: readonly WhiteboardPoint[] = [],
  seed = 0,
): {
  readonly primary: readonly ArcLengthStroke[];
  readonly secondary: readonly ArcLengthStroke[];
  readonly totalLength: number;
} {
  const phase = ((seed >>> 0) / 2 ** 32) * Math.PI * 2;
  let primary: readonly ArcLengthStroke[] = [];
  let secondary: readonly ArcLengthStroke[] = [];
  switch (kind) {
    case 'text':
      break;
    case 'rectangle':
    case 'ellipse':
      primary = [buildArcLengthStroke(closedSketch(kind, rect, phase))];
      secondary = [
        buildArcLengthStroke(
          closedSketch(kind, { ...rect, x: rect.x + 1, y: rect.y - 1 }, phase + 0.65),
        ),
      ];
      break;
    case 'stroke':
      primary = [buildArcLengthStroke(sketchLine(smoothPolyline(rawPoints), phase, 1.8))];
      break;
    case 'arrow': {
      const points =
        rawPoints.length >= 2 ? rawPoints : [{ x: rect.x, y: rect.y }, endPoint ?? rect];
      const shaft = buildArcLengthStroke(sketchLine(points, phase, 3.1));
      const end = points.at(-1);
      const previous = points.findLast(
        (point) => end !== undefined && (point.x !== end.x || point.y !== end.y),
      );
      primary = [shaft];
      if (end === undefined || previous === undefined) break;
      const angle = Math.atan2(end.y - previous.y, end.x - previous.x);
      const headLength = Math.min(
        15,
        Math.max(7, shaft.length * 0.16),
        Math.hypot(end.x - previous.x, end.y - previous.y),
      );
      primary = [
        shaft,
        ...[-0.49, 0.42].map((offset, index) => {
          const length = headLength * (index === 0 ? 1 : 0.87);
          const start = {
            x: end.x - length * Math.cos(angle + offset),
            y: end.y - length * Math.sin(angle + offset),
          };
          return buildArcLengthStroke(sketchLine([start, end], phase + index, 1.1));
        }),
      ];
      break;
    }
  }
  return {
    primary,
    secondary,
    totalLength: primary.reduce((length, stroke) => length + stroke.length, 0),
  };
}
