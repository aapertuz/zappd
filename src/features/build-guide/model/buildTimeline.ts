import type { BuildGuide, BuildGuideTrack, ComponentId } from '@/shared/domain';

import type { BuildSceneFrame } from '../renderer/types';

export const PARTS_SLUG = 'parts';

const RING_MS = 600;
const WRITING_MS = 1250;
const READ_MS = 750;
const TILT_MS = 700;
const RETURN_MS = 800;
const PICKUP_MS = RING_MS + WRITING_MS + READ_MS + TILT_MS;
const EMPTY_IDS: ReadonlySet<ComponentId> = new Set();

type TrackWindow = {
  readonly track: BuildGuideTrack;
  readonly installedIds: ReadonlySet<ComponentId>;
  readonly startMs: number;
  readonly cueMs: number;
  readonly pickupMs: number;
  readonly endMs: number;
};

type TimelineStep = {
  readonly builtIds: ReadonlySet<ComponentId>;
  readonly highlightedIds: ReadonlySet<ComponentId>;
  readonly windows: readonly TrackWindow[];
  readonly substepStartsMs: readonly number[];
  readonly endMs: number;
};

export type BuildTimeline = {
  readonly steps: ReadonlyMap<string, TimelineStep>;
};

function unitInterval(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

export function createBuildTimeline(guide: BuildGuide): BuildTimeline {
  const builtIds = new Set<ComponentId>();
  const steps = new Map<string, TimelineStep>();
  for (const step of guide.steps) {
    const previous = new Set(builtIds);
    const windows: TrackWindow[] = [];
    const substepStartsMs: number[] = [];
    let cursor = 0;
    for (const substep of step.substeps) {
      substepStartsMs.push(cursor + (windows.length ? RETURN_MS : 0));
      let previousTrackEnd = 0;
      for (const track of substep.tracks) {
        const startMs = cursor;
        const cueMs = startMs + (windows.length ? RETURN_MS : 0) + track.startMs - previousTrackEnd;
        const pickupMs = cueMs + PICKUP_MS;
        const endMs = pickupMs + 2700 + track.durationMs;
        windows.push({ track, installedIds: new Set(builtIds), startMs, cueMs, pickupMs, endMs });
        builtIds.add(track.componentId);
        previousTrackEnd = track.startMs + track.durationMs;
        cursor = endMs;
      }
    }
    steps.set(step.slug, {
      builtIds: previous,
      highlightedIds: new Set(windows.map(({ track }) => track.componentId)),
      windows,
      substepStartsMs,
      endMs: cursor,
    });
  }
  return { steps };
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
  return { kind: reducedMotion ? 'paused' : 'playing', elapsedMs: 0 };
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
  reducedMotion = false,
): { readonly frame: BuildSceneFrame; readonly activeSubstep: number; readonly progress: number } {
  const step = timeline.steps.get(slug);
  if (step === undefined || playback.kind === 'parts') {
    return {
      frame: {
        stage: 'inventory',
        cameraBlend: 0,
        cameraTravel: 0,
        undersideView: false,
        installedIds: EMPTY_IDS,
        highlightedIds: EMPTY_IDS,
        dimmedIds: EMPTY_IDS,
        placement: null,
        cue: null,
      },
      activeSubstep: 0,
      progress: 0,
    };
  }
  const elapsedMs = playback.kind === 'complete' ? step.endMs : playback.elapsedMs;
  const window = step.windows.findLast(({ startMs }) => startMs <= elapsedMs) ?? step.windows[0];
  if (!window) throw new Error('A guide step requires a placement');
  const cueTime = elapsedMs - window.cueMs;
  const tilt = smooth(unitInterval((cueTime - PICKUP_MS + TILT_MS) / TILT_MS));
  const returning =
    window.startMs === 0 ? 0 : 1 - smooth(unitInterval((elapsedMs - window.startMs) / RETURN_MS));
  const progress = unitInterval((elapsedMs - window.pickupMs) / (window.endMs - window.pickupMs));
  const cameraTravel = Math.max(returning, smooth(unitInterval((progress - 0.49) / 0.26)));
  return {
    frame: {
      stage: elapsedMs >= window.pickupMs ? 'assembly' : tilt || returning ? 'tilt' : 'highlight',
      cameraBlend: Math.max(returning, tilt),
      cameraTravel,
      undersideView: step.windows.some(({ track }) => track.insertionAxis[1] > 0.9),
      installedIds: window.installedIds,
      highlightedIds: step.highlightedIds,
      dimmedIds: showLayers || playback.kind === 'complete' ? EMPTY_IDS : step.builtIds,
      placement: { track: window.track, progress },
      cue:
        elapsedMs >= window.cueMs && elapsedMs < window.pickupMs
          ? {
              componentId: window.track.componentId,
              ring: reducedMotion ? 1 : unitInterval(cueTime / RING_MS),
              writing: reducedMotion ? 1 : unitInterval((cueTime - RING_MS) / WRITING_MS),
            }
          : null,
    },
    activeSubstep: Math.max(
      0,
      step.substepStartsMs.findLastIndex((start) => start <= elapsedMs),
    ),
    progress: elapsedMs / step.endMs,
  };
}
