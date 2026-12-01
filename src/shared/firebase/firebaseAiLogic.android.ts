import { requireOptionalNativeModule } from 'expo';

import {
  type FirebaseAiLogicCloudRunner,
  type LocalInferenceRunner,
  type NativeFirebaseAiModule,
  buildNativeFirebaseAiConfig,
} from './firebaseAiLogicContract';
import {
  createNativeFirebaseAiLogicCloudRunner,
  createNativeFirebaseAiLogicLocalRunner,
} from './firebaseAiLogicNative';
import { getFirebaseApp } from './firebaseClient';

export type {
  FirebaseAiLogicCloudInput,
  FirebaseAiLogicCloudResult,
  FirebaseAiLogicCloudRunner,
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
