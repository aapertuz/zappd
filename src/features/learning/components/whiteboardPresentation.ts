import { WHITEBOARD_INK_PALETTE, type WhiteboardMark, type WhiteboardPoint } from '@/shared/domain';

import { type CalloutRect } from '../model/calloutLayout';
import {
  buildHandwrittenShapeStrokes,
  computeStrokeProgress,
  hashWhiteboardSeed,
  revealHandwrittenText,
} from '../model/handwrittenInk';
import { WhiteboardDrawingClock, sampleArcLengthStroke } from '../model/whiteboardInk';
import { type WhiteboardLayout, computeWhiteboardLayout } from '../model/whiteboardLayout';
import { type WhiteboardSessionState } from '../model/whiteboardSession';

export type WhiteboardGeometryFrame = {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly robotBounds: CalloutRect | null;
  readonly componentBounds: Readonly<Record<string, CalloutRect>>;
  readonly uiObstacles: readonly CalloutRect[];
};

export type WhiteboardOverlayHandle = {
  readonly syncGeometry: (frame: WhiteboardGeometryFrame) => void;
};

export type WhiteboardOverlayProps = {
  readonly sessionState: WhiteboardSessionState;
  readonly onClear: () => void;
  readonly onTogglePause: () => void;
};

export const inkHalo = 'rgba(14, 13, 11, 0.88)';
export const inkFontSize = 15;
export const inkLineHeight = 19;

type Measure = (text: string) => number;
type InkKind = WhiteboardMark['kind'];

