import assert from 'node:assert/strict';
import { it } from 'node:test';

import { canInspectSourceAssembly, verifyOneToOneNodeMapping } from '../assembly.ts';
import { getCatalogArchetypeById, matchProjectArchetypeFromPrompt } from '../catalog.ts';

it('rejects the incomplete AmazingHand export and accepts its explicit partial inspection', () => {
  const catalog = getCatalogArchetypeById('amazinghand_v1');
  const checksum = 'a'.repeat(64);
  const failedId = 'amazinghand_occ_r_wrist_interface_custom_e1720fa5b26c378e_geom_0';
  const originalNodes = catalog.nodes.map((node) => ({
    ...node,
    provenance: {
      origin: node.origin,
      verificationStatus: 'unverified',
      spdxLicense: node.spdxLicense,
      sourceUrl: node.sourceUrl,
      sourceName: node.sourceName,
      stepSha256: node.expectedStepSha256 ?? checksum,
    },
    glbNodeName: node.id,
    usdzPrimPath: `/World/${node.id}`,
  }));
  const oldGlbNodeIds = originalNodes
    .filter((node) => node.id !== failedId && node.level === 'component')
    .map((node) => node.id);
  const oldUsdzPaths = oldGlbNodeIds.map((nodeId) => `/World/${nodeId}`);
  const originalValidation = {
    valid: false,
    brepValid: false,
    interferenceCount: 0,
    maxDimensionalErrorMm: 0,
    nodeMappingComplete: false,
    unitSystem: 'meters_y_up',
    checkedAtIso: '2026-11-30T00:00:00.000Z',
    failures: ['Incomplete 1:1 componentId mapping across Firestore, STEP, GLB, and USDZ'],
  };
  const originalAssembly = {
    nodes: originalNodes,
    verificationStatus: 'unverified',
    validation: originalValidation,
  };

  assert.equal(
    verifyOneToOneNodeMapping(originalNodes, oldGlbNodeIds, oldUsdzPaths, {
      allowUnavailableNodes: true,
    }),
    false,
  );
  assert.equal(canInspectSourceAssembly(originalAssembly), false);

  const sourceFailure = 'BRepCheck_Analyzer invalid topology in the cached STEP representation';
  const partialNodes = originalNodes.map((node) =>
    node.id === failedId
      ? { ...node, geometry: { kind: 'unavailable', reason: sourceFailure } }
      : node,
  );
  const renderableNodes = partialNodes.filter(
    (node) => node.level === 'component' && node.geometry.kind !== 'unavailable',
  );
  const partialValidation = {
    ...originalValidation,
    brepValid: true,
    nodeMappingComplete: true,
    failures: [sourceFailure, 'Partial source inspection remains unverified'],
    sourceInterferenceReport: {
      status: 'partial',
      solidCount: 41,
      possiblePairCount: 820,
      candidatePairCount: 0,
      intersectionCount: 0,
      unresolvedPairCount: 0,
      volumeThresholdMm3: 0.001,
      aabbToleranceMm: 1e-7,
      excludedComponents: [{ componentId: failedId }],
      pairs: [],
      limitations: ['Only STEP-backed source geometry was included in the interference analysis'],
    },
    engineeringReport: {
      status: 'unverified',
      manufacturingReadiness: 'not_established',
      materials: 'unknown',
      manufacturingTolerances: 'unknown',
      loadsAndConstraints: 'not_verified',
      renderDimensionComparison: {
        maximumErrorMm: 0,
        thresholdMm: 0.1,
        meaning: 'CAD to render bounds comparison; not manufacturing tolerance',
      },
      nodeMappingComplete: true,
      rejectedCadComponentIds: [failedId],
      surfaceComponentIds: [],
    },
  };
  const partialAssembly = {
    nodes: partialNodes,
    verificationStatus: 'unverified',
    validation: partialValidation,
  };
  const glbNodeIds = renderableNodes.map((node) => node.id);
  const usdzPrimPaths = renderableNodes.map((node) => node.usdzPrimPath);

  assert.equal(
    verifyOneToOneNodeMapping(partialNodes, glbNodeIds, usdzPrimPaths, {
      allowUnavailableNodes: true,
    }),
    true,
  );
  assert.equal(canInspectSourceAssembly(partialAssembly), true);
  assert.equal(
    partialNodes.find((node) => node.id === failedId).provenance.stepSha256,
    originalNodes.find((node) => node.id === failedId).provenance.stepSha256,
  );
  assert.equal(partialNodes.find((node) => node.id === failedId).geometry.reason, sourceFailure);
});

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
      (node) =>
        node.specifications.mjcfBodyPath + '/geom[' + node.specifications.mjcfGeomIndex + ']',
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
        'https://raw.githubusercontent.com/pollen-robotics/AmazingHand/3e8241074df3436a3044ced4881e3bb2133aa725/',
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
            specifications.mjcfBodyPath + '/geom[' + specifications.mjcfGeomIndex + ']',
        ),
      ).size,
      occurrences.length,
    );
  }
});
