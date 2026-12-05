import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { deleteApp, initializeApp } from 'firebase/app';

import { ensurePlayableAudioPayload } from '../firebaseAiAudio.ts';
import {
  createFirebaseAiLogicMultimodalRunner,
  createFirebaseAiLogicSpeechRunner,
} from '../firebaseAiLogic.ts';
import {
  DEFAULT_FIREBASE_AI_CLOUD_BACKEND,
  DEFAULT_FIREBASE_AI_CLOUD_LOCATION,
  DEFAULT_FIREBASE_AI_CLOUD_MODEL,
  DEFAULT_FIREBASE_AI_TTS_MODEL,
  buildNativeFirebaseAiConfig,
} from '../firebaseAiLogicContract.ts';
import {
  createNativeFirebaseAiLogicCloudRunner,
  createNativeFirebaseAiLogicLocalRunner,
  createNativeFirebaseAiLogicMultimodalRunner,
  createNativeFirebaseAiLogicSpeechRunner,
} from '../firebaseAiLogicNative.ts';
import { formatFirebaseAiFailureReason } from '../firebaseAiRequest.ts';

const require = createRequire(import.meta.url);
const withFirebaseAiLogicMinSdk = require('../../../../modules/firebase-ai-logic/app.plugin.js');

function createMockNativeModule({ availability, onGenerateOnDevice, onGenerateCloud } = {}) {
  const listeners = new Set();
  let removedCount = 0;

  return {
    get activeListenerCount() {
      return listeners.size;
    },
    get removedCount() {
      return removedCount;
    },
    emitChunk(event) {
      for (const listener of listeners) listener(event);
    },
    async checkOnDeviceAvailability(config) {
      if (typeof availability === 'function') return availability(config);
      return (
        availability ?? {
          available: true,
          status: 'available',
          runtime: 'android_gemini_nano',
          reason: null,
        }
      );
    },
    async generateOnDeviceContent(requestId, prompt, systemInstruction, config) {
      return onGenerateOnDevice(requestId, prompt, systemInstruction, config);
    },
    async generateCloudContent(requestId, prompt, systemInstruction, config) {
      return onGenerateCloud(requestId, prompt, systemInstruction, config);
    },
    addListener(_eventName, listener) {
      listeners.add(listener);
      return {
        remove() {
          listeners.delete(listener);
          removedCount += 1;
        },
      };
    },
  };
}

const sampleConfig = buildNativeFirebaseAiConfig({
  projectId: 'zappd-7e788',
  apiKey: 'AIzaExampleKey',
  appId: '1:123456:android:abcdef',
  storageBucket: 'zappd-7e788.firebasestorage.app',
});

describe('buildNativeFirebaseAiConfig', () => {
  it('uses the default cloud model, Agent Platform backend, and strips blank Firebase options', (test) => {
    test.mock.property(process, 'env', {
      ...process.env,
      EXPO_PUBLIC_FIREBASE_AI_BACKEND: undefined,
      EXPO_PUBLIC_FIREBASE_AI_LOCATION: undefined,
    });
    const config = buildNativeFirebaseAiConfig(
      {
        projectId: ' zappd-7e788 ',
        apiKey: '   ',
        appId: undefined,
        storageBucket: 'zappd-7e788.firebasestorage.app',
      },
      '',
    );
    assert.deepEqual(config, {
      projectId: 'zappd-7e788',
      storageBucket: 'zappd-7e788.firebasestorage.app',
      cloudModelName: DEFAULT_FIREBASE_AI_CLOUD_MODEL,
      ttsModelName: DEFAULT_FIREBASE_AI_TTS_MODEL,
      cloudBackend: DEFAULT_FIREBASE_AI_CLOUD_BACKEND,
      cloudLocation: DEFAULT_FIREBASE_AI_CLOUD_LOCATION,
    });
  });

  it('honors explicit cloud model, backend, and location overrides', (test) => {
    const env = {
      ...process.env,
      EXPO_PUBLIC_FIREBASE_AI_BACKEND: ' GOOGLE_AI ',
      EXPO_PUBLIC_FIREBASE_AI_LOCATION: ' us-central1 ',
    };
    test.mock.property(process, 'env', env);
    const googleAiConfig = buildNativeFirebaseAiConfig(
      { projectId: 'zappd-7e788' },
      ' gemini-2.5-flash-lite ',
    );
    assert.equal(googleAiConfig.cloudModelName, 'gemini-2.5-flash-lite');
    assert.equal(googleAiConfig.cloudBackend, 'google_ai');
    assert.equal(googleAiConfig.cloudLocation, 'us-central1');

    env.EXPO_PUBLIC_FIREBASE_AI_BACKEND = 'unknown-backend';
    env.EXPO_PUBLIC_FIREBASE_AI_LOCATION = '   ';
    const fallbackConfig = buildNativeFirebaseAiConfig({ projectId: 'zappd-7e788' });
    assert.equal(fallbackConfig.cloudBackend, 'agent_platform');
    assert.equal(fallbackConfig.cloudLocation, 'global');
  });
});

