import * as THREE from 'three';

import type { VerifiedProjectAssembly } from '@/shared/domain';

import {
  buildCueGeometry,
  CUE_LABEL_MARGIN,
  positionBuildCueLabel,
  projectBuildFootprint,
  type ScreenBox,
} from './buildCueGeometry';
import { drawStrokeText, formatBuildGroupLabel, layoutStrokeText } from './buildCueLettering';
import type { BuildWorkbench } from './buildWorkbench';
import type { BuildPlacementBatch, BuildSceneFrame, BuildSceneProps } from './types';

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
  layer.hidden = frame.stage !== 'inventory';
  if (layer.hidden) return;

  const viewport: ScreenBox = { left: 0, top: 0, right: width, bottom: height };
  const items = layer.querySelectorAll<HTMLDivElement>('[data-workbench-group]');
  const visible = [];
  const occupied: ScreenBox[] = [];
  for (const [index, group] of guide.inventory.entries()) {
    const item = items[index];
    if (item === undefined) continue;
    item.hidden = true;
    const footprints = group.componentIds.flatMap((id) => {
      const part = workbench.model.parts.get(id);
      return part && !frame.installedIds.has(id) ? [part.footprint] : [];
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
    const marked = hoveredGroupId === group.id;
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

const LETTER_SCALE = 1.85;
const LABEL_PADDING = 6;

export function createBuildCueAnnotations(
  layer: SVGSVGElement,
  nodes: VerifiedProjectAssembly['nodes'],
) {
  const rings = layer.querySelector<SVGGElement>('[data-workbench-cue-rings]');
  const label = layer.querySelector<SVGGElement>('[data-workbench-cue-label]');
  const backdrop = layer.querySelector<SVGRectElement>('[data-workbench-cue-backdrop]');
  const lettering = layer.querySelector<SVGPathElement>('[data-workbench-cue-lettering]');
  const fallback = layer.querySelector<SVGTextElement>('[data-workbench-cue-fallback]');
  const names = new Map(nodes.map(({ id, name }) => [id, name]));
  let drawnBatch: BuildPlacementBatch | null = null;
  let drawnRings: readonly SVGPathElement[] = [];
  let lastLabel: {
    readonly name: string;
    readonly space: number;
    readonly layout: ReturnType<typeof layoutStrokeText>;
    readonly dimensions: { readonly width: number; readonly height: number };
  } | null = null;

  return (
    workbench: BuildWorkbench,
    cue: BuildSceneFrame['cue'],
    width: number,
    height: number,
  ): void => {
    if (!rings || !label || !backdrop || !lettering || !fallback) return;

    const batch = cue?.batch;
    const name =
      batch?.kind === 'group'
        ? formatBuildGroupLabel(batch)
        : batch && names.get(batch.tracks[0].componentId);
    const viewport = { width, height };
    const projected =
      batch?.tracks.flatMap(({ componentId }) => {
        const part = workbench.model.parts.get(componentId);
        return part
          ? [
              {
                componentId,
                box: projectBuildFootprint(part.footprint, workbench.project, viewport),
              },
            ]
          : [];
      }) ?? [];
    const [first, ...others] = projected;
    const visible = { left: 0, top: 0, right: width, bottom: height };
    if (
      cue === null ||
      batch === undefined ||
      !name ||
      !first ||
      !projected.some(({ box }) => overlaps(box, visible))
    ) {
      layer.style.display = 'none';
      delete layer.dataset.componentId;
      delete layer.dataset.label;
      if (cue === null && drawnBatch !== null) {
        drawnBatch = null;
        drawnRings = [];
        rings.replaceChildren();
      }
      return;
    }

    layer.style.display = 'block';
    if (batch.kind === 'single') layer.dataset.componentId = batch.tracks[0].componentId;
    else delete layer.dataset.componentId;
    layer.dataset.label = name;
    if (drawnBatch !== batch) {
      drawnRings = projected.map(({ componentId }) => {
        const ring = layer.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
        ring.dataset.workbenchCueRing = '';
        ring.dataset.componentId = componentId;
        ring.setAttribute('pathLength', '1');
        ring.setAttribute('stroke-dasharray', '1');
        return ring;
      });
      rings.replaceChildren(...drawnRings);
      drawnBatch = batch;
    }
    const { anchor, ringPaths } = buildCueGeometry([first.box, ...others.map(({ box }) => box)]);
    for (const [index, path] of ringPaths.entries()) {
      const ring = drawnRings[index];
      if (!ring) continue;
      ring.setAttribute('d', path);
      ring.setAttribute('stroke-dashoffset', String(1 - cue.ring));
    }
    rings.style.display = cue.ring > 0 ? 'inline' : 'none';
    label.style.opacity = cue.writing > 0 ? '1' : '0';

    const space = Math.max(0, width - 2 * (CUE_LABEL_MARGIN + LABEL_PADDING));
    if (lastLabel?.name !== name || lastLabel.space !== space) {
      const scale = Math.min(LETTER_SCALE, space / 9);
      const layout = layoutStrokeText(name, Math.max(9, space / LETTER_SCALE));
      fallback.textContent = layout === null ? name : '';
      fallback.style.display = layout === null ? 'inline' : 'none';
      fallback.removeAttribute('textLength');
      const textWidth = layout === null ? fallback.getComputedTextLength() : 0;
      if (textWidth > space) fallback.setAttribute('textLength', String(space));
      const dimensions = {
        width: (layout ? layout.width * scale : Math.min(space, textWidth)) + 2 * LABEL_PADDING,
        height: (layout ? layout.height * scale : 17) + 2 * LABEL_PADDING,
      };
      backdrop.setAttribute('width', String(dimensions.width));
      backdrop.setAttribute('height', String(dimensions.height));
      lettering.setAttribute(
        'transform',
        `translate(${LABEL_PADDING} ${LABEL_PADDING}) scale(${scale})`,
      );
      fallback.setAttribute('x', String(LABEL_PADDING));
      fallback.setAttribute('y', String(LABEL_PADDING + 13));
      lastLabel = { name, space, layout, dimensions };
    }
    const { dimensions, layout } = lastLabel;
    fallback.style.visibility = cue.writing === 1 ? 'visible' : 'hidden';
    const { x, y } = positionBuildCueLabel(anchor, dimensions, viewport, batch.kind === 'group');
    label.setAttribute('transform', `translate(${x} ${y})`);
    lettering.setAttribute('d', layout ? drawStrokeText(layout, cue.writing) : '');
  };
}
