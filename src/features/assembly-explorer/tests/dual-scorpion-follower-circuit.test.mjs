import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

import {
  getDualScorpionFollowerCircuit,
  getFollowerCircuitSelection,
} from '../model/dualScorpionFollowerCircuit.ts';
import { computeCircuitComponentIds } from '../model/explorerState.ts';

const measuredExport = JSON.parse(
  readFileSync(
    new URL(
      '../../../../backend/orchestrator/tests/fixtures/dual-scorpion-pipeline-result.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const priorExport = {
  ...measuredExport,
  nodes: measuredExport.nodes.filter((node) => node.provenance.origin === 'open_step_catalog'),
  relationships: [],
};

it('highlights each controller’s 8 joint locations in existing inspection exports', () => {
  assert.equal(priorExport.verificationStatus, 'unverified');
  assert.equal(priorExport.validation.sourceInspection, true);
  assert.deepEqual(priorExport.relationships, []);
  assert.equal(priorExport.followerCircuit, undefined);

  for (const side of ['left', 'right']) {
    const highlight = computeCircuitComponentIds(priorExport, `dual_scorpion_${side}_arm`);
    const sideLetter = side[0];
    assert.deepEqual(
      [...highlight].filter((id) => id.includes('horn_drive')).sort(),
      Array.from(
        { length: 8 },
        (_, joint) => `dual_scorpion_part_joint${joint}_horn_drive_${sideLetter}`,
      ),
    );
    assert.ok([...highlight].every((id) => id.endsWith(`_${sideLetter}`)));
  }
});

it('resolves each gripper separately and highlights its real mounting location', () => {
  const circuit = getDualScorpionFollowerCircuit(priorExport.archetypeId);
  assert.ok(circuit);
  for (const [side, hornId, housingId, urdfJoint, highlights] of [
    [
      'left',
      'dual_scorpion_part_joint7_horn_drive_l',
      'dual_scorpion_part_joint7_motor_case_l',
      'joint7_L',
      ['dual_scorpion_part_joint7_horn_drive_l', 'dual_scorpion_part_joint7_motor_case_l'],
    ],
    [
      'right',
      'dual_scorpion_part_joint7_horn_drive_r',
      'dual_scorpion_part_joint7_motor_case_r',
      'joint7_R',
      ['dual_scorpion_part_joint7_horn_drive_r'],
    ],
  ]) {
    const selection = getFollowerCircuitSelection(circuit, hornId);
    assert.equal(selection?.kind, 'servo');
    assert.equal(selection.side, side);
    assert.equal(selection.servo.busId, 8);
    assert.equal(selection.servo.driverName, 'gripper');
    assert.equal(selection.servo[side].urdfJoint, urdfJoint);
    assert.deepEqual(computeCircuitComponentIds(priorExport, housingId), new Set(highlights));
    assert.deepEqual(computeCircuitComponentIds(priorExport, hornId), new Set(highlights));
  }
  assert.equal(getDualScorpionFollowerCircuit('poppy_humanoid_v1'), undefined);
  assert.equal(computeCircuitComponentIds(priorExport, 'dual_scorpion_part_base').size, 0);
  assert.equal(computeCircuitComponentIds(priorExport, null).size, 0);
});

it('selects the modeled board and cable runs by their stable IDs', () => {
  const assembly = measuredExport;
  const circuit = getDualScorpionFollowerCircuit(assembly.archetypeId);
  assert.ok(circuit);
  for (const side of ['left', 'right']) {
    const board = circuit.proposedLayout.controllerComponentIds[side];
    const wiring = circuit.servos.map((servo) => servo[side].incomingCableComponentId);
    const oppositeSide = side === 'left' ? 'right' : 'left';
    assert.deepEqual(getFollowerCircuitSelection(circuit, board), { kind: 'controller', side });
    const highlightedBus = computeCircuitComponentIds(assembly, board);
    assert.ok(highlightedBus.has(board));
    assert.ok(wiring.every((id) => highlightedBus.has(id)));
    assert.ok(!highlightedBus.has(circuit.proposedLayout.controllerComponentIds[oppositeSide]));
    assert.ok(
      circuit.servos.every(
        (servo) => !highlightedBus.has(servo[oppositeSide].incomingCableComponentId),
      ),
    );

    const elbow = circuit.servos[3];
    const cable = elbow[side].incomingCableComponentId;
    assert.deepEqual(getFollowerCircuitSelection(circuit, cable), {
      kind: 'servo',
      side,
      servo: elbow,
    });
    const highlightedServo = computeCircuitComponentIds(assembly, cable);
    assert.ok(highlightedServo.has(cable));
    assert.ok(highlightedServo.has(elbow[side].driveHornComponentId));
    assert.ok(highlightedServo.has(circuit.servos[4][side].incomingCableComponentId));
    assert.ok(!highlightedServo.has(board));
  }
});
