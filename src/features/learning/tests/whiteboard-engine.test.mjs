import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { GEOMETRY_ORIGIN_POLICY, QUADCOPTER_ARCHETYPE } from '@/shared/domain';
import { FirebaseEmulatorRepository } from '@/shared/firebase';

import {
  hydrateComponentLearningContext,
  retrieveComponentLearningContext,
} from '../services/componentContextStore.ts';
import { runWhiteboardRequest } from '../services/whiteboardEngine.ts';

function buildVerifiedAssembly() {
  return {
    ...QUADCOPTER_ARCHETYPE,
    projectId: 'proj_whiteboard_engine_test',
    verificationStatus: QUADCOPTER_ARCHETYPE.nodes.some(
      ({ origin }) => GEOMETRY_ORIGIN_POLICY[origin].targetVerifiedStatus === 'composed_validated',
    )
      ? 'composed_validated'
      : 'sourced_verified',
    nodes: QUADCOPTER_ARCHETYPE.nodes.map((blueprint) => ({
      ...blueprint,
      provenance: {
        origin: blueprint.origin,
        verificationStatus: GEOMETRY_ORIGIN_POLICY[blueprint.origin].targetVerifiedStatus,
        sourceUrl: blueprint.sourceUrl,
        sourceName: blueprint.sourceName,
        spdxLicense: blueprint.spdxLicense,
        stepSha256: 'a'.repeat(64),
      },
      glbNodeName: blueprint.id,
      usdzPrimPath: `/${blueprint.id}`,
    })),
    manifest: { manifestHash: 'b'.repeat(64) },
    validation: {
      valid: true,
      brepValid: true,
      interferenceCount: 0,
      maxDimensionalErrorMm: 0,
      nodeMappingComplete: true,
      failures: [],
    },
  };
}

const assembly = buildVerifiedAssembly();
const targetComponentId = 'comp_motor_rr';
const offlineRepository = { tryFetchProjectLearningDocsFromFirestore: async () => null };

function createContextLookup() {
  const storage = new Map();
  const offlineStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  return async ({ assembly: project, componentId }) => {
    await hydrateComponentLearningContext({
      assembly: project,
      repository: new FirebaseEmulatorRepository(),
      offlineStorage,
      syncLearningDocuments: false,
    });
    return retrieveComponentLearningContext({
      assembly: project,
      componentId,
      repository: offlineRepository,
      offlineStorage,
    });
  };
}

function validStreamedJson(extra = {}) {
  return JSON.stringify({
    title: 'Motor Drive',
    ...extra,
    beats: [
      {
        narration: 'The rear right motor drives the propeller.',
        erase: [],
        marks: [
          {
            id: 'motor-highlight',
            layer: 'component',
            componentId: targetComponentId,
            kind: 'ellipse',
            color: 'gold',
            text: 'Motor',
            revealAt: 0,
          },
        ],
        cues: [{ phrase: 'rear right motor', markIds: ['motor-highlight'] }],
      },
      {
        narration: 'Torque transfers through the shaft.',
        erase: [],
        marks: [
          {
            id: 'torque-box',
            layer: 'conceptual',
            kind: 'rectangle',
            color: 'blue',
            text: 'Torque',
            x: 0.08,
            y: 0.2,
            width: 0.2,
            height: 0.08,
            endX: 0,
            endY: 0,
            points: [],
            revealAt: 0.2,
          },
        ],
        cues: [],
      },
    ],
  });
}

