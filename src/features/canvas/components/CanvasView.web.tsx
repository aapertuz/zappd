import { useLayoutEffect, useRef } from 'react';

import { CanvasComposer } from '@/shared/ui/CanvasComposer';

import { type CanvasViewProps } from '../types';
import classes from './CanvasView.module.css';

export function CanvasView({
  draft,
  placeholder = 'Describe a CAD assembly to explore...',
  canSubmit,
  voiceState = 'idle',
  voiceDurationSec = 0,
  onStartVoice,
  onFinishVoice,
  onCancelVoice,
  surfaceContent,
  onBackToCatalog,
  guideEntry,
  notice,
  onDismissNotice,
  onDraftChange,
  onSubmit,
}: CanvasViewProps) {
  const mainRef = useRef<HTMLElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const main = mainRef.current;
    const dock = composerDockRef.current;
    if (main === null || dock === null) return;
    const syncDockHeight = () => {
      main.style.setProperty(
        '--composer-dock-height',
        `${Math.ceil(dock.getBoundingClientRect().height)}px`,
      );
    };
    syncDockHeight();
    const observer = new ResizeObserver(syncDockHeight);
    observer.observe(dock);
    return () => observer.disconnect();
  }, []);

  return (
    <main
      ref={mainRef}
      className={classes.canvas}
      data-catalog-navigation={onBackToCatalog !== undefined}>
      {onBackToCatalog !== undefined && (
        <button
          type="button"
          aria-label="Back to assemblies"
          className={classes.catalogBack}
          onClick={onBackToCatalog}>
          <span aria-hidden="true">←</span>
          Assemblies
        </button>
      )}
      {guideEntry !== undefined ? (
        <button type="button" className={classes.buildGuide} onClick={guideEntry.onOpen}>
          {guideEntry.label}
          <span aria-hidden="true">↗</span>
        </button>
      ) : null}
      <div className={classes.surface}>{surfaceContent}</div>
      <div ref={composerDockRef} className={classes.composerDock} data-composer-dock="">
        {notice !== null ? (
          <div className={classes.notice}>
            <span role="status">{notice}</span>
            <button
              type="button"
              className={classes.dismissNotice}
              aria-label="Dismiss notice"
              onClick={onDismissNotice}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ) : null}
        <CanvasComposer
          draft={draft}
          placeholder={placeholder}
          canSubmit={canSubmit}
          voiceState={voiceState}
          voiceDurationSec={voiceDurationSec}
          onStartVoice={onStartVoice}
          onFinishVoice={onFinishVoice}
          onCancelVoice={onCancelVoice}
          onDraftChange={onDraftChange}
          onSubmit={onSubmit}
        />
      </div>
    </main>
  );
}
