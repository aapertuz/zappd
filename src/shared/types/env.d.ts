/// <reference types="expo/types" />

declare namespace NodeJS {
  interface ProcessEnv {
    readonly EXPO_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY?: string;
    readonly EXPO_PUBLIC_FIREBASE_APP_CHECK_DEBUG_TOKEN?: string;
    readonly EXPO_PUBLIC_FIREBASE_AI_TTS_MODEL?: string;
  }
}

declare module '*.png' {
  const asset: number;
  export default asset;
}

declare module '*.jpg' {
  const asset: number;
  export default asset;
}

declare module '*.jpeg' {
  const asset: number;
  export default asset;
}

declare module '*.webp' {
  const asset: number;
  export default asset;
}

declare module '*.gif' {
  const asset: number;
  export default asset;
}

declare module '*.svg' {
  const asset: number;
  export default asset;
}

declare module '*.xml' {
  const asset: number;
  export default asset;
}
