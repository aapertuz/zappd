import { doc, getDoc, getDocFromCache } from 'firebase/firestore';
import { z } from 'zod';

import {
  AERO_X4_BUILD_GUIDE_ID,
  type VerifiedProjectAssembly,
  buildGuideDocumentPath,
  parseBuildGuide,
} from '@/shared/domain';
import { getFirebaseEmulatorClients } from '@/shared/firebase';

import { createCatalogBuildGuide } from '../model/catalogBuildGuide';

const publishedGuide = z.object({ guideJson: z.string() });

export async function loadBuildGuide(assembly: VerifiedProjectAssembly) {
  if (assembly.archetypeId !== AERO_X4_BUILD_GUIDE_ID) return createCatalogBuildGuide(assembly);
  const { firestore } = getFirebaseEmulatorClients();
  const reference = doc(firestore, buildGuideDocumentPath(assembly.manifest.manifestHash));

  const cached = await getDocFromCache(reference).catch(() => null);
  const snapshot = cached?.exists() ? cached : await getDoc(reference);
  if (!snapshot.exists()) return null;
  const { guideJson } = publishedGuide.parse(snapshot.data());
  return parseBuildGuide(JSON.parse(guideJson), assembly);
}
