import { useEffect, useReducer, useRef, useState } from 'react';

import { type AiProviderId, DEFAULT_AI_PROVIDER, getCatalogArchetypeById } from '@/shared/domain';

import {
  AssemblyExplorerView,
  type ActiveExplorerLearningContext,
  type AssemblyExplorerProps,
  type AssemblyExplorerRequest,
} from '@/features/assembly-explorer';
import {
  createVoiceCaptureSession,
  resolveCanvasPromptRoute,
  type LearningQuestionSubmission,
  type VoiceCaptureSession,
  type WhiteboardPromptSubmission,
} from '@/features/learning';

import { CanvasView } from '../components/CanvasView';
import {
  INITIAL_CANVAS_COMPOSER_STATE,
  canSubmitPrompt,
  normalizePromptDraft,
  reduceCanvasComposerState,
} from '../model/composerState';
import { type CanvasScreenProps } from '../types';

export function CanvasScreen({
  initialArchetypeId,
  onBackToCatalog,
  onOpenBuildGuide,
  onSubmitPrompt,
}: CanvasScreenProps) {
  const [state, dispatch] = useReducer(reduceCanvasComposerState, INITIAL_CANVAS_COMPOSER_STATE);
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId>(DEFAULT_AI_PROVIDER);
  const [providerExplicitlySelected, setProviderExplicitlySelected] = useState(false);
  const [activeLearningContext, setActiveLearningContext] =
    useState<ActiveExplorerLearningContext | null>(null);
  const [assemblyRequest, setAssemblyRequest] = useState<AssemblyExplorerRequest | null>(
    initialArchetypeId === undefined
      ? null
      : { kind: 'archetype', id: 0, archetypeId: initialArchetypeId },
  );
  const [submittedParameterEdit, setSubmittedParameterEdit] =
    useState<AssemblyExplorerProps['submittedParameterEdit']>(null);
  const [submittedQuestion, setSubmittedQuestion] = useState<LearningQuestionSubmission | null>(
    null,
  );
  const [whiteboardPrompt, setWhiteboardPrompt] = useState<WhiteboardPromptSubmission | null>(null);
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'submitting'>('idle');
  const [recordingStartedAtMs, setRecordingStartedAtMs] = useState<number | null>(null);
  const [voiceDurationSec, setVoiceDurationSec] = useState(0);
  const [unsupportedNotice, setUnsupportedNotice] = useState<string | null>(null);
  const routingRequest = useRef<AbortController | null>(null);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const voiceSessionRef = useRef<VoiceCaptureSession | null>(null);
  const voiceStartingRef = useRef(false);
  const nextWhiteboardPromptIdRef = useRef(1);
  const canSubmit = canSubmitPrompt(state.draft);
  const activeAssembly = activeLearningContext?.assembly;
  const activeCatalog = activeAssembly && getCatalogArchetypeById(activeAssembly.archetypeId);
  const focusedName = activeLearningContext?.focusedComponentName ?? null;
  const placeholder =
    focusedName !== null
      ? `Ask about ${focusedName}...`
      : activeLearningContext === null
        ? 'Describe a CAD assembly to explore...'
        : 'Ask a question or describe another CAD assembly...';

  useEffect(
    () => () => {
      routingRequest.current?.abort();
      voiceAbortRef.current?.abort();
      const session = voiceSessionRef.current;
      voiceSessionRef.current = null;
      void session?.cancel().catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    if (voiceState !== 'recording' || recordingStartedAtMs === null) return;
    const interval = setInterval(() => {
      setVoiceDurationSec(Math.max(0, Math.floor((Date.now() - recordingStartedAtMs) / 1000)));
    }, 250);
    return () => clearInterval(interval);
  }, [recordingStartedAtMs, voiceState]);

  function handleDraftChange(text: string) {
    if (text !== state.draft) setUnsupportedNotice(null);
    dispatch({ type: 'changeDraft', text });
  }

  async function handleStartVoice() {
    if (voiceState !== 'idle' || voiceStartingRef.current || activeLearningContext === null) return;
    voiceStartingRef.current = true;
    setUnsupportedNotice(null);
    voiceAbortRef.current?.abort();
    const controller = new AbortController();
    voiceAbortRef.current = controller;
    try {
      const session = await createVoiceCaptureSession(controller.signal);
      if (controller.signal.aborted) {
        void session.cancel().catch(() => undefined);
        return;
      }
      voiceSessionRef.current = session;
      const startedAt = Date.now();
      setRecordingStartedAtMs(startedAt);
      setVoiceDurationSec(0);
      setVoiceState('recording');
    } catch (error) {
      if (!controller.signal.aborted) {
        setUnsupportedNotice(
          error instanceof Error ? error.message : 'Voice recording is unavailable.',
        );
      }
      setRecordingStartedAtMs(null);
      setVoiceDurationSec(0);
      setVoiceState('idle');
    } finally {
      voiceStartingRef.current = false;
    }
  }

  function handleCancelVoice() {
    voiceAbortRef.current?.abort();
    voiceAbortRef.current = null;
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    setRecordingStartedAtMs(null);
    setVoiceDurationSec(0);
    setVoiceState('idle');
    void session?.cancel().catch(() => undefined);
  }

  async function handleFinishVoice() {
    if (voiceState !== 'recording') return;
    const session = voiceSessionRef.current;
    const controller = voiceAbortRef.current;
    voiceSessionRef.current = null;
    setRecordingStartedAtMs(null);
    if (session === null) {
      setVoiceDurationSec(0);
      setVoiceState('idle');
      return;
    }
    setVoiceState('submitting');
    try {
      const audio = await session.finish();
      if (controller?.signal.aborted) return;
      if (activeLearningContext !== null) {
        const targetComponentId =
          activeLearningContext.focusedComponentId ?? activeLearningContext.assembly.rootNodeId;
        setSubmittedQuestion(null);
        setWhiteboardPrompt({
          id: nextWhiteboardPromptIdRef.current++,
          kind: 'voice',
          targetComponentId,
          audio,
        });
      }
    } catch (error) {
      if (!controller?.signal.aborted) {
        setUnsupportedNotice(
          error instanceof Error ? error.message : 'Voice recording failed. Try again.',
        );
      }
    } finally {
      if (voiceAbortRef.current === controller) voiceAbortRef.current = null;
      setVoiceDurationSec(0);
      setVoiceState('idle');
    }
  }

  async function handleSubmit() {
    const normalized = normalizePromptDraft(state.draft);
    if (normalized.length === 0) return;
    const id = state.nextSubmissionId;
    routingRequest.current?.abort();
    const controller = new AbortController();
    routingRequest.current = controller;
    setUnsupportedNotice(null);
    dispatch({ type: 'submit' });
    onSubmitPrompt?.(normalized);

    try {
      const { decision } = await resolveCanvasPromptRoute({
        prompt: normalized,
        activeContext: activeLearningContext,
        provider: selectedProvider,
        providerExplicitlySelected,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      if (decision.kind === 'unsupported_modify') {
        setUnsupportedNotice(decision.reason);
      } else if (decision.kind === 'ask_question') {
        setSubmittedQuestion(null);
        setWhiteboardPrompt({
          id: nextWhiteboardPromptIdRef.current++,
          kind: 'text',
          question: normalized,
          targetComponentId: decision.targetComponentId,
        });
      } else {
        setSubmittedQuestion(null);
        setWhiteboardPrompt(null);
        const assembly = activeLearningContext?.assembly;
        if (
          decision.kind === 'modify_assembly' &&
          assembly?.archetypeId === decision.targetArchetypeId &&
          assembly.parameters?.length
        ) {
          setSubmittedParameterEdit({ id, parameterValues: decision.parameterValues });
        } else {
          setSubmittedParameterEdit(null);
          setAssemblyRequest({
            kind: 'prompt',
            id,
            text: normalized,
            archetypeId: decision.targetArchetypeId,
            parameterValues: decision.parameterValues,
          });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (routingRequest.current === controller) routingRequest.current = null;
    }
  }

  function handleSelectProvider(provider: AiProviderId) {
    setSelectedProvider(provider);
    setProviderExplicitlySelected(true);
  }

  const surfaceContent =
    assemblyRequest !== null ? (
      <AssemblyExplorerView
        request={assemblyRequest}
        submittedQuestion={submittedQuestion}
        whiteboardPrompt={whiteboardPrompt}
        voiceRecordingStartedAtMs={recordingStartedAtMs}
        submittedParameterEdit={submittedParameterEdit}
        onActiveLearningContextChange={setActiveLearningContext}
        selectedProvider={selectedProvider}
        providerExplicitlySelected={providerExplicitlySelected}
        onSelectProvider={handleSelectProvider}
        onResolveProvider={setSelectedProvider}
      />
    ) : null;

  return (
    <CanvasView
      draft={state.draft}
      placeholder={placeholder}
      canSubmit={canSubmit}
      voiceState={voiceState}
      voiceDurationSec={voiceDurationSec}
      onStartVoice={activeLearningContext !== null ? handleStartVoice : undefined}
      onFinishVoice={handleFinishVoice}
      onCancelVoice={handleCancelVoice}
      surfaceContent={surfaceContent}
      onBackToCatalog={onBackToCatalog}
      guideEntry={
        activeAssembly === undefined ||
        activeCatalog === undefined ||
        onOpenBuildGuide === undefined
          ? undefined
          : {
              label: activeCatalog.semantics === 'source_inspection' ? 'Walkthrough' : 'Build',
              onOpen: () => onOpenBuildGuide(activeAssembly),
            }
      }
      notice={unsupportedNotice}
      onDismissNotice={() => setUnsupportedNotice(null)}
      onDraftChange={handleDraftChange}
      onSubmit={handleSubmit}
    />
  );
}
