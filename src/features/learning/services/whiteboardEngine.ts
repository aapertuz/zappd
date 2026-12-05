import {
  type AiProviderId,
  type ComponentId,
  type VerifiedProjectAssembly,
  type WhiteboardBeat,
  type WhiteboardProgram,
  buildFallbackWhiteboardProgram,
  buildWhiteboardResponseJsonSchema,
  buildWhiteboardSystemInstruction,
  createIncrementalWhiteboardRecordParser,
} from '@/shared/domain';
import {
  type FirebaseAiMultimodalAudioInput,
  type FirebaseAiMultimodalRunner,
  createFirebaseAiLogicMultimodalRunner,
} from '@/shared/firebase';

import { retrieveComponentLearningContext } from './componentContextStore';
import { runLearningRequest } from './learningEngine';
import { type WhiteboardInferenceSource } from '../model/whiteboardSession';

export type WhiteboardRequest = { readonly targetComponentId: ComponentId } & (
  | { readonly kind: 'text'; readonly question: string }
  | { readonly kind: 'voice'; readonly audio: FirebaseAiMultimodalAudioInput }
);

type WhiteboardRequestOptions = {
  readonly assembly: VerifiedProjectAssembly;
  readonly request: WhiteboardRequest;
  readonly provider?: AiProviderId;
  readonly providerExplicitlySelected?: boolean;
  readonly signal: AbortSignal;
  readonly onBeat: (beat: WhiteboardBeat, beatIndex: number) => void;
  readonly onFallback?: () => void;
  readonly multimodalRunner?: FirebaseAiMultimodalRunner;
  readonly learningRunner?: typeof runLearningRequest;
  readonly contextLookup?: typeof retrieveComponentLearningContext;
};

const voiceUnavailable =
  'Voice questions require Firebase AI Logic connectivity. Try typing your question instead.';
const voiceProviderUnavailable =
  'Voice questions require Firebase AI Logic (Google Gemini). Switch the AI provider to Gemini or type your question instead.';
const voiceFallbackSuggestion = 'Try typing your question instead.';

function formatVoiceFailureMessage(reason: string | undefined): string {
  const trimmed = reason?.trim();
  if (!trimmed) return voiceUnavailable;
  if (trimmed.toLowerCase().includes(voiceFallbackSuggestion.toLowerCase())) {
    return trimmed;
  }
  const sentence = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return `${sentence} ${voiceFallbackSuggestion}`;
}

export async function runWhiteboardRequest({
  assembly,
  request,
  provider,
  providerExplicitlySelected,
  signal,
  onBeat,
  onFallback,
  multimodalRunner = createFirebaseAiLogicMultimodalRunner(),
  learningRunner = runLearningRequest,
  contextLookup = retrieveComponentLearningContext,
}: WhiteboardRequestOptions): Promise<{
  readonly program: WhiteboardProgram;
  readonly inferenceSource: WhiteboardInferenceSource;
}> {
  signal.throwIfAborted();
  const useFirebase = providerExplicitlySelected !== true || provider === 'gemini';
  if (request.kind === 'voice') {
    if (!useFirebase) throw new Error(voiceProviderUnavailable);
    if (globalThis.navigator?.onLine === false) throw new Error(voiceUnavailable);
  }

  const componentId = request.targetComponentId;
  const context = await contextLookup({ assembly, componentId });
  signal.throwIfAborted();
  const validComponents = assembly.nodes.map(({ id, name }) => ({ id, name }));
  const validComponentIds = new Set(validComponents.map(({ id }) => id));
  let admitted = 0;
  let failureReason: string | undefined;

  if (useFirebase) {
    const parser = createIncrementalWhiteboardRecordParser(validComponentIds);
    let streamed = false;
    let transcriptionFailure: Error | undefined;
    try {
      const result = await multimodalRunner({
        systemInstruction: buildWhiteboardSystemInstruction(context, validComponents),
        prompt:
          request.kind === 'text'
            ? request.question
            : 'Transcribe the user’s spoken question into transcriptQuestion. Answer it in visual beats grounded in the verified reference data.',
        audio: request.kind === 'voice' ? request.audio : undefined,
        responseMimeType: 'application/json',
        responseJsonSchema: buildWhiteboardResponseJsonSchema([...validComponentIds]),
        signal,
        onChunk: (chunk) => {
          if (signal.aborted) return;
          streamed = true;
          parser.append(chunk).forEach((beat) => onBeat(beat, admitted++));
        },
      });
      signal.throwIfAborted();
      if (result.available) {
        if (!streamed) parser.append(result.text);
        const program = parser.finish();
        if (request.kind === 'voice' && !program.transcriptQuestion?.trim()) {
          transcriptionFailure = new Error('The spoken question could not be transcribed.');
        } else {
          program.beats.slice(admitted).forEach((beat) => onBeat(beat, admitted++));
          return { program, inferenceSource: 'firebase_ai_logic' };
        }
      } else {
        failureReason = result.reason;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message.trim().length > 0) {
        failureReason = error.message;
      }
    }
    if (transcriptionFailure !== undefined) throw transcriptionFailure;
  }
  if (request.kind === 'voice') throw new Error(formatVoiceFailureMessage(failureReason));
  if (admitted > 0) onFallback?.();
  const answer = await learningRunner({
    assembly,
    componentId,
    request: { kind: 'question', question: request.question },
    provider,
    providerExplicitlySelected,
  });
  signal.throwIfAborted();
  const program = buildFallbackWhiteboardProgram({
    context,
    answerText: answer.text,
    question: request.question,
    validComponentIds,
  });
  program.beats.forEach(onBeat);
  return { program, inferenceSource: answer.inferenceSource };
}
