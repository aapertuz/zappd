import {
  type LearningInferenceSource,
  type WhiteboardBeat,
  type WhiteboardMark,
} from '@/shared/domain';

export type WhiteboardInferenceSource = 'firebase_ai_logic' | LearningInferenceSource;

export type WhiteboardSessionState = {
  readonly activeRequestId: number | null;
  readonly nextRequestId: number;
  readonly recordingState: 'idle' | 'recording' | 'submitting';
  readonly recordingStartedAtMs: number | null;
  readonly generationState: 'idle' | 'streaming' | 'complete' | 'error';
  readonly playbackState:
    'idle' | 'preparing' | 'speaking' | 'paused' | 'completed' | 'interrupted';
  readonly title: string;
  readonly userQuestion: string;
  readonly beats: readonly WhiteboardBeat[];
  readonly activeBeatIndex: number;
  readonly beatProgress: number;
  readonly finishedBeatCount: number;
  readonly visibleMarks: readonly WhiteboardMark[];
  readonly releasedKeys: ReadonlySet<string>;
  readonly completedTranscript: string;
  readonly activeLine: string;
  readonly spokenTranscript: string;
  readonly inferenceSource: WhiteboardInferenceSource | null;
  readonly errorMessage: string | null;
};

type RequestAction = { readonly requestId: number } & (
  | { readonly type: 'admitBeat'; readonly beat: WhiteboardBeat; readonly beatIndex: number }
  | {
      readonly type: 'completeGeneration';
      readonly title?: string;
      readonly transcriptQuestion?: string;
      readonly inferenceSource?: WhiteboardInferenceSource;
    }
  | { readonly type: 'restartGeneration' }
  | { readonly type: 'failRequest'; readonly message: string }
  | { readonly type: 'setPlaybackPreparing'; readonly beatIndex: number }
  | {
      readonly type: 'advancePlaybackProgress';
      readonly beatIndex: number;
      readonly fraction: number;
    }
  | { readonly type: 'finishBeat'; readonly beatIndex: number }
  | { readonly type: 'completePlayback' }
);

export type WhiteboardSessionAction =
  | RequestAction
  | { readonly type: 'startRecording'; readonly startedAtMs: number }
  | { readonly type: 'cancelRecording' }
  | { readonly type: 'submitPrompt'; readonly question: string }
  | { readonly type: 'pausePlayback' }
  | { readonly type: 'resumePlayback' }
  | { readonly type: 'clearWhiteboard' }
  | { readonly type: 'resetForAssemblyChange' };

export const INITIAL_WHITEBOARD_SESSION_STATE: WhiteboardSessionState = {
  activeRequestId: null,
  nextRequestId: 1,
  recordingState: 'idle',
  recordingStartedAtMs: null,
  generationState: 'idle',
  playbackState: 'idle',
  title: '',
  userQuestion: '',
  beats: [],
  activeBeatIndex: -1,
  beatProgress: 0,
  finishedBeatCount: 0,
  visibleMarks: [],
  releasedKeys: new Set(),
  completedTranscript: '',
  activeLine: '',
  spokenTranscript: '',
  inferenceSource: null,
  errorMessage: null,
};

export function isClearWhiteboardVisible(state: WhiteboardSessionState): boolean {
  return (
    state.recordingState === 'idle' &&
    state.generationState === 'complete' &&
    state.playbackState === 'completed' &&
    (state.visibleMarks.length > 0 ||
      state.completedTranscript.length > 0 ||
      state.spokenTranscript.length > 0)
  );
}

function allBeatsFinished(state: WhiteboardSessionState): boolean {
  return (
    state.generationState === 'complete' &&
    state.beats.length > 0 &&
    state.finishedBeatCount === state.beats.length
  );
}

function appendLine(transcript: string, line: string): string {
  return transcript ? `${transcript}\n\n${line}` : line;
}

function releaseBeatThrough(
  state: WhiteboardSessionState,
  beatIndex: number,
  fraction: number,
): WhiteboardSessionState {
  const beat = state.beats[beatIndex];
  if (
    beat === undefined ||
    beatIndex !== state.finishedBeatCount ||
    !Number.isFinite(fraction) ||
    fraction < 0 ||
    fraction > 1 ||
    (beatIndex === state.activeBeatIndex && fraction < state.beatProgress)
  ) {
    return state;
  }

  const releasedKeys = new Set(state.releasedKeys);
  const startKey = `beat:${beatIndex}`;
  const starting = !releasedKeys.has(startKey);
  const visibleMarks = starting
    ? state.visibleMarks.filter((mark) => !beat.erase.includes(mark.id))
    : [...state.visibleMarks];
  releasedKeys.add(startKey);
  for (const mark of beat.marks) {
    if (mark.revealAt <= fraction && !releasedKeys.has(mark.id)) {
      visibleMarks.push(mark);
      releasedKeys.add(mark.id);
    }
  }
  return {
    ...state,
    playbackState: 'speaking',
    activeBeatIndex: beatIndex,
    beatProgress: fraction,
    visibleMarks,
    releasedKeys,
    activeLine: beat.narration,
    spokenTranscript: starting
      ? appendLine(state.spokenTranscript, beat.narration)
      : state.spokenTranscript,
  };
}

