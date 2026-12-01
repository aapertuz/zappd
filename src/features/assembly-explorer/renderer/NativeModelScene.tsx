import { Host as IconHost, Icon } from '@expo/ui';
import {
  type ComponentType,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { assemblyHasShellNodes, type AssemblyNode, type Vector3Tuple } from '@/shared/domain';

import {
  LearningCallouts,
  WhiteboardOverlay,
  type CalloutRect,
  type WhiteboardOverlayHandle,
} from '@/features/learning';

import { AssemblyParameters } from './AssemblyParameters';
import { NativeAssemblyWarnings } from './NativeAssemblyWarnings';
import resetCameraIcon from '../assets/reset-camera.xml';
import {
  type AssemblyAnimationController,
  type AssemblyAnimationTargets,
  type AssemblyFrameSnapshot,
  createAssemblyAnimationController,
} from '../model/assemblyAnimation';
import {
  computeCameraZoomLimits,
  computeDefaultCameraForAssembly,
  computeFocusedCameraForComponent,
  orbitExplorerCamera,
  zoomExplorerCamera,
} from '../model/explorerState';
import { type AssemblySceneProps, type ExplorerCameraState } from '../types';

type PartPose = {
  readonly componentId: string;
  readonly localPositionMeters: Vector3Tuple;
  readonly scale: number;
  readonly visible: boolean;
};

export type NativeAssemblyFrame = {
  readonly camera: ExplorerCameraState;
  readonly parts: readonly PartPose[] | null;
};

type CameraGesture = {
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  readonly zoomRatio: number;
};

type NativeEvent<T> = { readonly nativeEvent: T };

type RendererStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly message: string };

export type NativeFrameSink = {
  setFrame(frame: NativeAssemblyFrame): Promise<void>;
};

export type ProjectedBoundsEvent = {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly robotBounds: CalloutRect | null;
  readonly componentBounds: Readonly<Record<string, CalloutRect>>;
};

export type NativeAssemblyViewportProps<Handle extends NativeFrameSink> = ViewProps & {
  readonly ref: Ref<Handle>;
  readonly active: boolean;
  readonly onViewReady: () => void;
  readonly onPartPicked: (event: NativeEvent<{ readonly componentId: string }>) => void;
  readonly onCameraGesture: (event: NativeEvent<CameraGesture>) => void;
  readonly onCameraGestureEnd: () => void;
  readonly onRendererError: (event: NativeEvent<{ readonly message: string }>) => void;
  readonly onProjectedBounds?: (event: NativeEvent<ProjectedBoundsEvent>) => void;
};

export type NativeExplodeSliderProps = {
  readonly style: StyleProp<ViewStyle>;
  readonly enabled: boolean;
  readonly value: number;
  readonly onValueChange: (value: number) => void;
};

type NativeModelSource = Pick<AssemblySceneProps, 'assembly' | 'glbArrayBuffer'>;

type NativeModelSceneProps<Handle extends NativeFrameSink> = AssemblySceneProps & {
  readonly Viewport: ComponentType<NativeAssemblyViewportProps<Handle>>;
  readonly ExplodeSlider: ComponentType<NativeExplodeSliderProps>;
  readonly loadModel: (
    view: Handle,
    source: NativeModelSource,
    frame: NativeAssemblyFrame,
  ) => Promise<void>;
};

const RESET_CAMERA_ICON = Icon.select({ ios: 'viewfinder', android: resetCameraIcon });

function toNativeAssemblyFrame(
  snapshot: AssemblyFrameSnapshot,
  includeParts: boolean,
): NativeAssemblyFrame {
  return {
    camera: snapshot.animatedCamera,
    parts: includeParts
      ? Object.entries(snapshot.nodePoses).map(([componentId, pose]) => ({
          componentId,
          localPositionMeters: pose.localPositionMeters,
          scale: pose.scale,
          visible: pose.visible,
        }))
      : null,
  };
}

function rendererFailure(error: unknown): RendererStatus {
  return {
    kind: 'failed',
    message: error instanceof Error ? error.message : 'Unable to render the CAD model',
  };
}

function useActiveApplication() {
  const [active, setActive] = useState(
    () => AppState.currentState === null || AppState.currentState === 'active',
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  return active;
}

function SceneButton({
  label,
  onPress,
  disabled = false,
  toolbar = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly toolbar?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        toolbar ? styles.toolbarButton : styles.button,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}>
      <Text style={[styles.buttonText, toolbar && styles.toolbarButtonText]}>{label}</Text>
    </Pressable>
  );
}

