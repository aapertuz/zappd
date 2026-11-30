import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildGuideDocumentPath, parseBuildGuide } from '@/shared/domain';

import {
  createBuildTimeline,
  initialBuildPlayback,
  reduceBuildPlayback,
  resolveBuildSlug,
  sampleBuildTimeline,
} from '../model/buildTimeline.ts';

const provenance = { kind: 'derived_from_spec' };
const text = { text: 'Catalog instruction', provenance };
const hash = 'a'.repeat(64);
const assembly = {
  archetypeId: 'quadcopter_drone_v1',
  manifest: { manifestHash: hash },
  nodes: [
    { id: 'frame_root', level: 'project' },
    { id: 'frame_plate', level: 'component' },
    { id: 'motor_left', level: 'component' },
    { id: 'motor_right', level: 'component' },
  ],
  relationships: [{ id: 'mount_motor' }],
};

function track(componentId, checked = true) {
  return {
    componentId,
    insertionAxis: [0, -1, 0],
    approachMeters: 0.08,
    startMs: 0,
    durationMs: 1000,
    phase: 'placement',
    clearance: checked
      ? { kind: 'cad_checked' }
      : { kind: 'illustrative', reason: 'Contact unresolved' },
  };
}

function fixture() {
  const defaults = { title: text, why: text, tools: [], consumables: [], safetyNotes: [] };
  return {
    schemaVersion: 1,
    archetypeId: assembly.archetypeId,
    manifestHash: hash,
    steps: [
      {
        ...defaults,
        slug: 'frame',
        relationshipIds: [],
        substeps: [{ instruction: text, tracks: [track('frame_plate')] }],
      },
      {
        ...defaults,
        slug: 'motors',
        relationshipIds: ['mount_motor'],
        substeps: [
          { instruction: text, tracks: [track('motor_left')] },
          { instruction: text, tracks: [track('motor_right', false)] },
        ],
      },
    ],
    inventory: [
      {
        id: 'plate',
        label: text,
        componentIds: ['frame_plate'],
        quantity: 1,
        quantityProvenance: provenance,
      },
      {
        id: 'brushless-motors',
        label: { ...text, text: 'Brushless motors' },
        componentIds: ['motor_left', 'motor_right'],
        quantity: 2,
        quantityProvenance: provenance,
      },
    ],
    workbench: {
      widthMeters: 1,
      depthMeters: 1,
      placements: assembly.nodes.slice(1).map(({ id }, xMeters) => ({
        componentId: id,
        xMeters: xMeters * 0.1,
        zMeters: 0,
        rotationDeg: 0,
      })),
    },
  };
}

test('requires a matched manifest and every physical part in one build step, inventory row and mat position', () => {
  const guide = fixture();
  assert.equal(parseBuildGuide(guide, assembly).steps.length, 2);
  assert.notEqual(buildGuideDocumentPath(hash), buildGuideDocumentPath('b'.repeat(64)));
  assert.throws(
    () => parseBuildGuide({ ...guide, manifestHash: 'b'.repeat(64) }, assembly),
    /version/,
  );
  assert.throws(() => parseBuildGuide({ ...guide, steps: [guide.steps[0]] }, assembly), /steps/);
  guide.steps[1].substeps[0].tracks[0].componentId = 'frame_plate';
  assert.throws(() => parseBuildGuide(guide, assembly), /steps/);
  guide.steps[1].substeps[0].tracks[0].componentId = 'motor_left';
  guide.steps[1].relationshipIds.push('missing_mount');
  assert.throws(() => parseBuildGuide(guide, assembly), /relationship/);
  guide.steps[1].relationshipIds.pop();
  guide.workbench.placements.pop();
  assert.throws(() => parseBuildGuide(guide, assembly), /workbench/);
});

