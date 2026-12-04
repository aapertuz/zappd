import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AERO_X4_BUILD_GUIDE_ID, listCatalogArchetypes } from '@/shared/domain';

import { readBuildGuideProgress } from '../model/buildGuideProgress.ts';
import {
  createBuildTimeline,
  initialBuildPlayback,
  reduceBuildPlayback,
  resolveBuildSlug,
  sampleBuildTimeline,
} from '../model/buildTimeline.ts';
import { createCatalogBuildGuide } from '../model/catalogBuildGuide.ts';

const assemblies = listCatalogArchetypes()
  .filter(({ archetypeId }) => archetypeId !== AERO_X4_BUILD_GUIDE_ID)
  .map((catalog, index) => ({
    ...catalog,
    manifest: { manifestHash: (index + 1).toString(16).padStart(64, '0') },
  }));

function assemblyByName(name) {
  return assemblies.find(({ commercialName }) => commercialName === name);
}

function trackIds(step) {
  return step.substeps.flatMap(({ tracks }) => tracks.map(({ componentId }) => componentId));
}

function assertPlacementBatch(guide, slug, componentIds) {
  const timeline = createBuildTimeline(guide);
  const timing = timeline.steps.get(slug);
  const step = guide.steps.find((entry) => entry.slug === slug);
  const index = step.substeps.findIndex(({ tracks }) =>
    tracks.some(({ componentId }) => componentId === componentIds[0]),
  );
  const playback = reduceBuildPlayback(timing, initialBuildPlayback(timing, true), {
    type: 'substep',
    index,
  });
  const cue = sampleBuildTimeline(timeline, slug, playback, true, true).frame.cue;
  assert.equal(cue?.batch.kind, 'group');
  assert.deepEqual(
    cue.batch.tracks.map(({ componentId }) => componentId).sort(),
    componentIds.toSorted(),
  );

  const inTransit = reduceBuildPlayback(timing, playback, { type: 'tick', deltaMs: 4300 });
  const { placement } = sampleBuildTimeline(timeline, slug, inTransit, true).frame;
  assert.deepEqual(placement.batch, cue.batch);
  assert.ok(placement.progress > 0 && placement.progress < 1);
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
      const actual = guide.steps.map(({ title, relationshipIds }) => [title.text, relationshipIds]);
      if (assembly.commercialName === 'Helix Config') {
        const isRotor = ({ id }) => /^step_multi_propeller_\d+$/.test(id);
        const rotorSteps = steps.filter(isRotor);
        const expected = steps
          .filter((step) => !isRotor(step) || step === rotorSteps[0])
          .map(({ id, title, relationshipIds }) =>
            id === rotorSteps[0].id
              ? ['Install the rotor assemblies', rotorSteps.flatMap((step) => step.relationshipIds)]
              : [title, relationshipIds],
          );
        assert.deepEqual(actual, expected);
        return;
      }
      assert.deepEqual(
        actual,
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

test('Helix Config moves the rotor arms, motors, and propellers in dependency order', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Helix Config'));
  const slug = 'step-multi-propeller-1';
  const families = ['arm', 'motor', 'propeller'].map((family) =>
    [1, 2, 3, 4].map((rotor) => `comp_multi_${family}_${rotor}`),
  );
  for (const ids of families) assertPlacementBatch(guide, slug, ids);
  assert.deepEqual(trackIds(guide.steps.find((step) => step.slug === slug)), families.flat());
  assert.equal(resolveBuildSlug('step-multi-propeller-4', createBuildTimeline(guide)), slug);
  assert.equal(
    readBuildGuideProgress(guide, { stepSlug: 'step-multi-propeller-4' }).stepSlug,
    slug,
  );
});

test('Strider Q4 moves rails then shoulder frames together and batches each leg’s three servos', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Strider Q4'));
  const rails = ['comp_oq_chassis_left', 'comp_oq_chassis_right'];
  const shoulders = ['comp_oq_front_shoulder', 'comp_oq_rear_shoulder'];
  const chassis = guide.steps.find(({ slug }) => slug === 'step-oq-1');
  assertPlacementBatch(guide, chassis.slug, rails);
  assertPlacementBatch(guide, chassis.slug, shoulders);
  const progress = readBuildGuideProgress(guide, {
    checkedParts: { 'part-comp-oq-chassis-left': true },
  });
  assert.ok(!progress.checkedParts.has('chassis-rails'));
  assert.deepEqual(trackIds(chassis), [
    'comp_oq_bottom',
    ...rails,
    ...shoulders,
    'comp_oq_electronics_plate',
  ]);
  for (const [index, leg] of ['front_left', 'front_right', 'rear_left', 'rear_right'].entries()) {
    assertPlacementBatch(
      guide,
      `step-oq-${index + 2}`,
      ['', '_upper', '_knee'].map((joint) => `comp_oq_${leg}${joint}_servo`),
    );
  }
});