const responseJsonSchema = {
  type: 'object',
  properties: { part: { type: 'string' } },
  required: ['part'],
};
const voiceInput = { dataBase64: 'AQIDBA==', mimeType: 'audio/wav' };
const structuredResponse = '{"part":"Gear"}';

function setupCloudApp(test, options = {}) {
  const app = initializeApp({ ...sampleConfig, ...options });
  test.after(() => deleteApp(app));
}

function firebaseResponse(parts) {
  return { candidates: [{ index: 0, content: { role: 'model', parts } }] };
}

function firebaseTextStream(...chunks) {
  const data = chunks.map((text) => `data: ${JSON.stringify(firebaseResponse([{ text }]))}\n\n`);
  return new Response(data.join(''), { headers: { 'content-type': 'text/event-stream' } });
}

function verifyWavPayload(result) {
  assert.equal(result.mimeType, 'audio/wav');
  const bytes = Buffer.from(result.audioBase64, 'base64');
  assert.equal(bytes.length, 48);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt32LE(4), 40);
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(bytes.readUInt32LE(16), 16);
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 24000);
  assert.equal(bytes.readUInt32LE(28), 48000);
  assert.equal(bytes.readUInt16LE(32), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString('ascii', 36, 40), 'data');
  assert.equal(bytes.readUInt32LE(40), 4);
  assert.deepEqual([...bytes.subarray(44)], [1, 2, 3, 4]);
}

