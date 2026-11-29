import * as THREE from 'three';

import type { BuildWorkbench } from './buildWorkbench';
import type { BuildSceneProps } from './types';

type ScreenBox = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

function overlaps(a: ScreenBox, b: ScreenBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function centerOf({ left, right, top, bottom }: ScreenBox): [number, number] {
  return [(left + right) / 2, (top + bottom) / 2];
}

function position(element: HTMLElement, x: number, y: number): void {
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
}

function inventoryRows(footprints: readonly THREE.Box3[]): THREE.Box3[] {
  const rows: THREE.Box3[] = [];
  for (const footprint of footprints) {
    const row = rows.find(({ min }) => Math.abs(min.z - footprint.min.z) < 0.004);
    if (row === undefined) rows.push(footprint.clone());
    else row.union(footprint);
  }
  return rows;
}

function labelPosition(
  anchor: ScreenBox,
  label: HTMLElement,
  margin: number,
  viewport: ScreenBox,
  occupied: readonly ScreenBox[],
): ScreenBox | undefined {
  const [centerX, centerY] = centerOf(anchor);
  const halfWidth = label.offsetWidth / 2 + 2;
  const halfHeight = label.offsetHeight / 2 + 2;
  const candidates: [number, number][] = [
    [centerX, anchor.bottom + margin + halfHeight],
    [centerX, anchor.top - margin - halfHeight],
    [anchor.right + margin + halfWidth, centerY],
    [anchor.left - margin - halfWidth, centerY],
  ];
  for (const [x, y] of candidates) {
    const center = THREE.MathUtils.clamp(x, halfWidth + 2, viewport.right - halfWidth - 2);
    const target = {
      left: center - halfWidth,
      right: center + halfWidth,
      top: y - halfHeight,
      bottom: y + halfHeight,
    };
    if (target.top < 2 || target.bottom > viewport.bottom - 2) continue;
    if (occupied.some((other) => overlaps(target, other))) continue;
    return target;
  }
  return undefined;
}

export function positionBuildAnnotations(
  layer: HTMLDivElement,
  workbench: BuildWorkbench,
  { frame, guide, hoveredGroupId }: BuildSceneProps,
  width: number,
  height: number,
): void {
  layer.hidden = frame.stage !== 'inventory' && frame.stage !== 'highlight';
  if (layer.hidden) return;

  const viewport: ScreenBox = { left: 0, top: 0, right: width, bottom: height };
  const visibleIds = frame.stage === 'highlight' ? frame.highlightedIds : frame.unbuiltIds;
  const items = layer.querySelectorAll<HTMLDivElement>('[data-workbench-group]');
  const visible = [];
  const occupied: ScreenBox[] = [];
  for (const [index, group] of guide.inventory.entries()) {
    const item = items[index];
    if (item === undefined) continue;
    item.hidden = true;
    const footprints = group.componentIds.flatMap((id) => {
      const part = workbench.model.parts.get(id);
      return part && visibleIds.has(id) ? [part.footprint] : [];
    });
    const rows = inventoryRows(footprints)
      .map(({ min, max }) => {
        const start = workbench.project(min.x, 0, min.z);
        const left = ((start.x + 1) * width) / 2;
        const top = ((1 - start.y) * height) / 2;
        const end = workbench.project(max.x, 0, max.z);
        return { left, top, right: ((end.x + 1) * width) / 2, bottom: ((1 - end.y) * height) / 2 };
      })
      .filter((row) => overlaps(row, viewport));
    if (rows.length === 0) continue;
    occupied.push(...rows);
    const marked = frame.stage === 'highlight' || hoveredGroupId === group.id;
    visible.push({ item, rows, marked, quantity: footprints.length });
  }

  visible.sort((a, b) => Number(b.marked) - Number(a.marked));
  for (const { item, rows, marked, quantity } of visible) {
    const rings = item.querySelectorAll<HTMLElement>('[data-workbench-ring]');
    const label = item.querySelector<HTMLElement>('[data-workbench-label]');
    const count = item.querySelector<HTMLElement>('[data-workbench-count]');
    if (!label || !count) continue;
    item.hidden = false;
    item.dataset.marked = String(marked);
    item.dataset.short = 'false';
    count.textContent = `×${quantity}`;
    for (const [index, ring] of rings.entries()) {
      const row = rows[index];
      ring.hidden = !marked || row === undefined;
      if (ring.hidden || row === undefined) continue;
      position(ring, ...centerOf(row));
      ring.style.width = `${Math.max(23, (row.right - row.left) * 1.14 + 11)}px`;
      ring.style.height = `${Math.max(21, (row.bottom - row.top) * 1.18 + 11)}px`;
    }
    label.hidden = false;

    const anchors = rows.toSorted((a, b) => b.right - b.left - (a.right - a.left));
    const margin = marked ? 9 : 3;
    let target = anchors
      .map((row) => labelPosition(row, label, margin, viewport, occupied))
      .find(Boolean);
    if (target === undefined && marked) {
      item.dataset.short = 'true';
      target = anchors
        .map((row) => labelPosition(row, label, margin, viewport, occupied))
        .find(Boolean);
    }
    if (target !== undefined) {
      occupied.push(target);
      position(label, ...centerOf(target));
      continue;
    }

    const anchor = anchors[0];
    label.hidden = !marked || anchor === undefined;
    if (label.hidden || anchor === undefined) continue;
    const [centerX] = centerOf(anchor);
    const x = THREE.MathUtils.clamp(
      centerX,
      label.offsetWidth / 2 + 4,
      width - label.offsetWidth / 2 - 4,
    );
    const y = THREE.MathUtils.clamp(
      anchor.bottom + 11,
      label.offsetHeight / 2 + 4,
      height - label.offsetHeight / 2 - 4,
    );
    position(label, x, y);
  }
}
