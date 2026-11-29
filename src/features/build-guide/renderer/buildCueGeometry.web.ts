import type { Box3 } from 'three';

export type ScreenBox = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

type Viewport = { readonly width: number; readonly height: number };
type Project = (x: number, y: number, z: number) => { readonly x: number; readonly y: number };

export function projectBuildFootprint(
  { min, max }: Box3,
  project: Project,
  { width, height }: Viewport,
): ScreenBox {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const x of [min.x, max.x]) {
    for (const y of [min.y, max.y]) {
      for (const z of [min.z, max.z]) {
        const point = project(x, y, z);
        const screenX = ((point.x + 1) * width) / 2;
        const screenY = ((1 - point.y) * height) / 2;
        left = Math.min(left, screenX);
        right = Math.max(right, screenX);
        top = Math.min(top, screenY);
        bottom = Math.max(bottom, screenY);
      }
    }
  }
  return { left, right, top, bottom };
}

const RING_PADDING = 7;
const MIN_RING_PADDING = 2;
const RING_GAP = 3;
const LABEL_GAP = 7;
export const CUE_LABEL_MARGIN = 6;

export function buildCueRing(
  { left, right, top, bottom }: ScreenBox,
  padding = RING_PADDING,
): string {
  const x1 = left - padding;
  const x2 = right + padding;
  const y1 = top - padding;
  const y2 = bottom + padding;
  const radius = Math.min(12, (x2 - x1) / 2, (y2 - y1) / 2);
  return [
    `M ${(x1 + x2) / 2} ${y1}`,
    `H ${x2 - radius} Q ${x2} ${y1} ${x2} ${y1 + radius}`,
    `V ${y2 - radius} Q ${x2} ${y2} ${x2 - radius} ${y2}`,
    `H ${x1 + radius} Q ${x1} ${y2} ${x1} ${y2 - radius}`,
    `V ${y1 + radius} Q ${x1} ${y1} ${x1 + radius} ${y1}`,
    'Z',
  ].join(' ');
}

export function buildCueGeometry(footprints: readonly [ScreenBox, ...ScreenBox[]]): {
  readonly anchor: ScreenBox;
  readonly ringPaths: readonly string[];
} {
  const anchor = footprints.reduce((envelope, footprint) => ({
    left: Math.min(envelope.left, footprint.left),
    right: Math.max(envelope.right, footprint.right),
    top: Math.min(envelope.top, footprint.top),
    bottom: Math.max(envelope.bottom, footprint.bottom),
  }));
  const ringPaths = footprints.map((footprint) => {
    let padding = RING_PADDING;
    for (const neighbor of footprints) {
      if (neighbor === footprint) continue;
      const gap = Math.max(
        neighbor.left - footprint.right,
        footprint.left - neighbor.right,
        neighbor.top - footprint.bottom,
        footprint.top - neighbor.bottom,
      );
      padding = Math.min(padding, Math.max(MIN_RING_PADDING, (gap - RING_GAP) / 2));
    }
    return buildCueRing(footprint, padding);
  });
  return { anchor, ringPaths };
}

function fitLabel(position: number, length: number, viewportLength: number): number {
  return Math.max(CUE_LABEL_MARGIN, Math.min(position, viewportLength - length - CUE_LABEL_MARGIN));
}

export function positionBuildCueLabel(
  anchor: ScreenBox,
  label: Viewport,
  viewport: Viewport,
  allowSide = false,
): { readonly x: number; readonly y: number } {
  const center = (anchor.left + anchor.right) / 2;
  const gap = RING_PADDING + LABEL_GAP;
  const above = anchor.top - gap - label.height;
  const below = anchor.bottom + gap;
  if (
    allowSide &&
    above < CUE_LABEL_MARGIN &&
    below + label.height > viewport.height - CUE_LABEL_MARGIN
  ) {
    const y = fitLabel(
      (anchor.top + anchor.bottom - label.height) / 2,
      label.height,
      viewport.height,
    );
    const left = anchor.left - gap - label.width;
    if (left >= CUE_LABEL_MARGIN) return { x: left, y };
    const right = anchor.right + gap;
    if (right + label.width <= viewport.width - CUE_LABEL_MARGIN) return { x: right, y };
  }
  const y = above >= CUE_LABEL_MARGIN ? above : below;
  return {
    x: fitLabel(center - label.width / 2, label.width, viewport.width),
    y: fitLabel(y, label.height, viewport.height),
  };
}