describe('whiteboard engine', () => {
  it('streams Firebase AI Logic beats incrementally and validates component IDs', async () => {
    const fullText = validStreamedJson();
    const admitted = [];
    const result = await runWhiteboardRequest({
      assembly,
      request: { kind: 'text', targetComponentId, question: 'How does the motor work?' },
      signal: new AbortController().signal,
      contextLookup: createContextLookup(),
      onBeat(beat, beatIndex) {
        admitted.push({ beatIndex, narration: beat.narration });
      },
      multimodalRunner: async ({ onChunk }) => {
        for (let index = 0; index < fullText.length; index += 37) {
          onChunk?.(fullText.slice(index, index + 37));
        }
        return {
          available: true,
          text: fullText,
          providerName: 'Firebase AI Logic',
          modelName: 'gemini-2.5-flash',
        };
      },
    });

    assert.equal(result.inferenceSource, 'firebase_ai_logic');
    assert.equal(result.program.title, 'Motor Drive');
    assert.equal(result.program.beats.length, 2);
    assert.deepEqual(admitted, [
      { beatIndex: 0, narration: 'The rear right motor drives the propeller.' },
      { beatIndex: 1, narration: 'Torque transfers through the shaft.' },
    ]);
  });

  it('rejects fabricated componentIds and falls back to runLearningRequest for text prompts', async () => {
    const invalidJson = JSON.stringify({
      title: 'Invalid Part',
      beats: [
        {
          narration: 'First valid beat.',
          erase: [],
          marks: [],
          cues: [],
        },
        {
          narration: 'Fabricated component beat.',
          erase: [],
          marks: [
            {
              id: 'bad-part',
              layer: 'component',
              componentId: 'comp_nonexistent_flux_capacitor',
              kind: 'ellipse',
              color: 'red',
              text: 'Fake',
              revealAt: 0,
            },
          ],
          cues: [],
        },
      ],
    });

    let fallbackCount = 0;
    const admitted = [];
    const result = await runWhiteboardRequest({
      assembly,
      request: { kind: 'text', targetComponentId, question: 'What connects here?' },
      signal: new AbortController().signal,
      contextLookup: createContextLookup(),
      onFallback() {
        fallbackCount += 1;
        admitted.length = 0;
      },
      onBeat(beat, beatIndex) {
        admitted.push({ beatIndex, narration: beat.narration });
      },
      multimodalRunner: async ({ onChunk }) => {
        const splitAt = invalidJson.indexOf('{"narration":"Fabricated component beat."');
        onChunk?.(invalidJson.slice(0, splitAt));
        onChunk?.(invalidJson.slice(splitAt));
        return {
          available: true,
          text: invalidJson,
          providerName: 'Firebase AI Logic',
          modelName: 'gemini-2.5-flash',
        };
      },
      learningRunner: async () => ({
        text: 'The rear right motor seats in the rear arm. Its shaft drives the propeller hub.',
        inferenceSource: 'cloud',
        contextSource: 'offline_cache',
      }),
    });

    assert.equal(fallbackCount, 1);
    assert.equal(result.inferenceSource, 'cloud');
    assert.equal(result.program.beats.length, 2);
    assert.equal(admitted.length, 2);
    assert.ok(admitted[0].narration.includes('rear right motor'));
  });

  it('streams voice audio through Firebase AI Logic and errors clearly when unavailable or untranscribed', async () => {
    const audio = { mimeType: 'audio/webm', dataBase64: 'ZmFrZQ==' };
    const voiceJson = validStreamedJson({ transcriptQuestion: 'How does this motor turn?' });
    const received = [];
    const voiceResult = await runWhiteboardRequest({
      assembly,
      request: { kind: 'voice', targetComponentId, audio },
      signal: new AbortController().signal,
      contextLookup: createContextLookup(),
      onBeat(beat, beatIndex) {
        received.push(beatIndex);
      },
      multimodalRunner: async (input) => {
        assert.deepEqual(input.audio, audio);
        return {
          available: true,
          text: voiceJson,
          providerName: 'Firebase AI Logic',
          modelName: 'gemini-2.5-flash',
        };
      },
    });
    assert.equal(voiceResult.inferenceSource, 'firebase_ai_logic');
    assert.equal(voiceResult.program.transcriptQuestion, 'How does this motor turn?');
    assert.deepEqual(received, [0, 1]);

    await assert.rejects(
      () =>
        runWhiteboardRequest({
          assembly,
          request: { kind: 'voice', targetComponentId, audio },
          signal: new AbortController().signal,
          contextLookup: createContextLookup(),
          onBeat() {},
          multimodalRunner: async () => ({
            available: false,
            reason: 'Firebase AI Logic authorization failed: Invalid App Check token',
          }),
        }),
      /Firebase AI Logic authorization failed: Invalid App Check token\. Try typing your question instead\./,
    );

    await assert.rejects(
      () =>
        runWhiteboardRequest({
          assembly,
          request: { kind: 'voice', targetComponentId, audio },
          signal: new AbortController().signal,
          contextLookup: createContextLookup(),
          onBeat() {},
          multimodalRunner: async () => ({
            available: false,
            reason: '   ',
          }),
        }),
      /Voice questions require Firebase AI Logic connectivity\. Try typing your question instead\./,
    );

    await assert.rejects(
      () =>
        runWhiteboardRequest({
          assembly,
          request: { kind: 'voice', targetComponentId, audio },
          provider: 'deepseek',
          providerExplicitlySelected: true,
          signal: new AbortController().signal,
          contextLookup: createContextLookup(),
          onBeat() {},
        }),
      /Voice questions require Firebase AI Logic \(Google Gemini\)\. Switch the AI provider to Gemini or type your question instead\./,
    );

    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: false },
    });
    try {
      await assert.rejects(
        () =>
          runWhiteboardRequest({
            assembly,
            request: { kind: 'voice', targetComponentId, audio },
            signal: new AbortController().signal,
            contextLookup: createContextLookup(),
            onBeat() {},
          }),
        /Voice questions require Firebase AI Logic connectivity\. Try typing your question instead\./,
      );
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
    }

    await assert.rejects(
      () =>
        runWhiteboardRequest({
          assembly,
          request: { kind: 'voice', targetComponentId, audio },
          signal: new AbortController().signal,
          contextLookup: createContextLookup(),
          onBeat() {},
          multimodalRunner: async () => ({
            available: true,
            text: JSON.stringify({
              title: 'Invalid voice beat',
              transcriptQuestion: 'What is that?',
              beats: [
                {
                  narration: 'Look at this part.',
                  erase: [],
                  marks: [
                    {
                      id: 'bad-voice-part',
                      layer: 'component',
                      componentId: 'comp_nonexistent_part',
                      kind: 'ellipse',
                      color: 'red',
                      text: 'Fake',
                      revealAt: 0,
                    },
                  ],
                  cues: [],
                },
              ],
            }),
            providerName: 'Firebase AI Logic',
            modelName: 'gemini-3.8-flash',
          }),
        }),
      /Unknown componentId.*Try typing your question instead\./,
    );

    await assert.rejects(
      () =>
        runWhiteboardRequest({
          assembly,
          request: { kind: 'voice', targetComponentId, audio },
          signal: new AbortController().signal,
          contextLookup: createContextLookup(),
          onBeat() {},
          multimodalRunner: async () => ({
            available: true,
            text: validStreamedJson(),
            providerName: 'Firebase AI Logic',
            modelName: 'gemini-3.8-flash',
          }),
        }),
      /spoken question could not be transcribed/,
    );
  });
});
