import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as THREE from 'three';

import { applyBuildFrame, bindBuildModel } from './buildModel.web.ts';

function fixture() {
  const source = new THREE.Group();
  source.position.set(0.25, 0.1, -0.12);
  source.rotation.y = Math.PI / 8;
  const lower = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.005, 0.07).translate(0.03, 0.001, 0),
    new THREE.MeshStandardMaterial({ color: '#789bbb' }),
  );
  lower.userData.componentId = 'comp_lower';
  lower.name = 'wrong_mesh_name';
  lower.position.set(0.08, 0.02, -0.02);
  lower.rotation.y = -0.4;
  const fastener = new THREE.Mesh(
    new THREE.BoxGeometry(0.004, 0.02, 0.004),
    new THREE.MeshStandardMaterial(),
  );
  fastener.userData.componentId = 'subcomp_fastener';
  fastener.position.set(0.022, 0.008, 0);
  lower.add(fastener);
  source.add(lower);

  const placements = [
    { componentId: 'comp_lower', xMeters: -0.11, zMeters: 0.17, rotationDeg: 22 },
    { componentId: 'subcomp_fastener', xMeters: 0.19, zMeters: -0.15, rotationDeg: 0 },
  ];
  const workbench = { widthMeters: 0.5, depthMeters: 0.5, placements };
  const glbParts = [lower, fastener];
  return { source, workbench, glbParts };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

test('the workbench centers rotated mesh footprints and keeps each nested component independent', () => {
  const { source, workbench, glbParts } = fixture();
  const model = bindBuildModel(source, workbench);

  for (const [index, placement] of workbench.placements.entries()) {
    const part = model.parts.get(placement.componentId);
    assert.equal(part.assembly.children.length, 1);
    assert.equal(part.inventory.children.length, 1);
    assert.equal(part.inventory.children[0].geometry, glbParts[index].geometry);
    assert.deepEqual(
      part.assembly.children[0].matrix.elements,
      glbParts[index].matrixWorld.elements,
    );
    const bounds = new THREE.Box3().setFromObject(part.inventory, true);
    bounds.min
      .toArray()
      .forEach((value, axis) => near(value, part.footprint.min.getComponent(axis)));
    bounds.max
      .toArray()
      .forEach((value, axis) => near(value, part.footprint.max.getComponent(axis)));
    const center = bounds.getCenter(new THREE.Vector3());
    near(center.x, placement.xMeters);
    near(center.z, placement.zMeters);
    near(bounds.min.y, 0.0004);
  }

  assert.throws(
    () =>
      bindBuildModel(source, {
        ...workbench,
        placements: [{ ...workbench.placements[0], componentId: 'wrong_mesh_name' }],
      }),
    /No GLB mesh with componentId wrong_mesh_name/,
  );
});

test('frame transforms and opacity affect only the moving assembly part', () => {
  const { source, workbench, glbParts } = fixture();
  const model = bindBuildModel(source, workbench);
  const lower = model.parts.get('comp_lower');
  const fastener = model.parts.get('subcomp_fastener');
  const frame = {
    stage: 'tilt',
    cameraBlend: 0.5,
    unbuiltIds: new Set(['subcomp_fastener']),
    highlightedIds: new Set(['comp_lower']),
    poses: [{ componentId: 'comp_lower', translationMeters: [0.01, 0.1, -0.006], opacity: 0.42 }],
  };
  applyBuildFrame(model, frame);

  assert.equal(lower.inventory.visible, false);
  assert.equal(fastener.inventory.visible, true);
  assert.equal(fastener.assembly.visible, false);
  assert.equal(lower.assembly.visible, true);
  assert.deepEqual(lower.assembly.position.toArray(), frame.poses[0].translationMeters);
  assert.equal(lower.assembly.children[0].material.opacity, 0.42);
  assert.equal(lower.assembly.children[0].material.transparent, true);
  assert.equal(lower.assembly.children[0].material.depthWrite, false);
  assert.equal(glbParts[0].material.opacity, 1);

  applyBuildFrame(model, {
    ...frame,
    stage: 'assembly',
    cameraBlend: 1,
    poses: [{ componentId: 'comp_lower', translationMeters: [0, 0, 0], opacity: 1 }],
  });
  assert.equal(model.inventory.visible, false);
  assert.deepEqual(lower.assembly.position.toArray(), [0, 0, 0]);
  assert.equal(lower.assembly.children[0].material.opacity, 1);
  assert.equal(lower.assembly.children[0].material.depthWrite, true);
  assert.equal(lower.assembly.children[0].material.transparent, false);
});
