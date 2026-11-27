import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('matches AmazingHand prompts to its pinned, non-assembly parts catalog', () => {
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
  assert.equal(catalog.nodes.filter((node) => node.level === 'component').length, 20);
  assert.equal(catalog.nodes.filter((node) => node.parentId === null).length, 1);
  assert.deepEqual(catalog.relationships, []);
  assert.deepEqual(catalog.assemblySteps, []);

  const ids = new Set(catalog.nodes.map((node) => node.id));
  assert.equal(ids.size, catalog.nodes.length);
  assert.ok(catalog.nodes.every((node) => node.parentId === null || ids.has(node.parentId)));

  const parts = catalog.nodes.filter((node) => node.level === 'component');
  assert.ok(parts.every((node) => node.stepFixtureName !== null));
  assert.ok(parts.every((node) => node.explodeDistanceMeters > 0));
  assert.ok(
    parts.every(
      (node) => node.specifications.inspectionLayout === 'spaced_parts_collection_not_assembly',
    ),
  );
  assert.ok(
    parts.every((node) =>
      node.sourceUrl.includes('/AmazingHand/3e8241074df3436a3044ced4881e3bb2133aa725/cad/step/'),
    ),
  );
});
