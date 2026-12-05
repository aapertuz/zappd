import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

import { type WhiteboardPoint } from '@/shared/domain';

import classes from './WhiteboardOverlay.web.module.css';
import {
  WhiteboardPresentation,
  type WhiteboardGeometryFrame,
  type WhiteboardOverlayHandle,
  type WhiteboardOverlayProps,
  inkFontSize,
  inkHalo,
} from './whiteboardPresentation';
import { HANDWRITTEN_FONT_FAMILY_WEB } from '../model/handwrittenInk';
import { isClearWhiteboardVisible, type WhiteboardSessionState } from '../model/whiteboardSession';

type WhiteboardDiagnostics = ReturnType<WhiteboardPresentation['diagnostics']> & {
  readonly active: boolean;
  readonly generationState: WhiteboardSessionState['generationState'];
  readonly playbackState: WhiteboardSessionState['playbackState'];
  readonly inferenceSource: WhiteboardSessionState['inferenceSource'];
  readonly beatCount: number;
  readonly finishedBeatCount: number;
  readonly visibleMarkCount: number;
  readonly clearVisible: boolean;
  readonly title: string;
  readonly userQuestion: string;
  readonly activeLine: string;
  readonly completedTranscript: string;
  readonly errorMessage: string | null;
  readonly fontFamily: string;
};

declare global {
  interface Window {
    readonly __zappdWhiteboardDiagnostics?: WhiteboardDiagnostics;
  }
}

const font = `500 ${inkFontSize}px ${HANDWRITTEN_FONT_FAMILY_WEB}`;

