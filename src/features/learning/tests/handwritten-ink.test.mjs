import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  HANDWRITTEN_FONT_FAMILY_ANDROID,
  HANDWRITTEN_FONT_FAMILY_IOS,
  HANDWRITTEN_FONT_FAMILY_WEB,
  buildHandwrittenShapeStrokes,
  computeStrokeProgress,
  hashWhiteboardSeed,
  revealHandwrittenText,
} from '../model/handwrittenInk.ts';
import { buildArcLengthStroke } from '../model/whiteboardInk.ts';

describe('handwritten ink primitives', () => {
  it('exposes platform handwritten font stacks and deterministic seeds', () => {
    assert.ok(HANDWRITTEN_FONT_FAMILY_WEB.includes('Chalkboard SE'));
    assert.equal(HANDWRITTEN_FONT_FAMILY_IOS, 'Chalkboard SE');
    assert.equal(HANDWRITTEN_FONT_FAMILY_ANDROID, 'casual');
    assert.equal(hashWhiteboardSeed('motor-node'), hashWhiteboardSeed('motor-node'));
    assert.notEqual(hashWhiteboardSeed('motor-node'), hashWhiteboardSeed('wheel-node'));
  });

  it('generates deterministic, organically wobbled, bounded strokes for shapes', () => {
    const rect = { x: 40, y: 60, width: 140, height: 64 };
    const seedA = hashWhiteboardSeed('box-a');
    const seedB = hashWhiteboardSeed('box-b');

    const rectFirst = buildHandwrittenShapeStrokes('rectangle', rect, undefined, [], seedA);
    const rectRepeat = buildHandwrittenShapeStrokes('rectangle', rect, undefined, [], seedA);
    const rectOther = buildHandwrittenShapeStrokes('rectangle', rect, undefined, [], seedB);

    assert.deepEqual(rectFirst, rectRepeat);
    assert.notDeepEqual(rectFirst.primary[0].points, rectOther.primary[0].points);
    assert.equal(rectFirst.primary.length, 1);
    assert.equal(rectFirst.secondary.length, 1);
    assert.ok(rectFirst.totalLength > 360);
    for (const point of rectFirst.primary[0].points) {
      assert.ok(point.x >= rect.x - 6 && point.x <= rect.x + rect.width + 6);
      assert.ok(point.y >= rect.y - 6 && point.y <= rect.y + rect.height + 6);
    }

    const ellipse = buildHandwrittenShapeStrokes('ellipse', rect, undefined, [], seedA);
    assert.equal(ellipse.primary.length, 1);
    assert.equal(ellipse.secondary.length, 1);
    assert.ok(ellipse.totalLength > 300);
    for (const point of ellipse.primary[0].points) {
      assert.ok(point.x >= rect.x - 6 && point.x <= rect.x + rect.width + 6);
      assert.ok(point.y >= rect.y - 6 && point.y <= rect.y + rect.height + 6);
    }

    const start = { x: 20, y: 100 };
    const end = { x: 220, y: 100 };
    const arrow = buildHandwrittenShapeStrokes('arrow', rect, end, [start, end], seedA);
    assert.equal(arrow.primary.length, 3);
    assert.equal(arrow.secondary.length, 0);
    const shaft = arrow.primary[0].points;
    const maxVerticalDeviation = Math.max(...shaft.map(({ y }) => Math.abs(y - 100)));
    assert.ok(maxVerticalDeviation > 0.25 && maxVerticalDeviation <= 5);
    assert.deepEqual(shaft[0], start);
    assert.ok(Math.hypot(shaft.at(-1).x - end.x, shaft.at(-1).y - end.y) < 1e-6);

    const freehand = buildHandwrittenShapeStrokes(
      'stroke',
      rect,
      undefined,
      [
        { x: 10, y: 10 },
        { x: 80, y: 30 },
        { x: 150, y: 10 },
      ],
      seedA,
    );
    assert.equal(freehand.primary.length, 1);
    assert.ok(freehand.totalLength > 130);

    const textOnly = buildHandwrittenShapeStrokes('text', rect, undefined, [], seedA);
    assert.deepEqual(textOnly, { primary: [], secondary: [], totalLength: 0 });
  });

  it('reveals handwritten text monotonically across ASCII and Unicode characters', () => {
    const sample = 'Motor → Wheel ⚡';
    let previousLength = 0;
    for (let step = 0; step <= 20; step += 1) {
      const revealed = revealHandwrittenText(sample, step / 20);
      const length = Array.from(revealed).length;
      assert.ok(length >= previousLength);
      assert.ok(sample.startsWith(revealed));
      previousLength = length;
    }
    assert.equal(revealHandwrittenText(sample, 0), '');
    assert.equal(revealHandwrittenText(sample, -0.5), '');
    assert.equal(revealHandwrittenText(sample, Number.NaN), '');
    assert.equal(revealHandwrittenText(sample, 1), sample);
    assert.equal(revealHandwrittenText(sample, 2), sample);
    assert.equal(revealHandwrittenText('', 0.5), '');
  });

  it('advances multi-stroke progress sequentially with pen-lift pauses and bounds', () => {
    const strokes = [
      buildArcLengthStroke([
        { x: 0, y: 0 },
        { x: 200, y: 0 },
      ]),
      buildArcLengthStroke([
        { x: 200, y: 0 },
        { x: 200, y: 100 },
      ]),
      buildArcLengthStroke([
        { x: 200, y: 100 },
        { x: 100, y: 100 },
      ]),
    ];

    assert.deepEqual(computeStrokeProgress(strokes, 0), [0, 0, 0]);
    assert.deepEqual(computeStrokeProgress(strokes, Number.NaN), [0, 0, 0]);
    assert.deepEqual(computeStrokeProgress(strokes, 1), [1, 1, 1]);
    assert.deepEqual(computeStrokeProgress(strokes, 2), [1, 1, 1]);

    const early = computeStrokeProgress(strokes, 0.25);
    assert.ok(early[0] > 0 && early[0] < 1);
    assert.equal(early[1], 0);
    assert.equal(early[2], 0);

    const middle = computeStrokeProgress(strokes, 0.7);
    assert.equal(middle[0], 1);
    assert.ok(middle[1] > 0);

    let previous = [0, 0, 0];
    for (let step = 1; step <= 25; step += 1) {
      const current = computeStrokeProgress(strokes, step / 25);
      current.forEach((value, index) => {
        assert.ok(value >= previous[index] - 1e-12 && value >= 0 && value <= 1);
      });
      previous = [...current];
    }
  });
});
