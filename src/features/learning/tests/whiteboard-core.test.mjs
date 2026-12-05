import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  WhiteboardDrawingClock,
  buildArcLengthStroke,
  buildShapeGeometry,
  sampleArcLengthStroke,
  smoothPolyline,
} from '../model/whiteboardInk.ts';
import { computeWhiteboardLayout } from '../model/whiteboardLayout.ts';
import {
  INITIAL_WHITEBOARD_SESSION_STATE,
  isClearWhiteboardVisible,
  reduceWhiteboardSession,
} from '../model/whiteboardSession.ts';

function mark(id, overrides = {}) {
  return {
    id,
    layer: 'conceptual',
    kind: 'rectangle',
    color: 'gold',
    text: '',
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    endX: 0,
    endY: 0,
    points: [],
    revealAt: 0,
    ...overrides,
  };
}

const openingBeat = {
  narration: 'The motor turns the wheel.',
  erase: [],
  marks: [mark('motor'), mark('wheel', { revealAt: 0.7 })],
  cues: [],
};
const finalBeat = {
  narration: 'The wheel moves the robot.',
  erase: ['motor'],
  marks: [mark('robot', { revealAt: 1 })],
  cues: [],
};

function session() {
  let state = INITIAL_WHITEBOARD_SESSION_STATE;
  return {
    get state() {
      return state;
    },
    dispatch(action) {
      state = reduceWhiteboardSession(state, action);
      return state;
    },
    request(action) {
      return this.dispatch({ requestId: state.activeRequestId, ...action });
    },
  };
}

