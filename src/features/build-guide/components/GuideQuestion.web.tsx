import { useEffect, useRef, useState } from 'react';

import {
  type AssemblyInstructionStep,
  type BuildGuide,
  type VerifiedProjectAssembly,
  isVerifiedStatus,
  toAssemblyStepId,
} from '@/shared/domain';
import { CanvasComposer } from '@/shared/ui/CanvasComposer';

import { type LearningResult, runLearningRequest } from '@/features/learning';

import classes from './GuideWorkspace.module.css';

type GuideQuestionProps = {
  readonly assembly: VerifiedProjectAssembly;
  readonly step?: BuildGuide['steps'][number];
  readonly order: number;
};

type Answer =
  | { readonly kind: 'idle' | 'pending' }
  | { readonly kind: 'failure'; readonly message: string }
  | { readonly kind: 'answer'; readonly result: LearningResult };

export function GuideQuestion({ assembly, step, order }: GuideQuestionProps) {
  const [draft, setDraft] = useState('');
  const [answer, setAnswer] = useState<Answer>({ kind: 'idle' });
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );

  async function submit() {
    const question = draft.trim();
    if (question === '' || answer.kind === 'pending') return;
    setDraft('');
    setAnswer({ kind: 'pending' });
    const id = ++request.current;
    const scopedStep: AssemblyInstructionStep | undefined =
      step === undefined
        ? undefined
        : {
            id: toAssemblyStepId(`guide_${step.slug}`),
            order,
            title: step.title.text,
            summary: [
              step.why.text,
              ...step.substeps.map(({ instruction }) => instruction.text),
              ...step.tools.map(({ text }) => text),
              ...step.safetyNotes.map(({ text }) => text),
            ].join(' '),
            componentIds:
              step.focusComponentIds ??
              step.substeps.flatMap(({ tracks }) => tracks.map(({ componentId }) => componentId)),
            relationshipIds: step.relationshipIds,
          };
    try {
      const result = await runLearningRequest({
        assembly,
        componentId: assembly.rootNodeId,
        request: { kind: 'question', question },
        scopedStep,
      });
      if (id === request.current) setAnswer({ kind: 'answer', result });
    } catch {
      if (id === request.current) {
        setDraft((current) => (current === '' ? question : current));
        setAnswer({
          kind: 'failure',
          message: 'Learning is unavailable. Try again when you’re online.',
        });
      }
    }
  }

  if (!isVerifiedStatus(assembly.verificationStatus)) {
    return <p className={classes.muted}>Questions are unavailable for this unverified assembly.</p>;
  }

  return (
    <div className={classes.question}>
      <div aria-live="polite">
        {answer.kind === 'pending' ? <p className={classes.muted}>Looking up this step…</p> : null}
        {answer.kind === 'failure' ? <p className={classes.muted}>{answer.message}</p> : null}
        {answer.kind === 'answer' ? (
          <div className={classes.answer}>
            <span className={classes.meta}>
              {answer.result.inferenceSource === 'offline_cache'
                ? 'Saved assembly records'
                : 'AI-generated answer'}
            </span>
            <button
              type="button"
              aria-label="Dismiss answer"
              onClick={() => setAnswer({ kind: 'idle' })}>
              ×
            </button>
            <p>{answer.result.text}</p>
          </div>
        ) : null}
      </div>
      <CanvasComposer
        draft={draft}
        maxLength={2000}
        canSubmit={draft.trim() !== '' && answer.kind !== 'pending'}
        placeholder={step ? 'Ask about this step…' : 'Ask about the parts…'}
        onDraftChange={setDraft}
        onSubmit={() => void submit()}
      />
    </div>
  );
}
