import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('matches AmazingHand prompts to its pinned assembled source catalog', () => {
  const catalog = getCatalogArchetypeById('amazinghand_v1');

  assert.equal(
    matchProjectArchetypeFromPrompt('inspect AmazingHand').archetypeId,
    'amazinghand_v1',
  );
  assert.equal(
    matchProjectArchetypeFromPrompt('show the Pollen Robotics hand CAD').archetypeId,
    'amazinghand_v1',
  );
  assert.equal(catalog.semantics, 'source_inspection');
  const allComponents = catalog.nodes.filter((node) => node.level === 'component');
  const components = allComponents.filter((node) => node.origin === 'open_step_catalog');
  const proposedComponents = allComponents.filter((node) => node.origin !== 'open_step_catalog');
  assert.equal(components.length, 162);
  assert.equal(proposedComponents.length, 9);
  assert.equal(catalog.nodes.filter((node) => node.level === 'subsystem').length, 35);
  assert.equal(catalog.nodes.filter((node) => node.parentId === null).length, 1);
  assert.equal(catalog.relationships.length, 9);
  assert.deepEqual(catalog.assemblySteps, []);

  const ids = new Set(catalog.nodes.map((node) => node.id));
  assert.equal(ids.size, catalog.nodes.length);
  assert.ok([...ids].every((id) => id.length <= 80));
  assert.ok(catalog.nodes.every((node) => node.parentId === null || ids.has(node.parentId)));

  const bodyNodes = new Map(
    catalog.nodes
      .filter(
        (node) =>
          node.level === 'subsystem' && typeof node.specifications.mjcfBodyPath === 'string',
      )
      .map((node) => [node.specifications.mjcfBodyPath, node]),
  );
  const occurrencePaths = new Set(
    components.map(
      (node) => `${node.specifications.mjcfBodyPath}/geom[${node.specifications.mjcfGeomIndex}]`,
    ),
  );
  assert.equal(occurrencePaths.size, components.length);

  const sourceKinds = components.reduce((counts, node) => {
    counts[node.specifications.geometryStatus] =
      (counts[node.specifications.geometryStatus] ?? 0) + 1;
    return counts;
  }, {});
  assert.deepEqual(sourceKinds, { available: 42, visual_only: 120 });

  for (const component of components) {
    const sourceHash = component.specifications.sourceSha256;
    assert.match(sourceHash, /^[a-f0-9]{64}$/);
    assert.equal(
      catalog.nodes.find(({ id }) => id === component.parentId),
      bodyNodes.get(component.specifications.mjcfBodyPath),
    );
    assert.ok(
      component.sourceUrl.startsWith(
        `https://raw.githubusercontent.com/pollen-robotics/AmazingHand/3e8241074df3436a3044ced4881e3bb2133aa725/`,
      ),
    );
  }

  const occurrencesByMesh = new Map();
  for (const component of components) {
    const meshName = component.specifications.sourceMeshName;
    const occurrences = occurrencesByMesh.get(meshName) ?? [];
    occurrences.push(component);
    occurrencesByMesh.set(meshName, occurrences);
  }
  const repeatedMeshes = [...occurrencesByMesh.values()].filter(
    (occurrences) => occurrences.length > 1,
  );
  assert.ok(repeatedMeshes.length > 0);
  for (const occurrences of repeatedMeshes) {
    assert.equal(new Set(occurrences.map(({ id }) => id)).size, occurrences.length);
    assert.equal(
      new Set(
        occurrences.map(
          ({ specifications }) =>
            `${specifications.mjcfBodyPath}/geom[${specifications.mjcfGeomIndex}]`,
        ),
      ).size,
      occurrences.length,
    );
  }
});
