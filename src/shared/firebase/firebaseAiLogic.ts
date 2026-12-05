import {
  AgentPlatformBackend,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type Part,
  ResponseModality,
  getAI,
  getGenerativeModel,
} from 'firebase/ai';

import { ensurePlayableAudioPayload } from './firebaseAiAudio';
import {
  DEFAULT_FIREBASE_AI_CLOUD_LOCATION,
  DEFAULT_FIREBASE_AI_TTS_MODEL,
  type FirebaseAiLogicCloudRunner,
  type FirebaseAiMultimodalRunner,
  type FirebaseAiSpeechSynthesisRunner,
  type LocalInferenceRunner,
  buildNativeFirebaseAiConfig,
  withTimeout,
} from './firebaseAiLogicContract';
import {
  DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
  FIREBASE_AI_PROVIDER_NAME,
  runFirebaseAiRequest,
} from './firebaseAiRequest';
import { FIREBASE_EMULATOR_CONFIG, ensureFirebaseAppCheck, getFirebaseApp } from './firebaseClient';

export { DEFAULT_FIREBASE_AI_TTS_MODEL } from './firebaseAiLogicContract';

export type {
  FirebaseAiLogicCloudInput,
  FirebaseAiLogicCloudResult,
  FirebaseAiLogicCloudRunner,
  FirebaseAiMultimodalAudioInput,
  FirebaseAiMultimodalInput,
  FirebaseAiMultimodalResult,
  FirebaseAiMultimodalRunner,
  FirebaseAiSpeechSynthesisInput,
  FirebaseAiSpeechSynthesisResult,
  FirebaseAiSpeechSynthesisRunner,
  LocalInferenceInput,
  LocalInferenceModelRuntime,
  LocalInferenceResult,
  LocalInferenceRunner,
} from './firebaseAiLogicContract';

const ON_DEVICE_AVAILABILITY_TIMEOUT_MS = 1000;
const ON_DEVICE_STREAM_START_TIMEOUT_MS = 8000;
const READY_AVAILABILITY_STATES = new Set(['available', 'readily']);

type BrowserLanguageModelApi = {
  readonly availability?: (options?: {
    readonly expectedInputs?: readonly { readonly type: string }[];
  }) => Promise<unknown>;
};

function readBrowserLanguageModel(): BrowserLanguageModelApi | null {
  if (typeof window === 'undefined' || !('LanguageModel' in window)) return null;
  const candidate: unknown = Reflect.get(window, 'LanguageModel');
  if (candidate === null || (typeof candidate !== 'object' && typeof candidate !== 'function')) {
    return null;
  }
  const availability: unknown = Reflect.get(candidate, 'availability');
  if (typeof availability === 'function') {
    return {
      availability: (options) => Promise.resolve(Reflect.apply(availability, candidate, [options])),
    };
  }
  return {};
}

async function isOnDeviceModelReady(api: BrowserLanguageModelApi): Promise<boolean> {
  if (typeof api.availability !== 'function') return true;
  try {
    const status = await withTimeout(
      api.availability({ expectedInputs: [{ type: 'text' }] }),
      ON_DEVICE_AVAILABILITY_TIMEOUT_MS,
    );
    return typeof status === 'string' && READY_AVAILABILITY_STATES.has(status);
  } catch {
    return false;
  }
}

export function createFirebaseAiLogicLocalRunner(): LocalInferenceRunner {
  return async ({ prompt, onChunk }) => {
    const languageModel = readBrowserLanguageModel();
    if (languageModel === null) {
      return { available: false, reason: 'On-device AI is unavailable in this runtime.' };
    }
    if (!(await isOnDeviceModelReady(languageModel))) {
      return { available: false, reason: 'On-device AI model is not ready yet.' };
    }

    try {
      const app = getFirebaseApp();
      ensureFirebaseAppCheck(app);
      const ai = getAI(app, { backend: new GoogleAIBackend() });
      const model = getGenerativeModel(ai, {
        mode: InferenceMode.ONLY_ON_DEVICE,
        onDeviceParams: { createOptions: { expectedInputs: [{ type: 'text' }] } },
      });
      const streamResult = await withTimeout(
        model.generateContentStream(prompt),
        ON_DEVICE_STREAM_START_TIMEOUT_MS,
      );
      if (streamResult === null) {
        return { available: false, reason: 'On-device AI model timed out.' };
      }
      const { stream, response } = streamResult;
      const finalResponse = response.then(
        (value) => value,
        () => null,
      );

      for await (const chunk of stream) {
        if (chunk.inferenceSource === InferenceSource.ON_DEVICE) {
          const text = chunk.text();
          if (text.length > 0) onChunk?.(text);
        }
      }

      const result = await finalResponse;
      if (result?.inferenceSource === InferenceSource.ON_DEVICE) {
        return {
          available: true,
          text: result.text(),
          inferenceSource: 'on_device',
          runtime: 'chrome_prompt_api',
        };
      }
    } catch {
      return { available: false, reason: 'The on-device model could not generate a response.' };
    }
    return { available: false, reason: 'The on-device model did not return a response.' };
  };
}

