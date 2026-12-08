import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('finds the Grumpy Desk Pet prototype from its name and sensor prompts', () => {
  const catalog = getCatalogArchetypeById('grumpy_desk_pet_v2');
  assert.ok(catalog);
  assert.equal(catalog.commercialName, 'Grumpy Desk Pet');
  for (const prompt of ['Grumpy Desk Pet', 'Build a desk pet', 'desk creature', 'ultrasonic']) {
    assert.equal(matchProjectArchetypeFromPrompt(prompt).archetypeId, catalog.archetypeId);
  }
  assert.match(catalog.summary, /CAD prototype/);
  assert.match(
    catalog.summary,
    /Physical fit, printer tolerances, USB plug variation, and circuit operation require bench checks/,
  );
  assert.match(catalog.summary, /Board contacts and lead extensions are simplified/);
});

it('keeps Grumpy Desk Pet fixtures, hierarchy, connections and guide references reproducible', () => {
  const catalog = getCatalogArchetypeById('grumpy_desk_pet_v2');
  assert.ok(catalog);
  const ids = new Set(catalog.nodes.map(({ id }) => id));
  const components = catalog.nodes.filter(({ level }) => level === 'component');
  const relationshipIds = new Set(catalog.relationships.map(({ id }) => id));
  assert.equal(ids.size, 21);
  assert.equal(components.length, 20);
  assert.equal(catalog.nodes.find(({ id }) => id === catalog.rootNodeId)?.parentId, null);
  for (const node of components) {
    assert.equal(node.parentId, catalog.rootNodeId);
    assert.equal(node.spdxLicense, 'CC0-1.0');
    assert.match(node.sourceUrl, /^(parametric|harness):\/\//);
    const fixture = readFileSync(
      new URL(`../../../../backend/cad_worker/fixtures/${node.stepFixtureName}`, import.meta.url),
    );
    assert.equal(createHash('sha256').update(fixture).digest('hex'), node.expectedStepSha256);
  }
  assert.equal(catalog.relationships.length, 26);
  assert.equal(relationshipIds.size, catalog.relationships.length);
  for (const relationship of catalog.relationships) {
    assert.ok(ids.has(relationship.fromComponentId));
    assert.ok(ids.has(relationship.toComponentId));
    if (relationship.connectionType === 'electrical_bus') {
      const from = components.find(({ id }) => id === relationship.fromComponentId);
      const to = components.find(({ id }) => id === relationship.toComponentId);
      assert.ok(from?.ports.some(({ portId }) => portId === relationship.fromPortId));
      assert.ok(to?.ports.some(({ portId }) => portId === relationship.toPortId));
    }
  }
  assert.deepEqual(
    catalog.assemblySteps.map(({ order }) => order),
    [1, 2, 3, 4],
  );
  for (const step of catalog.assemblySteps) {
    assert.ok(step.componentIds.every((id) => ids.has(id)));
    assert.ok(step.relationshipIds.every((id) => relationshipIds.has(id)));
  }
  assert.deepEqual(
    new Set(catalog.assemblySteps.flatMap(({ componentIds }) => componentIds)),
    new Set(components.map(({ id }) => id)),
  );
  assert.match(catalog.assemblySteps.at(-1).summary, /contacts and lead extensions are simplified/);
});

it('anchors the tray and separates the face, sensor, controller and breadboard when exploded', () => {
  const catalog = getCatalogArchetypeById('grumpy_desk_pet_v2');
  assert.ok(catalog);
  const nodes = new Map(catalog.nodes.map((node) => [node.id, node]));
  const componentIds = [
    'comp_stand',
    'comp_face',
    'comp_range_sensor',
    'comp_uno',
    'comp_breadboard',
  ];
  const offsets = componentIds.map((id) => {
    const node = nodes.get(id);
    assert.ok(node);
    return node.explodeDirection.map((axis) => axis * node.explodeDistanceMeters);
  });

  assert.equal(nodes.get('comp_stand')?.explodeDistanceMeters, 0);
  assert.equal(new Set(offsets.map((offset) => offset.join(','))).size, componentIds.length);
});

it('models the HC-SR04 board, transducers and grilles as a single sensor component', () => {
  const catalog = getCatalogArchetypeById('grumpy_desk_pet_v2');
  assert.ok(catalog);
  const nodes = new Map(catalog.nodes.map((node) => [node.id, node]));
  assert.equal(nodes.get('comp_range_sensor')?.name, 'HC-SR04 ultrasonic distance sensor');
  for (const splitId of ['comp_eye0', 'comp_eye1', 'comp_mesh0', 'comp_mesh1']) {
    assert.equal(nodes.has(splitId), false);
  }

  const sensorStep = catalog.assemblySteps.find(({ id }) => id === 'step_range_sensor');
  assert.ok(sensorStep);
  assert.deepEqual(sensorStep.componentIds, ['comp_range_sensor']);
  assert.deepEqual(sensorStep.relationshipIds, ['rel_range_sensor']);
  assert.match(sensorStep.title, /HC-SR04 ultrasonic distance sensor/);
  assert.match(sensorStep.summary, /form one HC-SR04 module/);
  assert.match(sensorStep.summary, /Install the complete module from behind the face/);
});

it('models the Uno PCB, headers, USB-B socket and microcontroller as one controller board', () => {
  const catalog = getCatalogArchetypeById('grumpy_desk_pet_v2');
  assert.ok(catalog);
  const uno = catalog.nodes.find(({ id }) => id === 'comp_uno');
  assert.equal(uno?.name, 'Uno-compatible controller board');
  assert.equal(uno.materialHint, 'fr4_pcb');
  const splitIds = ['comp_headers', 'comp_usb', 'comp_chip'];
  assert.ok(catalog.nodes.every(({ id }) => !splitIds.includes(id)));

  const wiringStep = catalog.assemblySteps.find(({ id }) => id === 'step_wire');
  assert.ok(wiringStep);
  assert.ok(wiringStep.componentIds.includes('comp_uno'));
  assert.ok(wiringStep.componentIds.every((id) => !splitIds.includes(id)));
  assert.match(
    wiringStep.summary,
    /Uno PCB, labeled headers, USB-B socket, and microcontroller form one complete controller board/,
  );

  const usbPlug = catalog.relationships.find(({ id }) => id === 'rel_attach_usbplug');
  assert.equal(usbPlug?.fromComponentId, 'comp_usbplug');
  assert.equal(usbPlug.toComponentId, 'comp_uno');

  const expectedWorldPortPositionsMm = {
    port_supply: [62.04, 11, -97.27],
    port_trig: [60.01, 11, -51.27],
    port_echo: [62.55, 11, -51.27],
    port_ground: [72.71, 11, -51.27],
    port_nose: [50.87, 11, -51.27],
    port_return: [59.5, 11, -97.27],
  };
  const worldPortPositionsMm = Object.fromEntries(
    uno.ports.map(({ portId, localPositionMeters }) => [
      portId,
      localPositionMeters.map((axis, index) =>
        Number(((axis + uno.restPositionMeters[index]) * 1000).toFixed(6)),
      ),
    ]),
  );
  assert.deepEqual(worldPortPositionsMm, expectedWorldPortPositionsMm);

  const breadboard = catalog.nodes.find(({ id }) => id === 'comp_breadboard');
  assert.ok(breadboard?.ports);
  assert.deepEqual(
    breadboard.ports.map(({ portId }) => portId),
    ['port_a10', 'port_d10', 'port_a11', 'port_c11', 'port_i12', 'port_j12'],
  );
  const breadboardPortsMm = Object.fromEntries(
    breadboard.ports.map(({ portId, localPositionMeters }) => [
      portId,
      localPositionMeters.map((axis, index) =>
        Number(((axis + breadboard.restPositionMeters[index]) * 1000).toFixed(6)),
      ),
    ]),
  );
  assert.deepEqual(breadboardPortsMm, {
    port_a10: [-14, 10.35, -54.86],
    port_d10: [-6.38, 10.35, -54.86],
    port_a11: [-14, 10.35, -57.4],
    port_c11: [-8.92, 10.35, -57.4],
    port_i12: [11.46, 10.35, -59.94],
    port_j12: [14, 10.35, -59.94],
  });
});