export function wrapInkText(text: string, width: number, measure: Measure): readonly string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/u)) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && measure(candidate) > width) {
      lines.push(line);
      line = '';
    }
    if (measure(word) > width) {
      for (const letter of word) {
        if (line && measure(line + letter) > width) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function sameRect(a: CalloutRect | null | undefined, b: CalloutRect | null | undefined): boolean {
  return (
    a === b ||
    (a != null &&
      b != null &&
      Math.round(a.x) === Math.round(b.x) &&
      Math.round(a.y) === Math.round(b.y) &&
      Math.round(a.width) === Math.round(b.width) &&
      Math.round(a.height) === Math.round(b.height))
  );
}

function sameFrame(a: WhiteboardGeometryFrame, b: WhiteboardGeometryFrame): boolean {
  return (
    a.viewportWidth === b.viewportWidth &&
    a.viewportHeight === b.viewportHeight &&
    sameRect(a.robotBounds, b.robotBounds) &&
    a.uiObstacles.length === b.uiObstacles.length &&
    a.uiObstacles.every((rect, index) => sameRect(rect, b.uiObstacles[index])) &&
    Object.keys(a.componentBounds).length === Object.keys(b.componentBounds).length &&
    Object.entries(a.componentBounds).every(([id, rect]) => sameRect(rect, b.componentBounds[id]))
  );
}

type InkMark = {
  readonly id: string;
  readonly kind: InkKind;
  readonly color: string;
  readonly shape: ReturnType<typeof buildHandwrittenShapeStrokes>;
  readonly lines: readonly string[];
  readonly textBox: CalloutRect | null;
};

type InkDraw = {
  readonly id: string;
  readonly color: string;
  readonly fill: readonly WhiteboardPoint[];
  readonly fillAlpha: number;
  readonly primary: readonly (readonly WhiteboardPoint[])[];
  readonly secondary: readonly (readonly WhiteboardPoint[])[];
  readonly tip: WhiteboardPoint | null;
  readonly lettering: readonly { readonly x: number; readonly y: number; readonly text: string }[];
};

function buildInkMarks(layout: WhiteboardLayout, measure: Measure): readonly InkMark[] {
  function ink(
    mark: WhiteboardMark,
    kind: InkKind,
    box: CalloutRect,
    textBox: CalloutRect | null,
    points: readonly WhiteboardPoint[] = [],
    id = mark.id,
  ): InkMark {
    return {
      id,
      kind,
      color: WHITEBOARD_INK_PALETTE[mark.color],
      shape: buildHandwrittenShapeStrokes(kind, box, undefined, points, hashWhiteboardSeed(id)),
      textBox,
      lines: textBox === null ? [] : wrapInkText(mark.text, textBox.width + 0.01, measure),
    };
  }

  const pathBox = { x: 0, y: 0, width: 0, height: 0 };
  return [
    ...layout.conceptualNodes.map(({ mark, box, textBox }) => ink(mark, mark.kind, box, textBox)),
    ...layout.conceptualConnectors.map(({ mark, points }) =>
      ink(mark, mark.kind, pathBox, null, points),
    ),
    ...layout.freehandStrokes.map(({ mark, points }) => ink(mark, 'stroke', pathBox, null, points)),
    ...layout.componentAnnotations.flatMap(
      ({ mark, wrapKind, wrap, labelTextBox, leaderPoints }) => [
        ink(mark, wrapKind, wrap, labelTextBox),
        ...(leaderPoints.length < 2
          ? []
          : [ink(mark, 'stroke', pathBox, null, leaderPoints, `${mark.id}:leader`)]),
      ],
    ),
  ];
}

function drawInkMark(mark: InkMark, progress: number): InkDraw {
  const { shape, textBox } = mark;
  const primary = computeStrokeProgress(shape.primary, progress).map((amount, index) => {
    const stroke = shape.primary[index];
    return stroke === undefined || amount <= 0
      ? null
      : {
          ...sampleArcLengthStroke(stroke, amount),
          active: amount < 1,
        };
  });
  const textProgress = mark.kind === 'text' ? progress : Math.max(0, (progress - 0.8) / 0.2);
  const revealed = revealHandwrittenText(mark.lines.join('\n'), textProgress).split('\n');
  const closed = mark.kind === 'rectangle' || mark.kind === 'ellipse';
  return {
    id: mark.id,
    color: mark.color,
    fill: closed ? (shape.primary[0]?.points ?? []) : [],
    fillAlpha: closed ? Math.max(0, (progress - 0.8) / 0.2) * 0.12 : 0,
    primary: primary.flatMap((stroke) => (stroke === null ? [] : [stroke.points])),
    secondary: shape.secondary.map((stroke) => sampleArcLengthStroke(stroke, progress).points),
    tip: primary.find((stroke) => stroke?.active)?.tip ?? null,
    lettering:
      textBox === null
        ? []
        : revealed.map((text, index) => ({
            x: textBox.x + textBox.width / 2,
            y: textBox.y + inkLineHeight * (index + 0.78),
            text,
          })),
  };
}

const emptyMarks: readonly WhiteboardMark[] = [];

export class WhiteboardPresentation {
  private readonly clock = new WhiteboardDrawingClock();
  private frame: WhiteboardGeometryFrame | undefined;
  private layout: WhiteboardLayout | undefined;
  private marks: readonly WhiteboardMark[] = emptyMarks;
  private ink: readonly InkMark[] = [];
  private requestId: number | null = null;

  sync(
    state: WhiteboardSessionState,
    frame: WhiteboardGeometryFrame,
    now: number,
    reducedMotion: boolean,
    measure: Measure,
  ): boolean {
    const newRequest = state.activeRequestId !== null && state.activeRequestId !== this.requestId;
    if (newRequest || state.generationState === 'idle') {
      this.clock.clear();
      this.layout = undefined;
    }
    this.requestId = state.activeRequestId;
    if (state.playbackState === 'paused') this.clock.pause(now);
    else this.clock.resume(now);
    if (
      this.layout !== undefined &&
      this.marks === state.visibleMarks &&
      this.frame !== undefined &&
      sameFrame(this.frame, frame)
    )
      return false;

    this.frame = frame;
    this.marks = state.visibleMarks;
    this.layout = computeWhiteboardLayout({
      marks: this.marks,
      viewport: { width: frame.viewportWidth, height: frame.viewportHeight },
      robotBounds: frame.robotBounds,
      componentBounds: frame.componentBounds,
      uiObstacles: frame.uiObstacles,
      retainedBoxes: this.layout?.retainedBoxes,
      measureText(text, maxWidth) {
        const lines = wrapInkText(text, maxWidth, measure);
        return { width: Math.max(0, ...lines.map(measure)), height: lines.length * inkLineHeight };
      },
    });

    this.ink = buildInkMarks(this.layout, measure);
    this.clock.update(
      this.ink.map(({ id, kind, shape }) => ({
        id,
        kind,
        length: shape.totalLength,
      })),
      now,
      reducedMotion,
    );
    return true;
  }

  draw(now: number): readonly InkDraw[] {
    const progress = this.clock.progress(now);
    return this.ink.flatMap((mark) => {
      const amount = progress.get(mark.id) ?? 0;
      return amount > 0 ? [drawInkMark(mark, amount)] : [];
    });
  }

  isDrawing(now: number): boolean {
    return this.clock.isDrawing(now);
  }

  diagnostics(): {
    readonly conceptualNodeCount: number;
    readonly componentAnnotationCount: number;
    readonly conceptualRobotOverlapCount: number;
  } {
    const robot = this.frame?.robotBounds;
    const nodes = this.layout?.conceptualNodes ?? [];
    return {
      conceptualNodeCount: nodes.length,
      componentAnnotationCount: this.layout?.componentAnnotations.length ?? 0,
      conceptualRobotOverlapCount:
        robot == null
          ? 0
          : nodes.filter(
              ({ box }) =>
                box.x < robot.x + robot.width &&
                box.x + box.width > robot.x &&
                box.y < robot.y + robot.height &&
                box.y + box.height > robot.y,
            ).length,
    };
  }
}