test('Nova II moves each wheel hardware pair in its own transfer', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Nova II'));
  const slug = 'step-rover-2';
  const families = [
    'comp_wheel_bracket',
    'comp_steering_servo',
    'subcomp_axle_flange',
    'comp_drive_motor',
  ].map((family) => ['left', 'right'].map((side) => `${family}_${side}`));
  for (const ids of families) assertPlacementBatch(guide, slug, ids);
  assert.deepEqual(trackIds(guide.steps.find((step) => step.slug === slug)), families.flat());
});

test('Kinetix 5 plays its dependent wrist mounts and daisy-chain routes separately', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Kinetix 5'));
  const wrist = guide.steps.find(({ slug }) => slug === 'step-arm-4');
  const cables = guide.steps.find(({ slug }) => slug === 'step-arm-7');
  assert.deepEqual(
    wrist.substeps.map(({ tracks }) => tracks.map(({ componentId }) => componentId)),
    [
      ['comp_wrist_pitch_servo'],
      ['comp_wrist_clevis'],
      ['subcomp_wrist_roll_servo'],
      ['comp_wrist_roll_palm'],
      ['subcomp_gripper_servo'],
      ['subcomp_moving_jaw'],
    ],
  );
  assert.deepEqual(
    cables.substeps.map(({ tracks }) => tracks.map(({ componentId }) => componentId)),
    [1, 2, 3, 4, 5, 6].map((index) => [`comp_so100_cable_bus_${index}`]),
  );
});

test('Reachy Mini pairs the fisheyes and each mirrored antenna family within its step', () => {
  const guide = createCatalogBuildGuide(assemblyByName('Reachy Mini'));
  const mirroredParts = [
    ['step-reachy-s34', 'm12_lens'],
    ['step-reachy-s37', 'antenna_holder'],
    ['step-reachy-s37', 'antenna_interface'],
    ['step-reachy-s37', 'antenna_servo'],
    ['step-reachy-s50', 'antenna_body'],
    ['step-reachy-s50', 'antenna'],
  ];
  for (const [slug, family] of mirroredParts) {
    assertPlacementBatch(
      guide,
      slug,
      ['l', 'r'].map((side) => `comp_reachy_${family}_${side}`),
    );
  }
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

test('Poppy Mark I seats repeated screws together within each walkthrough region', () => {
  const assembly = assemblyByName('Poppy Mark I');
  const guide = createCatalogBuildGuide(assembly);
  const screws = new Set(
    assembly.nodes.filter(({ name }) => name.startsWith('WB_M2.5x8_ISO')).map(({ id }) => id),
  );
  for (const [slug, quantity] of [
    ['pelvis-and-hips', 6],
    ['legs-and-feet', 8],
    ['torso', 6],
    ['left-arm', 5],
    ['right-arm', 5],
  ]) {
    const step = guide.steps.find((entry) => entry.slug === slug);
    const ids = trackIds(step).filter((id) => screws.has(id));
    assert.equal(ids.length, quantity);
    assertPlacementBatch(guide, slug, ids);
    assert.deepEqual(
      step.substeps.at(-1).tracks.map(({ componentId }) => componentId),
      ids,
    );
  }
  assertPlacementBatch(guide, 'neck-and-head', ['poppy_1_28_10', 'poppy_1_28_11']);
  assertPlacementBatch(guide, 'electronics-and-wiring', ['poppy_1_18', 'poppy_1_19']);
});
