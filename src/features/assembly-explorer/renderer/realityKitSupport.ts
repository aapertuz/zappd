import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export const supportsRealityKitAssembly =
  Platform.OS === 'ios' &&
  Number.parseInt(String(Platform.Version), 10) >= 18 &&
  requireOptionalNativeModule('ZappdRealityKit') !== null;