describe('whiteboard request session', () => {
  it('cancels recording without submitting or advancing the generation', () => {
    const board = session();
    board.dispatch({ type: 'startRecording', startedAtMs: 100 });
    assert.equal(board.state.recordingState, 'recording');
    assert.equal(board.state.recordingStartedAtMs, 100);
    assert.equal(isClearWhiteboardVisible(board.state), false);
    board.dispatch({ type: 'cancelRecording' });
    assert.deepEqual(board.state, INITIAL_WHITEBOARD_SESSION_STATE);
    board.dispatch({ type: 'startRecording', startedAtMs: 200 });
    board.dispatch({ type: 'submitPrompt', question: ' What turns? ' });
    assert.equal(board.state.userQuestion, 'What turns?');
    assert.equal(board.state.activeRequestId, 1);
    assert.equal(board.state.recordingState, 'submitting');
    board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    assert.equal(board.state.recordingState, 'idle');
  });

  it('ignores every stale request callback after a new submission or assembly reset', () => {
    const board = session();
    const { activeRequestId } = board.dispatch({ type: 'submitPrompt', question: 'First' });
    board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0 });
    assert.deepEqual(
      board.state.visibleMarks.map(({ id }) => id),
      ['motor'],
    );
    const replacement = board.dispatch({ type: 'submitPrompt', question: 'Second' });
    assert.equal(replacement.activeRequestId, activeRequestId + 1);
    assert.deepEqual(replacement.beats, []);
    assert.deepEqual(replacement.visibleMarks, []);
    assert.equal(replacement.spokenTranscript, '');

    const callbacks = [
      { type: 'admitBeat', beat: openingBeat, beatIndex: 0 },
      { type: 'completeGeneration', title: 'First title' },
      { type: 'failRequest', message: 'First failed' },
      { type: 'setPlaybackPreparing', beatIndex: 0 },
      { type: 'advancePlaybackProgress', beatIndex: 0, fraction: 1 },
      { type: 'finishBeat', beatIndex: 0 },
      { type: 'completePlayback' },
    ];
    for (const callback of callbacks) {
      assert.strictEqual(board.dispatch({ requestId: activeRequestId, ...callback }), replacement);
    }
    const reset = board.dispatch({ type: 'resetForAssemblyChange' });
    assert.equal(reset.activeRequestId, null);
    for (const callback of callbacks) {
      assert.strictEqual(
        board.dispatch({ requestId: replacement.activeRequestId, ...callback }),
        reset,
      );
    }
    assert.equal(
      board.dispatch({ type: 'submitPrompt', question: 'Third' }).activeRequestId,
      replacement.nextRequestId,
    );
  });

  it('opens Clear only after both generation and playback finish, then wipes the session', () => {
    const board = session();
    const assertHidden = () => assert.equal(isClearWhiteboardVisible(board.state), false);
    board.dispatch({ type: 'submitPrompt', question: 'What moves?' });
    assertHidden();
    board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    board.request({ type: 'setPlaybackPreparing', beatIndex: 0 });
    assert.equal(board.state.playbackState, 'preparing');
    assertHidden();
    board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0.3 });
    assert.equal(board.state.playbackState, 'speaking');
    assert.equal(board.state.activeLine, openingBeat.narration);
    assert.deepEqual(
      board.state.visibleMarks.map(({ id }) => id),
      ['motor'],
    );
    assertHidden();
    const paused = board.dispatch({ type: 'pausePlayback' });
    assert.equal(paused.playbackState, 'paused');
    assert.strictEqual(
      board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 1 }),
      paused,
    );
    assertHidden();
    board.dispatch({ type: 'resumePlayback' });
    board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0.7 });
    assert.deepEqual(
      board.state.visibleMarks.map(({ id }) => id),
      ['motor', 'wheel'],
    );
    const advancing = board.state;
    assert.strictEqual(
      board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0.5 }),
      advancing,
    );
    board.request({ type: 'finishBeat', beatIndex: 0 });
    board.request({ type: 'completePlayback' });
    assertHidden();
    board.request({ type: 'admitBeat', beat: finalBeat, beatIndex: 1 });
    board.request({
      type: 'completeGeneration',
      title: 'Drive',
      inferenceSource: 'firebase_ai_logic',
    });
    board.request({ type: 'advancePlaybackProgress', beatIndex: 1, fraction: 0 });
    assert.deepEqual(
      board.state.visibleMarks.map(({ id }) => id),
      ['wheel'],
    );
    assertHidden();
    board.request({ type: 'finishBeat', beatIndex: 1 });
    assert.deepEqual(
      board.state.visibleMarks.map(({ id }) => id),
      ['wheel', 'robot'],
    );
    assert.equal(
      board.state.completedTranscript,
      `${openingBeat.narration}\n\n${finalBeat.narration}`,
    );
    assert.equal(board.state.spokenTranscript, board.state.completedTranscript);
    assertHidden();
    board.request({ type: 'completePlayback' });
    assert.equal(board.state.playbackState, 'completed');
    assert.equal(board.state.title, 'Drive');
    assert.equal(board.state.inferenceSource, 'firebase_ai_logic');
    assert.equal(isClearWhiteboardVisible(board.state), true);

    board.dispatch({ type: 'startRecording', startedAtMs: 600 });
    assertHidden();
    board.dispatch({ type: 'cancelRecording' });
    assert.equal(isClearWhiteboardVisible(board.state), true);
    const { activeRequestId, nextRequestId } = board.state;
    const cleared = board.dispatch({ type: 'clearWhiteboard' });
    assert.deepEqual(cleared, { ...INITIAL_WHITEBOARD_SESSION_STATE, nextRequestId });
    assert.strictEqual(
      board.dispatch({ type: 'completePlayback', requestId: activeRequestId }),
      cleared,
    );
    assertHidden();
  });

  it('rejects out-of-order beats and keeps Clear hidden after interruption', () => {
    const board = session();
    const submitted = board.dispatch({ type: 'submitPrompt', question: 'What moves?' });
    assert.strictEqual(
      board.request({ type: 'admitBeat', beat: finalBeat, beatIndex: 1 }),
      submitted,
    );
    const opening = board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    assert.strictEqual(
      board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 }),
      opening,
    );
    board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0 });
    board.request({ type: 'failRequest', message: 'Audio interrupted' });
    assert.equal(board.state.playbackState, 'interrupted');
    assert.equal(board.state.errorMessage, 'Audio interrupted');
    assert.equal(board.state.visibleMarks.length, 1);
    assert.equal(isClearWhiteboardVisible(board.state), false);
  });

  it('resets streamed beats on restartGeneration while preserving request identity and hides Clear while submitting', () => {
    const board = session();
    board.dispatch({ type: 'startRecording', startedAtMs: 300 });
    board.dispatch({ type: 'submitPrompt', question: 'Explain torque' });
    const requestId = board.state.activeRequestId;
    board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    board.request({ type: 'advancePlaybackProgress', beatIndex: 0, fraction: 0.4 });
    assert.equal(board.state.visibleMarks.length, 1);

    const restarted = board.request({ type: 'restartGeneration' });
    assert.equal(restarted.activeRequestId, requestId);
    assert.equal(restarted.generationState, 'streaming');
    assert.equal(restarted.userQuestion, 'Explain torque');
    assert.deepEqual(restarted.beats, []);
    assert.deepEqual(restarted.visibleMarks, []);
    assert.equal(restarted.completedTranscript, '');

    board.request({ type: 'admitBeat', beat: openingBeat, beatIndex: 0 });
    board.request({ type: 'completeGeneration', title: 'Fallback' });
    board.request({ type: 'finishBeat', beatIndex: 0 });
    board.request({ type: 'completePlayback' });
    assert.equal(isClearWhiteboardVisible(board.state), true);

    assert.equal(isClearWhiteboardVisible({ ...board.state, recordingState: 'submitting' }), false);
  });
});

