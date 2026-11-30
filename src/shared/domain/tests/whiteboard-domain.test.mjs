import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { describe, it } from 'node:test';

import {
  WHITEBOARD_INK_PALETTE,
  buildFallbackWhiteboardProgram,
  buildWhiteboardResponseJsonSchema,
  buildWhiteboardSystemInstruction,
  createIncrementalWhiteboardRecordParser,
  parseWhiteboardProgram,
  toComponentId,
  validateWhiteboardProgram,
} from '@/shared/domain';

const motorId = toComponentId('verified-motor');
const ids = new Set([motorId]);

function shape(id = 'diagram', overrides = {}) {
  return {
    id,
    layer: 'conceptual',
    kind: 'rectangle',
    color: 'blue',
    text: 'A frame',
    x: 0.1,
    y: 0.1,
    width: 0.2,
    height: 0.2,
    endX: 0,
    endY: 0,
    points: [],
    revealAt: 0,
    ...overrides,
  };
}

function component(overrides = {}) {
  return {
    id: 'motor',
    layer: 'component',
    kind: 'ellipse',
    color: 'gold',
    text: 'Motor',
    revealAt: 0,
    componentId: motorId,
    ...overrides,
  };
}

function beat(overrides = {}) {
  return {
    narration: 'Frame first, then the motor turns 🛠️.',
    marks: [shape(), component()],
    erase: [],
    cues: [],
    ...overrides,
  };
}

function program(...beats) {
  return { title: 'Drive system', beats };
}

function records(...beats) {
  return {
    title: 'Drive system',
    schemaVersion: 4,
    records: beats.flatMap(({ narration, ...seal }, index) => [
      { type: 'narration', beat: index, text: narration },
      { type: 'seal', beat: index, ...seal },
    ]),
  };
}

function context() {
  return {
    projectTitle: 'Rover',
    projectSummary: 'A wheeled robot',
    component: {
      id: motorId,
      name: 'Drive motor',
      category: 'Actuator',
      specifications: { voltage: '3.3 V' },
      dimensionsMm: null,
    },
    parentComponentName: 'Drive module',
    childComponentNames: [],
    relationships: [],
    assemblySteps: [],
    storedExplanation: { summary: 'The motor turns the wheel.' },
  };
}

