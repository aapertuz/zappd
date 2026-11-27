import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';

import { computeDefaultCameraForAssembly } from '../model/explorerState.ts';

it('frames the centered AmazingHand parts layout at its catalog bounds', () => {
  const catalog = getCatalogArchetypeById('amazinghand_v1');
  const rootNode = catalog.nodes.find(({ id }) => id === catalog.rootNodeId);
  const camera = computeDefaultCameraForAssembly({
    archetypeId: catalog.archetypeId,
    rootNodeId: catalog.rootNodeId,
    nodes: catalog.nodes.map((node) => ({
      id: node.id,
      restPositionMeters: node.restPositionMeters,
      dimensionsMm: node.dimensionsMm,
    })),
  });

  assert.ok(rootNode);
  assert.deepEqual(rootNode.dimensionsMm, [124.94, 169.79, 120.6]);
  assert.deepEqual(camera.targetMeters, rootNode.restPositionMeters);
  assert.ok(camera.distanceMeters >= 0.25);
});
