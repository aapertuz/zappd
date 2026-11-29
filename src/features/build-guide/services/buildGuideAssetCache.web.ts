import { type CatalogArchetypeId, parseVerifiedProjectAssembly } from '@/shared/domain';

import type { LoadedAssemblyBundle } from '@/features/assembly-explorer';

const STORE = 'catalog-bundles';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('zappd-build-guide-assets', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function cacheBuildGuideBundle(bundle: LoadedAssemblyBundle): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore(STORE).put(bundle, bundle.assembly.archetypeId);
    });
  } finally {
    database.close();
  }
}

export async function readBuildGuideBundle(
  archetypeId: CatalogArchetypeId,
): Promise<LoadedAssemblyBundle> {
  const database = await openDatabase();
  try {
    const stored: unknown = await new Promise((resolve, reject) => {
      const request = database.transaction(STORE).objectStore(STORE).get(archetypeId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (
      typeof stored !== 'object' ||
      stored === null ||
      !('assembly' in stored) ||
      !('glbArrayBuffer' in stored) ||
      !(stored.glbArrayBuffer instanceof ArrayBuffer)
    ) {
      throw new Error('No cached assembly geometry is available');
    }
    const assembly = parseVerifiedProjectAssembly(stored.assembly);
    if (
      assembly.archetypeId !== archetypeId ||
      stored.glbArrayBuffer.byteLength !== assembly.manifest.files.glb.sizeBytes
    ) {
      throw new Error('Cached assembly geometry does not match this guide');
    }
    return { assembly, glbArrayBuffer: stored.glbArrayBuffer };
  } finally {
    database.close();
  }
}
