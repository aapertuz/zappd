import { type FormEvent, type KeyboardEvent, useEffect, useRef } from 'react';

import classes from './CanvasComposer.module.css';

export type VoiceComposerState = 'idle' | 'recording' | 'submitting';

type ComposerProps = {
  readonly draft: string;
  readonly placeholder: string;
  readonly canSubmit: boolean;
  readonly maxLength?: number;
  readonly voiceState?: VoiceComposerState;
  readonly voiceDurationSec?: number;
  readonly onStartVoice?: () => void;
  readonly onFinishVoice?: () => void;
  readonly onCancelVoice?: () => void;
  readonly onDraftChange: (text: string) => void;
  readonly onSubmit: () => void;
};

function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function CanvasComposer({
  draft,
  placeholder,
  canSubmit,
  maxLength,
  voiceState = 'idle',
  voiceDurationSec = 0,
  onStartVoice,
  onFinishVoice,
  onCancelVoice,
  onDraftChange,
  onSubmit,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [draft, voiceState]);

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (voiceState === 'idle' && canSubmit) onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (voiceState === 'idle' && canSubmit) onSubmit();
  }

  if (voiceState === 'recording') {
    return (
      <div className={`${classes.composer} ${classes.composerRecording}`}>
        <div className={classes.voiceStatus} role="status" aria-live="polite">
          <span className={classes.voicePulse} aria-hidden="true" />
          <span>Listening {formatVoiceDuration(voiceDurationSec)}</span>
        </div>
        <div className={classes.voiceActions}>
          <button
            type="button"
            className={classes.voiceCancelButton}
            aria-label="Cancel voice recording"
            onClick={onCancelVoice}>
            Cancel
          </button>
          <button
            type="button"
            className={classes.voiceFinishButton}
            aria-label="Finish voice recording"
            onClick={onFinishVoice}>
            Finish
          </button>
        </div>
      </div>
    );
  }

  if (voiceState === 'submitting') {
    return (
      <div className={classes.composer}>
        <div className={classes.voiceStatus} role="status" aria-live="polite">
          <span>Sending voice…</span>
        </div>
        <button
          type="button"
          className={classes.voiceFinishButton}
          disabled
          aria-label="Sending voice recording">
          Sending…
        </button>
      </div>
    );
  }

  return (
    <form className={classes.composer} onSubmit={handleFormSubmit}>
      <textarea
        ref={textareaRef}
        className={classes.input}
        rows={1}
        aria-label="Prompt input"
        placeholder={placeholder}
        value={draft}
        maxLength={maxLength}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      {onStartVoice !== undefined ? (
        <button
          type="button"
          className={classes.voiceButton}
          aria-label="Ask by voice"
          onClick={onStartVoice}>
          <svg
            className={classes.sendIcon}
            width={18}
            height={18}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true">
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10a7 7 0 0 0 14 0" />
            <path d="M12 19v3" />
          </svg>
        </button>
      ) : null}
      <button type="submit" className={classes.sendButton} disabled={!canSubmit} aria-label="Send">
        <svg
          className={classes.sendIcon}
          width={20}
          height={20}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.25}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true">
          <path d="M12 19V5" />
          <path d="M5 12l7-7 7 7" />
        </svg>
      </button>
    </form>
  );
}
