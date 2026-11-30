import {
  AERO_X4_BUILD_GUIDE_ID,
  type BuildGuide,
  type BuildGuideTrack,
  type ComponentId,
} from '@/shared/domain';

import type { BuildPlacementBatch, BuildSceneFrame } from '../renderer/types';

export const PARTS_SLUG = 'parts';

const RING_MS = 600;
const WRITING_MS = 1250;
const READ_MS = 750;
const TILT_MS = 700;
const RETURN_MS = 800;
const PICKUP_MS = RING_MS + WRITING_MS + READ_MS + TILT_MS;
const AERO_GROUPED_FAMILY_IDS = new Set([
  'motor-arms',
  'frame-standoffs',
  'brushless-motors',
  'propellers',
  'hub-covers',
]);
const EMPTY_IDS: ReadonlySet<ComponentId> = new Set();

type TrackWindow = {
  readonly batch: BuildPlacementBatch;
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
  readonly previousSlugs: ReadonlyMap<string, string>;
};

function unitInterval(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

type InventoryFamily = BuildGuide['inventory'][number];

function groupPlacements(
  tracks: readonly BuildGuideTrack[],
  families: ReadonlyMap<ComponentId, InventoryFamily>,
): readonly BuildPlacementBatch[] {
  const runs: {
    family: InventoryFamily | undefined;
    tracks: [BuildGuideTrack, ...BuildGuideTrack[]];
  }[] = [];
  for (const track of tracks) {
    const family = families.get(track.componentId);
    const run = runs.at(-1);
    const previous = run?.tracks.at(-1);
    if (
      family &&
      run?.family === family &&
      previous &&
      track.startMs === previous.startMs + previous.durationMs
    ) {
      run.tracks.push(track);
    } else {
      runs.push({ family, tracks: [track] });
    }
  }
  return runs.map(({ family, tracks: [first, second, ...rest] }) =>
    family && second
      ? { kind: 'group', label: family.label.text, tracks: [first, second, ...rest] }
      : { kind: 'single', tracks: [first] },
  );
}

export function createBuildTimeline(guide: BuildGuide): BuildTimeline {
  const families = new Map<ComponentId, InventoryFamily>();
  for (const family of guide.inventory) {
    const aeroFamily =
      guide.archetypeId === AERO_X4_BUILD_GUIDE_ID && AERO_GROUPED_FAMILY_IDS.has(family.id);
    if (!family.animateTogether && !aeroFamily) continue;
    for (const id of family.componentIds) families.set(id, family);
  }
  const builtIds = new Set<ComponentId>();
  const steps = new Map<string, TimelineStep>();
  const previousSlugs = new Map<string, string>();
  for (const step of guide.steps) {
    for (const slug of step.previousSlugs ?? []) previousSlugs.set(slug, step.slug);
    const previous = new Set(builtIds);
    const windows: TrackWindow[] = [];
    const substepStartsMs: number[] = [];
    let cursor = 0;
    for (const substep of step.substeps) {
      substepStartsMs.push(cursor + (windows.length ? RETURN_MS : 0));
      let previousTrackEnd = 0;
      for (const batch of groupPlacements(substep.tracks, families)) {
        const startMs = cursor;
        const cueMs =
          startMs + (windows.length ? RETURN_MS : 0) + batch.tracks[0].startMs - previousTrackEnd;
        const pickupMs = cueMs + PICKUP_MS;
        const endMs = pickupMs + 2700 + Math.max(...batch.tracks.map((track) => track.durationMs));
        windows.push({ batch, installedIds: new Set(builtIds), startMs, cueMs, pickupMs, endMs });
        for (const track of batch.tracks) builtIds.add(track.componentId);
        const lastTrack = batch.tracks.at(-1) ?? batch.tracks[0];
        previousTrackEnd = lastTrack.startMs + lastTrack.durationMs;
        cursor = endMs;
      }
    }
    steps.set(step.slug, {
      builtIds: previous,
      highlightedIds: new Set(
        step.focusComponentIds ??
          windows.flatMap(({ batch }) => batch.tracks.map(({ componentId }) => componentId)),
      ),
      windows,
      substepStartsMs,
      endMs: cursor,
    });
  }
  return { steps, previousSlugs };
}

export function resolveBuildSlug(slug: string, timeline: BuildTimeline): string {
  return timeline.steps.has(slug) ? slug : (timeline.previousSlugs.get(slug) ?? PARTS_SLUG);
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
  if (step.endMs === 0) return { kind: 'complete' };
  return { kind: reducedMotion ? 'paused' : 'playing', elapsedMs: 0 };
}

export function reduceBuildPlayback(
  step: TimelineStep | undefined,
  playback: BuildPlayback,
  action: PlaybackAction,
): BuildPlayback {
  if (step === undefined || step.endMs === 0 || playback.kind === 'parts') return playback;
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
  if (!window) {
    const hasInstalledParts = step.builtIds.size > 0;
    return {
      frame: {
        stage: hasInstalledParts ? 'assembly' : 'inventory',
        cameraBlend: hasInstalledParts ? 1 : 0,
        cameraTravel: hasInstalledParts ? 1 : 0,
        undersideView: false,
        installedIds: step.builtIds,
        highlightedIds: step.highlightedIds,
        dimmedIds:
          showLayers || step.highlightedIds.size === 0
            ? EMPTY_IDS
            : new Set([...step.builtIds].filter((id) => !step.highlightedIds.has(id))),
        placement: null,
        cue: null,
      },
      activeSubstep: 0,
      progress: 1,
    };
  }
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
      undersideView: window.batch.tracks.some(({ insertionAxis }) => insertionAxis[1] > 0.9),
      installedIds: window.installedIds,
      highlightedIds: step.highlightedIds,
      dimmedIds: showLayers || playback.kind === 'complete' ? EMPTY_IDS : step.builtIds,
      placement: { batch: window.batch, progress },
      cue:
        elapsedMs >= window.cueMs && elapsedMs < window.pickupMs
          ? {
              batch: window.batch,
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
