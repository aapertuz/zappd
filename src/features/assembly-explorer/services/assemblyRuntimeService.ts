import {
  type AiProviderId,
  type CatalogArchetypeId,
  type VerifiedProjectAssembly,
  canRenderAssembly,
  parseVerifiedProjectAssembly,
} from '@/shared/domain';
import {
  type FirebaseEmulatorRepository,
  defaultFirebaseEmulatorRepository,
  resolveAssemblyAssetUrls,
} from '@/shared/firebase';

import { hydrateComponentLearningContext } from '@/features/learning';

import type { AssemblyLoadingProgress } from '../types';

export type LoadedAssemblyBundle<Buffer extends ArrayBuffer | null = ArrayBuffer> = {
  readonly assembly: VerifiedProjectAssembly;
  readonly glbArrayBuffer: Buffer;
};

type ReportProgress = (progress: AssemblyLoadingProgress) => void;

async function readGlbWithProgress(
  response: Response,
  sizeBytes: number,
  onProgress: ReportProgress | undefined,
): Promise<ArrayBuffer> {
  const reader = onProgress === undefined ? undefined : response.body?.getReader?.();
  if (reader === undefined || onProgress === undefined) {
    const buffer = await response.arrayBuffer();
    onProgress?.({ phase: 'downloading', progress: 0.95 });
    return buffer;
  }

  const contentLength = Number(response.headers.get('Content-Length'));
  const totalBytes =
    contentLength > 0 && Number.isFinite(contentLength) ? contentLength : sizeBytes;
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      chunks.push(chunk.value);
      receivedBytes += chunk.value.byteLength;
      if (totalBytes > 0) {
        onProgress({
          phase: 'downloading',
          progress: 0.55 + 0.4 * Math.min(1, receivedBytes / totalBytes),
        });
      }
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress({ phase: 'downloading', progress: 0.95 });
  return bytes.buffer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readRequestErrorMessage(response: Response, action: string): Promise<string> {
  const fallbackMessage = `${action} request failed with HTTP ${response.status}`;
  try {
    const payload: unknown = await response.json();
    return isRecord(payload) && typeof payload.error === 'string' ? payload.error : fallbackMessage;
  } catch {
    return fallbackMessage;
  }
}

type BundleOptions = {
  readonly repository?: FirebaseEmulatorRepository;
  readonly onProgress?: ReportProgress;
  readonly signal?: AbortSignal;
};

async function fetchGlb(
  { archetypeId, manifest }: VerifiedProjectAssembly,
  { onProgress, signal }: BundleOptions,
): Promise<ArrayBuffer> {
  const file = manifest.files.glb;
  const urls = resolveAssemblyAssetUrls(file);
  let failure: string | undefined;
  for (const url of urls) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetch(url, { signal });
      if (response.ok) return await readGlbWithProgress(response, file.sizeBytes, onProgress);
    } catch (error) {
      signal?.throwIfAborted();
      failure = error instanceof Error ? error.message : 'Network error';
      continue;
    }
    failure = `HTTP ${response.status}`;
    if (response.status !== 404) break;
  }
  throw new Error(`Failed to load GLB geometry for ${archetypeId}: ${failure ?? 'No asset URL'}`);
}