export function createFirebaseAiLogicCloudRunner(): FirebaseAiLogicCloudRunner {
  return async () => ({
    available: false,
    reason: 'Firebase AI Logic native cloud fallback is unavailable in this runtime.',
  });
}

function getFirebaseCloudAI() {
  const app = getFirebaseApp();
  const config = buildNativeFirebaseAiConfig(app.options);
  if (
    !config.apiKey ||
    !config.appId ||
    !config.projectId ||
    config.apiKey === 'local-emulator-api-key' ||
    config.appId === FIREBASE_EMULATOR_CONFIG.projectId ||
    config.projectId === FIREBASE_EMULATOR_CONFIG.projectId
  ) {
    return null;
  }

  ensureFirebaseAppCheck(app);
  const backend =
    config.cloudBackend === 'google_ai'
      ? new GoogleAIBackend()
      : new AgentPlatformBackend(config.cloudLocation ?? DEFAULT_FIREBASE_AI_CLOUD_LOCATION);
  return { ai: getAI(app, { backend }), config };
}

export function createFirebaseAiLogicMultimodalRunner(): FirebaseAiMultimodalRunner {
  return ({
    prompt,
    systemInstruction,
    audio,
    responseMimeType,
    responseJsonSchema,
    signal,
    onChunk,
  }) =>
    runFirebaseAiRequest(
      signal,
      DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
      'Firebase AI Logic multimodal generation failed.',
      async (requestSignal) => {
        const cloud = getFirebaseCloudAI();
        if (cloud === null) {
          return {
            available: false,
            reason: 'Firebase AI Logic cloud credentials are not configured.',
          } as const;
        }
        const modelName = cloud.config.cloudModelName;
        const model = getGenerativeModel(cloud.ai, {
          model: modelName,
          systemInstruction,
          generationConfig: {
            responseMimeType:
              responseJsonSchema === undefined ? responseMimeType : 'application/json',
            responseJsonSchema,
          },
        });
        const parts: Part[] = [];
        if (audio !== undefined) {
          parts.push({
            type: 'inlineData',
            inlineData: { mimeType: audio.mimeType, data: audio.dataBase64 },
          });
        }
        parts.push({ type: 'text', text: prompt });

        const { stream, response } = await model.generateContentStream(parts, {
          signal: requestSignal,
        });
        const finalResponse = response.catch(() => null);
        for await (const chunk of stream) {
          if (requestSignal.aborted) break;
          const delta = chunk.text();
          if (delta.length > 0) onChunk?.(delta);
        }

        const text = (await finalResponse)?.text().trim();
        if (!text) {
          return {
            available: false,
            reason: 'Firebase AI Logic did not return a response.',
          } as const;
        }
        return {
          available: true,
          text,
          providerName: FIREBASE_AI_PROVIDER_NAME,
          modelName,
        } as const;
      },
    );
}

export function createFirebaseAiLogicSpeechRunner(): FirebaseAiSpeechSynthesisRunner {
  return ({ text, voiceName, signal }) =>
    runFirebaseAiRequest(
      signal,
      DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS,
      'Firebase AI Logic speech synthesis failed.',
      async (requestSignal) => {
        const cloud = getFirebaseCloudAI();
        if (cloud === null) {
          return {
            available: false,
            reason: 'Firebase AI Logic cloud credentials are not configured.',
          } as const;
        }
        const modelName = cloud.config.ttsModelName ?? DEFAULT_FIREBASE_AI_TTS_MODEL;
        const model = getGenerativeModel(cloud.ai, {
          model: modelName,
          generationConfig: {
            responseModalities: [ResponseModality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName ?? 'Kore' } },
            },
          },
        });
        const { response } = await model.generateContent(text, { signal: requestSignal });
        for (const candidate of response.candidates ?? []) {
          for (const part of candidate.content?.parts ?? []) {
            const audio = 'inlineData' in part ? part.inlineData : undefined;
            if (audio?.data && audio.mimeType.toLowerCase().startsWith('audio/')) {
              return {
                available: true,
                ...ensurePlayableAudioPayload(audio.data, audio.mimeType),
                modelName,
              } as const;
            }
          }
        }
        return {
          available: false,
          reason: 'Firebase AI Logic did not return speech audio.',
        } as const;
      },
    );
}
