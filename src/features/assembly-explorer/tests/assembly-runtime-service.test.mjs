import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { registerHooks } from 'node:module';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';
import {
  FirebaseEmulatorRepository,
  buildFirebaseStorageMediaUrl,
  defaultFirebaseEmulatorRepository,
} from '@/shared/firebase';

import { assembly, glbBytes } from '../../../shared/firebase/tests/catalogFixture.mjs';
import { resolveUsdzAssemblySource } from '../services/usdzAssemblySource.ts';

const learningService = new URL(
  '../../learning/services/componentContextStore.ts',
  import.meta.url,
);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '@/features/learning' &&
      context.parentURL?.endsWith('/assemblyRuntimeService.ts')
    ) {
      return { url: learningService.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'test-project';
process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET = 'test-bucket';
delete process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS;

const {
  clearCachedCatalogBundles,
  loadVerifiedAssemblyByArchetypeId,
  loadVerifiedAssemblyForPrompt,
  peekCachedCatalogBundle,
  peekConfiguredAssemblyBundle,
  preloadCatalogAssemblyBundle,
  rebuildAssemblyForParameters,
  usdzAssemblyRuntime,
} = await import('../services/assemblyRuntimeService.ts');

const localUrl = assembly.manifest.files.glb.publicUrl;
const cloudUrl = buildFirebaseStorageMediaUrl(
  'test-bucket',
  assembly.manifest.files.glb.storagePath,
);

function loadBundle(test, readCloud, overrides = {}) {
  const requests = [];
  const progress = [];
  const controller = new AbortController();
  const repository = new FirebaseEmulatorRepository();
  test.mock.method(repository, 'saveProjectAssembly', async () => {});
  test.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url);
    assert.equal(options.signal, controller.signal);
    if (url === '/api/orchestrate') {
      assert.deepEqual(JSON.parse(options.body), {
        prompt: 'Build a quadcopter',
        provider: 'gemini',
        providerExplicitlySelected: false,
        ...overrides,
      });
      return Response.json(assembly);
    }
    if (url === cloudUrl) return readCloud(controller);
    if (url === localUrl) return new Response(glbBytes);
    throw new Error(`Unexpected request for ${url}`);
  });
  const result = loadVerifiedAssemblyForPrompt({
    prompt: 'Build a quadcopter',
    provider: 'gemini',
    repository,
    signal: controller.signal,
    onProgress: (status) => progress.push(status),
    ...overrides,
  });
  return { requests, progress, result };
}

it('downloads the Firebase GLB first and reports completion after the streamed bytes', async (test) => {
  const { requests, progress, result } = loadBundle(test, () => new Response(glbBytes));
  assert.deepEqual(Buffer.from((await result).glbArrayBuffer), glbBytes);
  assert.deepEqual(requests, ['/api/orchestrate', cloudUrl]);
  assert.deepEqual(progress.at(-2), { phase: 'downloading', progress: 0.95 });
  assert.deepEqual(progress.at(-1), { phase: 'ready', progress: 1 });
});

it('loads the local GLB when the Firebase object returns HTTP 404', async (test) => {
  const { requests, result } = loadBundle(test, () => new Response(null, { status: 404 }));
  assert.deepEqual(Buffer.from((await result).glbArrayBuffer), glbBytes);
  assert.deepEqual(requests, ['/api/orchestrate', cloudUrl, localUrl]);
});

it('loads the local GLB when the Firebase request fails at the network', async (test) => {
  const { requests, result } = loadBundle(test, () => {
    throw new TypeError('Failed to fetch');
  });
  assert.deepEqual(Buffer.from((await result).glbArrayBuffer), glbBytes);
  assert.deepEqual(requests, ['/api/orchestrate', cloudUrl, localUrl]);
});

it('reports other HTTP failures without falling back', async (test) => {
  const { requests, result } = loadBundle(test, () => new Response(null, { status: 403 }));
  await assert.rejects(result, /Failed to load GLB geometry.*HTTP 403/);
  assert.deepEqual(requests, ['/api/orchestrate', cloudUrl]);
});

it('does not retry the GLB download after the request aborts', async (test) => {
  const { requests, result } = loadBundle(test, (controller) => {
    controller.abort();
    throw controller.signal.reason;
  });
  await assert.rejects(result, { name: 'AbortError' });
  assert.deepEqual(requests, ['/api/orchestrate', cloudUrl]);
});

const catalogEndpoint = `/api/assemblies/${assembly.archetypeId}`;