function trace(context: CanvasRenderingContext2D, points: readonly WhiteboardPoint[]) {
  context.beginPath();
  points.forEach(({ x, y }, index) => {
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
}

function paint(
  context: CanvasRenderingContext2D,
  drawing: ReturnType<WhiteboardPresentation['draw']>,
) {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const mark of drawing) {
    context.fillStyle = mark.color;
    if (mark.fillAlpha > 0) {
      trace(context, mark.fill);
      context.globalAlpha = mark.fillAlpha;
      context.fill();
      context.globalAlpha = 1;
    }
    for (const points of mark.primary) {
      trace(context, points);
      context.strokeStyle = inkHalo;
      context.lineWidth = 5.5;
      context.stroke();
      context.strokeStyle = mark.color;
      context.lineWidth = 2.6;
      context.stroke();
    }
    context.strokeStyle = mark.color;
    context.lineWidth = 1.3;
    context.globalAlpha = 0.24;
    for (const points of mark.secondary) {
      trace(context, points);
      context.stroke();
    }
    context.globalAlpha = 1;
    if (mark.tip !== null) {
      context.beginPath();
      context.arc(mark.tip.x, mark.tip.y, 2.4, 0, Math.PI * 2);
      context.shadowBlur = 10;
      context.shadowColor = mark.color;
      context.fill();
      context.shadowBlur = 0;
    }
    context.textAlign = 'center';
    context.strokeStyle = inkHalo;
    context.lineWidth = 3.8;
    for (const { text, x, y } of mark.lettering) {
      context.strokeText(text, x, y);
      context.fillText(text, x, y);
    }
  }
}

export function WhiteboardOverlay({
  ref,
  sessionState,
  onClear,
  onTogglePause,
}: WhiteboardOverlayProps & { readonly ref?: Ref<WhiteboardOverlayHandle> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const geometry = useRef<WhiteboardGeometryFrame | null>(null);
  const sync = useRef<(frame: WhiteboardGeometryFrame) => void>(null);
  const presentation = useRef(new WhiteboardPresentation());
  const reducedMotion = useReducedMotion();
  const active = sessionState.generationState !== 'idle';
  const clearVisible = isClearWhiteboardVisible(sessionState);
  const paused = sessionState.playbackState === 'paused';
  const canPause =
    paused ||
    sessionState.playbackState === 'speaking' ||
    sessionState.playbackState === 'preparing';

  useImperativeHandle(
    ref,
    () => ({
      syncGeometry(frame) {
        geometry.current = frame;
        sync.current?.(frame);
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (element == null || context == null) return;
    let animation: number | undefined;
    let dirty = true;
    const drawing = presentation.current;
    function publish() {
      const diagnostics: WhiteboardDiagnostics = {
        ...drawing.diagnostics(),
        active,
        clearVisible,
        generationState: sessionState.generationState,
        playbackState: sessionState.playbackState,
        inferenceSource: sessionState.inferenceSource,
        beatCount: sessionState.beats.length,
        finishedBeatCount: sessionState.finishedBeatCount,
        visibleMarkCount: sessionState.visibleMarks.length,
        title: sessionState.title,
        userQuestion: sessionState.userQuestion,
        activeLine: sessionState.activeLine,
        completedTranscript: sessionState.completedTranscript,
        errorMessage: sessionState.errorMessage,
        fontFamily: HANDWRITTEN_FONT_FAMILY_WEB,
      };
      Object.defineProperty(window, '__zappdWhiteboardDiagnostics', {
        configurable: true,
        value: Object.freeze(diagnostics),
      });
    }
    function redraw(now: number) {
      if (element == null || context == null || geometry.current === null) return;
      const frame = geometry.current;
      const scale = window.devicePixelRatio || 1;
      const width = Math.round(frame.viewportWidth * scale);
      const height = Math.round(frame.viewportHeight * scale);
      const resized = element.width !== width || element.height !== height;
      if (resized) {
        element.width = width;
        element.height = height;
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.font = font;
      const changed = drawing.sync(
        sessionState,
        frame,
        now,
        reducedMotion,
        (text) => context.measureText(text).width,
      );
      if (dirty || changed || resized) {
        dirty = false;
        context.clearRect(0, 0, frame.viewportWidth, frame.viewportHeight);
        if (active) paint(context, drawing.draw(now));
        publish();
      }
      if (active && !paused && animation === undefined && drawing.isDrawing(now)) {
        animation = window.requestAnimationFrame((time) => {
          animation = undefined;
          dirty = true;
          redraw(time);
        });
      }
    }
    sync.current = () => redraw(performance.now());
    if (geometry.current !== null) redraw(performance.now());
    else publish();
    return () => {
      sync.current = null;
      if (animation !== undefined) window.cancelAnimationFrame(animation);
    };
  }, [active, clearVisible, paused, reducedMotion, sessionState]);

  useLayoutEffect(
    () => () => {
      Reflect.deleteProperty(window, '__zappdWhiteboardDiagnostics');
    },
    [],
  );

  const line =
    sessionState.errorMessage ??
    (sessionState.activeLine || (sessionState.completedTranscript.split('\n\n').at(-1) ?? ''));
  return (
    <>
      <canvas ref={canvas} className={classes.canvas} aria-hidden="true" />
      {active ? (
        <aside
          className={classes.caption}
          data-whiteboard-caption=""
          aria-label="Whiteboard explanation">
          <div className={classes.copy}>
            <strong style={{ fontFamily: HANDWRITTEN_FONT_FAMILY_WEB }}>
              {sessionState.title || 'Whiteboard'}
            </strong>
            {sessionState.userQuestion ? (
              <div className={classes.question}>{sessionState.userQuestion}</div>
            ) : null}
            <p aria-live="polite">{line.length > 0 ? line : 'Preparing explanation…'}</p>
          </div>
          {canPause ? (
            <button
              type="button"
              aria-label={paused ? 'Resume explanation' : 'Pause explanation'}
              onClick={onTogglePause}>
              {paused ? 'Resume' : 'Pause'}
            </button>
          ) : null}
          {clearVisible ? (
            <button type="button" aria-label="Clear whiteboard" onClick={onClear}>
              Clear
            </button>
          ) : null}
        </aside>
      ) : null}
    </>
  );
}
