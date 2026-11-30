import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('matches Dual Scorpion inspection with pinned source parts and URDF link hierarchy', () => {
  const catalog = getCatalogArchetypeById('dual_scorpion_v1');
  assert.equal(
    matchProjectArchetypeFromPrompt('inspect Dual Scorpion').archetypeId,
    catalog.archetypeId,
  );
  assert.equal(catalog.nodes.filter((node) => node.parentId === null).length, 1);
  assert.equal(catalog.nodes.filter((node) => node.category === 'cad_part').length, 70);

  const ids = new Set(catalog.nodes.map((node) => node.id));
  assert.equal(ids.size, catalog.nodes.length);
  assert.ok(catalog.nodes.every((node) => node.parentId === null || ids.has(node.parentId)));
  assert.ok(
    catalog.nodes
      .filter((node) => node.parentId !== null)
      .every((node) => node.explodeDistanceMeters > 0),
  );
  assert.deepEqual(catalog.assemblySteps, []);

  const parts = catalog.nodes.filter((node) => node.category === 'cad_part');
  assert.equal(
    parts.filter((node) => node.specifications.geometryStatus === 'available').length,
    57,
  );
  assert.equal(
    parts.filter((node) => node.specifications.geometryStatus === 'unavailable').length,
    13,
  );
  assert.ok(
    parts.every((node) => {
      const sourceSha256 = node.specifications.sourceSha256;
      const linkName = node.specifications.urdfLinkName;
      return (
        typeof sourceSha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(sourceSha256) &&
        node.sourceUrl.startsWith(
          'https://raw.githubusercontent.com/momoiorg-repository/dual_scorpion/cc5b46ca9611ea5568b017bc5bff9f01945d25a3/',
        ) &&
        node.parentId === `dual_scorpion_${linkName}`
      );
    }),
  );

  const base = parts.find((node) => node.id === 'dual_scorpion_part_base');
  assert.ok(base);
  assert.deepEqual(base.restPositionMeters, [-0.000646, 0.010686, 0.001696]);
});

it('models two proposed three-conductor routes with independent controller and port identities', () => {
  const { followerCircuit, nodes, relationships } = getCatalogArchetypeById('dual_scorpion_v1');
  assert.ok(followerCircuit);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const relationshipsById = new Map(
    relationships.map((relationship) => [relationship.id, relationship]),
  );
  assert.equal(nodes.filter((node) => node.category === 'wiring').length, 16);
  assert.equal(nodes.filter((node) => node.category === 'electronics').length, 2);

  for (const side of ['left', 'right']) {
    let previous = nodesById.get(followerCircuit.proposedLayout.controllerComponentIds[side]);
    assert.equal(previous?.origin, 'kicad_pcb_step');
    assert.equal(previous.parentId, followerCircuit.controllerArmIds[side]);
    assert.equal(previous.specifications.servoRailTargetV, 7.4);
    assert.equal(previous.specifications.controllerRating, 'Unverified');
    for (const servo of followerCircuit.servos) {
      const cable = nodesById.get(servo[side].incomingCableComponentId);
      const motor = nodesById.get(servo[side].motorCaseComponentId);
      assert.equal(cable?.origin, 'procedural_harness');
      assert.equal(cable.geometry.kind, 'available');
      assert.match(cable.expectedStepSha256, /^[a-f0-9]{64}$/);
      assert.equal(cable.specifications.conductorCount, 3);
      const relationship = relationshipsById.get(cable.specifications.relationshipId);
      assert.equal(relationship?.connectionType, 'electrical_bus');
      assert.equal(relationship.fromComponentId, previous.id);
      assert.equal(relationship.toComponentId, motor.id);
      assert.ok(previous.ports.some((port) => port.portId === relationship.fromPortId));
      assert.ok(motor.ports.some((port) => port.portId === relationship.toPortId));
      previous = motor;
    }
  }
});

it('documents eight independently addressed STS3215 servos for each follower arm', () => {
  const { followerCircuit, nodes } = getCatalogArchetypeById('dual_scorpion_v1');
  assert.ok(followerCircuit);
  assert.equal(followerCircuit.servoModel, 'STS3215');
  assert.equal(followerCircuit.nominalServoVoltageV, 7.4);
  assert.deepEqual(followerCircuit.controllerArmIds, {
    left: 'dual_scorpion_left_arm',
    right: 'dual_scorpion_right_arm',
  });
  assert.deepEqual(
    followerCircuit.servos.map(({ busId, driverName }) => [busId, driverName]),
    [
      [1, 'joint0'],
      [2, 'joint1'],
      [3, 'joint2'],
      [4, 'joint3'],
      [5, 'joint4'],
      [6, 'joint5'],
      [7, 'joint6'],
      [8, 'gripper'],
    ],
  );

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const driveHornIds = new Set();
  for (const servo of followerCircuit.servos) {
    for (const side of ['left', 'right']) {
      const location = servo[side];
      const sideLetter = side[0];
      const jointIndex = servo.busId - 1;
      assert.equal(location.urdfJoint, `joint${jointIndex}_${sideLetter.toUpperCase()}`);
      assert.equal(
        location.motorCaseComponentId,
        `dual_scorpion_part_joint${jointIndex}_motor_case_${sideLetter}`,
      );
      assert.equal(
        location.driveHornComponentId,
        `dual_scorpion_part_joint${jointIndex}_horn_drive_${sideLetter}`,
      );
      const horn = nodesById.get(location.driveHornComponentId);
      assert.equal(horn?.geometry?.kind, 'available');
      assert.equal(nodesById.get(horn.parentId)?.parentId, followerCircuit.controllerArmIds[side]);
      driveHornIds.add(horn.id);
    }
  }
  assert.equal(driveHornIds.size, 16);
});