it('preloads an assembly directly and hands off the same GLB to the explorer', async (test) => {
  clearCachedCatalogBundles();
  test.after(clearCachedCatalogBundles);
  const requests = [];
  const progress = [];
  const save = test.mock.method(
    defaultFirebaseEmulatorRepository,
    'saveProjectAssembly',
    async () => {},
  );
  test.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options.method]);
    if (url === catalogEndpoint) return Response.json(assembly);
    if (url === cloudUrl) return new Response(glbBytes);
    throw new Error(`Unexpected request for ${url}`);
  });

  assert.equal(peekCachedCatalogBundle(assembly.archetypeId), undefined);
  const preview = preloadCatalogAssemblyBundle(assembly.archetypeId);
  const explorer = loadVerifiedAssemblyByArchetypeId({
    archetypeId: assembly.archetypeId,
    onProgress: (status) => progress.push(status),
  });
  const bundle = await preview;
  assert.equal(await explorer, bundle);
  assert.equal(peekCachedCatalogBundle(assembly.archetypeId), bundle);
  assert.equal(await preloadCatalogAssemblyBundle(assembly.archetypeId), bundle);
  assert.equal(save.mock.callCount(), 1);
  assert.deepEqual(Buffer.from(bundle.glbArrayBuffer), glbBytes);
  assert.deepEqual(requests, [
    [catalogEndpoint, 'GET'],
    [cloudUrl, undefined],
  ]);
  assert.deepEqual(progress.at(-1), { phase: 'ready', progress: 1 });
});

it('surfaces catalog errors and retries a failed request without caching it', async (test) => {
  clearCachedCatalogBundles();
  test.after(clearCachedCatalogBundles);
  let assemblyRequests = 0;
  const repository = new FirebaseEmulatorRepository();
  test.mock.method(repository, 'saveProjectAssembly', async () => {});
  test.mock.method(globalThis, 'fetch', async (url) => {
    if (url === cloudUrl) return new Response(glbBytes);
    assert.equal(url, catalogEndpoint);
    assemblyRequests += 1;
    return assemblyRequests === 1
      ? Response.json({ error: 'Catalog export unavailable' }, { status: 400 })
      : Response.json(assembly);
  });
  const load = () =>
    loadVerifiedAssemblyByArchetypeId({ archetypeId: assembly.archetypeId, repository });
  await assert.rejects(load(), /Catalog export unavailable/);
  assert.equal((await load()).assembly.archetypeId, assembly.archetypeId);
  assert.equal(assemblyRequests, 2);
});

it('aborts an explorer wait and lets the shared preview download complete', async (test) => {
  clearCachedCatalogBundles();
  test.after(clearCachedCatalogBundles);
  const { promise: response, resolve } = Promise.withResolvers();
  test.mock.method(defaultFirebaseEmulatorRepository, 'saveProjectAssembly', async () => {});
  test.mock.method(globalThis, 'fetch', async (url) => {
    if (url === catalogEndpoint) return response;
    if (url === cloudUrl) return new Response(glbBytes);
    throw new Error(`Unexpected request for ${url}`);
  });
  const controller = new AbortController();
  const preview = preloadCatalogAssemblyBundle(assembly.archetypeId);
  const explorer = loadVerifiedAssemblyByArchetypeId({
    archetypeId: assembly.archetypeId,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(explorer, { name: 'AbortError' });
  resolve(Response.json(assembly));
  assert.equal(await preview, peekCachedCatalogBundle(assembly.archetypeId));
});

it('forwards the chosen archetype and numeric parameters to orchestration', async (test) => {
  const { result } = loadBundle(test, () => new Response(glbBytes), {
    prompt: 'change wheelbase to 320mm',
    archetypeId: 'parametric_multirotor_v1',
    parameterValues: { rotor_count: 6, wheelbase_mm: 320, deck_gap_mm: 26, arm_thickness_mm: 4 },
  });
  await result;
});

it('hands off the loaded configuration and GLB only to a guide for the same parameters', async (test) => {
  const { parameters, archetypeId } = getCatalogArchetypeById('parametric_multirotor_v1');
  const parameterValues = {
    rotor_count: 6,
    wheelbase_mm: 260,
    deck_gap_mm: 26,
    arm_thickness_mm: 4,
  };
  const repository = new FirebaseEmulatorRepository();
  test.mock.method(repository, 'saveProjectAssembly', async () => {});
  const fetch = test.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/api/rebuild') {
      return Response.json({ ...assembly, archetypeId, parameters, parameterValues });
    }
    if (url === cloudUrl) return new Response(glbBytes);
    throw new Error(`Unexpected request for ${url}`);
  });

  await rebuildAssemblyForParameters({
    assembly: { ...assembly, archetypeId },
    parameterValues,
    repository,
  });

  const bundle = peekConfiguredAssemblyBundle(archetypeId, {
    ...parameterValues,
    rotor_count: 6,
  });
  assert.deepEqual(bundle?.assembly.parameterValues, parameterValues);
  assert.equal(bundle.assembly.manifest.manifestHash, assembly.manifest.manifestHash);
  assert.deepEqual(Buffer.from(bundle.glbArrayBuffer), glbBytes);
  assert.equal(
    peekConfiguredAssemblyBundle(archetypeId, { ...parameterValues, rotor_count: 4 }),
    undefined,
  );
  assert.equal(peekConfiguredAssemblyBundle(archetypeId, { rotor_count: 6 }), undefined);
  assert.equal(peekConfiguredAssemblyBundle(assembly.archetypeId, parameterValues), undefined);
  assert.equal(fetch.mock.callCount(), 2);
});

