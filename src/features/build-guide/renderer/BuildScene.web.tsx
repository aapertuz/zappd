import { useEffect, useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { disposeObjectSubtree } from '@/shared/ui/cadStudio';

import { resolveAssemblyDisplayStyles } from '@/features/assembly-explorer';

import { createBuildCueAnnotations, positionBuildAnnotations } from './buildAnnotations';
import styles from './BuildScene.web.module.css';
import { createBuildWorkbench, type BuildWorkbench } from './buildWorkbench';
import type { BuildSceneProps } from './types';

export function BuildScene(props: BuildSceneProps) {
  const { assembly, glbArrayBuffer, guide } = props;
  const latest = useRef(props);
  const root = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const annotations = useRef<HTMLDivElement>(null);
  const cues = useRef<SVGSVGElement>(null);
  const scheduleDraw = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    latest.current = props;
    scheduleDraw.current?.();
  }, [props]);

  useEffect(() => {
    const host = mount.current;
    const overlay = annotations.current;
    const cueLayer = cues.current;
    const container = root.current;
    if (!host || !overlay || !cueLayer || !container) return;
    latest.current.onReadyChange(false);
    container.dataset.buildScene = 'loading';
    const positionCue = createBuildCueAnnotations(cueLayer, assembly.nodes);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      container.dataset.buildScene = 'unavailable';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    const canvas = renderer.domElement;
    host.append(canvas);

    let disposed = false;
    let unavailable = false;
    let workbench: BuildWorkbench | null = null;
    let frameHandle: number | null = null;
    let thumbnailTimer: number | null = null;
    let width = 0;
    let height = 0;
    let previous: BuildSceneProps | null = null;
    const draw = () => {
      frameHandle = null;
      if (workbench === null || width === 0 || height === 0 || unavailable) return;
      const state = latest.current;
      const { frame } = state;
      const lastFrame = previous?.frame;
      const needsDraw =
        previous?.zoom !== state.zoom ||
        lastFrame?.cameraBlend !== frame.cameraBlend ||
        lastFrame.cameraTravel !== frame.cameraTravel ||
        lastFrame.undersideView !== frame.undersideView ||
        lastFrame.installedIds !== frame.installedIds ||
        lastFrame.dimmedIds !== frame.dimmedIds ||
        lastFrame.placement?.batch !== frame.placement?.batch ||
        lastFrame.placement?.progress !== frame.placement?.progress;
      if (needsDraw) workbench.draw(frame, width / height, state.zoom);
      if (
        needsDraw ||
        lastFrame?.stage !== frame.stage ||
        previous?.hoveredGroupId !== state.hoveredGroupId
      ) {
        positionBuildAnnotations(overlay, workbench, state, width, height);
      }
      if (
        needsDraw ||
        lastFrame?.cue?.batch !== frame.cue?.batch ||
        lastFrame?.cue?.ring !== frame.cue?.ring ||
        lastFrame?.cue?.writing !== frame.cue?.writing
      ) {
        positionCue(workbench, frame.cue, width, height);
      }
      previous = state;
    };

    function requestDraw() {
      if (frameHandle === null && !disposed) frameHandle = window.requestAnimationFrame(draw);
    }

    const thumbnails: Record<string, string> = {};
    function capture(index: number) {
      if (workbench === null || disposed || unavailable) return;
      if (width > 0 && height > 0) {
        const thumbnail = workbench.captureThumbnail(index);
        if (thumbnail !== null) thumbnails[thumbnail[0]] = thumbnail[1];
        if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
        previous = null;
        draw();
        index++;
        const complete = index >= workbench.thumbnailCount;
        if (complete || index === 1 || index % 4 === 0) {
          latest.current.onThumbnails({ ...thumbnails });
        }
        if (complete) return;
      }
      thumbnailTimer = window.setTimeout(() => capture(index), 80);
    }

    const resize = () => {
      const nextWidth = host.clientWidth;
      const nextHeight = host.clientHeight;
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth;
      height = nextHeight;
      previous = null;
      if (width > 0 && height > 0) renderer.setSize(width, height, false);
      requestDraw();
    };

    const fail = () => {
      unavailable = true;
      overlay.hidden = true;
      cueLayer.style.display = 'none';
      canvas.hidden = true;
      container.dataset.buildScene = 'unavailable';
      latest.current.onReadyChange(false);
    };

    function contextLost(event: Event) {
      event.preventDefault();
      fail();
    }

    scheduleDraw.current = requestDraw;
    canvas.addEventListener('webglcontextlost', contextLost);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    void new GLTFLoader().parseAsync(glbArrayBuffer, '').then(
      ({ scene }) => {
        if (disposed || unavailable) {
          disposeObjectSubtree(scene);
          return;
        }
        try {
          workbench = createBuildWorkbench(
            renderer,
            scene,
            guide,
            resolveAssemblyDisplayStyles({
              archetypeId: assembly.archetypeId,
              nodes: assembly.nodes,
            }),
          );
        } catch {
          disposeObjectSubtree(scene);
          fail();
          return;
        }
        container.dataset.buildScene = 'ready';
        latest.current.onReadyChange(true);
        requestDraw();
        thumbnailTimer = window.setTimeout(() => capture(0), 110);
      },
      () => {
        if (!disposed) fail();
      },
    );

    return () => {
      disposed = true;
      scheduleDraw.current = null;
      observer.disconnect();
      if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
      if (thumbnailTimer !== null) window.clearTimeout(thumbnailTimer);
      canvas.removeEventListener('webglcontextlost', contextLost);
      overlay.hidden = true;
      cueLayer.style.display = 'none';
      workbench?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [assembly.archetypeId, assembly.nodes, glbArrayBuffer, guide]);

  return (
    <div ref={root} className={styles.workbench} data-build-scene="loading">
      <div ref={mount} className={styles.viewport} role="img" aria-label="3D assembly workbench" />
      <div ref={annotations} className={styles.annotations} hidden aria-hidden="true">
        {guide.inventory.map(({ id, label, quantity, componentIds }) => (
          <div key={id} data-workbench-group="" hidden>
            {componentIds.map((componentId) => (
              <span key={componentId} className={styles.ring} data-workbench-ring="" hidden />
            ))}
            <span className={styles.label} data-workbench-label="">
              <span className={styles.partName}>{label.text}</span>
              <span className={styles.quantity} data-workbench-count="">
                ×{quantity}
              </span>
            </span>
          </div>
        ))}
      </div>
      <svg ref={cues} className={styles.cues} data-workbench-cue="" aria-hidden="true">
        <g className={styles.cueRings} data-workbench-cue-rings="" />
        <g data-workbench-cue-label="">
          <rect className={styles.cueBackdrop} data-workbench-cue-backdrop="" rx={4} />
          <path
            className={styles.cueLettering}
            data-workbench-cue-lettering=""
            vectorEffect="non-scaling-stroke"
          />
          <text
            className={styles.cueFallback}
            data-workbench-cue-fallback=""
            lengthAdjust="spacingAndGlyphs"
          />
        </g>
      </svg>
      <p className={styles.notice} role="status">
        3D workbench unavailable
      </p>
    </div>
  );
}
