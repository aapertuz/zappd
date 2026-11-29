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
        id: 'motors',
        label: text,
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

test('deep links resolve, earlier parts leave the mat, and pause, skip and replay retain the current substep', () => {
  const timeline = createBuildTimeline(parseBuildGuide(fixture(), assembly));
  const slug = resolveBuildSlug('motors', timeline);
  assert.equal(slug, 'motors');
  assert.equal(resolveBuildSlug('unknown-step', timeline), 'parts');
  const step = timeline.steps.get(slug);
  const initial = initialBuildPlayback(step, false);
  const starting = sampleBuildTimeline(timeline, slug, initial, false);
  assert.equal(starting.frame.stage, 'highlight');
  assert.deepEqual([...starting.frame.unbuiltIds], ['motor_left', 'motor_right']);
  const paused = reduceBuildPlayback(step, initial, { type: 'toggle' });
  assert.deepEqual(reduceBuildPlayback(step, paused, { type: 'tick', deltaMs: 400 }), paused);
  const first = reduceBuildPlayback(step, paused, { type: 'skip' });
  const moving = sampleBuildTimeline(timeline, slug, first, false);
  assert.equal(moving.frame.stage, 'assembly');
  assert.equal(moving.frame.poses[0].opacity, 0.28);
  assert.equal(moving.frame.poses[1].translationMeters[1], 0.08);
  const second = reduceBuildPlayback(step, first, { type: 'skip' });
  const stationary = sampleBuildTimeline(timeline, slug, second, false);
  assert.equal(stationary.activeSubstep, 1);
  assert.deepEqual(stationary.frame.poses[2].translationMeters, [0, 0, 0]);
  assert.equal(stationary.frame.poses[2].opacity, 0);
  const done = reduceBuildPlayback(step, second, { type: 'tick', deltaMs: 1000 });
  assert.equal(done.kind, 'complete');
  assert.equal(sampleBuildTimeline(timeline, slug, done, false).frame.poses[2].opacity, 1);
  assert.deepEqual(reduceBuildPlayback(step, done, { type: 'toggle' }), initial);
  assert.deepEqual(initialBuildPlayback(step, true), done);
});
