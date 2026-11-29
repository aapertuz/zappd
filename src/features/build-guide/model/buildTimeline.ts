import type { BuildGuide, BuildGuideTrack, ComponentId } from '@/shared/domain';

import type { NodeAssemblyWindow } from '@/features/assembly-explorer';

import type { BuildSceneFrame } from '../renderer/types';

export const PARTS_SLUG = 'parts';

const HIGHLIGHT_MS = 2400;
const TILT_MS = 850;
const ASSEMBLY_START_MS = HIGHLIGHT_MS + TILT_MS;

type TrackWindow = NodeAssemblyWindow & { readonly clearance: BuildGuideTrack['clearance'] };

type TimelineStep = {
  readonly builtIds: ReadonlySet<ComponentId>;
  readonly unbuiltIds: ReadonlySet<ComponentId>;
  readonly highlightedIds: ReadonlySet<ComponentId>;
  readonly windows: readonly TrackWindow[];
  readonly substepStartsMs: readonly number[];
  readonly endMs: number;
};

export type BuildTimeline = {
  readonly inventoryIds: ReadonlySet<ComponentId>;
  readonly steps: ReadonlyMap<string, TimelineStep>;
};

function unitInterval(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

export function createBuildTimeline(guide: BuildGuide): BuildTimeline {
  const inventoryIds = new Set(guide.inventory.flatMap(({ componentIds }) => componentIds));
  const builtIds = new Set<ComponentId>();
  const steps = new Map<string, TimelineStep>();
  for (const step of guide.steps) {
    const previous = new Set(builtIds);
    const unbuiltIds = new Set([...inventoryIds].filter((id) => !builtIds.has(id)));
    const windows: TrackWindow[] = [];
    const substepStartsMs: number[] = [];
    let startMs = ASSEMBLY_START_MS;
    for (const [index, substep] of step.substeps.entries()) {
      substepStartsMs.push(startMs);
      let endMs = startMs;
      for (const track of substep.tracks) {
        const [x, y, z] = track.insertionAxis;
        const start = startMs + track.startMs;
        const end = start + track.durationMs;
        const distance = -track.approachMeters;
        windows.push({
          nodeId: track.componentId,
          stepOrder: index + 1,
          startSec: start / 1000,
          endSec: end / 1000,
          approachOffsetMeters: [x * distance, y * distance, z * distance],
          clearance: track.clearance,
        });
        builtIds.add(track.componentId);
        endMs = Math.max(endMs, end);
      }
      startMs = endMs;
    }
    steps.set(step.slug, {
      builtIds: previous,
      unbuiltIds,
      highlightedIds: new Set(windows.map(({ nodeId }) => nodeId)),
      windows,
      substepStartsMs,
      endMs: startMs,
    });
  }
  return { inventoryIds, steps };
}

export function resolveBuildSlug(slug: string, timeline: BuildTimeline): string {
  return timeline.steps.has(slug) ? slug : PARTS_SLUG;
}

export type BuildPlayback =
  | { readonly kind: 'parts' }
  | { readonly kind: 'playing' | 'paused'; readonly elapsedMs: number }
  | { readonly kind: 'complete' };

type PlaybackAction =
  | { readonly type: 'tick'; readonly deltaMs: number }
  | { readonly type: 'toggle' | 'skip' }
  | { readonly type: 'substep'; readonly index: number };

export function initialBuildPlayback(
  step: TimelineStep | undefined,
  reducedMotion: boolean,
): BuildPlayback {
  if (step === undefined) return { kind: 'parts' };
  return reducedMotion ? { kind: 'complete' } : { kind: 'playing', elapsedMs: 0 };
}

export function reduceBuildPlayback(
  step: TimelineStep | undefined,
  playback: BuildPlayback,
  action: PlaybackAction,
): BuildPlayback {
  if (step === undefined || playback.kind === 'parts') return playback;
  const elapsedMs = playback.kind === 'complete' ? step.endMs : playback.elapsedMs;
  switch (action.type) {
    case 'tick': {
      if (playback.kind !== 'playing') return playback;
      const next = elapsedMs + action.deltaMs;
      return next >= step.endMs ? { kind: 'complete' } : { kind: 'playing', elapsedMs: next };
    }
    case 'toggle':
      if (playback.kind === 'complete') return { kind: 'playing', elapsedMs: 0 };
      return { kind: playback.kind === 'playing' ? 'paused' : 'playing', elapsedMs };
    case 'skip': {
      const next = step.substepStartsMs.find((start) => start > elapsedMs);
      return next === undefined ? { kind: 'complete' } : { kind: 'playing', elapsedMs: next };
    }
    case 'substep': {
      const start = step.substepStartsMs[action.index];
      return start === undefined ? playback : { kind: 'playing', elapsedMs: start };
    }
  }
}

export function sampleBuildTimeline(
  timeline: BuildTimeline,
  slug: string,
  playback: BuildPlayback,
  showLayers: boolean,
): { readonly frame: BuildSceneFrame; readonly activeSubstep: number; readonly progress: number } {
  const step = timeline.steps.get(slug);
  if (step === undefined || playback.kind === 'parts') {
    return {
      frame: {
        stage: 'inventory',
        cameraBlend: 0,
        unbuiltIds: timeline.inventoryIds,
        highlightedIds: new Set(),
        poses: [],
      },
      activeSubstep: 0,
      progress: 0,
    };
  }

  const elapsedMs = playback.kind === 'complete' ? step.endMs : playback.elapsedMs;
  const timeSec = elapsedMs / 1000;
  const cameraBlend = smooth(unitInterval((elapsedMs - HIGHLIGHT_MS) / TILT_MS));
  const stage = elapsedMs < HIGHLIGHT_MS ? 'highlight' : cameraBlend < 1 ? 'tilt' : 'assembly';
  const activeSubstep = Math.max(
    0,
    step.substepStartsMs.findLastIndex((start) => start <= elapsedMs),
  );
  const previousOpacity =
    showLayers || stage !== 'assembly' || playback.kind === 'complete' ? 1 : 0.28;
  const poses: BuildSceneFrame['poses'][number][] = [...step.builtIds].map((componentId) => ({
    componentId,
    translationMeters: [0, 0, 0],
    opacity: previousOpacity,
  }));
  for (const window of step.windows) {
    if (window.startSec > timeSec) continue;
    const progress = unitInterval((timeSec - window.startSec) / (window.endSec - window.startSec));
    const checked = window.clearance.kind === 'cad_checked';
    const remaining = checked ? 1 - smooth(progress) : 0;
    const [x, y, z] = window.approachOffsetMeters;
    const opacity = checked ? 1 : smooth(progress);
    poses.push({
      componentId: window.nodeId,
      translationMeters:
        remaining === 0 ? [0, 0, 0] : [x * remaining, y * remaining, z * remaining],
      opacity,
    });
  }
  return {
    frame: {
      stage,
      cameraBlend,
      unbuiltIds: step.unbuiltIds,
      highlightedIds: step.highlightedIds,
      poses,
    },
    activeSubstep,
    progress: elapsedMs / step.endMs,
  };
}