describe('whiteboard pen geometry and clock', () => {
  const origin = { x: 0, y: 0 };

  it('samples by distance through uneven segments and handles zero-length strokes', () => {
    const first = { x: 2, y: 0 };
    const last = { x: 2, y: 8 };
    const stroke = buildArcLengthStroke([origin, first, first, last]);
    assert.equal(stroke.length, 10);
    assert.deepEqual(sampleArcLengthStroke(stroke, 0.5), {
      points: [origin, first, first, { x: 2, y: 3 }],
      tip: { x: 2, y: 3 },
    });
    assert.deepEqual(sampleArcLengthStroke(stroke, -1), { points: [], tip: origin });
    assert.deepEqual(sampleArcLengthStroke(stroke, 2).tip, last);
    assert.deepEqual(sampleArcLengthStroke(buildArcLengthStroke([]), 0.5).tip, null);
    assert.deepEqual(
      sampleArcLengthStroke(buildArcLengthStroke([origin, origin]), 0.5).tip,
      origin,
    );
  });

  it('keeps smoothing inside corners and provides arcs and pen lifts for canonical shapes', () => {
    const corner = { x: 20, y: 0 };
    const end = { x: 20, y: 20 };
    const smoothed = smoothPolyline([origin, corner, end]);
    assert.ok(smoothed.length > 3);
    assert.deepEqual(smoothed[0], origin);
    assert.deepEqual(smoothed.at(-1), end);
    assert.ok(smoothed.some(({ x, y }) => x === corner.x && y === corner.y));
    assert.ok(
      smoothed.every(({ x, y }) => x >= -1e-6 && x <= 20 + 1e-6 && y >= -1e-6 && y <= 20 + 1e-6),
    );

    const rect = { x: 0, y: 0, width: 60, height: 40 };
    for (const kind of ['ellipse', 'rectangle']) {
      const [shape] = buildShapeGeometry(kind, rect);
      assert.ok(shape.length > 150 && shape.length < 200);
      assert.ok(
        Math.hypot(
          shape.points[0].x - shape.points.at(-1).x,
          shape.points[0].y - shape.points.at(-1).y,
        ) < 1e-6,
      );
    }
    const arrow = buildShapeGeometry('arrow', rect, end, [origin, corner, end]);
    assert.equal(arrow.length, 3);
    assert.equal(arrow[0].length, 40);
    assert.ok(arrow.slice(1).every(({ points }) => points[0].y < end.y));
  });

  it('freezes while paused, preserves current progress during catch-up, and honors reduced motion', () => {
    const clock = new WhiteboardDrawingClock();
    const first = { id: 'first', kind: 'rectangle', length: 580 };
    clock.update([first], 0);
    assert.equal(clock.progress(500).get('first'), 0.5);
    clock.pause(500);
    assert.equal(clock.progress(1250).get('first'), 0.5);
    clock.resume(1500);
    assert.equal(clock.progress(1600).get('first'), 0.6);

    const burst = [
      first,
      ...Array.from({ length: 8 }, (_, index) => ({
        id: `burst-${index}`,
        kind: 'stroke',
        length: 20_000,
      })),
    ];
    clock.update(burst, 1600);
    assert.ok(Math.abs(clock.progress(1600).get('first') - 0.6) < 1e-8);
    assert.equal(clock.progress(1600).get('burst-0'), 0);
    assert.equal(clock.isDrawing(4799), true);
    assert.equal(clock.isDrawing(4801), false);
    assert.ok([...clock.progress(4801).values()].every((fraction) => fraction === 1));

    const text = { id: 'text', kind: 'text', length: 0 };
    clock.update([text], 5000);
    assert.equal(clock.progress(5110).get('text'), 0.5);
    clock.update([text, first], 5150, true);
    assert.deepEqual(
      [...clock.progress(5150)],
      [
        ['text', 1],
        ['first', 1],
      ],
    );
    assert.equal(clock.isDrawing(5150), false);
    clock.clear();
    assert.equal(clock.progress(5150).size, 0);
  });
});

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function onBoxBoundary(point, box) {
  if (point.x === box.x || point.x === box.x + box.width) {
    return point.y >= box.y && point.y <= box.y + box.height;
  }
  return (
    (point.y === box.y || point.y === box.y + box.height) &&
    point.x >= box.x &&
    point.x <= box.x + box.width
  );
}

