import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AERO_X4_BUILD_GUIDE_ID, listCatalogArchetypes } from '@/shared/domain';

import {
  createBuildTimeline,
  initialBuildPlayback,
  reduceBuildPlayback,
  sampleBuildTimeline,
} from '../model/buildTimeline.ts';
import { createCatalogBuildGuide } from '../model/catalogBuildGuide.ts';

const assemblies = listCatalogArchetypes()
  .filter(({ archetypeId }) => archetypeId !== AERO_X4_BUILD_GUIDE_ID)
  .map((catalog, index) => ({
    ...catalog,
    manifest: { manifestHash: String(index + 1).repeat(64) },
  }));

function assemblyByName(name) {
  return assemblies.find(({ commercialName }) => commercialName === name);
}

function trackIds(step) {
  return step.substeps.flatMap(({ tracks }) => tracks.map(({ componentId }) => componentId));
}

for (const assembly of assemblies) {
  test(`${assembly.commercialName} previews each modeled part exactly once`, () => {
    const guide = createCatalogBuildGuide(assembly);
    assert.ok(guide);
    assert.deepEqual(createCatalogBuildGuide(assembly), guide);
    assert.equal(guide.manifestHash, assembly.manifest.manifestHash);
    const expected = assembly.nodes
      .filter(
        ({ level, geometry }) =>
          (level === 'component' || level === 'subcomponent') &&
          geometry?.kind !== 'unavailable' &&
          geometry?.kind !== 'assembly',
      )
      .map(({ id }) => id)
      .sort();
    assert.deepEqual(guide.inventory.flatMap(({ componentIds }) => componentIds).sort(), expected);
    assert.deepEqual(guide.steps.flatMap(trackIds).sort(), expected);
    assert.ok(guide.inventory.length <= 128);
    assert.ok(
      guide.steps.every(({ substeps }) =>
        substeps.every(({ tracks }) =>
          tracks.every(({ clearance }) => clearance.kind === 'illustrative'),
        ),
      ),
    );
    if (assembly.assemblySteps.length > 0) {
      const steps = assembly.assemblySteps.toSorted((first, second) => first.order - second.order);
      assert.deepEqual(
        guide.steps.map(({ title, relationshipIds }) => [title.text, relationshipIds]),
        steps.map(({ title, relationshipIds }) => [title, relationshipIds]),
      );
    }
  });
}

test('Helix Config locates its four deck standoffs in one placement cue', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Helix Config'));
  const timeline = createBuildTimeline(guide);
  const first = guide.steps[0];
  const step = timeline.steps.get(first.slug);
  const playback = reduceBuildPlayback(step, initialBuildPlayback(step, true), {
    type: 'substep',
    index: 1,
  });
  const { frame } = sampleBuildTimeline(timeline, first.slug, playback, true, true);
  assert.equal(frame.cue.batch.kind, 'group');
  assert.deepEqual(
    frame.cue.batch.tracks.map(({ componentId }) => componentId),
    [
      'comp_multi_deck_post_1',
      'comp_multi_deck_post_2',
      'comp_multi_deck_post_3',
      'comp_multi_deck_post_4',
    ],
  );
});

test('Reachy Mini keeps setup and safety steps and focuses previously placed parts', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Reachy Mini'));
  const timeline = createBuildTimeline(guide);
  const setup = guide.steps.find(({ slug }) => slug === 'step-reachy-s01');
  const safety = guide.steps.find(({ slug }) => slug === 'step-reachy-s51');
  const motorStep = guide.steps.find(({ slug }) => slug === 'step-reachy-s17');
  const safetyTiming = timeline.steps.get(safety.slug);
  const setupFrame = sampleBuildTimeline(timeline, setup.slug, { kind: 'complete' }, true);
  const safetyFrame = sampleBuildTimeline(timeline, safety.slug, { kind: 'complete' }, true);

  assert.equal(setupFrame.frame.stage, 'inventory');
  assert.equal(setupFrame.frame.placement, null);
  assert.equal(initialBuildPlayback(safetyTiming, false).kind, 'complete');
  assert.match(safety.why.text, /5\.0 V.*before powering on/);
  assert.equal(safetyFrame.frame.stage, 'assembly');
  assert.ok(safetyFrame.frame.installedIds.has('comp_reachy_foot'));
  assert.equal(safetyFrame.frame.placement, null);
  assert.equal(safetyFrame.progress, 1);
  assert.ok(motorStep.focusComponentIds.includes('comp_reachy_cable_c6'));
  assert.ok(!trackIds(motorStep).includes('comp_reachy_cable_c6'));
});

test('Poppy Mark I offers source regions without asserting a physical build order', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Poppy Mark I'));
  assert.deepEqual(
    guide.steps.map(({ title }) => title.text),
    [
      'Pelvis and hips',
      'Legs and feet',
      'Torso',
      'Left arm',
      'Right arm',
      'Neck and head',
      'Electronics and wiring',
    ],
  );
  assert.ok(guide.steps.every(({ why }) => why.text.includes('source CAD model')));
  assert.match(guide.steps[0].substeps[0].tracks[0].clearance.reason, /unverified/);
});
