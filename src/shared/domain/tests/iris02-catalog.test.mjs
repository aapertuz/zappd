import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('loads IRIS-02 with reproducible fixtures, stable relationships and complete assembly steps', () => {
  const catalog = getCatalogArchetypeById('robotic_eye_v2');
  assert.ok(catalog);
  assert.equal(
    matchProjectArchetypeFromPrompt('Explore the robotic eye').archetypeId,
    catalog.archetypeId,
  );
  assert.equal(catalog.commercialName, 'IRIS-02');
  assert.match(catalog.summary, /powered kinematics and electrical operation are unverified/);
  const components = catalog.nodes.filter(({ level }) => level === 'component');
  const ids = new Set(catalog.nodes.map(({ id }) => id));
  const relationships = new Set(catalog.relationships.map(({ id }) => id));
  assert.equal(components.length, 17);
  assert.equal(ids.size, 18);
  for (const node of components) {
    assert.equal(node.parentId, catalog.rootNodeId);
    assert.equal(node.origin, 'parametric_cad');
    assert.equal(node.spdxLicense, 'CC0-1.0');
    assert.ok(node.sourceUrl.startsWith('parametric://zappd/robotic_eye_v2/'));
    const fixture = readFileSync(
      new URL(`../../../../backend/cad_worker/fixtures/${node.stepFixtureName}`, import.meta.url),
    );
    assert.equal(createHash('sha256').update(fixture).digest('hex'), node.expectedStepSha256);
  }
  for (const relationship of catalog.relationships) {
    assert.ok(ids.has(relationship.fromComponentId));
    assert.ok(ids.has(relationship.toComponentId));
  }
  assert.equal(catalog.assemblySteps.length, 5);
  assert.deepEqual(
    catalog.assemblySteps.map(({ order }) => order),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    new Set(catalog.assemblySteps.flatMap(({ componentIds }) => componentIds)),
    new Set(components.map(({ id }) => id)),
  );
  for (const step of catalog.assemblySteps) {
    assert.ok(step.relationshipIds.every((id) => relationships.has(id)));
  }
});
