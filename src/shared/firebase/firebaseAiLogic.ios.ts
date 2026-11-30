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
