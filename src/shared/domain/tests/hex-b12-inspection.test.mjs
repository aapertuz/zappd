import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('loads HEX-B12 as a pinned source inspection with stable STEP occurrences', () => {
  const catalog = getCatalogArchetypeById('hex_b12_v1');
  const matched = matchProjectArchetypeFromPrompt('Inspect the HEX-B12 Hexapod CAD');
  const root = catalog.nodes.find(({ id }) => id === catalog.rootNodeId);
  const components = catalog.nodes.filter(({ level }) => level === 'component');
  const ids = new Set(catalog.nodes.map(({ id }) => id));
  const occurrencePaths = new Set(
    components.map(({ specifications }) => specifications.sourceOccurrencePath),
  );

  assert.equal(matched.archetypeId, catalog.archetypeId);
  assert.equal(catalog.commercialName, 'HEX-B12 Hexapod');
  assert.equal(catalog.semantics, 'source_inspection');
  assert.equal(root?.geometry.kind, 'assembly');
  assert.equal(catalog.nodes.length, 31);
  assert.equal(components.length, 30);
  assert.equal(ids.size, catalog.nodes.length);
  assert.equal(occurrencePaths.size, components.length);
  assert.ok(components.every(({ parentId }) => parentId === catalog.rootNodeId));
  assert.ok(
    components.every(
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
    components.every(
      ({ geometry, stepFixtureName, expectedStepSha256 }) =>
        geometry.kind === 'unavailable' ||
        (geometry.kind === 'available' &&
          typeof stepFixtureName === 'string' &&
          typeof expectedStepSha256 === 'string' &&
          /^[a-f0-9]{64}$/.test(expectedStepSha256)),
    ),
  );
  assert.equal(root?.specifications.engineeringValidation, 'Not established by source import');
  assert.deepEqual(catalog.relationships, []);
  assert.deepEqual(catalog.assemblySteps, []);
});
