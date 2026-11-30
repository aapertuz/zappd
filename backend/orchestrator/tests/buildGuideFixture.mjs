import { BUILD_GUIDE_SCHEMA_VERSION, guideComponentIds } from '@/shared/domain/buildGuide';

export function fixtureGuide(assembly, label = 'Place the modeled components.') {
  const text = { text: label, provenance: { kind: 'derived_from_spec' } };
  const componentIds = guideComponentIds(assembly);
  return {
    schemaVersion: BUILD_GUIDE_SCHEMA_VERSION,
    archetypeId: assembly.archetypeId,
    manifestHash: assembly.manifest.manifestHash,
    inventory: [
      {
        id: 'parts',
        label: text,
        componentIds,
        quantity: componentIds.length,
        quantityProvenance: text.provenance,
      },
    ],
    workbench: {
      widthMeters: 1,
      depthMeters: 1,
      placements: componentIds.map((componentId) => ({
        componentId,
        xMeters: 0,
        zMeters: 0,
        rotationDeg: 0,
      })),
    },
    steps: [
      {
        slug: 'frame',
        title: text,
        why: text,
        relationshipIds: [],
        tools: [],
        consumables: [],
        safetyNotes: [],
        substeps: [
          {
            instruction: text,
            tracks: componentIds.map((componentId, index) => ({
              componentId,
              insertionAxis: [0, -1, 0],
              approachMeters: 0.05,
              startMs: index * 400,
              durationMs: 400,
              phase: 'placement',
              clearance: { kind: 'illustrative', reason: 'Test path' },
            })),
          },
        ],
      },
    ],
  };
}

export function memoryFirestore(documents = new Map()) {
  let queue = Promise.resolve();
  const snapshot = (path) => ({
    exists: documents.has(path),
    readTime: { toMillis: () => Date.now() },
    data: () => documents.get(path),
    get: (field) => documents.get(path)?.[field],
  });
  return {
    doc(path) {
      return {
        path,
        id: path.split('/').at(-1),
        get: async () => snapshot(path),
        set: async (value) => documents.set(path, value),
      };
    },
    runTransaction(callback) {
      const result = queue.then(async () => {
        const writes = [];
        const value = await callback({
          get: async ({ path }) => snapshot(path),
          set: ({ path }, data) => writes.push(() => documents.set(path, data)),
          create: ({ path }, data) =>
            writes.push(() => {
              if (documents.has(path)) throw new Error(`Document already exists at ${path}`);
              documents.set(path, data);
            }),
          delete: ({ path }) => writes.push(() => documents.delete(path)),
        });
        for (const write of writes) write();
        return value;
      });
      queue = result.catch(() => undefined);
      return result;
    },
  };
}