function assertOrthogonalAndClear(points, obstacles) {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    assert.ok(a.x === b.x || a.y === b.y, `Non-orthogonal segment ${JSON.stringify([a, b])}`);
    for (const box of obstacles) {
      const crosses =
        a.x === b.x
          ? a.x > box.x &&
            a.x < box.x + box.width &&
            Math.max(a.y, b.y) > box.y &&
            Math.min(a.y, b.y) < box.y + box.height
          : a.y > box.y &&
            a.y < box.y + box.height &&
            Math.max(a.x, b.x) > box.x &&
            Math.min(a.x, b.x) < box.x + box.width;
      assert.equal(
        crosses,
        false,
        `Segment ${JSON.stringify([a, b])} crosses ${JSON.stringify(box)}`,
      );
    }
  }
}

function layoutInput(width, height) {
  const viewport = { width, height };
  const robotBounds = {
    x: width * 0.34,
    y: height * 0.27,
    width: width * 0.32,
    height: height * 0.4,
  };
  const uiObstacles = [
    { x: 0, y: 0, width, height: 80 },
    { x: 0, y: height - 96, width, height: 96 },
  ];
  const componentBounds = {
    'steering-motor': {
      x: width * 0.43,
      y: height * 0.42,
      width: width * 0.08,
      height: height * 0.06,
    },
    'steering-hub': {
      x: width * 0.51,
      y: height * 0.51,
      width: width * 0.08,
      height: height * 0.06,
    },
  };
  const measureText = (text, maxWidth) => ({
    width: Math.min(text.length * 7, maxWidth),
    height: 16 * Math.ceil((text.length * 7) / maxWidth),
  });
  return { viewport, robotBounds, componentBounds, uiObstacles, measureText };
}

