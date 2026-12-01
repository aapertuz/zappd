import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import {
  DEFAULT_FIREBASE_AI_CLOUD_MODEL,
  buildNativeFirebaseAiConfig,
} from '../firebaseAiLogicContract.ts';
import {
  createNativeFirebaseAiLogicCloudRunner,
  createNativeFirebaseAiLogicLocalRunner,
} from '../firebaseAiLogicNative.ts';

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
  it('uses the default cloud model and strips blank Firebase options', () => {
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
    });
  });

  it('honors an explicit cloud model override', () => {
    const config = buildNativeFirebaseAiConfig(
      { projectId: 'zappd-7e788' },
      ' gemini-2.5-flash-lite ',
    );
    assert.equal(config.cloudModelName, 'gemini-2.5-flash-lite');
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