test('pause, replay and substep navigation reproduce the same part and pen at the same guide time', () => {
  const timeline = createBuildTimeline(parseBuildGuide(fixture(), assembly));
  const slug = resolveBuildSlug('motors', timeline);
  assert.equal(slug, 'motors');
  assert.equal(resolveBuildSlug('unknown-step', timeline), 'parts');
  const step = timeline.steps.get(slug);
  const initial = initialBuildPlayback(step, false);
  const frame = (state, reduced = false) =>
    sampleBuildTimeline(timeline, slug, state, false, reduced).frame;
  const tick = (state, deltaMs) => reduceBuildPlayback(step, state, { type: 'tick', deltaMs });
  const toggle = (state) => reduceBuildPlayback(step, state, { type: 'toggle' });
  const skip = (state) => reduceBuildPlayback(step, state, { type: 'skip' });
  assert.equal(frame(initial).stage, 'highlight');
  assert.deepEqual([...frame(initial).installedIds], ['frame_plate']);
  assert.deepEqual(frame(initial).cue, {
    batch: { kind: 'single', tracks: [track('motor_left')] },
    ring: 0,
    writing: 0,
  });
  const early = tick(initial, 300);
  assert.ok(frame(early).cue.ring > 0 && frame(early).cue.ring < 1);
  const pen = toggle(tick(initial, 1000));
  assert.equal(frame(pen).cue.ring, 1);
  assert.ok(frame(pen).cue.writing > 0 && frame(pen).cue.writing < 1);
  assert.deepEqual(frame(tick(pen, 500)), frame(pen));
  const ready = frame(tick(initial, 2300));
  assert.equal(ready.cue.writing, 1);
  assert.equal(ready.placement.progress, 0);
  const second = skip(initial);
  const direct = reduceBuildPlayback(step, initial, { type: 'substep', index: 1 });
  assert.deepEqual(frame(second), frame(direct));
  assert.equal(frame(second).cue.batch.tracks[0].componentId, 'motor_right');
  const time = step.windows[1].pickupMs + 900;
  const continuous = frame(tick(initial, time));
  const jumped = tick(direct, time - direct.elapsedMs);
  assert.deepEqual(frame(jumped), continuous);
  assert.deepEqual(frame(tick(toggle(jumped), 60)), continuous);
  assert.deepEqual([...continuous.installedIds], ['frame_plate', 'motor_left']);
  assert.ok(continuous.placement.progress > 0 && continuous.placement.progress < 1);
  assert.equal(continuous.placement.batch.tracks[0].clearance.kind, 'illustrative');
  const complete = skip(jumped);
  assert.equal(complete.kind, 'complete');
  assert.equal(frame(complete).placement.progress, 1);
  const replay = toggle(complete);
  assert.deepEqual(frame(tick(replay, time)), continuous);
  assert.equal(frame(replay).cue.ring, 0);
  const reduced = initialBuildPlayback(step, true);
  assert.equal(reduced.kind, 'paused');
  assert.deepEqual(frame(reduced, true).cue, {
    batch: { kind: 'single', tracks: [track('motor_left')] },
    ring: 1,
    writing: 1,
  });
});

test('repeated parts in one operation share the cue and travel together', () => {
  const original = fixture();
  const singlePart = createBuildTimeline(parseBuildGuide(original, assembly));
  const [left, right] = original.steps[1].substeps;
  left.tracks.push({ ...right.tracks[0], startMs: 1000 });
  original.steps[1].substeps.pop();
  const timeline = createBuildTimeline(parseBuildGuide(original, assembly));
  const step = timeline.steps.get('motors');
  const frameAt = (elapsedMs) =>
    sampleBuildTimeline(timeline, 'motors', { kind: 'paused', elapsedMs }, true).frame;
  const cue = frameAt(1000).cue;
  assert.equal(cue.batch.kind, 'group');
  assert.equal(cue.batch.label, 'Brushless motors');
  const ids = cue.batch.tracks.map(({ componentId }) => componentId);
  assert.deepEqual(ids, ['motor_left', 'motor_right']);
  const inFlight = frameAt(step.endMs - 900);
  assert.equal(inFlight.cue, null);
  assert.equal(inFlight.placement.batch, cue.batch);
  assert.ok(inFlight.placement.progress > 0 && inFlight.placement.progress < 1);
  assert.deepEqual([...inFlight.installedIds], ['frame_plate']);
  assert.equal(frameAt(step.endMs).placement.progress, 1);
  assert.ok(step.endMs < singlePart.steps.get('motors').endMs);
});
