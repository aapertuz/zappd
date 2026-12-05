import { requireOptionalNativeModule } from 'expo';

import {
  type FirebaseAiLogicCloudRunner,
  type FirebaseAiMultimodalRunner,
  type FirebaseAiSpeechSynthesisRunner,
  type LocalInferenceRunner,
  type NativeFirebaseAiModule,
  buildNativeFirebaseAiConfig,
} from './firebaseAiLogicContract';
import {
  createNativeFirebaseAiLogicCloudRunner,
  createNativeFirebaseAiLogicLocalRunner,
  createNativeFirebaseAiLogicMultimodalRunner,
  createNativeFirebaseAiLogicSpeechRunner,
} from './firebaseAiLogicNative';
import { getFirebaseApp } from './firebaseClient';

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

function getAndroidFirebaseAiModule(): NativeFirebaseAiModule | null {
  return requireOptionalNativeModule<NativeFirebaseAiModule>('ZappdFirebaseAi');
}

export function createFirebaseAiLogicLocalRunner(): LocalInferenceRunner {
  return createNativeFirebaseAiLogicLocalRunner({
    module: getAndroidFirebaseAiModule(),
    runtime: 'android_gemini_nano',
    unavailableModuleReason:
      'On-device Gemini Nano requires an Android development build with ZappdFirebaseAi.',
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicCloudRunner(): FirebaseAiLogicCloudRunner {
  return createNativeFirebaseAiLogicCloudRunner({
    module: getAndroidFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicMultimodalRunner(): FirebaseAiMultimodalRunner {
  return createNativeFirebaseAiLogicMultimodalRunner({
    module: getAndroidFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicSpeechRunner(): FirebaseAiSpeechSynthesisRunner {
  return createNativeFirebaseAiLogicSpeechRunner({
    module: getAndroidFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}
