import { type FirebaseOptions } from 'firebase/app';

export type LocalInferenceModelRuntime =
  'chrome_prompt_api' | 'android_gemini_nano' | 'apple_foundation_models';

export type LocalInferenceResult =
  | {
      readonly available: true;
      readonly text: string;
      readonly inferenceSource: 'on_device';
      readonly runtime?: LocalInferenceModelRuntime;
    }
  | { readonly available: false; readonly reason: string };

export type LocalInferenceInput = {
  readonly prompt: string;
  readonly systemInstruction?: string;
  readonly structuredPrompt?: string;
  readonly onChunk?: (chunk: string) => void;
};

export type LocalInferenceRunner = (input: LocalInferenceInput) => Promise<LocalInferenceResult>;

export type FirebaseAiLogicCloudInput = {
  readonly prompt: string;
  readonly systemInstruction?: string;
  readonly onChunk?: (chunk: string) => void;
};

export type FirebaseAiLogicCloudResult =
  | { readonly available: true; readonly text: string; readonly providerName: string }
  | { readonly available: false; readonly reason: string };

export type FirebaseAiLogicCloudRunner = (
  input: FirebaseAiLogicCloudInput,
) => Promise<FirebaseAiLogicCloudResult>;

export type FirebaseAiMultimodalAudioInput = {
  readonly dataBase64: string;
  readonly mimeType: string;
};

export type FirebaseAiMultimodalInput = {
  readonly prompt: string;
  readonly systemInstruction?: string;
  readonly audio?: FirebaseAiMultimodalAudioInput;
  readonly responseMimeType?: 'application/json' | 'text/plain';
  readonly responseJsonSchema?: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly onChunk?: (chunk: string) => void;
};

export type FirebaseAiMultimodalResult =
  | {
      readonly available: true;
      readonly text: string;
      readonly providerName: string;
      readonly modelName?: string;
    }
  | { readonly available: false; readonly reason: string };

export type FirebaseAiMultimodalRunner = (
  input: FirebaseAiMultimodalInput,
) => Promise<FirebaseAiMultimodalResult>;

export type FirebaseAiSpeechSynthesisInput = {
  readonly text: string;
  readonly voiceName?: string;
  readonly signal?: AbortSignal;
};

export type FirebaseAiSpeechSynthesisResult =
  | {
      readonly available: true;
      readonly audioBase64: string;
      readonly mimeType: string;
      readonly modelName: string;
    }
  | { readonly available: false; readonly reason: string };

export type FirebaseAiSpeechSynthesisRunner = (
  input: FirebaseAiSpeechSynthesisInput,
) => Promise<FirebaseAiSpeechSynthesisResult>;

export type FirebaseAiCloudBackend = 'agent_platform' | 'google_ai';

export type NativeFirebaseAiConfig = {
  readonly projectId?: string;
  readonly apiKey?: string;
  readonly appId?: string;
  readonly storageBucket?: string;
  readonly messagingSenderId?: string;
  readonly cloudModelName: string;
  readonly ttsModelName?: string;
  readonly cloudBackend?: FirebaseAiCloudBackend;
  readonly cloudLocation?: string;
  readonly responseJsonSchema?: string;
};

export type NativeFirebaseAiAvailabilityStatus =
  'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';

export type NativeFirebaseAiAvailability = {
  readonly available: boolean;
  readonly status: NativeFirebaseAiAvailabilityStatus;
  readonly runtime: LocalInferenceModelRuntime;
  readonly reason: string | null;
};

export type NativeFirebaseAiChunkEvent = {
  readonly requestId: string;
  readonly chunk: string;
  readonly inferenceSource: 'on_device' | 'in_cloud';
};

export type NativeFirebaseAiResult =
  | {
      readonly available: true;
      readonly text: string;
      readonly inferenceSource: 'on_device' | 'in_cloud';
      readonly runtime: LocalInferenceModelRuntime | 'firebase_ai_logic_cloud';
      readonly modelName?: string;
    }
  | { readonly available: false; readonly reason: string };

export type NativeFirebaseAiSubscription = {
  readonly remove: () => void;
};

export type NativeFirebaseAiSpeechResult = FirebaseAiSpeechSynthesisResult;

export type NativeFirebaseAiModule = {
  checkOnDeviceAvailability(config: NativeFirebaseAiConfig): Promise<NativeFirebaseAiAvailability>;
  generateOnDeviceContent(
    requestId: string,
    prompt: string,
    systemInstruction: string | null,
    config: NativeFirebaseAiConfig,
  ): Promise<NativeFirebaseAiResult>;
  generateCloudContent(
    requestId: string,
    prompt: string,
    systemInstruction: string | null,
    config: NativeFirebaseAiConfig,
  ): Promise<NativeFirebaseAiResult>;
  generateMultimodalContent?(
    requestId: string,
    prompt: string,
    systemInstruction: string | null,
    audioBase64: string | null,
    audioMimeType: string | null,
    responseMimeType: string | null,
    config: NativeFirebaseAiConfig,
  ): Promise<NativeFirebaseAiResult>;
  synthesizeSpeechAudio?(
    requestId: string,
    text: string,
    voiceName: string | null,
    config: NativeFirebaseAiConfig,
  ): Promise<NativeFirebaseAiSpeechResult>;
  addListener(
    eventName: 'onInferenceChunk',
    listener: (event: NativeFirebaseAiChunkEvent) => void,
  ): NativeFirebaseAiSubscription;
};

export const DEFAULT_FIREBASE_AI_CLOUD_MODEL = 'gemini-3.8-flash';
export const DEFAULT_FIREBASE_AI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const DEFAULT_FIREBASE_AI_CLOUD_BACKEND: FirebaseAiCloudBackend = 'agent_platform';
export const DEFAULT_FIREBASE_AI_CLOUD_LOCATION = 'global';

function readTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}

function resolveCloudBackend(value: string | undefined): FirebaseAiCloudBackend {
  return readTrimmed(value)?.toLowerCase() === 'google_ai'
    ? 'google_ai'
    : DEFAULT_FIREBASE_AI_CLOUD_BACKEND;
}

export function buildNativeFirebaseAiConfig(
  options: FirebaseOptions,
  cloudModelOverride = process.env.EXPO_PUBLIC_FIREBASE_AI_CLOUD_MODEL,
): NativeFirebaseAiConfig {
  const projectId = readTrimmed(options.projectId);
  const apiKey = readTrimmed(options.apiKey);
  const appId = readTrimmed(options.appId);
  const storageBucket = readTrimmed(options.storageBucket);
  const messagingSenderId = readTrimmed(options.messagingSenderId);
  const cloudModelName = readTrimmed(cloudModelOverride) ?? DEFAULT_FIREBASE_AI_CLOUD_MODEL;
  const cloudBackend = resolveCloudBackend(process.env.EXPO_PUBLIC_FIREBASE_AI_BACKEND);
  const cloudLocation =
    readTrimmed(process.env.EXPO_PUBLIC_FIREBASE_AI_LOCATION) ?? DEFAULT_FIREBASE_AI_CLOUD_LOCATION;

  return {
    ...(projectId !== undefined ? { projectId } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(appId !== undefined ? { appId } : {}),
    ...(storageBucket !== undefined ? { storageBucket } : {}),
    ...(messagingSenderId !== undefined ? { messagingSenderId } : {}),
    cloudModelName,
    ttsModelName:
      readTrimmed(process.env.EXPO_PUBLIC_FIREBASE_AI_TTS_MODEL) ?? DEFAULT_FIREBASE_AI_TTS_MODEL,
    cloudBackend,
    cloudLocation,
  };
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
