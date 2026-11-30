import {
  type FirebaseAiLogicCloudRunner,
  type FirebaseAiMultimodalResult,
  type FirebaseAiMultimodalRunner,
  type FirebaseAiSpeechSynthesisRunner,
  type LocalInferenceModelRuntime,
  type LocalInferenceRunner,
  type NativeFirebaseAiConfig,
  type NativeFirebaseAiModule,
  type NativeFirebaseAiSubscription,
  withTimeout,
} from './firebaseAiLogicContract';
import {
  DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
  FIREBASE_AI_PROVIDER_NAME,
  runFirebaseAiRequest,
} from './firebaseAiRequest';

const DEFAULT_AVAILABILITY_TIMEOUT_MS = 1500;
const DEFAULT_ON_DEVICE_INFERENCE_TIMEOUT_MS = 15000;
const DEFAULT_CLOUD_INFERENCE_TIMEOUT_MS = 20000;

let nextNativeRequestSequence = 1;

function createRequestId(prefix: string): string {
  const id = nextNativeRequestSequence;
  nextNativeRequestSequence += 1;
  return `${prefix}_${id}`;
}

function runtimeDisplayName(runtime: LocalInferenceModelRuntime): string {
  switch (runtime) {
    case 'android_gemini_nano':
      return 'On-device Gemini Nano';
    case 'apple_foundation_models':
      return 'On-device Apple Foundation Models';
    case 'chrome_prompt_api':
      return 'On-device AI';
  }
}

export function createNativeFirebaseAiLogicLocalRunner({
  module,
  runtime,
  unavailableModuleReason,
  readConfig,
  availabilityTimeoutMs = DEFAULT_AVAILABILITY_TIMEOUT_MS,
  inferenceTimeoutMs = DEFAULT_ON_DEVICE_INFERENCE_TIMEOUT_MS,
}: {
  readonly module: NativeFirebaseAiModule | null;
  readonly runtime: LocalInferenceModelRuntime;
  readonly unavailableModuleReason: string;
  readonly readConfig: () => NativeFirebaseAiConfig;
  readonly availabilityTimeoutMs?: number;
  readonly inferenceTimeoutMs?: number;
}): LocalInferenceRunner {
  const label = runtimeDisplayName(runtime);

  return async ({ prompt, systemInstruction, structuredPrompt, onChunk }) => {
    if (module === null) {
      return { available: false, reason: unavailableModuleReason };
    }

    const config = readConfig();
    try {
      const availability = await withTimeout(
        module.checkOnDeviceAvailability(config),
        availabilityTimeoutMs,
      );
      if (availability === null) {
        return { available: false, reason: `${label} availability check timed out.` };
      }
      if (!availability.available) {
        return {
          available: false,
          reason: availability.reason ?? `${label} is not ready yet.`,
        };
      }
    } catch {
      return { available: false, reason: `${label} availability check failed.` };
    }

    const requestId = createRequestId(runtime);
    let subscription: NativeFirebaseAiSubscription | null = null;
    if (onChunk !== undefined) {
      subscription = module.addListener('onInferenceChunk', (event) => {
        if (
          event.requestId === requestId &&
          event.inferenceSource === 'on_device' &&
          event.chunk.length > 0
        ) {
          onChunk(event.chunk);
        }
      });
    }

    try {
      const effectivePrompt =
        systemInstruction !== undefined && structuredPrompt !== undefined
          ? structuredPrompt
          : prompt;
      const effectiveSystemInstruction = systemInstruction ?? null;
      const result = await withTimeout(
        module.generateOnDeviceContent(
          requestId,
          effectivePrompt,
          effectiveSystemInstruction,
          config,
        ),
        inferenceTimeoutMs,
      );
      if (result === null) {
        return { available: false, reason: `${label} timed out.` };
      }
      if (!result.available) {
        return { available: false, reason: result.reason };
      }
      const trimmedText = result.text.trim();
      if (result.inferenceSource !== 'on_device' || trimmedText.length === 0) {
        return { available: false, reason: `${label} did not return a response.` };
      }
      return {
        available: true,
        text: trimmedText,
        inferenceSource: 'on_device',
        runtime,
      };
    } catch {
      return { available: false, reason: `${label} could not generate a response.` };
    } finally {
      subscription?.remove();
    }
  };
}