function postAssemblyRequest(body: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function createAssemblyRuntime<Buffer extends ArrayBuffer | null>(
  loadGeometry: (assembly: VerifiedProjectAssembly, options: BundleOptions) => Promise<Buffer>,
) {
  let lastConfiguredBundle: LoadedAssemblyBundle<Buffer> | undefined;

  function peekConfiguredAssemblyBundle(
    archetypeId: CatalogArchetypeId,
    parameterValues: Readonly<Record<string, number>>,
  ): LoadedAssemblyBundle<Buffer> | undefined {
    const assembly = lastConfiguredBundle?.assembly;
    if (assembly?.archetypeId !== archetypeId || assembly.parameterValues === undefined) {
      return undefined;
    }
    const values = assembly.parameterValues;
    const requested = Object.entries(parameterValues);
    if (
      requested.length === Object.keys(values).length &&
      requested.every(([name, value]) => values[name] === value)
    ) {
      return lastConfiguredBundle;
    }
    return undefined;
  }

  async function requestAssemblyBundle(
    endpoint: string,
    request: RequestInit,
    action: string,
    { repository = defaultFirebaseEmulatorRepository, onProgress, signal }: BundleOptions,
    expectedArchetypeId?: CatalogArchetypeId,
  ): Promise<LoadedAssemblyBundle<Buffer>> {
    onProgress?.({ phase: 'orchestrating', progress: 0.12 });
    const response = await fetch(endpoint, { ...request, signal });
    if (!response.ok) {
      throw new Error(await readRequestErrorMessage(response, action));
    }

    const assembly = parseVerifiedProjectAssembly(await response.json());
    if (expectedArchetypeId !== undefined && assembly.archetypeId !== expectedArchetypeId) {
      throw new Error(`Catalog returned ${assembly.archetypeId} for ${expectedArchetypeId}`);
    }
    if (!canRenderAssembly(assembly)) {
      throw new Error(`Assembly ${assembly.archetypeId} failed OpenCascade validation checks`);
    }

    signal?.throwIfAborted();
    onProgress?.({ phase: 'downloading', progress: 0.55 });
    const glbArrayBuffer = await loadGeometry(assembly, { onProgress, signal });
    signal?.throwIfAborted();

    await hydrateComponentLearningContext({
      assembly,
      repository,
      binaries: glbArrayBuffer === null ? undefined : { glb: new Uint8Array(glbArrayBuffer) },
    });

    signal?.throwIfAborted();
    const bundle = { assembly, glbArrayBuffer };
    if (
      assembly.parameters?.some(
        ({ name, defaultValue }) =>
          (assembly.parameterValues?.[name] ?? defaultValue) !== defaultValue,
      )
    ) {
      lastConfiguredBundle = bundle;
    }
    onProgress?.({ phase: 'ready', progress: 1 });
    return bundle;
  }

  function loadVerifiedAssemblyForPrompt({
    prompt,
    provider,
    providerExplicitlySelected = false,
    archetypeId,
    parameterValues,
    ...options
  }: BundleOptions & {
    readonly prompt: string;
    readonly provider: AiProviderId;
    readonly providerExplicitlySelected?: boolean;
    readonly archetypeId?: CatalogArchetypeId;
    readonly parameterValues?: Readonly<Record<string, number>>;
  }): Promise<LoadedAssemblyBundle<Buffer>> {
    return requestAssemblyBundle(
      '/api/orchestrate',
      postAssemblyRequest({
        prompt,
        provider,
        providerExplicitlySelected,
        archetypeId,
        parameterValues,
      }),
      'Orchestration',
      options,
    );
  }

  function rebuildAssemblyForParameters({
    assembly: { archetypeId, title, userPrompt, orchestration },
    parameterValues,
    ...options
  }: BundleOptions & {
    readonly assembly: VerifiedProjectAssembly;
    readonly parameterValues: Readonly<Record<string, number>>;
  }): Promise<LoadedAssemblyBundle<Buffer>> {
    return requestAssemblyBundle(
      '/api/rebuild',
      postAssemblyRequest({ archetypeId, title, userPrompt, orchestration, parameterValues }),
      'Parameter rebuild',
      options,
      archetypeId,
    );
  }

  type PendingCatalogBundle = {
    readonly promise: Promise<LoadedAssemblyBundle<Buffer>>;
    subscribe(listener: ReportProgress): () => void;
  };

  type CatalogBundleCache = {
    readonly resolved: Map<CatalogArchetypeId, LoadedAssemblyBundle<Buffer>>;
    readonly pending: Map<CatalogArchetypeId, PendingCatalogBundle>;
  };

  let catalogCaches = new WeakMap<FirebaseEmulatorRepository, CatalogBundleCache>();

  function clearCachedCatalogBundles(): void {
    catalogCaches = new WeakMap();
  }

  function peekCachedCatalogBundle(
    archetypeId: CatalogArchetypeId,
  ): LoadedAssemblyBundle<Buffer> | undefined {
    return catalogCaches.get(defaultFirebaseEmulatorRepository)?.resolved.get(archetypeId);
  }

  function startCatalogDownload(
    archetypeId: CatalogArchetypeId,
    repository: FirebaseEmulatorRepository,
    cache: CatalogBundleCache,
  ): PendingCatalogBundle {
    const listeners = new Set<ReportProgress>();
    let latest: AssemblyLoadingProgress = { phase: 'orchestrating', progress: 0.12 };
    const promise = requestAssemblyBundle(
      `/api/assemblies/${encodeURIComponent(archetypeId)}`,
      { method: 'GET' },
      'Catalog assembly',
      {
        repository,
        onProgress: (progress) => {
          latest = progress;
          for (const report of listeners) report(progress);
        },
      },
      archetypeId,
    )
      .then((bundle) => {
        cache.resolved.set(archetypeId, bundle);
        return bundle;
      })
      .finally(() => {
        cache.pending.delete(archetypeId);
      });
    const pending = {
      promise,
      subscribe(listener: ReportProgress) {
        listener(latest);
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    cache.pending.set(archetypeId, pending);
    return pending;
  }

  async function loadVerifiedAssemblyByArchetypeId({
    archetypeId,
    repository = defaultFirebaseEmulatorRepository,
    onProgress,
    signal,
  }: BundleOptions & {
    readonly archetypeId: CatalogArchetypeId;
  }): Promise<LoadedAssemblyBundle<Buffer>> {
    signal?.throwIfAborted();
    let cache = catalogCaches.get(repository);
    if (cache === undefined) {
      cache = { resolved: new Map(), pending: new Map() };
      catalogCaches.set(repository, cache);
    }
    const cached = cache.resolved.get(archetypeId);
    if (cached !== undefined) {
      onProgress?.({ phase: 'ready', progress: 1 });
      return cached;
    }
    const pending =
      cache.pending.get(archetypeId) ?? startCatalogDownload(archetypeId, repository, cache);
    const unsubscribe = onProgress === undefined ? undefined : pending.subscribe(onProgress);
    if (signal === undefined) return pending.promise.finally(unsubscribe);

    return new Promise<LoadedAssemblyBundle<Buffer>>((resolve, reject) => {
      const abort = () => {
        unsubscribe?.();
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void pending.promise.then(resolve, reject).finally(() => {
        unsubscribe?.();
        signal.removeEventListener('abort', abort);
      });
      if (signal.aborted) abort();
    });
  }

  function preloadCatalogAssemblyBundle(
    archetypeId: CatalogArchetypeId,
  ): Promise<LoadedAssemblyBundle<Buffer>> {
    return loadVerifiedAssemblyByArchetypeId({ archetypeId });
  }

  return {
    clearCachedCatalogBundles,
    loadVerifiedAssemblyByArchetypeId,
    loadVerifiedAssemblyForPrompt,
    peekCachedCatalogBundle,
    peekConfiguredAssemblyBundle,
    preloadCatalogAssemblyBundle,
    rebuildAssemblyForParameters,
  };
}

const glbAssemblyRuntime = createAssemblyRuntime(fetchGlb);
export const usdzAssemblyRuntime = createAssemblyRuntime(async () => null);

export const {
  loadVerifiedAssemblyByArchetypeId,
  loadVerifiedAssemblyForPrompt,
  peekCachedCatalogBundle,
  peekConfiguredAssemblyBundle,
  preloadCatalogAssemblyBundle,
  rebuildAssemblyForParameters,
} = glbAssemblyRuntime;

export function clearCachedCatalogBundles(): void {
  glbAssemblyRuntime.clearCachedCatalogBundles();
  usdzAssemblyRuntime.clearCachedCatalogBundles();
}
