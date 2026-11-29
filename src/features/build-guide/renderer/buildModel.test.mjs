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
    assert.equal(part.object.children.length, 1);
    assert.equal(part.object.children[0].geometry, glbParts[index].geometry);
    assert.deepEqual(part.object.children[0].matrix.elements, glbParts[index].matrixWorld.elements);
    const bounds = new THREE.Box3().setFromObject(part.object, true);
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

test('one mesh carries its mat pose and material through rotation, alignment, and seating', () => {
  const { source, workbench } = fixture();
  const model = bindBuildModel(source, workbench);
  model.assembly.position.set(0.7, 0.06, -0.2);
  model.assembly.rotation.y = -0.61;
  const lower = model.parts.get('comp_lower');
  const mesh = lower.object.children[0];
  const material = mesh.material;
  const original = {
    color: material.color.clone(),
    emissive: material.emissive.clone(),
    intensity: material.emissiveIntensity,
  };
  const mat = lower.object.matrixWorld.clone();
  const track = { componentId: 'comp_lower', insertionAxis: [0, -1, 0], approachMeters: 0.03 };
  const sample = (progress) => {
    applyBuildFrame(model, {
      installedIds: new Set(),
      dimmedIds: new Set(),
      placement: { batch: { kind: 'single', tracks: [track] }, progress },
    });
    model.pieces.updateMatrixWorld(true);
    assert.equal(lower.object.children[0], mesh);
    assert.equal(material.opacity, 1);
    assert.deepEqual(material.color, original.color);
    assert.deepEqual(material.emissive, original.emissive);
    assert.equal(material.emissiveIntensity, original.intensity);
    assert.equal(lower.object.visible, true);
    assert.ok(new THREE.Box3().setFromObject(lower.object, true).min.y >= -1e-9);
    return lower.object.matrixWorld.clone();
  };
  lower.object.updateMatrixWorld(true);
  mat.copy(lower.object.matrixWorld);
  const first = sample(0);
  first.elements.forEach((value, i) => near(value, mat.elements[i]));
  const halfway = sample(0.4);
  assert.ok(lower.object.quaternion.angleTo(lower.matRotation) > 0.1);
  assert.ok(lower.object.quaternion.angleTo(model.assembly.quaternion) > 0.01);
  const aligned = sample(0.76);
  const finish = sample(1);
  near(aligned.elements[12], finish.elements[12]);
  near(aligned.elements[14], finish.elements[14]);
  near(aligned.elements[13] - finish.elements[13], 0.03);
  near(lower.object.position.x, model.assembly.position.x);
  near(lower.object.position.z, model.assembly.position.z);
  near(lower.object.quaternion.angleTo(model.assembly.quaternion), 0);
  assert.deepEqual(sample(0.4).elements, halfway.elements);
});

test('under-deck access lifts every attached mesh together, then rests the seated holder on the bench', () => {
  const source = new THREE.Group();
  const placements = [];
  for (const [componentId, size, center] of [
    ['comp_plate', [0.0985, 0.0025, 0.0988], [0, 0, 0]],
    ['comp_arm', [0.084, 0.02, 0.084], [-0.0615, -0.00375, -0.0615]],
    ['comp_holder', [0.07798, 0.02474, 0.05963], [0, -0.01362, 0]],
  ]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
    mesh.position.set(...center);
    mesh.userData.componentId = componentId;
    source.add(mesh);
    placements.push({
      componentId,
      xMeters: -0.3 + placements.length * 0.1,
      zMeters: 0.12,
      rotationDeg: 0,
    });
  }
  const model = bindBuildModel(source, { placements });
  model.assembly.position.x = 0.635;
  const plate = model.parts.get('comp_plate').object;
  const arm = model.parts.get('comp_arm').object;
  const holder = model.parts.get('comp_holder').object;
  const track = { componentId: 'comp_holder', insertionAxis: [0, 1, 0], approachMeters: 0.04 };
  const frame = { installedIds: new Set(['comp_plate', 'comp_arm']), dimmedIds: new Set() };
  let relationship;
  const poses = [];
  for (let i = 0; i <= 100; i++) {
    applyBuildFrame(model, {
      ...frame,
      placement: { batch: { kind: 'single', tracks: [track] }, progress: i / 100 },
    });
    model.pieces.updateMatrixWorld(true);
    const relative = plate.children[0].matrixWorld
      .clone()
      .invert()
      .multiply(arm.children[0].matrixWorld);
    relationship ??= relative;
    relative.elements.forEach((value, j) => near(value, relationship.elements[j]));
    const bounds = new THREE.Box3().setFromObject(holder, true);
    assert.ok(bounds.min.y >= -1e-9);
    poses.push({
      bottom: bounds.min.y,
      origin: holder.position.clone(),
      support: plate.position.y,
    });
  }
  near(poses[65].bottom, 0.002);
  near(poses[76].support - poses[0].support, 0.05424);
  near(poses[89].origin.y - poses[76].origin.y, 0.04);
  near(poses[89].support - poses[100].support, 0.042);
  near(poses[100].bottom, 0);
  assert.deepEqual(holder.position.toArray(), plate.position.toArray());
});

test('simultaneous parts cross at separate heights and each reaches its own seat', () => {
  const source = new THREE.Group();
  const placements = [];
  for (const [componentId, matZ, seatZ] of [
    ['comp_left', -0.075, 0.075],
    ['comp_right', 0.075, -0.075],
  ]) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.03, 0.04),
      new THREE.MeshStandardMaterial(),
    );
    mesh.position.set(0, 0.015, seatZ);
    mesh.userData.componentId = componentId;
    source.add(mesh);
    placements.push({ componentId, xMeters: -0.3, zMeters: matZ, rotationDeg: 0 });
  }
  const model = bindBuildModel(source, { placements });
  model.assembly.position.x = 0.3;
  const parts = [...model.parts.values()];
  const tracks = placements.map(({ componentId }) => ({
    componentId,
    insertionAxis: [0, -1, 0],
    approachMeters: 0.035,
  }));
  const batch = { kind: 'group', label: 'Motor arms', tracks };
  const sample = (progress) => {
    applyBuildFrame(model, {
      installedIds: new Set(),
      dimmedIds: new Set(),
      placement: { batch, progress },
    });
    model.pieces.updateMatrixWorld(true);
    const [left, right] = parts.map(({ object }) => new THREE.Box3().setFromObject(object, true));
    assert.ok(!left.intersectsBox(right), 'translated meshes overlap at ' + progress);
    assert.ok(left.min.y >= -1e-9 && right.min.y >= -1e-9);
    return [left, right].map((bounds) => bounds.getCenter(new THREE.Vector3()));
  };
  const first = sample(0);
  near(first[0].z, -0.075);
  near(first[1].z, 0.075);
  for (let index = 1; index < 100; index++) sample(index / 100);
  const crossing = sample(0.35);
  near(crossing[0].z, 0);
  near(crossing[1].z, 0);
  near(crossing[0].x, crossing[1].x);
  assert.ok(crossing[1].y - crossing[0].y > 0.03);
  const seated = sample(1);
  near(seated[0].x, 0.3);
  near(seated[1].x, 0.3);
  near(seated[0].z, 0.075);
  near(seated[1].z, -0.075);
});
