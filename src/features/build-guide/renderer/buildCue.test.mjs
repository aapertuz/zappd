import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Box3, PerspectiveCamera, Vector3 } from 'three';

import {
  buildCueRing,
  positionBuildCueLabel,
  projectBuildFootprint,
} from './buildCueGeometry.web.ts';
import { drawStrokeText, layoutStrokeText } from './buildCueLettering.ts';

test('the ring encloses the projected part at a tilted camera angle in one closed stroke', () => {
  const camera = new PerspectiveCamera(34, 1.5, 0.01, 10);
  camera.position.set(0.6, 0.7, 0.8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const footprint = new Box3(new Vector3(-0.13, 0, -0.1), new Vector3(0.12, 0.18, 0.11));
  const viewport = { width: 750, height: 500 };
  const project = (x, y, z) => new Vector3(x, y, z).project(camera);

  const projected = projectBuildFootprint(footprint, project, viewport);
  const floor = projectBuildFootprint(
    new Box3(footprint.min, new Vector3(footprint.max.x, 0, footprint.max.z)),
    project,
    viewport,
  );
  assert.ok(projected.top < floor.top);
  assert.ok(projected.left < floor.left);
  const screenCorners = [];
  for (const x of [-0.13, 0.12]) {
    for (const y of [0, 0.18]) {
      for (const z of [-0.1, 0.11]) {
        const point = project(x, y, z);
        screenCorners.push({ x: (point.x + 1) * 375, y: (1 - point.y) * 250 });
      }
    }
  }
  assert.deepEqual(projected, {
    left: Math.min(...screenCorners.map(({ x }) => x)),
    right: Math.max(...screenCorners.map(({ x }) => x)),
    top: Math.min(...screenCorners.map(({ y }) => y)),
    bottom: Math.max(...screenCorners.map(({ y }) => y)),
  });

  const ring = buildCueRing(projected);
  assert.equal(ring.match(/\bM\b/gu).length, 1);
  assert.ok(ring.endsWith(' Z'));
  assert.ok(ring.includes(`Q ${projected.right + 7} ${projected.top - 7}`));
  assert.ok(ring.includes(`Q ${projected.left - 7} ${projected.bottom + 7}`));
});

test('a pause can leave the pen partway along either stroke segment of one letter', () => {
  const letter = layoutStrokeText('L', 30);
  assert.ok(letter);
  assert.equal(drawStrokeText(letter, 0), '');
  assert.equal(drawStrokeText(letter, 0.25), 'M 0 0 L 0 3');
  assert.equal(drawStrokeText(letter, 0.75), 'M 0 0 L 0 7 L 2 7');
  assert.equal(drawStrokeText(letter, 1), 'M 0 0 L 0 7 L 5 7');
});

test('long guide labels wrap without dropping strokes and fit next to the component', () => {
  const name = 'Power Filter, Current Sensor & 5 V BEC';
  const wide = layoutStrokeText(name, 500);
  const narrow = layoutStrokeText(name, 120);
  assert.ok(narrow && wide);
  assert.ok(narrow.height > wide.height);
  assert.ok(narrow.width <= 120);
  assert.equal(narrow.length, wide.length);
  assert.equal(
    drawStrokeText(narrow, 1).match(/\bM\b/gu).length,
    drawStrokeText(wide, 1).match(/\bM\b/gu).length,
  );

  const viewport = { width: 248, height: 230 };
  const anchor = { left: 218, right: 242, top: 3, bottom: 29 };
  const label = { width: narrow.width * 1.85 + 12, height: narrow.height * 1.85 + 12 };
  const { x, y } = positionBuildCueLabel(anchor, label, viewport);
  assert.ok(x >= 6);
  assert.ok(x + label.width <= viewport.width - 6);
  assert.ok(y > anchor.bottom);
  assert.ok(y + label.height <= viewport.height - 6);
});

test('published guide names with digits and punctuation can be written', () => {
  for (const name of [
    'Quadcopter 4-in-1 brushless ESC',
    'ELRS 2.4 GHz receiver',
    'GPS + Compass / Nav IMU Module',
    'Power Filter, Current Sensor & 5 V BEC',
  ]) {
    const layout = layoutStrokeText(name, 120);
    assert.ok(layout, name);
    const partial = drawStrokeText(layout, 0.5);
    assert.ok(partial.length > 0);
    assert.ok(partial.length < drawStrokeText(layout, 1).length);
  }
});
