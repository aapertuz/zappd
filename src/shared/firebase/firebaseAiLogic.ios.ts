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

function getIosFirebaseAiModule(): NativeFirebaseAiModule | null {
  return requireOptionalNativeModule<NativeFirebaseAiModule>('ZappdFirebaseAi');
}

export function createFirebaseAiLogicLocalRunner(): LocalInferenceRunner {
  return createNativeFirebaseAiLogicLocalRunner({
    module: getIosFirebaseAiModule(),
    runtime: 'apple_foundation_models',
    unavailableModuleReason:
      'On-device Apple Foundation Models require an iOS development build with ZappdFirebaseAi.',
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicCloudRunner(): FirebaseAiLogicCloudRunner {
  return createNativeFirebaseAiLogicCloudRunner({
    module: getIosFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicMultimodalRunner(): FirebaseAiMultimodalRunner {
  return createNativeFirebaseAiLogicMultimodalRunner({
    module: getIosFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}

export function createFirebaseAiLogicSpeechRunner(): FirebaseAiSpeechSynthesisRunner {
  return createNativeFirebaseAiLogicSpeechRunner({
    module: getIosFirebaseAiModule(),
    readConfig: () => buildNativeFirebaseAiConfig(getFirebaseApp().options),
  });
}
