import type {
  AssemblyNode,
  ComponentId,
  ConnectorPort,
  Vector3Tuple,
} from '@/shared/domain/assembly';

import type { CalloutRect } from '@/features/learning';

import type { WiringVisibilityMode } from '../types';

export type PortBadgeTarget = {
  readonly key: string;
  readonly componentId: ComponentId;
  readonly portId: string;
  readonly label: string;
  readonly busKind: ConnectorPort['busKind'];
  readonly localPositionMeters: Vector3Tuple;
};

export type PortBadgeAnchorInput = {
  readonly key: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly width: number;
  readonly height: number;
};

export type PlacedPortBadge = {
  readonly key: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly width: number;
  readonly height: number;
};

const VIEWPORT_MARGIN_PX = 10;
const BADGE_GAP_PX = 5;

function compactPortLabel(label: string): string {
  return label.replace(/^Breadboard\s+/i, '').trim();
}

function toPortBadgeTargets(node: AssemblyNode): readonly PortBadgeTarget[] {
  const ports = node.ports ?? [];
  return ports.map((port) => ({
    key: `${node.id}:${port.portId}`,
    componentId: node.id,
    portId: port.portId,
    label: compactPortLabel(port.label),
    busKind: port.busKind,
    localPositionMeters: port.localPositionMeters,
  }));
}

export function selectVisiblePortBadges(
  nodes: readonly AssemblyNode[],
  options: {
    readonly focusedComponentId: ComponentId | null;
    readonly selectedComponentId: ComponentId | null;
    readonly wiringVisibility: WiringVisibilityMode;
  },
): readonly PortBadgeTarget[] {
  if (options.wiringVisibility === 'hide') return [];

  const activeId = options.focusedComponentId ?? options.selectedComponentId;
  if (activeId !== null) {
    const activeNode = nodes.find((node) => node.id === activeId);
    if (activeNode !== undefined && (activeNode.ports?.length ?? 0) > 0) {
      return toPortBadgeTargets(activeNode);
    }
  }

  if (options.wiringVisibility === 'show') {
    return nodes.flatMap((node) =>
      node.level === 'component' && (node.ports?.length ?? 0) > 0 ? toPortBadgeTargets(node) : [],
    );
  }

  return [];
}

function rectsOverlapArea(first: CalloutRect, second: CalloutRect, pad: number): number {
  const xOverlap =
    Math.min(first.x + first.width + pad, second.x + second.width) -
    Math.max(first.x - pad, second.x);
  if (xOverlap <= 0) return 0;
  const yOverlap =
    Math.min(first.y + first.height + pad, second.y + second.height) -
    Math.max(first.y - pad, second.y);
  if (yOverlap <= 0) return 0;
  return xOverlap * yOverlap;
}

function clampToViewport(
  x: number,
  y: number,
  width: number,
  height: number,
  viewport: { readonly width: number; readonly height: number },
): readonly [number, number] {
  const maxX = Math.max(VIEWPORT_MARGIN_PX, viewport.width - width - VIEWPORT_MARGIN_PX);
  const maxY = Math.max(VIEWPORT_MARGIN_PX, viewport.height - height - VIEWPORT_MARGIN_PX);
  return [
    Math.min(maxX, Math.max(VIEWPORT_MARGIN_PX, x)),
    Math.min(maxY, Math.max(VIEWPORT_MARGIN_PX, y)),
  ];
}

const CANDIDATE_DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, -1],
  [0.85, -0.75],
  [-0.85, -0.75],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0.85, 0.75],
  [-0.85, 0.75],
];

const CANDIDATE_RADII_PX: readonly number[] = [24, 44, 68, 94];

export function layoutPortBadges(
  inputs: readonly PortBadgeAnchorInput[],
  viewport: { readonly width: number; readonly height: number },
  obstacles: readonly CalloutRect[],
): readonly PlacedPortBadge[] {
  if (inputs.length === 0 || viewport.width <= 0 || viewport.height <= 0) return [];

  const sorted = [...inputs].sort((a, b) => a.anchorY - b.anchorY || a.anchorX - b.anchorX);
  const occupied: CalloutRect[] = [...obstacles];
  const placed: PlacedPortBadge[] = [];

  for (const item of sorted) {
    if (
      item.anchorX < -20 ||
      item.anchorX > viewport.width + 20 ||
      item.anchorY < -20 ||
      item.anchorY > viewport.height + 20
    ) {
      continue;
    }

    let bestRect: CalloutRect | null = null;
    let bestScore = Infinity;

    for (const radius of CANDIDATE_RADII_PX) {
      for (const [dirX, dirY] of CANDIDATE_DIRECTIONS) {
        const rawX = item.anchorX + dirX * radius - item.width / 2;
        const rawY = item.anchorY + dirY * radius - item.height / 2;
        const [x, y] = clampToViewport(rawX, rawY, item.width, item.height, viewport);
        const candidate: CalloutRect = { x, y, width: item.width, height: item.height };

        let overlap = 0;
        for (const obstacle of occupied) {
          overlap += rectsOverlapArea(candidate, obstacle, BADGE_GAP_PX);
        }
        const centerDist = Math.hypot(
          x + item.width / 2 - item.anchorX,
          y + item.height / 2 - item.anchorY,
        );
        const score = overlap * 100 + centerDist;

        if (score < bestScore) {
          bestScore = score;
          bestRect = candidate;
          if (overlap === 0 && radius === CANDIDATE_RADII_PX[0]) break;
        }
      }
      if (bestRect !== null && bestScore < 100) break;
    }

    if (bestRect !== null) {
      occupied.push(bestRect);
      placed.push({
        key: item.key,
        anchorX: item.anchorX,
        anchorY: item.anchorY,
        labelX: bestRect.x,
        labelY: bestRect.y,
        width: item.width,
        height: item.height,
      });
    }
  }

  return placed;
}
