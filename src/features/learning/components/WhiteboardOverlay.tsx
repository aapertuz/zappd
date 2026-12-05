import { type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import { type WhiteboardPoint } from '@/shared/domain';

import {
  WhiteboardPresentation,
  type WhiteboardGeometryFrame,
  type WhiteboardOverlayHandle,
  type WhiteboardOverlayProps,
  inkFontSize,
  inkHalo,
} from './whiteboardPresentation';
import {
  HANDWRITTEN_FONT_FAMILY_ANDROID,
  HANDWRITTEN_FONT_FAMILY_IOS,
} from '../model/handwrittenInk';
import { isClearWhiteboardVisible } from '../model/whiteboardSession';

const HANDWRITTEN_FONT_FAMILY = Platform.select({
  ios: HANDWRITTEN_FONT_FAMILY_IOS,
  android: HANDWRITTEN_FONT_FAMILY_ANDROID,
  default: HANDWRITTEN_FONT_FAMILY_IOS,
});

type DrawingSnapshot = {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly marks: ReturnType<WhiteboardPresentation['draw']>;
};

const EMPTY_DRAWING: DrawingSnapshot = {
  viewportWidth: 0,
  viewportHeight: 0,
  marks: [],
};

function measureNativeInkText(text: string): number {
  return Array.from(text).length * inkFontSize * 0.56;
}

function pointsToSvgPath(points: readonly WhiteboardPoint[], close = false): string {
  if (points.length < 2) return '';
  let path = '';
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined) continue;
    path += `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }
  return close ? `${path}Z` : path;
}

export function WhiteboardOverlay({
  ref,
  sessionState,
  onClear,
  onTogglePause,
}: WhiteboardOverlayProps & { readonly ref?: Ref<WhiteboardOverlayHandle> }) {
  const geometry = useRef<WhiteboardGeometryFrame | null>(null);
  const sync = useRef<(() => void) | null>(null);
  const presentation = useRef(new WhiteboardPresentation());
  const [drawing, setDrawing] = useState<DrawingSnapshot>(EMPTY_DRAWING);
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
        sync.current?.();
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    let animation: number | undefined;
    let dirty = true;
    const engine = presentation.current;

    function redraw(now: number) {
      const frame = geometry.current;
      if (frame === null) {
        if (!active)
          setDrawing((current) => (current.marks.length === 0 ? current : EMPTY_DRAWING));
        return;
      }
      const changed = engine.sync(sessionState, frame, now, reducedMotion, measureNativeInkText);
      if (dirty || changed) {
        dirty = false;
        if (!active) {
          setDrawing((current) => (current.marks.length === 0 ? current : EMPTY_DRAWING));
        } else {
          setDrawing({
            viewportWidth: frame.viewportWidth,
            viewportHeight: frame.viewportHeight,
            marks: engine.draw(now),
          });
        }
      }
      if (active && !paused && animation === undefined && engine.isDrawing(now)) {
        animation = requestAnimationFrame((time) => {
          animation = undefined;
          dirty = true;
          redraw(time);
        });
      }
    }

    sync.current = () => redraw(performance.now());
    redraw(performance.now());
    return () => {
      sync.current = null;
      if (animation !== undefined) cancelAnimationFrame(animation);
    };
  }, [active, paused, reducedMotion, sessionState]);

  const line =
    sessionState.errorMessage ??
    (sessionState.activeLine || (sessionState.completedTranscript.split('\n\n').at(-1) ?? ''));

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      {active && drawing.viewportWidth > 0 && drawing.viewportHeight > 0 ? (
        <Svg
          pointerEvents="none"
          width={drawing.viewportWidth}
          height={drawing.viewportHeight}
          style={styles.canvas}>
          {drawing.marks.map((mark) => {
            const fillPath = mark.fillAlpha > 0 ? pointsToSvgPath(mark.fill, true) : '';
            return (
              <G key={mark.id}>
                {fillPath ? (
                  <Path d={fillPath} fill={mark.color} fillOpacity={mark.fillAlpha} />
                ) : null}
                {mark.primary.map((points, index) => {
                  const d = pointsToSvgPath(points);
                  if (!d) return null;
                  return (
                    <G key={`${mark.id}:p:${index}`}>
                      <Path
                        d={d}
                        stroke={inkHalo}
                        strokeWidth={5.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                      />
                      <Path
                        d={d}
                        stroke={mark.color}
                        strokeWidth={2.6}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                      />
                    </G>
                  );
                })}
                {mark.secondary.map((points, index) => {
                  const d = pointsToSvgPath(points);
                  if (!d) return null;
                  return (
                    <Path
                      key={`${mark.id}:s:${index}`}
                      d={d}
                      stroke={mark.color}
                      strokeWidth={1.3}
                      strokeOpacity={0.24}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  );
                })}
                {mark.tip !== null ? (
                  <G>
                    <Circle
                      cx={mark.tip.x}
                      cy={mark.tip.y}
                      r={5}
                      fill={mark.color}
                      fillOpacity={0.32}
                    />
                    <Circle cx={mark.tip.x} cy={mark.tip.y} r={2.4} fill={mark.color} />
                  </G>
                ) : null}
                {mark.lettering.map(({ text, x, y }, index) => (
                  <G key={`${mark.id}:t:${index}`}>
                    <SvgText
                      x={x}
                      y={y}
                      fontFamily={HANDWRITTEN_FONT_FAMILY}
                      fontSize={inkFontSize}
                      fontWeight="500"
                      textAnchor="middle"
                      stroke={inkHalo}
                      strokeWidth={3.6}
                      strokeLinejoin="round"
                      fill="none">
                      {text}
                    </SvgText>
                    <SvgText
                      x={x}
                      y={y}
                      fontFamily={HANDWRITTEN_FONT_FAMILY}
                      fontSize={inkFontSize}
                      fontWeight="500"
                      textAnchor="middle"
                      fill={mark.color}>
                      {text}
                    </SvgText>
                  </G>
                ))}
              </G>
            );
          })}
        </Svg>
      ) : null}

      {active ? (
        <View style={styles.captionWrap} pointerEvents="box-none">
          <View
            accessibilityLabel="Whiteboard explanation"
            style={styles.caption}
            pointerEvents="box-none">
            <View style={styles.copy} pointerEvents="none">
              <Text style={styles.title}>{sessionState.title || 'Whiteboard'}</Text>
              {sessionState.userQuestion ? (
                <Text style={styles.question} numberOfLines={2}>
                  {sessionState.userQuestion}
                </Text>
              ) : null}
              <Text accessibilityLiveRegion="polite" style={styles.line} numberOfLines={3}>
                {line.length > 0 ? line : 'Preparing explanation…'}
              </Text>
            </View>
            {canPause ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={paused ? 'Resume explanation' : 'Pause explanation'}
                onPress={onTogglePause}
                style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed]}>
                <Text style={styles.actionText}>{paused ? 'Resume' : 'Pause'}</Text>
              </Pressable>
            ) : null}
            {clearVisible ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear whiteboard"
                onPress={onClear}
                style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed]}>
                <Text style={styles.actionText}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 16,
  },
  canvas: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  captionWrap: {
    position: 'absolute',
    left: 10,
    right: 62,
    bottom: 10,
    zIndex: 17,
  },
  caption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingLeft: 13,
    paddingRight: 10,
    borderWidth: 1,
    borderColor: '#F6DDA236',
    borderRadius: 14,
    backgroundColor: '#12110EEB',
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: '#FFDB88',
    fontSize: 16,
    fontWeight: '600',
    fontFamily: HANDWRITTEN_FONT_FAMILY,
  },
  question: {
    color: '#D9CDB9',
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  line: {
    color: '#FAF6ED',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  actionButton: {
    minHeight: 36,
    paddingHorizontal: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F6DDA240',
    borderRadius: 9,
    backgroundColor: 'transparent',
  },
  actionPressed: {
    borderColor: '#FFDB88',
    backgroundColor: '#FFDB881F',
  },
  actionText: {
    color: '#FFDB88',
    fontSize: 12,
    fontWeight: '600',
  },
});
