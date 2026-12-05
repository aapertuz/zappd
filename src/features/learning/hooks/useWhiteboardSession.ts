import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

import {
  type AiProviderId,
  type VerifiedProjectAssembly,
  type WhiteboardBeat,
} from '@/shared/domain';
import { createFirebaseAiLogicSpeechRunner } from '@/shared/firebase';

import {
  INITIAL_WHITEBOARD_SESSION_STATE,
  isClearWhiteboardVisible,
  reduceWhiteboardSession,
} from '../model/whiteboardSession';
import { createBeatSpeechPlayback } from '../services/speechPlayback';
import { type BeatAudio } from '../services/speechPlaybackContract';
import { type WhiteboardRequest, runWhiteboardRequest } from '../services/whiteboardEngine';

export type WhiteboardPromptSubmission = WhiteboardRequest & { readonly id: number };

type SpokenBeat = {
  readonly beat: WhiteboardBeat;
  audio?: Promise<BeatAudio | undefined>;
};

type PlaybackQueue = {
  readonly controller: AbortController;
  readonly beats: SpokenBeat[];
  next: number;
  busy: boolean;
  generated: boolean;
};

function createQueue(): PlaybackQueue {
  return { controller: new AbortController(), beats: [], next: 0, busy: false, generated: false };
}

type SessionInput = {
  readonly assembly: VerifiedProjectAssembly | null;
  readonly submittedPrompt: WhiteboardPromptSubmission | null;
  readonly provider: AiProviderId;
  readonly providerExplicitlySelected: boolean;
  readonly recordingStartedAtMs?: number | null;
};