export function createNativeFirebaseAiLogicCloudRunner({
  module,
  readConfig,
  inferenceTimeoutMs = DEFAULT_CLOUD_INFERENCE_TIMEOUT_MS,
}: {
  readonly module: NativeFirebaseAiModule | null;
  readonly readConfig: () => NativeFirebaseAiConfig;
  readonly inferenceTimeoutMs?: number;
}): FirebaseAiLogicCloudRunner {
  return async ({ prompt, systemInstruction, onChunk }) => {
    if (module === null) {
      return {
        available: false,
        reason: 'Firebase AI Logic native module is unavailable in this build.',
      };
    }

    const config = readConfig();
    const requestId = createRequestId('firebase_cloud');
    let subscription: NativeFirebaseAiSubscription | null = null;
    if (onChunk !== undefined) {
      subscription = module.addListener('onInferenceChunk', (event) => {
        if (
          event.requestId === requestId &&
          event.inferenceSource === 'in_cloud' &&
          event.chunk.length > 0
        ) {
          onChunk(event.chunk);
        }
      });
    }

    try {
      const result = await withTimeout(
        module.generateCloudContent(requestId, prompt, systemInstruction ?? null, config),
        inferenceTimeoutMs,
      );
      if (result === null) {
        return { available: false, reason: 'Firebase AI Logic cloud request timed out.' };
      }
      if (!result.available) {
        return { available: false, reason: result.reason };
      }
      const trimmedText = result.text.trim();
      if (result.inferenceSource !== 'in_cloud' || trimmedText.length === 0) {
        return {
          available: false,
          reason: 'Firebase AI Logic cloud model did not return a response.',
        };
      }
      return {
        available: true,
        text: trimmedText,
        providerName: 'Firebase AI Logic',
      };
    } catch {
      return { available: false, reason: 'Firebase AI Logic cloud inference failed.' };
    } finally {
      subscription?.remove();
    }
  };
}

type NativeFirebaseAiRunnerOptions = {
  readonly module: NativeFirebaseAiModule | null;
  readonly readConfig: () => NativeFirebaseAiConfig;
  readonly inferenceTimeoutMs?: number;
};

export function createNativeFirebaseAiLogicMultimodalRunner({
  module,
  readConfig,
  inferenceTimeoutMs = DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
}: NativeFirebaseAiRunnerOptions): FirebaseAiMultimodalRunner {
  const generate = module?.generateMultimodalContent?.bind(module);
  return ({
    prompt,
    systemInstruction,
    audio,
    responseMimeType,
    responseJsonSchema,
    signal,
    onChunk,
  }) => {
    if (module === null || generate === undefined) {
      return Promise.resolve({
        available: false,
        reason: 'Firebase AI Logic multimodal generation is unavailable in this build.',
      });
    }

    let subscription: NativeFirebaseAiSubscription | undefined;
    return runFirebaseAiRequest<FirebaseAiMultimodalResult>(
      signal,
      inferenceTimeoutMs,
      'Firebase AI Logic multimodal generation failed.',
      async (requestSignal) => {
        const config = readConfig();
        const requestId = createRequestId('firebase_multimodal');
        const schema =
          responseJsonSchema === undefined ? undefined : JSON.stringify(responseJsonSchema);
        if (onChunk !== undefined) {
          subscription = module.addListener('onInferenceChunk', (event) => {
            if (
              !requestSignal.aborted &&
              event.requestId === requestId &&
              event.inferenceSource === 'in_cloud' &&
              event.chunk.length > 0
            ) {
              onChunk(event.chunk);
            }
          });
        }

        const result = await generate(
          requestId,
          prompt,
          systemInstruction ?? null,
          audio?.dataBase64 ?? null,
          audio?.mimeType ?? null,
          schema === undefined ? (responseMimeType ?? null) : 'application/json',
          schema === undefined ? config : { ...config, responseJsonSchema: schema },
        );
        if (!result.available) return result;
        const text = result.text.trim();
        if (result.inferenceSource !== 'in_cloud' || text.length === 0) {
          return { available: false, reason: 'Firebase AI Logic did not return a response.' };
        }
        return {
          available: true,
          text,
          providerName: FIREBASE_AI_PROVIDER_NAME,
          ...(result.modelName === undefined ? {} : { modelName: result.modelName }),
        };
      },
    ).finally(() => subscription?.remove());
  };
}

export function createNativeFirebaseAiLogicSpeechRunner({
  module,
  readConfig,
  inferenceTimeoutMs = DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
}: NativeFirebaseAiRunnerOptions): FirebaseAiSpeechSynthesisRunner {
  const synthesize = module?.synthesizeSpeechAudio?.bind(module);
  return ({ text, voiceName, signal }) => {
    if (synthesize === undefined) {
      return Promise.resolve({
        available: false,
        reason: 'Firebase AI Logic speech synthesis is unavailable in this build.',
      });
    }

    return runFirebaseAiRequest(
      signal,
      inferenceTimeoutMs,
      'Firebase AI Logic speech synthesis failed.',
      () => synthesize(createRequestId('firebase_speech'), text, voiceName ?? null, readConfig()),
    );
  };
}
