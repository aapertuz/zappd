import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

import {
  getDualScorpionFollowerCircuit,
  getFollowerCircuitSelection,
} from '../model/dualScorpionFollowerCircuit.ts';
import { computeCircuitComponentIds } from '../model/explorerState.ts';

const priorExport = JSON.parse(
  readFileSync(
    new URL(
      '../../../../backend/orchestrator/tests/fixtures/dual-scorpion-pipeline-result.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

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
