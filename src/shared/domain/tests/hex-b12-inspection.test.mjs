import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('loads HEX-B12 as a pinned source inspection with stable STEP occurrences', () => {
  const catalog = getCatalogArchetypeById('hex_b12_v1');
  const matched = matchProjectArchetypeFromPrompt('Inspect the HEX-B12 Hexapod CAD');
  const root = catalog.nodes.find(({ id }) => id === catalog.rootNodeId);
  const subsystems = catalog.nodes.filter(({ level }) => level === 'subsystem');
  const allComponents = catalog.nodes.filter(({ level }) => level === 'component');
  const sourceComponents = allComponents.filter(({ origin }) => origin === 'open_step_catalog');
  const proposedBoards = allComponents.filter(({ origin }) => origin === 'kicad_pcb_step');
  const proposedCables = allComponents.filter(({ origin }) => origin === 'procedural_harness');
  const electronicsSub = subsystems.find(({ name }) => name === 'electronics mounting:1');
  const ids = new Set(catalog.nodes.map(({ id }) => id));
  const occurrencePaths = new Set(
    sourceComponents.map(({ specifications }) => specifications.sourceOccurrencePath),
  );

  assert.equal(matched.archetypeId, catalog.archetypeId);
  assert.equal(catalog.commercialName, 'HEX-B12 Hexapod');
  assert.equal(catalog.semantics, 'source_inspection');
  assert.equal(root?.geometry.kind, 'assembly');
  assert.equal(catalog.nodes.length, 88);
  assert.equal(subsystems.length, 3);
  assert.equal(allComponents.length, 84);
  assert.equal(sourceComponents.length, 62);
  assert.equal(proposedBoards.length, 2);
  assert.equal(proposedCables.length, 20);
  assert.equal(ids.size, catalog.nodes.length);
  assert.equal(occurrencePaths.size, sourceComponents.length);
  assert.ok(electronicsSub !== undefined);
  assert.ok(
    sourceComponents.every(
      ({ parentId }) => parentId === catalog.rootNodeId || parentId === electronicsSub.id,
    ),
  );
  assert.ok(
    sourceComponents.every(
      ({ sourceUrl, spdxLicense, specifications }) =>
        sourceUrl.startsWith(
          'https://raw.githubusercontent.com/Josh4minee/HEX-B12.V1/dd9b695151ef803fe9e507ac1c9fcc64af05abe7/CAD/Hexapod/hexapod.zip',
        ) &&
        spdxLicense === 'MIT' &&
        specifications.sourceSha256 ===
          '89a949bb862e80fd943892fc191234503ae13019c2b7f8c8bc0c7b943dff11a4' &&
        typeof specifications.sourceOccurrencePath === 'string' &&
        /^[a-f0-9]{64}$/.test(specifications.sourceArchiveSha256),
    ),
  );
  assert.ok(
    allComponents.every(
      ({ geometry, stepFixtureName, expectedStepSha256 }) =>
        geometry.kind === 'unavailable' ||
        (geometry.kind === 'available' &&
          typeof stepFixtureName === 'string' &&
          typeof expectedStepSha256 === 'string' &&
          /^[a-f0-9]{64}$/.test(expectedStepSha256)),
    ),
  );
  assert.equal(root?.specifications.engineeringValidation, 'Not established by source import');
  assert.equal(catalog.relationships.length, 22);
  assert.deepEqual(catalog.assemblySteps, []);
});