describe('whiteboard domain', () => {
  it('validates active IDs across beats and applies earliest case-insensitive cue offsets', () => {
    const opening = beat({
      marks: [shape(), component(), shape('explicit', { revealAt: 0.9 })],
      cues: [
        { phrase: 'TURNS', markIds: ['motor'] },
        { phrase: 'FRAME', markIds: ['diagram'] },
        { phrase: 'MOTOR', markIds: ['motor', 'explicit'] },
      ],
    });
    const result = validateWhiteboardProgram(
      program(
        opening,
        beat({ erase: ['diagram'], marks: [], cues: [{ phrase: 'motor', markIds: ['motor'] }] }),
      ),
      ids,
    );
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.program.beats[0].marks.map((mark) => mark.revealAt),
      [0, opening.narration.indexOf('motor') / opening.narration.length, 0.9],
    );
    assert.equal(WHITEBOARD_INK_PALETTE.gold, '#F5C451');
    assert.deepEqual(Object.keys(WHITEBOARD_INK_PALETTE), [
      'gold',
      'blue',
      'green',
      'red',
      'orange',
      'purple',
      'ink',
      'gray',
    ]);
  });

  it('rejects unknown components, invalid geometry, empty labels, and invalid strokes', () => {
    const cases = [
      [component({ componentId: 'not-in-assembly' }), /Unknown componentId/],
      [component({ kind: 'stroke' }), /kind/],
      [shape('outside', { x: -0.01 }), /marks.0.x/],
      [shape('outside', { endY: Infinity }), /endY/],
      [shape('outside', { revealAt: NaN }), /revealAt/],
      [shape('outside', { y: 0.9, height: 0.2 }), /normalized bounds/],
      [shape('text', { kind: 'text', text: '   ' }), /requires a label/],
      [shape('stroke', { kind: 'stroke', points: [{ x: 0.4, y: 0.5 }] }), /at least two points/],
      [
        shape('stroke', {
          kind: 'stroke',
          points: [
            { x: 2, y: 0.5 },
            { x: 0.4, y: 0.5 },
          ],
        }),
        /points.0.x/,
      ],
      [shape('stroke', { kind: 'stroke', points: Array(101).fill({ x: 0.4, y: 0.5 }) }), /points/],
      [shape('invalid id'), /marks.0.id/],
      [shape('long-text', { text: 'a'.repeat(161) }), /marks.0.text/],
    ];
    for (const [mark, reason] of cases) {
      const invalid = program(beat({ marks: [mark] }));
      assert.throws(() => parseWhiteboardProgram(invalid, ids), reason);
      assert.equal(validateWhiteboardProgram(invalid, ids).ok, false);
    }
  });

  it('rejects reused IDs, erased or unknown targets, and oversized programs', () => {
    const invalidPrograms = [
      [program(beat({ marks: [shape(), shape()] })), /Duplicate mark ID/],
      [program(beat(), beat({ erase: ['diagram'], marks: [shape()] })), /Duplicate mark ID/],
      [program(beat({ erase: ['unknown'] })), /erase inactive mark/],
      [program(beat(), beat({ erase: ['diagram', 'diagram'], marks: [] })), /erase inactive mark/],
      [
        program(beat({ cues: [{ phrase: 'not spoken', markIds: ['motor'] }] })),
        /appear in the beat narration/,
      ],
      [
        program(
          beat(),
          beat({
            erase: ['diagram'],
            marks: [],
            cues: [{ phrase: 'frame', markIds: ['diagram'] }],
          }),
        ),
        /inactive mark/,
      ],
      [
        program(
          beat({ marks: Array.from({ length: 64 }, (_, index) => shape(`mark-${index}`)) }),
          beat({ marks: [shape()] }),
        ),
        /64 total marks/,
      ],
      [program(...Array(13).fill(beat({ marks: [] }))), /beats/],
      [program(), /beats/],
      [program(beat({ erase: Array(49).fill('diagram') })), /erase/],
      [program(beat({ narration: 'a'.repeat(1601) })), /narration/],
      [program(beat({ cues: Array(17).fill({ phrase: 'motor', markIds: [] }) })), /cues/],
      [{ ...program(beat()), title: '  ' }, /title/],
    ];
    for (const [input, reason] of invalidPrograms) {
      assert.throws(() => parseWhiteboardProgram(input, ids), reason);
    }
  });

  it('emits only sealed v4 beats and tolerates one-character chunks', () => {
    const first = beat();
    const second = beat({ narration: 'The frame stays visible.', marks: [], erase: ['motor'] });
    const { records: items } = records(first, second);
    const parser = createIncrementalWhiteboardRecordParser(ids);
    assert.deepEqual(parser.append('{"title":"Drive system","schemaVersion":4,"records":['), []);
    assert.deepEqual(parser.append(JSON.stringify(items[0])), []);
    const sealed = `,${JSON.stringify(items[1])}`;
    const emitted = sealed.split('').flatMap((character) => parser.append(character));
    assert.deepEqual(emitted, [first]);
    assert.deepEqual(
      parser.append(
        `,${JSON.stringify(items[2])},${JSON.stringify(items[3])}],"transcriptQuestion":"What turns?"}`,
      ),
      [second],
    );
    assert.deepEqual(parser.finish(), {
      ...program(first, second),
      transcriptQuestion: 'What turns?',
    });
    assert.throws(() => parser.append(' '), /already finished/);
  });

  it('streams ordinary beats and supports a late title, escaped text, and surrogate boundaries', () => {
    const first = beat({ narration: 'Hear "this", then [that] 🛠️.\\' });
    const second = beat({ narration: 'Done.', marks: [] });
    const parser = createIncrementalWhiteboardRecordParser(ids);
    assert.deepEqual(parser.append(`{"beats":[${JSON.stringify(first)}`), []);
    const suffix = `,${JSON.stringify(second)}],"title":"Drive system"}`;
    assert.deepEqual(
      suffix.split('').flatMap((character) => parser.append(character)),
      [first, second],
    );
    assert.deepEqual(parser.finish(), parseWhiteboardProgram(program(first, second), ids));

    const earlyTitle = createIncrementalWhiteboardRecordParser(ids);
    assert.deepEqual(
      earlyTitle.append(`{"title":"Drive system","beats":[${JSON.stringify(first)}`),
      [first],
    );
    assert.throws(() => earlyTitle.finish(), /Incomplete/);
    earlyTitle.append(']}');
    assert.deepEqual(earlyTitle.finish(), program(first));
  });

  it('rejects malformed, unsealed, and invalid streamed records before admitting a beat', () => {
    const valid = records(beat());
    const variants = [
      [{ ...valid, schemaVersion: 3 }, /schemaVersion/],
      [{ ...valid, records: valid.records.slice(1) }, /preceding narration/],
      [
        { ...valid, records: [valid.records[0], { ...valid.records[1], beat: 1 }] },
        /out of beat order/,
      ],
      [
        records(beat({ marks: [component({ componentId: 'unknown-part' })] })),
        /Unknown componentId/,
      ],
    ];
    for (const [input, reason] of variants) {
      const parser = createIncrementalWhiteboardRecordParser(ids);
      assert.throws(() => parser.append(JSON.stringify(input)), reason);
      assert.throws(() => parser.finish(), reason);
    }
    const unsealed = createIncrementalWhiteboardRecordParser(ids);
    assert.deepEqual(
      unsealed.append(JSON.stringify({ ...valid, records: valid.records.slice(0, 1) })),
      [],
    );
    assert.throws(() => unsealed.finish(), /final seal/);

    for (const input of [
      '{"title":"Title","title":"Duplicate","beats":[]}',
      '{"title":"Title","beats":[{},]}',
      '{"title":"Title","beats":[] "extra":null}',
      '{"title":"Title","beats":[]} garbage',
    ]) {
      assert.throws(() => createIncrementalWhiteboardRecordParser(ids).append(input));
    }
  });

  it('enforces the nesting and UTF-8 output ceilings across chunks', () => {
    const deep = createIncrementalWhiteboardRecordParser(ids);
    deep.append('{"title":"Drive system","beats":[{"marks":');
    assert.throws(() => deep.append('['.repeat(32)), /nesting exceeds 32/);

    const sized = createIncrementalWhiteboardRecordParser(ids);
    const prefix = `{"title":"Drive system","beats":[${JSON.stringify(beat())}],"transcriptQuestion":"`;
    const suffix = '"}';
    const padding = 1_048_576 - Buffer.byteLength(prefix + suffix) - 4;
    assert.deepEqual(sized.append(prefix), [beat()]);
    sized.append('a'.repeat(padding));
    const [high, low] = '🛠'.split('');
    sized.append(high);
    sized.append(low + suffix);
    assert.equal(Buffer.byteLength(sized.finish().transcriptQuestion), padding + 4);

    const overflow = createIncrementalWhiteboardRecordParser(ids);
    overflow.append(`${prefix}${'é'.repeat(524_000)}`);
    assert.throws(() => overflow.append('é'.repeat(300)), /1 MB output ceiling/);
  });

  it('constrains structured output to the exact supplied component IDs', () => {
    const wheel = toComponentId('front-wheel');
    const schema = buildWhiteboardResponseJsonSchema([motorId, wheel, motorId]);
    const shapes = schema.properties.beats.items.properties.marks.items;
    const branches = shapes.oneOf ?? shapes.anyOf;
    const componentBranch = branches.find(
      ({ properties }) => properties.layer.const === 'component',
    );
    assert.deepEqual(componentBranch.properties.componentId.enum, [motorId, wheel]);
    assert.equal(componentBranch.properties.kind.enum.includes('stroke'), false);
    assert.equal(
      buildWhiteboardResponseJsonSchema([]).properties.beats.items.properties.marks.items.properties
        .layer.const,
      'conceptual',
    );
    const instruction = buildWhiteboardSystemInstruction(context(), [
      { id: motorId, name: 'Drive motor' },
    ]);
    assert.match(instruction, /verified-motor/);
    assert.match(instruction, /3\.3 V/);
  });

  it('turns plain text into concise spoken beats with a diagram and a verified component wrap', () => {
    const fallback = buildFallbackWhiteboardProgram({
      context: context(),
      answerText:
        'It runs on 3.3 V. The motor turns the wheel. The wheel moves the rover. A fourth sentence.',
      question: ' How does it move? ',
      validComponentIds: ids,
    });
    assert.equal(fallback.transcriptQuestion, 'How does it move?');
    assert.deepEqual(
      fallback.beats.map(({ narration }) => narration),
      [
        'It runs on 3.3 V.',
        'The motor turns the wheel.',
        'The wheel moves the rover. A fourth sentence.',
      ],
    );
    const displayed = fallback.beats[0].marks;
    assert.deepEqual(
      displayed.map(({ kind }) => kind),
      ['ellipse', 'rectangle', 'rectangle', 'arrow'],
    );
    assert.equal(displayed[0].componentId, motorId);
    const longAnswer = 'sensor feedback moves the robot '.repeat(20).trim();
    const spread = buildFallbackWhiteboardProgram({
      context: context(),
      answerText: longAnswer,
      validComponentIds: ids,
    });
    assert.equal(spread.beats.map(({ narration }) => narration).join(' '), longAnswer);
    assert.equal(spread.beats.length, 3);
    const nonComponent = buildFallbackWhiteboardProgram({
      context: context(),
      answerText: ' ',
      validComponentIds: new Set(),
    });
    assert.equal(nonComponent.beats[0].narration, context().storedExplanation.summary);
    assert.ok(nonComponent.beats[0].marks.every(({ layer }) => layer === 'conceptual'));
  });
});