function NativeModelSceneContent<Handle extends NativeFrameSink>({
  assembly,
  glbArrayBuffer,
  state,
  learningState,
  onDismissLearningAnswer,
  whiteboardState,
  onClearWhiteboard,
  onToggleWhiteboardPause,
  onDismissWarning,
  onApplyParameters,
  onSetCamera,
  onSetExplodeFactor,
  onCycleWiringVisibility,
  onSetShellVisibility,
  onFocusComponent,
  onExitPartFocus,
  onToggleIsolate,
  onRetry,
  Viewport,
  ExplodeSlider,
  loadModel,
}: NativeModelSceneProps<Handle> & { readonly onRetry: () => void }) {
  const view = useRef<Handle>(null);
  const whiteboardOverlayRef = useRef<WhiteboardOverlayHandle>(null);
  const projectedBoundsRef = useRef<ProjectedBoundsEvent | null>(null);
  const viewportSizeRef = useRef<{ readonly width: number; readonly height: number } | null>(null);
  const whiteboardActive = whiteboardState.generationState !== 'idle';
  const [viewReady, setViewReady] = useState(false);
  const [status, setStatus] = useState<RendererStatus>({ kind: 'loading' });
  const [showParts, setShowParts] = useState(false);
  const active = useActiveApplication();
  const reducedMotion = useReducedMotion();
  const animation = useRef<AssemblyAnimationController | null>(null);
  const sentSnapshot = useRef<AssemblyFrameSnapshot | null>(null);
  const loadRequest = useRef<Promise<void> | null>(null);
  const pendingGestureCamera = useRef<ExplorerCameraState | null>(null);
  const scheduleFrame = useRef<(() => void) | null>(null);

  const focusedId = state.viewMode.kind === 'part_focus' ? state.viewMode.componentId : null;
  const nodesById = useMemo(
    () => new Map<string, AssemblyNode>(assembly.nodes.map((node) => [node.id, node])),
    [assembly.nodes],
  );
  const selectableParts = useMemo(
    () =>
      assembly.nodes.filter(
        (node) =>
          (node.level === 'component' || node.level === 'subcomponent') &&
          node.geometry?.kind !== 'unavailable',
      ),
    [assembly.nodes],
  );
  const focusedPart = focusedId === null ? undefined : nodesById.get(focusedId);
  const zoomLimits = useMemo(() => computeCameraZoomLimits(assembly), [assembly]);
  const {
    camera,
    explodeFactor,
    activeExplodeStage,
    isolatedComponentId,
    separatedOffsets,
    wiringVisibility,
    shellVisibility,
  } = state;
  const targets = useMemo<AssemblyAnimationTargets>(
    () => ({
      camera,
      explodeFactor,
      activeExplodeStage,
      isolatedComponentId,
      separatedOffsets,
      wiringVisibility,
      shellVisibility,
      focusedComponentId: focusedId,
    }),
    [
      camera,
      explodeFactor,
      activeExplodeStage,
      isolatedComponentId,
      separatedOffsets,
      wiringVisibility,
      shellVisibility,
      focusedId,
    ],
  );
  const liveTargets = useRef(targets);
  const lastStateCamera = useRef(camera);

  useLayoutEffect(() => {
    if (lastStateCamera.current !== targets.camera) {
      pendingGestureCamera.current = null;
      lastStateCamera.current = targets.camera;
    }
    liveTargets.current = { ...targets, camera: pendingGestureCamera.current ?? targets.camera };
    scheduleFrame.current?.();
  }, [targets]);

  useEffect(() => {
    if (!viewReady) return;
    const nativeView = view.current;
    if (nativeView === null) {
      setStatus({ kind: 'failed', message: 'The CAD model is unavailable' });
      return;
    }

    if (loadRequest.current === null) {
      const controller = createAssemblyAnimationController({
        assembly,
        targets: liveTargets.current,
        prefersReducedMotion: reducedMotion,
      });
      const snapshot = controller.step(0, liveTargets.current);
      animation.current = controller;
      sentSnapshot.current = snapshot;
      loadRequest.current = loadModel(
        nativeView,
        { assembly, glbArrayBuffer },
        toNativeAssemblyFrame(snapshot, true),
      );
    }
    let current = true;
    void loadRequest.current.then(
      () => {
        if (current) setStatus({ kind: 'ready' });
      },
      (error: unknown) => {
        if (current) setStatus(rendererFailure(error));
      },
    );
    return () => {
      current = false;
    };
  }, [assembly, glbArrayBuffer, loadModel, reducedMotion, viewReady]);

  const ready = status.kind === 'ready';
  useEffect(() => {
    if (!active || !ready) return;
    let running = true;
    let request = 0;
    let previousTime: number | null = null;
    let sending = false;
    let wakePending = false;

    function wake() {
      if (sending) {
        wakePending = true;
      } else if (request === 0) {
        request = requestAnimationFrame((time) => void advance(time));
      }
    }

    async function advance(time: number) {
      request = 0;
      const controller = animation.current;
      const nativeView = view.current;
      if (!running || controller === null || nativeView === null) return;

      const dtSec = previousTime === null ? 1 / 60 : (time - previousTime) / 1000;
      previousTime = time;
      const snapshot = controller.step(dtSec, liveTargets.current);
      const previous = sentSnapshot.current;
      const includeParts = previous?.nodePoses !== snapshot.nodePoses;
      if (includeParts || snapshot.cameraChanged) {
        sending = true;
        sentSnapshot.current = snapshot;
        try {
          await nativeView.setFrame(toNativeAssemblyFrame(snapshot, includeParts));
        } catch (error: unknown) {
          if (running) setStatus(rendererFailure(error));
          return;
        } finally {
          sending = false;
        }
      }
      if (!running) return;
      if (snapshot.isActive || wakePending) {
        wakePending = false;
        wake();
      } else {
        previousTime = null;
      }
    }

    scheduleFrame.current = wake;
    wake();
    return () => {
      running = false;
      scheduleFrame.current = null;
      cancelAnimationFrame(request);
    };
  }, [active, ready]);

  function interruptPlayback() {
    animation.current?.settlePlayback();
    scheduleFrame.current?.();
  }

  function replay() {
    const nextTargets = { ...liveTargets.current, explodeFactor: 0 };
    liveTargets.current = nextTargets;
    animation.current = createAssemblyAnimationController({ assembly, targets: nextTargets });
    onSetExplodeFactor(0);
    scheduleFrame.current?.();
  }

  function focus(componentId: string) {
    if (!ready || state.isLoading) return;
    const part = nodesById.get(componentId);
    if (part !== undefined && part.id !== focusedId) {
      interruptPlayback();
      setShowParts(false);
      onFocusComponent(part.id);
    }
  }

  function moveCamera({ azimuthDeg, elevationDeg, zoomRatio }: CameraGesture) {
    if (!ready || state.isLoading) return;
    if (
      !Number.isFinite(azimuthDeg) ||
      !Number.isFinite(elevationDeg) ||
      !Number.isFinite(zoomRatio) ||
      zoomRatio <= 0
    )
      return;
    const current = liveTargets.current.camera;
    const limits =
      focusedPart === undefined
        ? zoomLimits
        : {
            ...zoomLimits,
            minDistanceMeters: Math.min(
              zoomLimits.minDistanceMeters,
              (0.15 * Math.max(1, ...focusedPart.dimensionsMm)) / 1000,
            ),
          };
    const nextCamera = zoomExplorerCamera(
      orbitExplorerCamera(current, azimuthDeg, elevationDeg),
      current.distanceMeters * (zoomRatio - 1),
      limits,
    );
    pendingGestureCamera.current = nextCamera;
    liveTargets.current = { ...liveTargets.current, camera: nextCamera };
    interruptPlayback();
  }

  function commitCamera() {
    const nextCamera = pendingGestureCamera.current;
    if (nextCamera !== null) onSetCamera(nextCamera);
  }

  function resetCamera() {
    interruptPlayback();
    const overview = computeDefaultCameraForAssembly(assembly);
    onSetCamera(
      focusedId === null
        ? overview
        : computeFocusedCameraForComponent(
            assembly,
            focusedId,
            explodeFactor,
            overview,
            separatedOffsets,
            activeExplodeStage,
          ),
    );
  }

  function changeExplodeFactor(value: number) {
    liveTargets.current = { ...liveTargets.current, explodeFactor: value };
    interruptPlayback();
    onSetExplodeFactor(value);
  }

  const cannotInteract = !ready || state.isLoading;
  const supportsExplode = assembly.nodes.some((node) => node.explodeDistanceMeters > 0);
  const canExplode = supportsExplode && !cannotInteract;
  const hasShell = assemblyHasShellNodes(assembly.nodes);
  const hasWiring = assembly.nodes.some(({ category }) => category === 'wiring');
  const canShowAnswer =
    learningState.answer.kind === 'idle' ||
    focusedId === null ||
    learningState.answer.componentId === focusedId;

  function syncWhiteboardGeometry(payload: ProjectedBoundsEvent) {
    const { viewportWidth, viewportHeight, robotBounds } = payload;
    if (viewportWidth <= 0 || viewportHeight <= 0) return;
    const componentBounds: Record<string, CalloutRect> = { ...payload.componentBounds };
    if (robotBounds !== null && componentBounds[assembly.rootNodeId] === undefined) {
      componentBounds[assembly.rootNodeId] = robotBounds;
    }
    const uiObstacles: CalloutRect[] = [
      {
        x: Math.max(0, viewportWidth - 54),
        y: Math.max(0, viewportHeight - 54),
        width: 44,
        height: 44,
      },
    ];
    if (whiteboardActive) {
      uiObstacles.push({
        x: 10,
        y: Math.max(0, viewportHeight - 96),
        width: Math.max(0, viewportWidth - 72),
        height: 86,
      });
    }
    whiteboardOverlayRef.current?.syncGeometry({
      viewportWidth,
      viewportHeight,
      robotBounds,
      componentBounds,
      uiObstacles,
    });
  }

  useLayoutEffect(() => {
    const projected = projectedBoundsRef.current;
    if (projected !== null) {
      syncWhiteboardGeometry(projected);
      return;
    }
    const size = viewportSizeRef.current;
    if (size !== null) {
      syncWhiteboardGeometry({
        viewportWidth: size.width,
        viewportHeight: size.height,
        robotBounds: null,
        componentBounds: {},
      });
    }
  });

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {focusedPart !== undefined ? (
          <>
            <SceneButton label="Back" onPress={onExitPartFocus} />
            <Text accessibilityLabel="Focused component" style={styles.title}>
              {focusedPart.name}
            </Text>
          </>
        ) : (
          <Text accessibilityRole="header" style={styles.title}>
            {assembly.title}
          </Text>
        )}
      </View>
      <View style={styles.viewer}>
        <View style={styles.explodeBar}>
          <Text style={styles.explodeLabel}>Explode</Text>
          <ExplodeSlider
            style={styles.slider}
            enabled={canExplode}
            value={explodeFactor}
            onValueChange={changeExplodeFactor}
          />
          <Text style={styles.explodeValue}>
            {supportsExplode ? `${Math.round(explodeFactor * 100)}%` : 'N/A'}
          </Text>
        </View>
        <View
          style={styles.viewport}
          onLayout={({ nativeEvent: { layout } }) => {
            viewportSizeRef.current = { width: layout.width, height: layout.height };
            if (projectedBoundsRef.current === null) {
              syncWhiteboardGeometry({
                viewportWidth: layout.width,
                viewportHeight: layout.height,
                robotBounds: null,
                componentBounds: {},
              });
            }
          }}>
          {status.kind !== 'failed' ? (
            <Viewport
              ref={view}
              style={StyleSheet.absoluteFill}
              active={active}
              accessibilityLabel="3D assembly"
              onViewReady={() => setViewReady(true)}
              onPartPicked={({ nativeEvent }) => focus(nativeEvent.componentId)}
              onCameraGesture={({ nativeEvent }) => moveCamera(nativeEvent)}
              onCameraGestureEnd={commitCamera}
              onProjectedBounds={({ nativeEvent }) => {
                projectedBoundsRef.current = nativeEvent;
                syncWhiteboardGeometry(nativeEvent);
              }}
              onRendererError={({ nativeEvent }) =>
                setStatus({ kind: 'failed', message: nativeEvent.message })
              }
            />
          ) : null}
          <WhiteboardOverlay
            ref={whiteboardOverlayRef}
            sessionState={whiteboardState}
            onClear={onClearWhiteboard}
            onTogglePause={onToggleWhiteboardPause}
          />
          {status.kind === 'loading' ? (
            <View style={styles.viewportStatus} pointerEvents="none">
              <ActivityIndicator color="#F5C451" />
              <Text accessibilityRole="progressbar" style={styles.statusText}>
                Preparing 3D model…
              </Text>
            </View>
          ) : null}
          {status.kind === 'failed' ? (
            <View style={styles.viewportStatus}>
              <Text accessibilityRole="alert" style={styles.statusText}>
                {status.message}
              </Text>
              <SceneButton label="Retry 3D model" onPress={onRetry} />
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset camera"
            disabled={cannotInteract}
            onPress={resetCamera}
            style={({ pressed }) => [
              styles.cameraReset,
              pressed && styles.pressed,
              cannotInteract && styles.disabled,
            ]}>
            <View pointerEvents="none">
              <IconHost matchContents>
                <Icon name={RESET_CAMERA_ICON} size={20} color="#F2E5CB" />
              </IconHost>
            </View>
          </Pressable>
        </View>
        <View
          accessibilityRole="toolbar"
          accessibilityLabel="Assembly controls"
          style={styles.toolbar}>
          {hasShell || hasWiring ? (
            <>
              <View style={styles.toolbarGroup}>
                {hasShell ? (
                  <SceneButton
                    toolbar
                    label={shellVisibility === 'hidden' ? 'Show shell' : 'Hide shell'}
                    disabled={cannotInteract}
                    onPress={() =>
                      onSetShellVisibility(shellVisibility === 'hidden' ? 'solid' : 'hidden')
                    }
                  />
                ) : null}
                {hasWiring ? (
                  <SceneButton
                    toolbar
                    label={`Wiring: ${wiringVisibility}`}
                    disabled={cannotInteract}
                    onPress={onCycleWiringVisibility}
                  />
                ) : null}
              </View>
              <View style={styles.toolbarDivider} />
            </>
          ) : null}
          <View style={styles.toolbarGroup}>
            {focusedId !== null ? (
              <SceneButton
                toolbar
                label={isolatedComponentId === null ? 'Isolate' : 'Show All'}
                disabled={cannotInteract}
                onPress={onToggleIsolate}
              />
            ) : (
              <>
                {!reducedMotion ? (
                  <SceneButton toolbar label="Replay" disabled={cannotInteract} onPress={replay} />
                ) : null}
                <SceneButton
                  toolbar
                  label={showParts ? 'Close parts' : 'Parts'}
                  disabled={cannotInteract}
                  onPress={() => setShowParts((shown) => !shown)}
                />
              </>
            )}
          </View>
        </View>
      </View>
      <ScrollView
        style={styles.details}
        contentContainerStyle={styles.detailsContent}
        nestedScrollEnabled>
        <NativeAssemblyWarnings
          assembly={assembly}
          state={state}
          onDismissWarning={onDismissWarning}
        />
        {showParts ? (
          <View style={styles.partList}>
            {selectableParts.map((part) => (
              <SceneButton
                key={part.id}
                label={part.name}
                disabled={cannotInteract}
                onPress={() => focus(part.id)}
              />
            ))}
          </View>
        ) : null}
        {assembly.parameters !== undefined && assembly.parameters.length > 0 ? (
          <AssemblyParameters
            parameters={assembly.parameters}
            state={state}
            onApplyParameters={onApplyParameters}
          />
        ) : null}
        {!whiteboardActive ? (
          <LearningCallouts
            learningState={
              canShowAnswer ? learningState : { ...learningState, answer: { kind: 'idle' } }
            }
            explanationIsOverview={focusedId === null}
            answeringInOverview={focusedId === null}
            onDismissAnswer={onDismissLearningAnswer}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

export function NativeModelScene<Handle extends NativeFrameSink>(
  props: NativeModelSceneProps<Handle>,
) {
  const [attempt, setAttempt] = useState(0);
  return (
    <NativeModelSceneContent
      key={`${props.assembly.manifest.manifestHash}:${attempt}`}
      {...props}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 8, paddingHorizontal: 12, paddingBottom: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 },
  title: { flexShrink: 1, color: '#FAF6ED', fontSize: 16, fontWeight: '600' },
  viewer: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#30291F',
    backgroundColor: '#171410',
    overflow: 'hidden',
  },
  explodeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#30291F',
  },
  explodeLabel: { color: '#F2E5CB', fontSize: 13, fontWeight: '600' },
  slider: { flex: 1, height: 48 },
  explodeValue: {
    minWidth: 39,
    textAlign: 'right',
    color: '#C8B180',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  viewport: { flex: 1, backgroundColor: '#11100F' },
  cameraReset: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#201B15',
    borderColor: '#423623',
    borderWidth: 1,
    borderRadius: 9,
  },
  viewportStatus: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  statusText: { color: '#FAF6ED', textAlign: 'center', fontSize: 14 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#30291F',
  },
  toolbarGroup: { flex: 1, flexDirection: 'row', alignItems: 'stretch' },
  toolbarDivider: { width: 1, height: 20, backgroundColor: '#423623' },
  toolbarButton: {
    flex: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  button: {
    backgroundColor: '#221C13',
    borderColor: '#4A3E28',
    borderWidth: 1,
    borderRadius: 8,
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  buttonText: { color: '#FFEDBD', fontSize: 12, fontWeight: '600' },
  toolbarButtonText: { textAlign: 'center' },
  pressed: { backgroundColor: '#352B1C' },
  disabled: { opacity: 0.5 },
  details: { flexGrow: 0, maxHeight: '34%' },
  detailsContent: { gap: 8 },
  partList: { gap: 6 },
});