describe('web Firebase AI Logic multimodal and speech runners', () => {
  it('sends inline audio, text, and JSON Schema and streams the generated deltas', async (test) => {
    setupCloudApp(test);
    const fetch = test.mock.method(globalThis, 'fetch', async () =>
      firebaseTextStream('{"part":', '', '"Gear"}'),
    );

    const chunks = [];
    const result = await createFirebaseAiLogicMultimodalRunner()({
      prompt: 'Name the part in this recording.',
      systemInstruction: 'Identify a single part.',
      audio: voiceInput,
      responseJsonSchema,
      onChunk: (delta) => chunks.push(delta),
    });

    assert.equal(fetch.mock.callCount(), 1);
    const [url, request] = fetch.mock.calls[0].arguments;
    assert.match(url, /\/projects\/zappd-7e788\/locations\/global\/.*:streamGenerateContent/);
    const body = JSON.parse(request.body);
    assert.deepEqual(body.contents[0].parts, [
      { inlineData: { data: voiceInput.dataBase64, mimeType: voiceInput.mimeType } },
      { text: 'Name the part in this recording.' },
    ]);
    assert.deepEqual(body.systemInstruction.parts, [{ text: 'Identify a single part.' }]);
    assert.deepEqual(body.generationConfig, {
      responseMimeType: 'application/json',
      responseJsonSchema,
    });
    assert.deepEqual(chunks, ['{"part":', '"Gear"}']);
    assert.equal(result.available, true);
    assert.equal(result.text, structuredResponse);
    assert.equal(result.providerName, 'Firebase AI Logic');
    assert.ok(result.modelName);
  });

  it('requests a configured TTS model and voice and returns playable audio', async (test) => {
    setupCloudApp(test);
    test.mock.property(process, 'env', {
      ...process.env,
      EXPO_PUBLIC_FIREBASE_AI_TTS_MODEL: 'test-tts-model',
    });
    const fetch = test.mock.method(globalThis, 'fetch', async () =>
      Response.json(
        firebaseResponse([
          { text: 'Audio follows' },
          { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
          { inlineData: { mimeType: 'audio/L16;rate=24000', data: 'AQIDBA==' } },
        ]),
      ),
    );
    const result = await createFirebaseAiLogicSpeechRunner()({ text: 'Gear', voiceName: 'Puck' });

    assert.equal(fetch.mock.callCount(), 1);
    const [url, request] = fetch.mock.calls[0].arguments;
    assert.match(
      url,
      /\/projects\/zappd-7e788\/locations\/global\/.*test-tts-model:generateContent/,
    );
    const body = JSON.parse(request.body);
    assert.deepEqual(body.contents[0].parts, [{ text: 'Gear' }]);
    assert.deepEqual(body.generationConfig, {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } },
    });
    assert.equal(result.available, true);
    assert.equal(result.modelName, 'test-tts-model');
    verifyWavPayload(result);
  });

  it('rejects emulator credentials without sending requests', async (test) => {
    setupCloudApp(test, { apiKey: 'local-emulator-api-key' });
    const fetch = test.mock.method(globalThis, 'fetch', async () => Response.json({}));
    const results = [
      await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' }),
      await createFirebaseAiLogicSpeechRunner()({ text: 'Gear' }),
    ];

    for (const result of results) {
      assert.equal(result.available, false);
      assert.match(result.reason, /credentials/);
    }
    assert.equal(fetch.mock.callCount(), 0);
  });

  it('routes cloud requests to custom Agent Platform location or Google AI backend when configured', async (test) => {
    setupCloudApp(test);
    const env = {
      ...process.env,
      EXPO_PUBLIC_FIREBASE_AI_BACKEND: 'agent_platform',
      EXPO_PUBLIC_FIREBASE_AI_LOCATION: 'us-central1',
    };
    test.mock.property(process, 'env', env);
    const fetch = test.mock.method(globalThis, 'fetch', async () =>
      firebaseTextStream(structuredResponse),
    );

    const regionalResult = await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' });
    assert.equal(regionalResult.available, true);
    assert.match(fetch.mock.calls[0].arguments[0], /\/locations\/us-central1\//);

    env.EXPO_PUBLIC_FIREBASE_AI_BACKEND = 'google_ai';
    delete env.EXPO_PUBLIC_FIREBASE_AI_LOCATION;
    const googleAiResult = await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' });
    assert.equal(googleAiResult.available, true);
    assert.doesNotMatch(fetch.mock.calls[1].arguments[0], /\/locations\//);
  });

  it('surfaces actionable redacted diagnostics for quota, authorization, and generic failures', async (test) => {
    setupCloudApp(test);
    test.mock.method(globalThis, 'fetch', async (url) => {
      if (url.includes('streamGenerateContent')) {
        return Response.json(
          {
            error: {
              message:
                'RESOURCE_EXHAUSTED: prepayment credits depleted for key=AIzaSecretLeak123456',
            },
          },
          { status: 429 },
        );
      }
      return Response.json(firebaseResponse([{ text: 'Gear' }]));
    });

    const quotaFailure = await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' });
    assert.equal(quotaFailure.available, false);
    assert.match(quotaFailure.reason, /^Firebase AI Logic quota or billing is exhausted/);
    assert.doesNotMatch(quotaFailure.reason, /AIzaSecretLeak123456/);
    assert.match(
      (await createFirebaseAiLogicSpeechRunner()({ text: 'Gear' })).reason,
      /speech audio/,
    );
  });

  it('surfaces authorization failure diagnostics when App Check or API permissions fail', async (test) => {
    setupCloudApp(test);
    test.mock.method(globalThis, 'fetch', async () =>
      Response.json({ error: { message: 'Invalid App Check token' } }, { status: 401 }),
    );

    const authFailure = await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' });
    assert.equal(authFailure.available, false);
    assert.match(authFailure.reason, /^Firebase AI Logic authorization failed:/);
    assert.match(authFailure.reason, /Invalid App Check token/);
  });

  it('redacts API keys from generic network errors', async (test) => {
    setupCloudApp(test);
    test.mock.method(globalThis, 'fetch', async () => {
      throw new Error(
        'Upstream socket failed for https://example.test/v1?key=AIzaSuperSecret98765&alt=sse',
      );
    });

    const networkFailure = await createFirebaseAiLogicMultimodalRunner()({ prompt: 'Gear' });
    assert.equal(networkFailure.available, false);
    assert.match(networkFailure.reason, /^Firebase AI Logic multimodal generation failed:/);
    assert.match(networkFailure.reason, /Upstream socket failed/);
    assert.doesNotMatch(networkFailure.reason, /AIzaSuperSecret98765/);
  });

  it('formats API_NOT_ENABLED, empty or non-Error inputs, and long diagnostics cleanly', () => {
    const apiDisabled = Object.assign(new Error('API not enabled'), { code: 'api-not-enabled' });
    assert.match(
      formatFirebaseAiFailureReason(apiDisabled, 'Fallback failed.'),
      /^Firebase AI Logic authorization failed: API not enabled$/,
    );
    assert.equal(
      formatFirebaseAiFailureReason(new Error('   '), 'Fallback failed.'),
      'Fallback failed.',
    );
    assert.equal(
      formatFirebaseAiFailureReason('raw failure', 'Fallback failed.'),
      'Fallback failed.',
    );
    const capped = formatFirebaseAiFailureReason(new Error('x'.repeat(400)), 'Fallback failed.');
    assert.ok(capped.length <= 240);
    assert.ok(capped.endsWith('…'));
  });

  it('aborts an in-flight Firebase fetch and resolves as unavailable', async (test) => {
    setupCloudApp(test);
    const fetchStarted = Promise.withResolvers();
    const controller = new AbortController();
    test.mock.method(globalThis, 'fetch', (_url, { signal }) => {
      fetchStarted.resolve(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const request = createFirebaseAiLogicMultimodalRunner()({
      prompt: 'Gear',
      signal: controller.signal,
    });
    const fetchSignal = await fetchStarted.promise;
    controller.abort();
    const result = await request;
    assert.equal(result.available, false);
    assert.match(result.reason, /aborted/);
    assert.equal(fetchSignal.aborted, true);
  });

  it('wraps raw PCM and passes through an existing WAV payload', () => {
    verifyWavPayload(ensurePlayableAudioPayload('AQIDBA==', 'audio/pcm'));
    verifyWavPayload(ensurePlayableAudioPayload('AQIDBA==', 'audio/L16;rate=24000'));
    const wav = ensurePlayableAudioPayload('AQIDBA==', 'audio/pcm');
    assert.deepEqual(ensurePlayableAudioPayload(wav.audioBase64, 'audio/wav'), wav);
  });
});

describe('native Firebase AI Logic multimodal and speech runners', () => {
  it('streams only cloud deltas for the matching request and forwards structured audio input', async () => {
    const module = createMockNativeModule();
    const chunks = [];
    module.generateMultimodalContent = async (
      requestId,
      prompt,
      instruction,
      audio,
      mime,
      responseMime,
      config,
    ) => {
      assert.equal(prompt, 'Gear');
      assert.equal(instruction, 'Name a part.');
      assert.equal(audio, voiceInput.dataBase64);
      assert.equal(mime, voiceInput.mimeType);
      assert.equal(responseMime, 'application/json');
      assert.deepEqual(JSON.parse(config.responseJsonSchema), responseJsonSchema);
      module.emitChunk({ requestId: 'other', chunk: 'ignore', inferenceSource: 'in_cloud' });
      module.emitChunk({ requestId, chunk: 'ignore', inferenceSource: 'on_device' });
      module.emitChunk({ requestId, chunk: '', inferenceSource: 'in_cloud' });
      module.emitChunk({ requestId, chunk: '{"part":', inferenceSource: 'in_cloud' });
      module.emitChunk({ requestId, chunk: '"Gear"}', inferenceSource: 'in_cloud' });
      return {
        available: true,
        text: structuredResponse,
        inferenceSource: 'in_cloud',
        modelName: 'test-cloud-model',
      };
    };
    const result = await createNativeFirebaseAiLogicMultimodalRunner({
      module,
      readConfig: () => sampleConfig,
    })({
      prompt: 'Gear',
      systemInstruction: 'Name a part.',
      audio: voiceInput,
      responseJsonSchema,
      onChunk: (chunk) => chunks.push(chunk),
    });

    assert.deepEqual(result, {
      available: true,
      text: structuredResponse,
      providerName: 'Firebase AI Logic',
      modelName: 'test-cloud-model',
    });
    assert.deepEqual(chunks, ['{"part":', '"Gear"}']);
    assert.equal(module.activeListenerCount, 0);
  });

  for (const stop of ['timeout', 'abort']) {
    it(`drops native deltas and removes the listener after ${stop}`, async () => {
      const module = createMockNativeModule();
      const started = Promise.withResolvers();
      module.generateMultimodalContent = (requestId) => {
        started.resolve(requestId);
        return new Promise(() => {});
      };
      const controller = new AbortController();
      const chunks = [];
      const request = createNativeFirebaseAiLogicMultimodalRunner({
        module,
        readConfig: () => sampleConfig,
        inferenceTimeoutMs: stop === 'timeout' ? 0 : 10000,
      })({ prompt: 'Gear', signal: controller.signal, onChunk: (chunk) => chunks.push(chunk) });
      const requestId = await started.promise;
      if (stop === 'abort') controller.abort();
      const result = await request;
      module.emitChunk({ requestId, chunk: 'late', inferenceSource: 'in_cloud' });
      assert.equal(result.available, false);
      assert.match(result.reason, stop === 'timeout' ? /timed out/ : /aborted/);
      assert.deepEqual(chunks, []);
      assert.equal(module.activeListenerCount, 0);
    });
  }

  it('returns unavailable for missing modules or methods on older builds', async () => {
    for (const module of [null, createMockNativeModule()]) {
      const options = { module, readConfig: () => assert.fail('Config should not be accessed.') };
      const generate = createNativeFirebaseAiLogicMultimodalRunner(options);
      const synthesize = createNativeFirebaseAiLogicSpeechRunner(options);
      for (const response of [
        await generate({ prompt: 'Gear' }),
        await synthesize({ text: 'Gear' }),
      ]) {
        assert.equal(response.available, false);
        assert.match(response.reason, /unavailable in this build/);
      }
    }
  });

  it('returns native speech audio and skips dispatch when already aborted', async () => {
    const module = createMockNativeModule();
    const expected = {
      available: true,
      ...ensurePlayableAudioPayload('AQIDBA==', 'audio/pcm'),
      modelName: DEFAULT_FIREBASE_AI_TTS_MODEL,
    };
    let callCount = 0;
    module.synthesizeSpeechAudio = async (requestId, text, voice, config) => {
      callCount += 1;
      assert.ok(requestId);
      assert.equal(text, 'Gear');
      assert.equal(voice, 'Puck');
      assert.equal(config.ttsModelName, DEFAULT_FIREBASE_AI_TTS_MODEL);
      return expected;
    };
    const synthesize = createNativeFirebaseAiLogicSpeechRunner({
      module,
      readConfig: () => sampleConfig,
    });
    assert.deepEqual(await synthesize({ text: 'Gear', voiceName: 'Puck' }), expected);
    const result = await synthesize({ text: 'Gear', signal: AbortSignal.abort() });
    assert.equal(result.available, false);
    assert.match(result.reason, /aborted/);
    assert.equal(callCount, 1);
  });
});

describe('Android Gemini Nano Firebase AI Logic native runner', () => {
  it('streams on-device Gemini Nano chunks filtered by requestId and inferenceSource', async () => {
    let capturedArgs = null;
    const nativeModule = createMockNativeModule({
      availability: {
        available: true,
        status: 'available',
        runtime: 'android_gemini_nano',
        reason: null,
      },
      onGenerateOnDevice: async (requestId, prompt, systemInstruction, config) => {
        capturedArgs = { requestId, prompt, systemInstruction, config };
        nativeModule.emitChunk({
          requestId: 'unrelated_request',
          chunk: 'ignore me',
          inferenceSource: 'on_device',
        });
        nativeModule.emitChunk({
          requestId,
          chunk: 'ignore cloud leak',
          inferenceSource: 'in_cloud',
        });
        nativeModule.emitChunk({
          requestId,
          chunk: 'The brushless motor ',
          inferenceSource: 'on_device',
        });
        nativeModule.emitChunk({
          requestId,
          chunk: 'spins the propeller.',
          inferenceSource: 'on_device',
        });
        return {
          available: true,
          text: 'The brushless motor spins the propeller.',
          inferenceSource: 'on_device',
          runtime: 'android_gemini_nano',
          modelName: 'gemini-nano',
        };
      },
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'android_gemini_nano',
      unavailableModuleReason: 'Missing Android module.',
      readConfig: () => sampleConfig,
    });

    const chunks = [];
    const result = await runner({
      prompt: 'Combined fallback prompt',
      systemInstruction: 'Explain simply in everyday English.',
      structuredPrompt: '{"component":"Rear Right Brushless Motor"}',
      onChunk: (chunk) => chunks.push(chunk),
    });

    assert.deepEqual(result, {
      available: true,
      text: 'The brushless motor spins the propeller.',
      inferenceSource: 'on_device',
      runtime: 'android_gemini_nano',
    });
    assert.deepEqual(chunks, ['The brushless motor ', 'spins the propeller.']);
    assert.equal(capturedArgs.prompt, '{"component":"Rear Right Brushless Motor"}');
    assert.equal(capturedArgs.systemInstruction, 'Explain simply in everyday English.');
    assert.deepEqual(capturedArgs.config, sampleConfig);
    assert.equal(nativeModule.activeListenerCount, 0);
    assert.equal(nativeModule.removedCount, 1);
  });

  it('skips inference immediately when Gemini Nano is still downloading or unavailable', async () => {
    let generateCalled = false;
    const nativeModule = createMockNativeModule({
      availability: {
        available: false,
        status: 'downloading',
        runtime: 'android_gemini_nano',
        reason: 'On-device Gemini Nano model is still downloading.',
      },
      onGenerateOnDevice: async () => {
        generateCalled = true;
        return { available: false, reason: 'unexpected' };
      },
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'android_gemini_nano',
      unavailableModuleReason: 'Missing Android module.',
      readConfig: () => sampleConfig,
    });

    const result = await runner({ prompt: 'Explain the motor.' });
    assert.deepEqual(result, {
      available: false,
      reason: 'On-device Gemini Nano model is still downloading.',
    });
    assert.equal(generateCalled, false);
  });

  it('reports unavailability cleanly when the native module is absent (e.g. Expo Go)', async () => {
    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: null,
      runtime: 'android_gemini_nano',
      unavailableModuleReason: 'Requires an Android development build.',
      readConfig: () => sampleConfig,
    });

    const result = await runner({ prompt: 'Explain the motor.' });
    assert.deepEqual(result, {
      available: false,
      reason: 'Requires an Android development build.',
    });
  });

  it('rejects cloud-sourced responses from the on-device runner and cleans up listeners', async () => {
    const nativeModule = createMockNativeModule({
      onGenerateOnDevice: async () => ({
        available: true,
        text: 'Unexpected cloud response.',
        inferenceSource: 'in_cloud',
        runtime: 'firebase_ai_logic_cloud',
      }),
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'android_gemini_nano',
      unavailableModuleReason: 'Missing Android module.',
      readConfig: () => sampleConfig,
    });

    const result = await runner({ prompt: 'Explain the motor.', onChunk: () => {} });
    assert.equal(result.available, false);
    assert.equal(nativeModule.activeListenerCount, 0);
  });
});

describe('iOS Apple Foundation Models native runner', () => {
  it('streams on-device Apple Foundation Models responses and reports runtime', async () => {
    const nativeModule = createMockNativeModule({
      availability: {
        available: true,
        status: 'available',
        runtime: 'apple_foundation_models',
        reason: null,
      },
      onGenerateOnDevice: async (requestId) => {
        nativeModule.emitChunk({
          requestId,
          chunk: 'The servo arm ',
          inferenceSource: 'on_device',
        });
        nativeModule.emitChunk({
          requestId,
          chunk: 'moves the joint.',
          inferenceSource: 'on_device',
        });
        return {
          available: true,
          text: 'The servo arm moves the joint.',
          inferenceSource: 'on_device',
          runtime: 'apple_foundation_models',
          modelName: 'apple-foundation-model',
        };
      },
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'apple_foundation_models',
      unavailableModuleReason: 'Missing iOS module.',
      readConfig: () => sampleConfig,
    });

    const chunks = [];
    const result = await runner({
      prompt: 'Explain the servo arm.',
      onChunk: (chunk) => chunks.push(chunk),
    });

    assert.deepEqual(result, {
      available: true,
      text: 'The servo arm moves the joint.',
      inferenceSource: 'on_device',
      runtime: 'apple_foundation_models',
    });
    assert.deepEqual(chunks, ['The servo arm ', 'moves the joint.']);
    assert.equal(nativeModule.activeListenerCount, 0);
  });

  it('reports when Apple Intelligence is disabled or OS is unsupported', async () => {
    const nativeModule = createMockNativeModule({
      availability: {
        available: false,
        status: 'unavailable',
        runtime: 'apple_foundation_models',
        reason: 'Apple Intelligence is not enabled on this iOS device.',
      },
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'apple_foundation_models',
      unavailableModuleReason: 'Missing iOS module.',
      readConfig: () => sampleConfig,
    });

    const result = await runner({ prompt: 'Explain the servo arm.' });
    assert.deepEqual(result, {
      available: false,
      reason: 'Apple Intelligence is not enabled on this iOS device.',
    });
  });

  it('times out cleanly and removes listeners when native generation hangs', async () => {
    const nativeModule = createMockNativeModule({
      availability: {
        available: true,
        status: 'available',
        runtime: 'apple_foundation_models',
        reason: null,
      },
      onGenerateOnDevice: () => new Promise(() => {}),
    });

    const runner = createNativeFirebaseAiLogicLocalRunner({
      module: nativeModule,
      runtime: 'apple_foundation_models',
      unavailableModuleReason: 'Missing iOS module.',
      readConfig: () => sampleConfig,
      inferenceTimeoutMs: 25,
    });

    const result = await runner({ prompt: 'Explain the servo arm.', onChunk: () => {} });
    assert.equal(result.available, false);
    assert.match(result.reason, /timed out/i);
    assert.equal(nativeModule.activeListenerCount, 0);
  });
});

describe('Firebase AI Logic native cloud fallback runner', () => {
  it('returns Firebase AI Logic cloud output and streams cloud chunks', async () => {
    const nativeModule = createMockNativeModule({
      onGenerateCloud: async (requestId) => {
        nativeModule.emitChunk({
          requestId,
          chunk: 'The ESC regulates motor speed.',
          inferenceSource: 'in_cloud',
        });
        return {
          available: true,
          text: 'The ESC regulates motor speed.',
          inferenceSource: 'in_cloud',
          runtime: 'firebase_ai_logic_cloud',
          modelName: 'gemini-2.5-flash',
        };
      },
    });

    const runner = createNativeFirebaseAiLogicCloudRunner({
      module: nativeModule,
      readConfig: () => sampleConfig,
    });

    const chunks = [];
    const result = await runner({
      prompt: 'Explain the ESC.',
      systemInstruction: 'Be concise.',
      onChunk: (chunk) => chunks.push(chunk),
    });

    assert.deepEqual(result, {
      available: true,
      text: 'The ESC regulates motor speed.',
      providerName: 'Firebase AI Logic',
    });
    assert.deepEqual(chunks, ['The ESC regulates motor speed.']);
    assert.equal(nativeModule.activeListenerCount, 0);
  });

  it('degrades gracefully when cloud credentials or native module are missing', async () => {
    const absentRunner = createNativeFirebaseAiLogicCloudRunner({
      module: null,
      readConfig: () => sampleConfig,
    });
    assert.equal((await absentRunner({ prompt: 'Explain.' })).available, false);

    const unconfiguredModule = createMockNativeModule({
      onGenerateCloud: async () => ({
        available: false,
        reason: 'Firebase AI Logic cloud credentials are not configured.',
      }),
    });
    const unconfiguredRunner = createNativeFirebaseAiLogicCloudRunner({
      module: unconfiguredModule,
      readConfig: () => sampleConfig,
    });
    assert.deepEqual(await unconfiguredRunner({ prompt: 'Explain.' }), {
      available: false,
      reason: 'Firebase AI Logic cloud credentials are not configured.',
    });
  });
});

describe('withFirebaseAiLogicMinSdk Expo config plugin', () => {
  async function applyPlugin(gradleProperties) {
    const config = withFirebaseAiLogicMinSdk({ name: 'zappd', slug: 'zappd' });
    const mod = config.mods.android.gradleProperties;
    const result = await mod({ modResults: [...gradleProperties] });
    return result.modResults;
  }

  it('adds android.minSdkVersion=26 when absent', async () => {
    const props = await applyPlugin([]);
    assert.deepEqual(props, [{ type: 'property', key: 'android.minSdkVersion', value: '26' }]);
  });

  it('raises android.minSdkVersion below 26 to 26 and preserves higher versions', async () => {
    const raised = await applyPlugin([
      { type: 'property', key: 'android.minSdkVersion', value: '24' },
    ]);
    assert.deepEqual(raised, [{ type: 'property', key: 'android.minSdkVersion', value: '26' }]);

    const preserved = await applyPlugin([
      { type: 'property', key: 'android.minSdkVersion', value: '28' },
    ]);
    assert.deepEqual(preserved, [{ type: 'property', key: 'android.minSdkVersion', value: '28' }]);
  });
});
