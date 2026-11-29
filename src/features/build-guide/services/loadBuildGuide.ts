import { doc, getDoc, getDocFromCache } from 'firebase/firestore';
import { z } from 'zod';

import {
  type VerifiedProjectAssembly,
  buildGuideDocumentPath,
  parseBuildGuide,
} from '@/shared/domain';
import { getFirebaseEmulatorClients } from '@/shared/firebase';

const publishedGuide = z.object({ guideJson: z.string() });

export async function loadBuildGuide(assembly: VerifiedProjectAssembly) {
  const { firestore } = getFirebaseEmulatorClients();
  const reference = doc(firestore, buildGuideDocumentPath(assembly.manifest.manifestHash));

  const cached = await getDocFromCache(reference).catch(() => null);
  const snapshot = cached?.exists() ? cached : await getDoc(reference);
  if (!snapshot.exists()) return null;
  const { guideJson } = publishedGuide.parse(snapshot.data());
  return parseBuildGuide(JSON.parse(guideJson), assembly);
}
