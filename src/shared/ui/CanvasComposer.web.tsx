import { type FormEvent, type KeyboardEvent, useEffect, useRef } from 'react';

import classes from './CanvasComposer.module.css';

type ComposerProps = {
  readonly draft: string;
  readonly placeholder: string;
  readonly canSubmit: boolean;
  readonly maxLength?: number;
  readonly onDraftChange: (text: string) => void;
  readonly onSubmit: () => void;
};

export function CanvasComposer({
  draft,
  placeholder,
  canSubmit,
  maxLength,
  onDraftChange,
  onSubmit,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [draft]);

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) onSubmit();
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
