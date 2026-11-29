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
const LABEL_GAP = 7;
export const CUE_LABEL_MARGIN = 6;

export function buildCueRing({ left, right, top, bottom }: ScreenBox): string {
  const x1 = left - RING_PADDING;
  const x2 = right + RING_PADDING;
  const y1 = top - RING_PADDING;
  const y2 = bottom + RING_PADDING;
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

function fitLabel(position: number, length: number, viewportLength: number): number {
  return Math.max(CUE_LABEL_MARGIN, Math.min(position, viewportLength - length - CUE_LABEL_MARGIN));
}

export function positionBuildCueLabel(
  anchor: ScreenBox,
  label: Viewport,
  viewport: Viewport,
): { readonly x: number; readonly y: number } {
  const center = (anchor.left + anchor.right) / 2;
  const gap = RING_PADDING + LABEL_GAP;
  const above = anchor.top - gap - label.height;
  const below = anchor.bottom + gap;
  const y = above >= CUE_LABEL_MARGIN ? above : below;
  return {
    x: fitLabel(center - label.width / 2, label.width, viewport.width),
    y: fitLabel(y, label.height, viewport.height),
  };
}
