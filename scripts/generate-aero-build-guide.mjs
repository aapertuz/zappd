import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { getCatalogArchetypeById } from '@/shared/domain';
import { AERO_X4_BUILD_GUIDE_ID, buildGuideDocumentPath } from '@/shared/domain/buildGuide';
import { FIREBASE_EMULATOR_CONFIG } from '@/shared/firebase/firebaseClient';

import { generateAeroX4BuildGuide } from '@/backend/orchestrator/aeroBuildGuide';
import { ensureAeroX4BuildGuide } from '@/backend/orchestrator/buildGuideStore';
import {
  createProjectAssembly,
  readVerifiedCatalogExport,
} from '@/backend/orchestrator/cadExports';

async function seedEmulator(assembly, generate) {
  if (
    !/^(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')
  ) {
    throw new Error('Set FIRESTORE_EMULATOR_HOST to the local Firestore emulator before seeding');
  }
  const { initializeApp, deleteApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = initializeApp(
    { projectId: FIREBASE_EMULATOR_CONFIG.projectId },
    'aero-build-guide-seed',
  );

  try {
    const firestore = getFirestore(app);
    return await ensureAeroX4BuildGuide({ firestore, assembly, generate });
  } finally {
    await deleteApp(app);
  }
}

const { values } = parseArgs({
  options: {
    'export-dir': { type: 'string' },
    output: { type: 'string' },
    'seed-emulator': { type: 'boolean' },
  },
});
if (!values.output && !values['seed-emulator']) {
  throw new Error('Choose --output <file> or --seed-emulator');
}
const archetype = getCatalogArchetypeById(AERO_X4_BUILD_GUIDE_ID);
const directory = path.resolve(
  values['export-dir'] ?? `backend/data/exports/${AERO_X4_BUILD_GUIDE_ID}`,
);
const { payload, rawPipelineResult, artifacts } = await readVerifiedCatalogExport(
  directory,
  archetype,
);
const assembly = createProjectAssembly(payload, archetype);
const generate = () =>
  generateAeroX4BuildGuide({ assembly, step: artifacts.step, rawPipelineResult });
const guideJson = values['seed-emulator']
  ? (await seedEmulator(assembly, generate)).guideJson
  : JSON.stringify(await generate());
if (values.output) await writeFile(values.output, guideJson);
console.info({
  documentPath: buildGuideDocumentPath(assembly.manifest.manifestHash),
  bytes: Buffer.byteLength(guideJson),
});