export function useWhiteboardSession({
  assembly,
  submittedPrompt,
  provider,
  providerExplicitlySelected,
  recordingStartedAtMs,
}: SessionInput) {
  const [state, dispatch] = useReducer(reduceWhiteboardSession, INITIAL_WHITEBOARD_SESSION_STATE);
  const reducedMotion = useReducedMotion();
  const controls = useRef<{ stop: () => void; pause: () => void; resume: () => void } | null>(null);
  const lastContext = useRef<{
    manifestHash: string | undefined;
    promptId: number | undefined;
  }>({ manifestHash: undefined, promptId: undefined });
  const activePromptRef = useRef<WhiteboardPromptSubmission | null>(null);
  const manifestHash = assembly?.manifest.manifestHash;
  const promptId = submittedPrompt?.id;
  const activeRequestId = state.activeRequestId;

  useLayoutEffect(() => {
    const previous = lastContext.current;
    lastContext.current = { manifestHash, promptId };
    const changedAssembly = previous.manifestHash !== manifestHash;
    if (changedAssembly) {
      activePromptRef.current = null;
      dispatch({ type: 'resetForAssemblyChange' });
    }
    if (manifestHash === undefined || submittedPrompt === null || previous.promptId === promptId) {
      return;
    }
    activePromptRef.current = submittedPrompt;
    dispatch({
      type: 'submitPrompt',
      question: submittedPrompt.kind === 'text' ? submittedPrompt.question : '',
    });
  }, [manifestHash, promptId, submittedPrompt]);

  const startRequest = useEffectEvent((requestId: number) => {
    const prompt = activePromptRef.current;
    if (assembly === null || prompt === null) return;
    const controller = new AbortController();
    const speech = createBeatSpeechPlayback();
    const synthesize = createFirebaseAiLogicSpeechRunner();
    let queue = createQueue();
    let paused = false;

    function prefetch(entry: SpokenBeat | undefined, signal: AbortSignal) {
      if (entry === undefined || entry.audio !== undefined) return;
      entry.audio = synthesize({ text: entry.beat.narration, signal })
        .then((result) => (result.available ? result : undefined))
        .catch(() => undefined);
    }

    function pump() {
      const current = queue;
      if (current.controller.signal.aborted) return;
      const entry = current.beats[current.next];
      prefetch(entry, current.controller.signal);
      prefetch(current.beats[current.next + 1], current.controller.signal);
      if (paused || current.busy) return;
      if (entry === undefined) {
        if (current.generated) dispatch({ type: 'completePlayback', requestId });
        return;
      }

      current.busy = true;
      const beatIndex = current.next;
      dispatch({ type: 'setPlaybackPreparing', requestId, beatIndex });
      const signal = current.controller.signal;
      void entry.audio
        ?.then(async (prefetchedAudio) => {
          if (signal.aborted) return;
          await speech.playBeat({
            text: entry.beat.narration,
            prefetchedAudio,
            signal,
            reducedMotion,
            onProgress: (fraction) =>
              dispatch({ type: 'advancePlaybackProgress', requestId, beatIndex, fraction }),
          });
          if (signal.aborted) return;
          current.next++;
          current.busy = false;
          dispatch({ type: 'finishBeat', requestId, beatIndex });
          pump();
        })
        .catch((error: unknown) => {
          if (!signal.aborted) {
            dispatch({
              type: 'failRequest',
              requestId,
              message: error instanceof Error ? error.message : 'Speech playback is unavailable.',
            });
          }
        });
    }

    const requestControls = {
      stop() {
        controller.abort();
        queue.controller.abort();
        speech.stop();
      },
      pause() {
        paused = true;
        speech.pause();
      },
      resume() {
        paused = false;
        speech.resume();
        pump();
      },
    };
    controls.current = requestControls;
    void runWhiteboardRequest({
      assembly,
      request: prompt,
      provider,
      providerExplicitlySelected,
      signal: controller.signal,
      onFallback() {
        queue.controller.abort();
        speech.stop();
        queue = createQueue();
        dispatch({ type: 'restartGeneration', requestId });
        if (paused) speech.pause();
      },
      onBeat(beat, beatIndex) {
        queue.beats.push({ beat });
        dispatch({ type: 'admitBeat', requestId, beat, beatIndex });
        pump();
      },
    })
      .then(({ program, inferenceSource }) => {
        if (controller.signal.aborted) return;
        queue.generated = true;
        dispatch({
          type: 'completeGeneration',
          requestId,
          title: program.title,
          transcriptQuestion: program.transcriptQuestion,
          inferenceSource,
        });
        pump();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        queue.controller.abort();
        speech.stop();
        dispatch({
          type: 'failRequest',
          requestId,
          message: error instanceof Error ? error.message : 'The explanation is unavailable.',
        });
      });

    return () => {
      requestControls.stop();
      if (controls.current === requestControls) controls.current = null;
    };
  });

  useEffect(
    () => (activeRequestId === null ? undefined : startRequest(activeRequestId)),
    [activeRequestId],
  );

  const clearWhiteboard = useCallback(() => {
    controls.current?.stop();
    dispatch({ type: 'clearWhiteboard' });
  }, []);

  const togglePause = useCallback(() => {
    if (state.playbackState === 'paused') {
      dispatch({ type: 'resumePlayback' });
      controls.current?.resume();
    } else {
      controls.current?.pause();
      dispatch({ type: 'pausePlayback' });
    }
  }, [state.playbackState]);

  const startRecording = useCallback((startedAtMs: number) => {
    dispatch({ type: 'startRecording', startedAtMs });
  }, []);

  const cancelRecording = useCallback(() => {
    dispatch({ type: 'cancelRecording' });
  }, []);

  useEffect(() => {
    if (recordingStartedAtMs != null) startRecording(recordingStartedAtMs);
    else cancelRecording();
  }, [cancelRecording, recordingStartedAtMs, startRecording]);

  return {
    state,
    isActive: state.generationState !== 'idle',
    isClearVisible: isClearWhiteboardVisible(state),
    clearWhiteboard,
    togglePause,
    startRecording,
    cancelRecording,
  };
}