export function reduceWhiteboardSession(
  state: WhiteboardSessionState,
  action: WhiteboardSessionAction,
): WhiteboardSessionState {
  if ('requestId' in action && action.requestId !== state.activeRequestId) return state;
  switch (action.type) {
    case 'startRecording':
      if (state.recordingState === 'recording') return state;
      return {
        ...state,
        recordingState: 'recording',
        recordingStartedAtMs: action.startedAtMs,
        playbackState: state.playbackState === 'completed' ? 'idle' : state.playbackState,
      };
    case 'cancelRecording':
      if (state.recordingState !== 'recording') return state;
      return {
        ...state,
        recordingState: 'idle',
        recordingStartedAtMs: null,
        playbackState:
          state.playbackState === 'idle' && allBeatsFinished(state)
            ? 'completed'
            : state.playbackState,
      };
    case 'submitPrompt':
      return {
        ...INITIAL_WHITEBOARD_SESSION_STATE,
        activeRequestId: state.nextRequestId,
        nextRequestId: state.nextRequestId + 1,
        recordingState: state.recordingState === 'recording' ? 'submitting' : 'idle',
        userQuestion: action.question.trim(),
        generationState: 'streaming',
      };
    case 'restartGeneration':
      return {
        ...INITIAL_WHITEBOARD_SESSION_STATE,
        nextRequestId: state.nextRequestId,
        activeRequestId: state.activeRequestId,
        generationState: 'streaming',
        userQuestion: state.userQuestion,
        recordingState: state.recordingState,
        recordingStartedAtMs: state.recordingStartedAtMs,
      };
    case 'admitBeat':
      if (state.generationState !== 'streaming' || action.beatIndex !== state.beats.length)
        return state;
      return {
        ...state,
        recordingState: state.recordingState === 'submitting' ? 'idle' : state.recordingState,
        beats: [...state.beats, action.beat],
      };
    case 'completeGeneration':
      if (state.generationState !== 'streaming') return state;
      return {
        ...state,
        recordingState: state.recordingState === 'submitting' ? 'idle' : state.recordingState,
        generationState: 'complete',
        title: action.title ?? state.title,
        userQuestion: action.transcriptQuestion ?? state.userQuestion,
        inferenceSource: action.inferenceSource ?? state.inferenceSource,
      };
    case 'failRequest':
      if (state.playbackState === 'completed' || allBeatsFinished(state)) return state;
      return {
        ...state,
        activeRequestId: null,
        recordingState: state.recordingState === 'submitting' ? 'idle' : state.recordingState,
        generationState: 'error',
        playbackState: 'interrupted',
        errorMessage: action.message,
      };
    case 'setPlaybackPreparing':
      if (state.playbackState !== 'idle' && state.playbackState !== 'preparing') return state;
      return action.beatIndex === state.finishedBeatCount &&
        state.beats[action.beatIndex] !== undefined
        ? { ...state, playbackState: 'preparing' }
        : state;
    case 'advancePlaybackProgress':
      if (state.playbackState === 'paused') return state;
      return releaseBeatThrough(state, action.beatIndex, action.fraction);
    case 'finishBeat': {
      const finished = releaseBeatThrough(state, action.beatIndex, 1);
      if (finished === state) return state;
      return {
        ...finished,
        playbackState: state.playbackState === 'paused' ? 'paused' : 'idle',
        finishedBeatCount: action.beatIndex + 1,
        completedTranscript: appendLine(state.completedTranscript, finished.activeLine),
        activeLine: '',
      };
    }
    case 'completePlayback':
      if (
        !allBeatsFinished(state) ||
        state.recordingState === 'recording' ||
        state.playbackState === 'paused'
      ) {
        return state;
      }
      return state.playbackState === 'completed' ? state : { ...state, playbackState: 'completed' };
    case 'pausePlayback':
      return state.playbackState === 'preparing' || state.playbackState === 'speaking'
        ? { ...state, playbackState: 'paused' }
        : state;
    case 'resumePlayback':
      return state.playbackState === 'paused'
        ? { ...state, playbackState: state.activeLine ? 'speaking' : 'preparing' }
        : state;
    case 'clearWhiteboard':
    case 'resetForAssemblyChange':
      return { ...INITIAL_WHITEBOARD_SESSION_STATE, nextRequestId: state.nextRequestId };
  }
}
