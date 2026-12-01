import { type FirebaseAiMultimodalAudioInput } from '@/shared/firebase';

export type CapturedVoiceAudio = FirebaseAiMultimodalAudioInput;

export type VoiceCaptureSession = {
  readonly finish: () => Promise<CapturedVoiceAudio>;
  readonly cancel: () => Promise<void>;
};

export type CreateVoiceCaptureSession = (signal: AbortSignal) => Promise<VoiceCaptureSession>;