it('passes the catalog, replacement, and rebuilt manifests to the USDZ renderer without loading GLB', async (test) => {
  const repository = new FirebaseEmulatorRepository();
  const save = test.mock.method(repository, 'saveProjectAssembly', async () => {});
  const origin = 'http://127.0.0.1:18081';
  const replacement = {
    ...assembly,
    archetypeId: 'parametric_multirotor_v1',
  };
  const manifestHash = 'b'.repeat(64);
  const rebuilt = {
    ...replacement,
    manifest: {
      ...replacement.manifest,
      manifestHash,
      files: {
        ...replacement.manifest.files,
        usdz: {
          ...replacement.manifest.files.usdz,
          storagePath: `assemblies/${manifestHash}/model.usdz`,
          publicUrl: `/assemblies/${manifestHash}/model.usdz`,
        },
      },
    },
  };
  const responses = new Map([
    [catalogEndpoint, assembly],
    ['/api/orchestrate', replacement],
    ['/api/rebuild', rebuilt],
  ]);
  const fetch = test.mock.method(globalThis, 'fetch', async (url) => {
    assert.ok(responses.has(url), `Unexpected request for ${url}`);
    return Response.json(responses.get(url));
  });

  const catalog = await usdzAssemblyRuntime.loadVerifiedAssemblyByArchetypeId({
    archetypeId: assembly.archetypeId,
    repository,
  });
  const switched = await usdzAssemblyRuntime.loadVerifiedAssemblyForPrompt({
    prompt: 'Switch to a configurable multirotor',
    provider: 'gemini',
    repository,
  });
  const updated = await usdzAssemblyRuntime.rebuildAssemblyForParameters({
    assembly: switched.assembly,
    parameterValues: { rotor_count: 6 },
    repository,
  });

  assert.equal(catalog.glbArrayBuffer, null);
  assert.equal(switched.assembly.archetypeId, replacement.archetypeId);
  const source = resolveUsdzAssemblySource(updated.assembly, origin);
  assert.deepEqual(source.urls, [
    buildFirebaseStorageMediaUrl('test-bucket', rebuilt.manifest.files.usdz.storagePath),
    `${origin}/assemblies/${manifestHash}/model.usdz`,
  ]);
  assert.deepEqual(source.components[0], {
    id: updated.assembly.nodes[0].id,
    path: updated.assembly.nodes[0].usdzPrimPath,
    kind: 'group',
  });
  assert.equal(source.sha256, rebuilt.manifest.files.usdz.sha256);
  assert.ok(save.mock.calls.every(({ arguments: [, binaries] }) => binaries === undefined));
  assert.deepEqual(
    fetch.mock.calls.map(({ arguments: [url] }) => url),
    [...responses.keys()],
  );
});

it('discards cancelled USDZ replacement results after a new request starts', async (test) => {
  const repository = new FirebaseEmulatorRepository();
  test.mock.method(repository, 'saveProjectAssembly', async () => {});
  const stale = Promise.withResolvers();
  const controller = new AbortController();
  const progress = [];
  test.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/api/orchestrate') return stale.promise;
    assert.equal(url, catalogEndpoint);
    return Response.json(assembly);
  });

  const previous = usdzAssemblyRuntime.loadVerifiedAssemblyForPrompt({
    prompt: 'Build a quadcopter',
    provider: 'gemini',
    repository,
    signal: controller.signal,
    onProgress: (status) => progress.push(status.phase),
  });
  controller.abort();
  const current = await usdzAssemblyRuntime.loadVerifiedAssemblyByArchetypeId({
    archetypeId: assembly.archetypeId,
    repository,
  });
  stale.resolve(Response.json(assembly));
  await assert.rejects(previous, { name: 'AbortError' });
  assert.ok(!progress.includes('ready'));
  assert.equal(current.assembly.manifest.manifestHash, assembly.manifest.manifestHash);
});
