import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getCatalogArchetypeById } from '../../../shared/domain/catalog.ts';
import {
  buildAssemblySchedule,
  createAssemblyAnimationController,
  FOCUS_IN_DURATION_SEC,
  FOCUS_OUT_DURATION_SEC,
  settleAssemblyPlayback,
  stepSpringScalar,
} from '../model/assemblyAnimation.ts';
import { DEFAULT_EXPLORER_CAMERA } from '../model/explorerState.ts';

const TARGETS = {
  explodeFactor: 0,
  activeExplodeStage: 'all',
  camera: DEFAULT_EXPLORER_CAMERA,
  isolatedComponentId: null,
  separatedOffsets: {},
};

function getCatalogAssembly(archetypeId) {
  const assembly = getCatalogArchetypeById(archetypeId);
  assert.ok(assembly);
  return assembly;
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function finishAnimation(controller, targets, dtSec = 1 / 60) {
  for (let frame = 0; frame < 300; frame += 1) {
    const snapshot = controller.step(dtSec, targets);
    if (!snapshot.isActive) return snapshot;
  }
  assert.fail('Animation did not settle');
}

describe('assembly playback', () => {
  for (const [id, partCount, expectedDuration] of [
    ['open_source_rover_v1', 27, 3.1],
    ['robotic_arm_3dof_v1', 29, 3.1],
    ['quadcopter_drone_v1', 45, 3.1],
  ]) {
    it(`schedules all ${partCount} CAD parts in instruction order for ${id}`, () => {
      const assembly = getCatalogAssembly(id);
      const steps = [...assembly.assemblySteps].sort((a, b) => a.order - b.order);
      const schedule = buildAssemblySchedule({ ...assembly, assemblySteps: [...steps].reverse() });
      const cadParts = assembly.nodes.filter(({ level }) =>
        ['component', 'subcomponent'].includes(level),
      );
      assert.equal(schedule.length, partCount);
      assert.deepEqual(
        new Set(schedule.map(({ nodeId }) => nodeId)),
        new Set(cadParts.map(({ id }) => id)),
      );
      assert.deepEqual(
        schedule.map(({ nodeId, stepOrder }) => [nodeId, stepOrder]),
        steps.flatMap(({ order, componentIds }) => componentIds.map((nodeId) => [nodeId, order])),
      );
      assert.ok(
        schedule.every(({ approachOffsetMeters }) => Math.hypot(...approachOffsetMeters) > 0),
      );
      assert.ok(Math.abs(schedule.at(-1).endSec - expectedDuration) <= 0.1);

      for (const step of steps.slice(1)) {
        const previous = schedule.filter(({ stepOrder }) => stepOrder === step.order - 1);
        const current = schedule.filter(({ stepOrder }) => stepOrder === step.order);
        assert.ok(current[0].startSec < previous.at(-1).endSec);
      }
    });

    it(`seats each part at rest as ${id} assembles`, () => {
      const assembly = getCatalogAssembly(id);
      const controller = createAssemblyAnimationController({ assembly, targets: TARGETS });
      const { schedule } = controller;
      const first = schedule[0];
      const last = schedule.at(-1);
      const initial = controller.step(0, TARGETS);
      assert.equal(initial.assemblyStatus, 'assembling');
      assert.equal(initial.assemblyProgress, 0);
      for (const { nodeId } of schedule) {
        const pose = initial.nodePoses[nodeId];
        assert.equal(pose.visible, false);
        assert.equal(pose.opacity, 0);
      }

      const shortlyAfterStart = controller.step(0.1 * (first.endSec - first.startSec), TARGETS);
      const arriving = shortlyAfterStart.nodePoses[first.nodeId];
      assert.equal(arriving.visible, true);
      assert.equal(arriving.isAnimatingOpacity, true);
      assert.ok(arriving.opacity > 0 && arriving.opacity < 1);
      assert.ok(arriving.scale > 0.94 && arriving.scale < 1);

      const partlyAssembled = controller.step(last.endSec * 0.5, TARGETS);
      const firstNode = assembly.nodes.find(({ id }) => id === first.nodeId);
      assert.equal(partlyAssembled.nodePoses[first.nodeId].opacity, 1);
      assert.deepEqual(
        partlyAssembled.nodePoses[first.nodeId].worldPositionMeters,
        firstNode.restPositionMeters,
      );
      assert.equal(partlyAssembled.nodePoses[last.nodeId].visible, false);

      const settled = finishAnimation(controller, TARGETS, 1 / 12);
      assert.equal(settled.assemblyStatus, 'settled');
      assert.equal(settled.assemblyProgress, 1);
      assert.equal(settled.isActive, false);
      for (const node of assembly.nodes) {
        const pose = settled.nodePoses[node.id];
        assert.ok(distance(pose.worldPositionMeters, node.restPositionMeters) <= 1e-5);
        assert.equal(pose.opacity, 1);
        assert.equal(pose.scale, 1);
        assert.equal(pose.visible, true);
        assert.equal(pose.isAnimatingOpacity, false);
        if (node.parentId !== null) {
          const { worldPositionMeters: parent } = settled.nodePoses[node.parentId];
          assert.deepEqual(
            pose.localPositionMeters,
            node.restPositionMeters.map((x, i) => x - parent[i]),
          );
        }
      }
      assert.equal(controller.step(1 / 60, TARGETS).geometryChanged, false);
    });
  }

  it('uses the earliest listed step and schedules unlisted parts by depth', () => {
    const assembly = getCatalogAssembly('open_source_rover_v1');
    const first = assembly.assemblySteps[0];
    const onlyListed = first.componentIds[0];
    const schedule = buildAssemblySchedule({
      ...assembly,
      assemblySteps: [
        { ...first, order: 5, componentIds: [onlyListed, onlyListed] },
        { ...first, order: 6, componentIds: [onlyListed] },
      ],
      nodes: assembly.nodes.map((node) =>
        node.id === onlyListed
          ? { ...node, explodeDirection: [0, 0, 0], explodeDistanceMeters: 0 }
          : node,
      ),
    });
    assert.equal(schedule.filter(({ nodeId }) => nodeId === onlyListed).length, 1);
    assert.deepEqual(schedule[0].approachOffsetMeters, [0, 0.035, 0]);
    const unlistedDepths = schedule
      .slice(1)
      .map(({ nodeId }) => assembly.nodes.find(({ id }) => id === nodeId).depth);
    assert.deepEqual(
      unlistedDepths,
      [...unlistedDepths].sort((a, b) => a - b),
    );
  });

  it('seats all parts immediately when playback is interrupted', () => {
    const assembly = getCatalogAssembly('open_source_rover_v1');
    const controller = createAssemblyAnimationController({ assembly, targets: TARGETS });
    assert.equal(controller.step(0.5, TARGETS).assemblyStatus, 'assembling');
    settleAssemblyPlayback(controller);
    const frame = controller.step(0, TARGETS);
    assert.equal(frame.assemblyStatus, 'settled');
    assert.equal(frame.isActive, false);
    for (const node of assembly.nodes) {
      assert.deepEqual(frame.nodePoses[node.id].worldPositionMeters, node.restPositionMeters);
      assert.equal(frame.nodePoses[node.id].opacity, 1);
    }
  });
});

describe('wiring visibility transitions', () => {
  const assembly = getCatalogAssembly('quadcopter_drone_v1');
  const cable = 'comp_quad_cable_battery_esc';
  const battery = 'comp_quad_battery_pack';
  const esc = 'comp_quad_4in1_esc';
  const plate = 'comp_base_plate_upper';
  const otherCable = 'comp_quad_cable_fc_esc';
  const auto = { ...TARGETS, wiringVisibility: 'auto' };

  function settledController(targets) {
    const controller = createAssemblyAnimationController({ assembly, targets });
    settleAssemblyPlayback(controller);
    return controller;
  }

  it('fades wiring through partial opacity during an automatic explode', () => {
    const controller = settledController(auto);
    const initial = controller.step(0, auto);
    assert.equal(initial.nodePoses[cable].opacity, 1);
    assert.equal(initial.nodePoses[cable].visible, true);

    const exploding = { ...auto, explodeFactor: 0.65 };
    const transition = Array.from({ length: 25 }, () => controller.step(1 / 60, exploding));
    assert.ok(
      transition.some(({ geometryChanged, nodePoses }) => {
        const { opacity } = nodePoses[cable];
        return geometryChanged && opacity > 0 && opacity < 1;
      }),
    );
    const exploded = finishAnimation(controller, exploding);
    assert.equal(exploded.nodePoses[cable].opacity, 0);
    assert.equal(exploded.nodePoses[cable].visible, false);
    assert.equal(exploded.nodePoses[plate].opacity, 1);
    assert.equal(controller.step(1 / 60, exploding).geometryChanged, false);

    const halfway = { ...auto, explodeFactor: 0.4, activeExplodeStage: 1 };
    assert.ok(Math.abs(finishAnimation(controller, halfway).nodePoses[cable].opacity - 0.5) < 1e-9);
    assert.equal(finishAnimation(controller, auto).nodePoses[cable].opacity, 1);
  });

  it('shows wiring while exploded and hides it while assembled in manual modes', () => {
    const exploded = { ...auto, explodeFactor: 0.65 };
    const controller = settledController(exploded);
    assert.equal(controller.step(0, exploded).nodePoses[cable].opacity, 0);

    const shown = { ...exploded, wiringVisibility: 'show' };
    const fadeIn = controller.step(1 / 60, shown);
    assert.equal(fadeIn.isActive, true);
    assert.equal(fadeIn.geometryChanged, true);
    assert.ok(fadeIn.nodePoses[cable].opacity > 0 && fadeIn.nodePoses[cable].opacity < 1);
    assert.equal(finishAnimation(controller, shown).nodePoses[cable].opacity, 1);

    const resting = { ...shown, explodeFactor: 0 };
    assert.equal(finishAnimation(controller, resting).nodePoses[cable].opacity, 1);
    const hidden = { ...resting, wiringVisibility: 'hide' };
    assert.equal(finishAnimation(controller, hidden).nodePoses[cable].opacity, 0);
    assert.equal(controller.step(1 / 60, hidden).geometryChanged, false);
  });

  it('keeps traced cables and electrical counterparts visible in auto mode while honoring hidden wiring', () => {
    const explodedAuto = { ...auto, explodeFactor: 0.65 };
    const controller = settledController(explodedAuto);
    const focused = { ...explodedAuto, isolatedComponentId: battery, focusedComponentId: battery };
    assert.equal(finishAnimation(controller, focused).nodePoses[esc].opacity, 0);

    const circuitHighlightIds = new Set([battery, cable, esc]);
    const tracing = { ...focused, circuitHighlightIds };
    const first = controller.step(1 / 60, tracing);
    assert.equal(first.geometryChanged, true);
    assert.equal(first.isActive, true);
    const settled = finishAnimation(controller, tracing);
    assert.equal(settled.nodePoses[battery].opacity, 1);
    assert.equal(settled.nodePoses[cable].opacity, 0.85);
    assert.equal(settled.nodePoses[esc].opacity, 0.38);
    assert.equal(settled.nodePoses[otherCable].opacity, 0);
    assert.equal(settled.nodePoses[plate].opacity, 0);
    assert.equal(controller.step(1 / 60, tracing).geometryChanged, false);

    const overview = finishAnimation(controller, { ...explodedAuto, circuitHighlightIds });
    assert.equal(overview.nodePoses[cable].opacity, 1);
    assert.equal(overview.nodePoses[otherCable].opacity, 0);

    const hiddenFocused = finishAnimation(controller, { ...tracing, wiringVisibility: 'hide' });
    assert.equal(hiddenFocused.nodePoses[battery].opacity, 1);
    assert.equal(hiddenFocused.nodePoses[esc].opacity, 0.38);
    assert.equal(hiddenFocused.nodePoses[cable].opacity, 0);
    assert.equal(hiddenFocused.nodePoses[otherCable].opacity, 0);

    const hiddenOverview = finishAnimation(controller, {
      ...auto,
      wiringVisibility: 'hide',
      circuitHighlightIds,
    });
    assert.equal(hiddenOverview.nodePoses[cable].opacity, 0);

    const focusedCable = finishAnimation(controller, {
      ...auto,
      wiringVisibility: 'hide',
      isolatedComponentId: cable,
    });
    assert.equal(focusedCable.nodePoses[cable].opacity, 1);
  });
});

describe('shell visibility and peel-back', () => {
  const assembly = getCatalogAssembly('reachy_mini_v1');
  const shellId = 'comp_reachy_top_shell';
  const otherShellId = 'comp_reachy_bowl';
  const internalId = 'comp_reachy_main_plate';
  const solid = { ...TARGETS, wiringVisibility: 'auto', shellVisibility: 'solid' };

  function settledController() {
    const controller = createAssemblyAnimationController({ assembly, targets: solid });
    settleAssemblyPlayback(controller);
    return controller;
  }

  it('fades shells to x-ray or hidden and restores solid opacity when a shell is focused', () => {
    const controller = settledController();
    const initial = controller.step(0, solid);
    assert.equal(initial.nodePoses[shellId].opacity, 1);
    assert.equal(initial.nodePoses[shellId].isShellXRay, false);

    const xray = { ...solid, shellVisibility: 'xray' };
    const first = controller.step(0, xray);
    assert.equal(first.geometryChanged, true);
    assert.equal(first.nodePoses[shellId].isShellXRay, true);
    const translucent = finishAnimation(controller, xray);
    assert.equal(translucent.nodePoses[shellId].opacity, 0.14);
    assert.equal(translucent.nodePoses[shellId].isShellXRay, true);
    assert.equal(translucent.nodePoses[internalId].opacity, 1);
    assert.equal(translucent.nodePoses[internalId].isShellXRay, false);

    const hidden = { ...solid, shellVisibility: 'hidden' };
    const invisible = finishAnimation(controller, hidden);
    assert.equal(invisible.nodePoses[shellId].opacity, 0);
    assert.equal(invisible.nodePoses[shellId].visible, false);
    assert.equal(invisible.nodePoses[shellId].isShellXRay, false);
    assert.equal(invisible.nodePoses[internalId].opacity, 1);

    for (const shellTargets of [hidden, xray]) {
      const focused = finishAnimation(controller, {
        ...shellTargets,
        isolatedComponentId: shellId,
        focusedComponentId: shellId,
        circuitHighlightIds: new Set([otherShellId]),
      });
      assert.equal(focused.nodePoses[shellId].opacity, 1);
      assert.equal(focused.nodePoses[shellId].isShellXRay, false);
      assert.equal(focused.nodePoses[otherShellId].opacity, 0.38);
      assert.equal(focused.nodePoses[otherShellId].isShellXRay, false);
      assert.equal(focused.nodePoses[internalId].opacity, 0);
    }
  });

  it('moves only the shells through 40% and separates internals while fading wiring after it', () => {
    const controller = settledController();
    const initial = controller.step(0, solid);
    const midPeel = finishAnimation(controller, { ...solid, explodeFactor: 0.2 });
    const peeled = finishAnimation(controller, { ...solid, explodeFactor: 0.4 });
    const wires = assembly.nodes.filter(({ category }) => category === 'wiring');
    const shells = assembly.nodes.filter(({ enclosureRole }) => enclosureRole === 'shell');
    assert.equal(shells.length, 10);
    assert.ok(wires.length > 0);
    for (const node of assembly.nodes) {
      const restPosition = initial.nodePoses[node.id].worldPositionMeters;
      const peelDistance = node.enclosureRole === 'shell' ? node.explodeDistanceMeters : 0;
      const positionAt = (weight) =>
        restPosition.map(
          (value, axis) => value + node.explodeDirection[axis] * peelDistance * weight,
        );
      assert.ok(
        distance(midPeel.nodePoses[node.id].worldPositionMeters, positionAt(0.5)) < 1e-9,
        node.id,
      );
      assert.ok(
        distance(peeled.nodePoses[node.id].worldPositionMeters, positionAt(1)) < 1e-9,
        node.id,
      );
      assert.equal(peeled.nodePoses[node.id].opacity, 1, node.id);
    }

    const separating = finishAnimation(controller, { ...solid, explodeFactor: 0.6 });
    const exploded = finishAnimation(controller, { ...solid, explodeFactor: 0.8 });
    for (const shell of shells) {
      assert.deepEqual(
        exploded.nodePoses[shell.id].worldPositionMeters,
        peeled.nodePoses[shell.id].worldPositionMeters,
      );
    }
    assert.ok(
      distance(
        exploded.nodePoses[internalId].worldPositionMeters,
        initial.nodePoses[internalId].worldPositionMeters,
      ) > 0.05,
    );
    for (const wire of wires) {
      assert.ok(Math.abs(separating.nodePoses[wire.id].opacity - 0.5) < 1e-9, wire.id);
      assert.equal(exploded.nodePoses[wire.id].opacity, 0, wire.id);
    }
  });
});

describe('assembly pose transitions', () => {
  const assembly = getCatalogAssembly('quadcopter_drone_v1');

  it('moves children of rotated parents along the requested world axes', () => {
    const [parent, child] = getCatalogAssembly('parametric_multirotor_v1').nodes;
    const assembly = {
      nodes: [
        { ...parent, restRotationDeg: [0, 90, 0] },
        { ...child, restPositionMeters: [0.1, 0, 0], restRotationDeg: [0, 0, 0] },
      ],
      assemblySteps: [],
    };
    const controller = createAssemblyAnimationController({
      assembly,
      targets: TARGETS,
      prefersReducedMotion: true,
    });
    const targets = { ...TARGETS, separatedOffsets: { [child.id]: [0.02, 0, 0] } };
    const { nodePoses } = controller.step(0, targets);
    assert.ok(distance(nodePoses[child.id].worldPositionMeters, [0.12, 0, 0]) < 1e-10);
    assert.ok(distance(nodePoses[child.id].localPositionMeters, [0, 0, 0.12]) < 1e-10);
  });

  it('eases to the explode target with a small overshoot and exact rest', () => {
    const controller = createAssemblyAnimationController({ assembly, targets: TARGETS });
    settleAssemblyPlayback(controller);
    const targets = { ...TARGETS, explodeFactor: 1 };
    const frames = Array.from({ length: 60 }, (_, i) =>
      controller.step(i === 7 ? 0.5 : 1 / 60, targets),
    );
    const values = frames.map(({ animatedExplodeFactor }) => animatedExplodeFactor);
    const peak = Math.max(...values);
    const beforePeak = values.slice(0, values.indexOf(peak) + 1);
    assert.ok(beforePeak.length > 5);
    assert.ok(beforePeak.every((value, i) => i === 0 || value > beforePeak[i - 1]));
    assert.ok(peak > 1.01 && peak <= 1.05);
    assert.equal(values.at(-1), 1);
    assert.equal(frames.at(-1).isActive, false);
    assert.equal(frames.at(-1).geometryChanged, false);
  });

  it('clamps frame spikes and converges at low and high frame rates', () => {
    const initial = { value: 0, velocity: 0 };
    assert.deepEqual(stepSpringScalar(initial, 1, 0.5), stepSpringScalar(initial, 1, 0.05));
    assert.deepEqual(stepSpringScalar(initial, 1, -0.5), initial);
    for (const hz of [12, 60, 144]) {
      let spring = initial;
      let peak = 0;
      for (let i = 0; i < hz * 2; i += 1) {
        spring = stepSpringScalar(spring, 1, 1 / hz);
        assert.ok(Number.isFinite(spring.value) && Number.isFinite(spring.velocity));
        peak = Math.max(peak, spring.value);
      }
      assert.ok(peak > 1 && peak <= 1.05);
      assert.deepEqual(spring, { value: 1, velocity: 0 });
    }
  });

  it('blends positions across every stage change while honoring the depth filter', () => {
    const target = { ...TARGETS, explodeFactor: 1 };
    const controller = createAssemblyAnimationController({ assembly, targets: target });
    settleAssemblyPlayback(controller);
    const fullyExploded = controller.step(0, target);
    const part = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const subpart = assembly.nodes.find(({ id }) => id === 'subcomp_prop_fl');
    let previous = fullyExploded;
    for (const [stage, node] of [
      [1, part],
      [2, part],
      [3, subpart],
    ]) {
      const targets = { ...target, activeExplodeStage: stage };
      const first = controller.step(1 / 60, targets);
      const second = controller.step(1 / 60, targets);
      const settled = finishAnimation(controller, targets);
      const endPosition = settled.nodePoses[node.id].worldPositionMeters;
      const positionBefore = previous.nodePoses[node.id].worldPositionMeters;
      const firstPosition = first.nodePoses[node.id].worldPositionMeters;
      const secondPosition = second.nodePoses[node.id].worldPositionMeters;
      assert.ok(first.isActive);
      assert.ok(distance(firstPosition, endPosition) < distance(positionBefore, endPosition));
      assert.ok(distance(secondPosition, endPosition) < distance(firstPosition, endPosition));
      if (stage === 1) {
        assert.deepEqual(endPosition, part.restPositionMeters);
      } else {
        assert.deepEqual(endPosition, fullyExploded.nodePoses[node.id].worldPositionMeters);
      }
      previous = settled;
    }
  });

  it('orbits via the shortest angle and keeps geometry still during camera-only frames', () => {
    const initial = { ...TARGETS, camera: { ...TARGETS.camera, azimuthDeg: 358 } };
    const controller = createAssemblyAnimationController({ assembly, targets: initial });
    const camera = { ...initial.camera, azimuthDeg: 2, elevationDeg: 33, distanceMeters: 0.2 };
    const whileAssembling = controller.step(1 / 60, { ...initial, camera });
    assert.equal(whileAssembling.assemblyStatus, 'assembling');
    assert.ok(whileAssembling.animatedCamera.azimuthDeg > 358);
    settleAssemblyPlayback(controller);
    controller.step(0, initial);
    const next = controller.step(1 / 60, { ...initial, camera });
    assert.equal(next.geometryChanged, false);
    assert.equal(next.cameraChanged, true);
    assert.deepEqual(finishAnimation(controller, { ...initial, camera }).animatedCamera, camera);
  });

  it('damps separation, the isolation target and part reset', () => {
    const controller = createAssemblyAnimationController({ assembly, targets: TARGETS });
    settleAssemblyPlayback(controller);
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const targets = {
      ...TARGETS,
      isolatedComponentId: node.id,
      separatedOffsets: { [node.id]: [0.04, 0, 0] },
    };
    const [x, y, z] = node.restPositionMeters;
    const first = controller.step(1 / 60, targets);
    assert.ok(first.nodePoses[node.id].worldPositionMeters[0] > x);
    assert.ok(first.nodePoses[node.id].worldPositionMeters[0] < x + 0.04);
    assert.notDeepEqual(first.animatedCamera.targetMeters, [x + 0.04, y, z]);
    const settled = finishAnimation(controller, targets);
    assert.deepEqual(settled.nodePoses[node.id].worldPositionMeters, [x + 0.04, y, z]);
    assert.deepEqual(settled.animatedCamera.targetMeters, [x + 0.04, y, z]);
    const reset = controller.step(1 / 60, { ...targets, separatedOffsets: {} });
    assert.ok(reset.nodePoses[node.id].worldPositionMeters[0] > x);
    assert.ok(reset.nodePoses[node.id].worldPositionMeters[0] < x + 0.04);
    assert.deepEqual(
      finishAnimation(controller, TARGETS).nodePoses[node.id].worldPositionMeters,
      node.restPositionMeters,
    );
  });

  it('keeps rendering an isolation fade after the camera and parts have settled', () => {
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const overview = {
      ...TARGETS,
      camera: { ...TARGETS.camera, targetMeters: node.restPositionMeters },
    };
    const controller = createAssemblyAnimationController({ assembly, targets: overview });
    settleAssemblyPlayback(controller);
    controller.step(0, overview);
    const isolated = { ...overview, isolatedComponentId: node.id };

    const first = controller.step(1 / 60, isolated);
    const second = controller.step(1 / 60, isolated);
    assert.equal(second.cameraChanged, false);
    assert.equal(second.isActive, true);
    assert.equal(second.geometryChanged, true);
    assert.ok(second.nodePoses.comp_arm_fr.opacity < first.nodePoses.comp_arm_fr.opacity);
    const hidden = finishAnimation(controller, isolated).nodePoses.comp_arm_fr;
    assert.equal(hidden.opacity, 0);
    assert.equal(hidden.visible, false);

    const firstRestore = controller.step(1 / 60, overview);
    assert.equal(firstRestore.cameraChanged, false);
    assert.equal(firstRestore.isActive, true);
    assert.ok(firstRestore.nodePoses.comp_arm_fr.opacity > 0);
    const restored = finishAnimation(controller, overview).nodePoses.comp_arm_fr;
    assert.equal(restored.opacity, 1);
    assert.equal(restored.visible, true);
  });

  it('glides to the exploded part while fading out the other parts', () => {
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const restingPosition = node.restPositionMeters;
    const overview = { ...TARGETS, camera: { ...TARGETS.camera, targetMeters: restingPosition } };
    const controller = createAssemblyAnimationController({ assembly, targets: overview });
    settleAssemblyPlayback(controller);
    const targets = {
      ...overview,
      explodeFactor: 0.65,
      focusedComponentId: node.id,
      isolatedComponentId: node.id,
      camera: { ...overview.camera, distanceMeters: 0.16 },
    };

    const frames = Array.from({ length: 24 }, () => controller.step(1 / 60, targets));

    const firstFade = frames[0].nodePoses.comp_arm_fr;
    const lastFade = frames.at(-1).nodePoses.comp_arm_fr;
    assert.ok(firstFade.opacity > 0 && firstFade.opacity < 1);
    assert.equal(firstFade.visible, true);
    assert.equal(firstFade.isAnimatingOpacity, true);
    assert.ok(lastFade.opacity > 0 && lastFade.opacity < firstFade.opacity);
    assert.equal(frames.at(-1).geometryChanged, true);

    const moving = frames.find(
      (frame) => distance(restingPosition, frame.nodePoses[node.id].worldPositionMeters) > 0.001,
    );
    assert.ok(moving);
    const cameraSlide = distance(restingPosition, moving.animatedCamera.targetMeters);
    const partSlide = distance(restingPosition, moving.nodePoses[node.id].worldPositionMeters);
    assert.ok(cameraSlide > 0 && cameraSlide < partSlide);
    assert.ok(moving.animatedCamera.distanceMeters < overview.camera.distanceMeters);
    const settled = finishAnimation(controller, targets);
    assert.equal(settled.animatedExplodeFactor, 0.65);
    assert.deepEqual(
      settled.animatedCamera.targetMeters,
      settled.nodePoses[node.id].worldPositionMeters,
    );
    assert.ok(distance(settled.animatedCamera.targetMeters, restingPosition) > partSlide);
    for (const { id } of assembly.nodes) {
      const focused = id === node.id;
      assert.equal(settled.nodePoses[id].opacity, focused ? 1 : 0);
      assert.equal(settled.nodePoses[id].visible, focused);
    }

    const collapsed = finishAnimation(controller, { ...targets, explodeFactor: 0 });
    assert.deepEqual(collapsed.animatedCamera.targetMeters, restingPosition);
    assert.equal(collapsed.animatedCamera.distanceMeters, targets.camera.distanceMeters);

    const returning = Array.from({ length: 18 }, () => controller.step(1 / 60, overview));
    const firstRestore = returning[0].nodePoses.comp_arm_fr;
    const lastRestore = returning.at(-1).nodePoses.comp_arm_fr;
    assert.ok(firstRestore.opacity > 0 && firstRestore.opacity < lastRestore.opacity);
    assert.ok(lastRestore.opacity < 1);
    assert.equal(firstRestore.visible, true);
    assert.equal(firstRestore.isAnimatingOpacity, true);
    assert.ok(returning.at(-1).animatedCamera.distanceMeters > targets.camera.distanceMeters);
    const restored = finishAnimation(controller, overview);
    assert.deepEqual(restored.animatedCamera, overview.camera);
    for (const { id } of assembly.nodes) {
      assert.equal(restored.nodePoses[id].opacity, 1);
      assert.equal(restored.nodePoses[id].visible, true);
      assert.equal(restored.nodePoses[id].isAnimatingOpacity, false);
    }
  });

  it('eases in for 1.1 seconds and returns in 0.65 seconds along the shortest arc', () => {
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const overview = {
      ...TARGETS,
      camera: { ...TARGETS.camera, azimuthDeg: 358, elevationDeg: 20, distanceMeters: 1 },
    };
    const focused = {
      ...overview,
      focusedComponentId: node.id,
      camera: {
        azimuthDeg: 2,
        elevationDeg: 40,
        distanceMeters: 0.2,
        targetMeters: node.restPositionMeters,
      },
    };
    const controller = createAssemblyAnimationController({ assembly, targets: overview });
    settleAssemblyPlayback(controller);
    const start = controller.step(0, focused);
    assert.equal(start.isActive, true);
    assert.deepEqual(start.animatedCamera, overview.camera);

    const first = controller.step(0.05, focused);
    assert.ok(
      first.animatedCamera.distanceMeters < 1 && first.animatedCamera.distanceMeters > 0.999,
    );
    assert.ok(first.animatedCamera.azimuthDeg > 358 && first.animatedCamera.azimuthDeg < 359);
    let midpoint = first;
    for (let elapsed = 0.05; elapsed < 0.549; elapsed += 0.05) {
      midpoint = controller.step(0.05, focused);
    }
    assert.equal(FOCUS_IN_DURATION_SEC, 1.1);
    assert.ok(Math.abs(midpoint.animatedCamera.distanceMeters - 0.6) < 1e-9);
    assert.ok(Math.abs(midpoint.animatedCamera.elevationDeg - 30) < 1e-9);
    assert.ok(Math.abs(midpoint.animatedCamera.azimuthDeg - 360) < 1e-9);
    const midpointTarget = node.restPositionMeters.map(
      (value, axis) => (value + overview.camera.targetMeters[axis]) / 2,
    );
    assert.ok(distance(midpoint.animatedCamera.targetMeters, midpointTarget) < 1e-9);
    let nearEnd = midpoint;
    for (let count = 0; count < 10; count += 1) nearEnd = controller.step(0.05, focused);
    assert.equal(nearEnd.isActive, true);
    const end = controller.step(0.05, focused);
    assert.equal(end.isActive, false);
    assert.deepEqual(end.animatedCamera, focused.camera);

    assert.equal(FOCUS_OUT_DURATION_SEC, 0.65);
    const firstReturn = controller.step(0.025, overview);
    assert.ok(firstReturn.animatedCamera.distanceMeters > 0.2);
    assert.ok(firstReturn.animatedCamera.distanceMeters < 0.201);
    let halfwayBack = firstReturn;
    for (let count = 0; count < 6; count += 1) halfwayBack = controller.step(0.05, overview);
    assert.ok(Math.abs(halfwayBack.animatedCamera.distanceMeters - 0.6) < 1e-9);
    let almostBack = halfwayBack;
    for (let count = 0; count < 6; count += 1) almostBack = controller.step(0.05, overview);
    assert.equal(almostBack.isActive, true);
    const back = controller.step(0.025, overview);
    assert.equal(back.isActive, false);
    assert.deepEqual(back.animatedCamera, overview.camera);
  });

  it('keeps an unchanged camera transition active for the full duration', () => {
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const overview = {
      ...TARGETS,
      camera: { ...TARGETS.camera, targetMeters: node.restPositionMeters },
    };
    const controller = createAssemblyAnimationController({ assembly, targets: overview });
    settleAssemblyPlayback(controller);
    const focused = { ...overview, focusedComponentId: node.id };
    const next = controller.step(1 / 60, focused);
    assert.equal(next.cameraChanged, false);
    assert.equal(next.isActive, true);
    assert.equal(finishAnimation(controller, focused).isActive, false);
  });

  it('orbits and zooms at the interactive rate as soon as the camera is moved during focus', () => {
    const focusedComponentId = 'comp_arm_fl';
    const targets = {
      ...TARGETS,
      focusedComponentId,
      isolatedComponentId: focusedComponentId,
      camera: { ...TARGETS.camera, distanceMeters: 0.16 },
    };
    const controller = createAssemblyAnimationController({ assembly, targets: TARGETS });
    settleAssemblyPlayback(controller);
    const gliding = controller.step(1 / 60, targets);
    const manualCamera = {
      ...targets.camera,
      azimuthDeg: targets.camera.azimuthDeg + 30,
      distanceMeters: 0.32,
    };
    const interactive = createAssemblyAnimationController({
      assembly,
      targets: { ...targets, camera: gliding.animatedCamera },
    });
    settleAssemblyPlayback(interactive);
    const afterInput = { ...targets, camera: manualCamera };
    const manual = controller.step(1 / 60, afterInput);
    assert.deepEqual(manual.animatedCamera, interactive.step(1 / 60, afterInput).animatedCamera);
    assert.ok(manual.animatedCamera.azimuthDeg > gliding.animatedCamera.azimuthDeg);
    assert.ok(manual.animatedCamera.distanceMeters < gliding.animatedCamera.distanceMeters);
  });

  it('starts seated and snaps to all targets in reduced motion', () => {
    const controller = createAssemblyAnimationController({
      assembly,
      targets: TARGETS,
      prefersReducedMotion: true,
    });
    const initial = controller.step(0, TARGETS);
    assert.equal(initial.isActive, false);
    assert.equal(initial.assemblyStatus, 'settled');
    assert.equal(initial.assemblyProgress, 1);
    const node = assembly.nodes.find(({ id }) => id === 'comp_arm_fl');
    const snapshot = controller.step(0, {
      ...TARGETS,
      explodeFactor: 1,
      activeExplodeStage: 1,
      isolatedComponentId: node.id,
      focusedComponentId: node.id,
      separatedOffsets: { [node.id]: [0.04, 0, 0] },
      camera: { ...TARGETS.camera, azimuthDeg: 0 },
    });
    const [x, y, z] = node.restPositionMeters;
    assert.equal(snapshot.animatedExplodeFactor, 1);
    assert.equal(snapshot.animatedCamera.azimuthDeg, 0);
    assert.deepEqual(snapshot.animatedCamera.targetMeters, [x + 0.04, y, z]);
    assert.deepEqual(snapshot.nodePoses[node.id].worldPositionMeters, [x + 0.04, y, z]);
    assert.equal(snapshot.nodePoses.comp_arm_fr.visible, false);
    assert.equal(snapshot.nodePoses.comp_arm_fr.opacity, 0);
    assert.equal(snapshot.isActive, false);
    const restored = controller.step(0, TARGETS);
    assert.deepEqual(restored.animatedCamera, TARGETS.camera);
    assert.equal(restored.nodePoses.comp_arm_fr.visible, true);
    assert.equal(restored.nodePoses.comp_arm_fr.opacity, 1);
    assert.equal(restored.isActive, false);
  });
});

it('explodes Poppy inspection with stable identities and restores source placements', () => {
  const assembly = getCatalogAssembly('poppy_humanoid_v1');
  const controller = createAssemblyAnimationController({
    assembly,
    targets: TARGETS,
    prefersReducedMotion: true,
  });
  const rest = controller.step(0, TARGETS);
  const middle = controller.step(0, { ...TARGETS, explodeFactor: 0.5 });
  const full = controller.step(0, { ...TARGETS, explodeFactor: 1 });
  assert.deepEqual(Object.keys(full.nodePoses), Object.keys(rest.nodePoses));
  for (const node of assembly.nodes.filter((node) => node.stepFixtureName !== null)) {
    assert.equal(distance(rest.nodePoses[node.id].worldPositionMeters, node.restPositionMeters), 0);
    assert.ok(
      distance(full.nodePoses[node.id].worldPositionMeters, node.restPositionMeters) > 0.001,
    );
  }
  assert.ok(
    assembly.nodes.some(
      (node) =>
        distance(
          middle.nodePoses[node.id].worldPositionMeters,
          full.nodePoses[node.id].worldPositionMeters,
        ) > 0.001,
    ),
  );
  assert.deepEqual(controller.step(0, TARGETS).nodePoses, rest.nodePoses);
});

it('explodes every AmazingHand occurrence and restores its source pose', () => {
  const assembly = getCatalogAssembly('amazinghand_v1');
  const controller = createAssemblyAnimationController({
    assembly,
    targets: TARGETS,
    prefersReducedMotion: true,
  });
  const rest = controller.step(0, TARGETS);
  const exploded = controller.step(0, { ...TARGETS, explodeFactor: 1 });
  const collapsed = controller.step(0, TARGETS);
  const components = assembly.nodes.filter(({ level }) => level === 'component');

  assert.equal(components.length, 162);
  assert.equal(Object.keys(rest.nodePoses).length, assembly.nodes.length);
  assert.equal(Object.keys(exploded.nodePoses).length, assembly.nodes.length);
  assert.equal(new Set(components.map(({ id }) => id)).size, components.length);
  for (const component of components) {
    assert.equal(
      distance(rest.nodePoses[component.id].worldPositionMeters, component.restPositionMeters),
      0,
    );
    assert.ok(
      distance(exploded.nodePoses[component.id].worldPositionMeters, component.restPositionMeters) >
        0.001,
    );
  }
  assert.deepEqual(collapsed.nodePoses, rest.nodePoses);
});
