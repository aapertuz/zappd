import { requireNativeView } from 'expo';
import { type Ref, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { assemblyHasShellNodes, type AssemblyNode, type Vector3Tuple } from '@/shared/domain';

import { LearningCallouts } from '@/features/learning';

import { AssemblyParameters } from './AssemblyParameters';
import { NativeAssemblyWarnings } from './NativeAssemblyWarnings';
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

type FilamentFrame = {
  readonly camera: ExplorerCameraState;
  readonly parts: readonly PartPose[] | null;
};

type CameraGesture = {
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  readonly zoomRatio: number;
};

type FilamentHandle = {
  load(
    bytes: ArrayBuffer,
    componentIds: readonly string[],
    initialFrame: FilamentFrame,
  ): Promise<void>;
  setFrame(frame: FilamentFrame): Promise<void>;
};

type NativeEvent<T> = { readonly nativeEvent: T };

type RendererStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly message: string };

const FilamentView = requireNativeView<
  ViewProps & {
    ref: Ref<FilamentHandle>;
    active: boolean;
    onViewReady: () => void;
    onPartPicked: (event: NativeEvent<{ readonly componentId: string }>) => void;
    onCameraGesture: (event: NativeEvent<CameraGesture>) => void;
    onCameraGestureEnd: () => void;
    onRendererError: (event: NativeEvent<{ readonly message: string }>) => void;
  }
>('ZappdFilament');

function toFilamentFrame(snapshot: AssemblyFrameSnapshot, includeParts: boolean): FilamentFrame {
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
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function AndroidAssemblyScene({
  assembly,
  glbArrayBuffer,
  state,
  learningState,
  onDismissLearningAnswer,
  onDismissWarning,
  onApplyParameters,
  onSetCamera,
  onSetExplodeFactor,
  onToggleExplodePreset,
  onCycleWiringVisibility,
  onSetShellVisibility,
  onFocusComponent,
  onExitPartFocus,
  onToggleIsolate,
  onRetry,
}: AssemblySceneProps & { readonly onRetry: () => void }) {
  const view = useRef<FilamentHandle>(null);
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
    if (nativeView === null || glbArrayBuffer === null) {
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
      loadRequest.current = nativeView.load(
        glbArrayBuffer,
        [...nodesById.keys()],
        toFilamentFrame(snapshot, true),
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
  }, [assembly, glbArrayBuffer, nodesById, reducedMotion, viewReady]);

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
          await nativeView.setFrame(toFilamentFrame(snapshot, includeParts));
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

  function toggleExplode() {
    interruptPlayback();
    onToggleExplodePreset();
  }

  const cannotInteract = !ready || state.isLoading;
  const canShowAnswer =
    learningState.answer.kind === 'idle' ||
    focusedId === null ||
    learningState.answer.componentId === focusedId;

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
      <View style={styles.viewport}>
        {status.kind !== 'failed' ? (
          <FilamentView
            ref={view}
            style={StyleSheet.absoluteFill}
            active={active}
            accessibilityLabel="3D assembly"
            onViewReady={() => setViewReady(true)}
            onPartPicked={({ nativeEvent }) => focus(nativeEvent.componentId)}
            onCameraGesture={({ nativeEvent }) => moveCamera(nativeEvent)}
            onCameraGestureEnd={commitCamera}
            onRendererError={({ nativeEvent }) =>
              setStatus({ kind: 'failed', message: nativeEvent.message })
            }
          />
        ) : null}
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
      </View>
      <View accessibilityRole="toolbar" style={styles.controls}>
        <SceneButton
          label={`Explode (${Math.round(explodeFactor * 100)}%)`}
          disabled={cannotInteract}
          onPress={toggleExplode}
        />
        {explodeFactor > 0.001 ? (
          <SceneButton
            label="Collapse"
            disabled={cannotInteract}
            onPress={() => onSetExplodeFactor(0)}
          />
        ) : null}
        {assemblyHasShellNodes(assembly.nodes) ? (
          <SceneButton
            label={shellVisibility === 'hidden' ? 'Show shell' : 'Hide shell'}
            disabled={cannotInteract}
            onPress={() => onSetShellVisibility(shellVisibility === 'hidden' ? 'solid' : 'hidden')}
          />
        ) : null}
        {assembly.nodes.some(({ category }) => category === 'wiring') ? (
          <SceneButton
            label={`Wiring: ${wiringVisibility}`}
            disabled={cannotInteract}
            onPress={onCycleWiringVisibility}
          />
        ) : null}
        {focusedId !== null ? (
          <SceneButton
            label={isolatedComponentId === null ? 'Isolate' : 'Show All'}
            disabled={cannotInteract}
            onPress={onToggleIsolate}
          />
        ) : (
          <>
            {!reducedMotion ? (
              <SceneButton label="Replay" disabled={cannotInteract} onPress={replay} />
            ) : null}
            <SceneButton
              label={showParts ? 'Close parts' : 'Parts'}
              disabled={cannotInteract}
              onPress={() => setShowParts((shown) => !shown)}
            />
          </>
        )}
        <SceneButton label="Reset camera" disabled={cannotInteract} onPress={resetCamera} />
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
        <LearningCallouts
          learningState={
            canShowAnswer ? learningState : { ...learningState, answer: { kind: 'idle' } }
          }
          explanationIsOverview={focusedId === null}
          answeringInOverview={focusedId === null}
          onDismissAnswer={onDismissLearningAnswer}
        />
      </ScrollView>
    </View>
  );
}

export function AssemblyScene(props: AssemblySceneProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <AndroidAssemblyScene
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
  viewport: { flex: 1, backgroundColor: '#11100F', borderRadius: 12, overflow: 'hidden' },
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
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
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
  disabled: { opacity: 0.5 },
  details: { flexGrow: 0, maxHeight: '34%' },
  detailsContent: { gap: 8 },
  partList: { gap: 6 },
});
