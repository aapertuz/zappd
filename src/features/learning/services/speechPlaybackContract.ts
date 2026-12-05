import { type FirebaseAiSpeechSynthesisResult } from '@/shared/firebase';

export type BeatAudio = Extract<FirebaseAiSpeechSynthesisResult, { available: true }>;

export type BeatSpeechInput = {
  readonly text: string;
  readonly prefetchedAudio?: BeatAudio;
  readonly signal: AbortSignal;
  readonly onProgress: (fraction: number) => void;
  readonly reducedMotion: boolean;
};

export type BeatSpeechController = {
  readonly playBeat: (input: BeatSpeechInput) => Promise<void>;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
};

export type SpeechTransport = {
  readonly pause?: () => void;
  readonly resume?: () => void;
  readonly stop: () => void;
};

export type SpeechRun = {
  readonly signal: AbortSignal;
  readonly report: (fraction: number) => void;
  readonly attach: (transport: SpeechTransport) => void;
  readonly isPaused: () => boolean;
};