const left = mark('input', { x: 0.04, y: 0.45, width: 0.18, height: 0.07, text: 'Input' });
const right = mark('output', {
  x: 0.77,
  y: 0.45,
  width: 0.17,
  height: 0.07,
  text: 'Output',
  kind: 'ellipse',
});
const label = mark('label', {
  x: 0.4,
  y: 0.12,
  width: 0.18,
  height: 0.07,
  kind: 'text',
  text: 'Steering',
});
const link = mark('connector', { x: 0.22, y: 0.485, endX: 0.77, endY: 0.485, kind: 'arrow' });
const line = mark('line', {
  kind: 'stroke',
  points: [
    { x: 0.22, y: 0.48 },
    { x: 0.77, y: 0.48 },
  ],
});
const ink = mark('freehand', {
  kind: 'stroke',
  points: [
    { x: 0.1, y: 0.12 },
    { x: 0.12, y: 0.15 },
    { x: 0.14, y: 0.12 },
  ],
});

function wrap(id, componentId, text, kind = 'ellipse') {
  return { id, componentId, text, kind, layer: 'component', color: 'blue', revealAt: 0 };
}

describe('whiteboard viewport layout', () => {
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1280, 800],
  ]) {
    it(`keeps boxes and connectors clear at ${width}×${height}`, () => {
      const input = layoutInput(width, height);
      const original = computeWhiteboardLayout({ ...input, marks: [left, right, link] });
      assert.equal(original.conceptualNodes.length, 2);
      const layout = computeWhiteboardLayout({
        ...input,
        marks: [
          label,
          left,
          right,
          link,
          line,
          ink,
          wrap('motor-wrap', 'steering-motor', 'Motor'),
          wrap('hub-wrap', 'steering-hub', 'Hub', 'rectangle'),
          wrap('offscreen-wrap', 'missing', 'Offscreen'),
        ],
        retainedBoxes: original.retainedBoxes,
      });
      assert.equal(layout.conceptualNodes.length, 3);
      assert.equal(layout.conceptualConnectors.length, 2);
      assert.equal(layout.freehandStrokes[0].mark.id, ink.id);
      assert.deepEqual(layout.freehandStrokes[0].points[0], { x: width * 0.1, y: height * 0.12 });
      assert.deepEqual(layout.retainedBoxes.get(left.id), original.retainedBoxes.get(left.id));
      assert.deepEqual(layout.retainedBoxes.get(right.id), original.retainedBoxes.get(right.id));

      const fixed = [input.robotBounds, ...input.uiObstacles];
      const nodeBoxes = layout.conceptualNodes.map(({ box }) => box);
      for (const [index, box] of nodeBoxes.entries()) {
        assert.ok(
          [...fixed, ...nodeBoxes.slice(index + 1)].every((obstacle) => !overlaps(box, obstacle)),
        );
      }
      const annotationBoxes = layout.componentAnnotations.map(({ labelBox }) => labelBox);
      assert.equal(annotationBoxes.length, 2);
      assert.ok(annotationBoxes.every(Boolean));
      for (const [index, box] of annotationBoxes.entries()) {
        assert.ok(
          [...fixed, ...nodeBoxes, ...annotationBoxes.slice(index + 1)].every(
            (obstacle) => !overlaps(box, obstacle),
          ),
        );
      }
      for (const { points, startMarkId, endMarkId } of layout.conceptualConnectors) {
        assert.equal(startMarkId, left.id);
        assert.equal(endMarkId, right.id);
        assert.ok(points.length >= 4);
        assert.ok(onBoxBoundary(points[0], layout.retainedBoxes.get(left.id)));
        assert.ok(onBoxBoundary(points.at(-1), layout.retainedBoxes.get(right.id)));
        assertOrthogonalAndClear(points, [...fixed, ...nodeBoxes, ...annotationBoxes]);
      }
      for (const [index, annotation] of layout.componentAnnotations.entries()) {
        const { mark: componentMark, wrap: wrapBox, wrapKind, leaderPoints, labelBox } = annotation;
        const part = input.componentBounds[componentMark.componentId];
        assert.deepEqual(wrapBox, {
          x: part.x - 5,
          y: part.y - 5,
          width: part.width + 10,
          height: part.height + 10,
        });
        assert.equal(wrapKind, componentMark.kind);
        assert.ok(onBoxBoundary(leaderPoints[0], wrapBox));
        assert.ok(onBoxBoundary(leaderPoints.at(-1), labelBox));
        assertOrthogonalAndClear(leaderPoints, [
          ...input.uiObstacles,
          ...nodeBoxes,
          ...annotationBoxes.filter((_, other) => other !== index),
        ]);
      }
    });
  }

  it('moves a freehand stroke off the robot while preserving its shape', () => {
    const input = layoutInput(390, 844);
    const crossing = mark('crossing', {
      kind: 'stroke',
      points: [
        { x: 0.2, y: 0.45 },
        { x: 0.5, y: 0.55 },
        { x: 0.8, y: 0.45 },
      ],
    });
    const layout = computeWhiteboardLayout({ ...input, marks: [crossing] });
    assert.equal(layout.freehandStrokes.length, 1);
    const [{ points }] = layout.freehandStrokes;
    const bounds = {
      x: Math.min(...points.map(({ x }) => x)),
      y: Math.min(...points.map(({ y }) => y)),
      width: Math.max(...points.map(({ x }) => x)) - Math.min(...points.map(({ x }) => x)),
      height: Math.max(...points.map(({ y }) => y)) - Math.min(...points.map(({ y }) => y)),
    };
    assert.ok(
      [input.robotBounds, ...input.uiObstacles].every((obstacle) => !overlaps(bounds, obstacle)),
    );
    assert.ok(Math.abs(bounds.width - 390 * 0.6) < 1e-6);
    assert.ok(Math.abs(bounds.height - 844 * 0.1) < 1e-6);
  });

  it('detours around a label on the direct path and omits a disconnected route', () => {
    const input = { ...layoutInput(390, 844), robotBounds: null };
    const baseline = computeWhiteboardLayout({ ...input, marks: [left, right, link] });
    const [baselineLink] = baseline.conceptualConnectors;
    const obstacle = mark('in-path-label', {
      x: 0.4,
      y: 0.45,
      width: 0.13,
      height: 0.07,
      kind: 'text',
      text: 'Flow',
    });
    const detour = computeWhiteboardLayout({
      ...input,
      marks: [left, right, link, obstacle],
      retainedBoxes: baseline.retainedBoxes,
    });
    const blocker = detour.retainedBoxes.get(obstacle.id);
    assert.throws(() => assertOrthogonalAndClear(baselineLink.points, [blocker]), /crosses/);
    assert.equal(detour.conceptualConnectors.length, 1);
    assertOrthogonalAndClear(detour.conceptualConnectors[0].points, [blocker]);

    const disconnected = computeWhiteboardLayout({
      ...input,
      marks: [left, right, link],
      uiObstacles: [{ x: 180, y: 0, width: 30, height: 844 }],
    });
    assert.equal(disconnected.conceptualNodes.length, 2);
    assert.deepEqual(disconnected.conceptualConnectors, []);
  });

  it('relocates retained boxes that become obstructed and omits impossible placements', () => {
    const input = layoutInput(390, 844);
    const original = computeWhiteboardLayout({ ...input, marks: [left, right] });
    const blocked = original.retainedBoxes.get(left.id);
    const shifted = computeWhiteboardLayout({
      ...input,
      marks: [left, right],
      uiObstacles: [...input.uiObstacles, blocked],
      retainedBoxes: original.retainedBoxes,
    });
    assert.equal(shifted.conceptualNodes.length, 2);
    assert.equal(overlaps(shifted.retainedBoxes.get(left.id), blocked), false);
    assert.deepEqual(shifted.retainedBoxes.get(right.id), original.retainedBoxes.get(right.id));

    const full = computeWhiteboardLayout({
      ...input,
      marks: [left, right, link],
      uiObstacles: [{ x: 0, y: 0, width: 390, height: 844 }],
      retainedBoxes: original.retainedBoxes,
    });
    assert.deepEqual(full.conceptualNodes, []);
    assert.deepEqual(full.conceptualConnectors, []);
    assert.equal(full.retainedBoxes.size, 0);
  });
});
