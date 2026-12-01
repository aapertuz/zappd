import assert from 'node:assert/strict';
import { it } from 'node:test';

import { deleteApp, initializeApp } from 'firebase/app';

import { loadFirebaseWebAuth } from '../firebaseAuth.ts';
import {
  FIREBASE_EMULATOR_CONFIG,
  buildFirebaseStorageMediaUrl,
  ensureFirebaseAppCheck,
  getFirebaseApp,
  resolveAssemblyAssetUrls,
} from '../firebaseClient.ts';

const file = { storagePath: 'assemblies/hash with space/model.glb', publicUrl: '/local.glb' };

it('leaves App Check inactive in a browser without a site key', (test) => {
  const app = initializeApp({ projectId: 'cloud' });
  test.after(() => deleteApp(app));
  test.mock.property(process, 'env', {
    ...process.env,
    EXPO_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: ' ',
    EXPO_PUBLIC_FIREBASE_APP_CHECK_DEBUG_TOKEN: 'test-token',
  });
  const browser = {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  Object.defineProperty(globalThis, 'self', { configurable: true, value: browser });
  test.after(() => {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'self');
  });

  assert.doesNotThrow(() => ensureFirebaseAppCheck(app));
  assert.deepEqual(browser, {});
});

it('coerces a true App Check debug token flag to boolean true and preserves literal tokens', (test) => {
  const firstApp = initializeApp({ projectId: 'cloud-debug-bool' }, 'app-check-bool');
  const secondApp = initializeApp({ projectId: 'cloud-debug-token' }, 'app-check-token');
  test.after(async () => {
    await deleteApp(firstApp);
    await deleteApp(secondApp);
  });
  const browser = {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  Object.defineProperty(globalThis, 'self', { configurable: true, value: browser });
  test.after(() => {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'self');
  });

  const realSetTimeout = globalThis.setTimeout;
  test.mock.method(globalThis, 'setTimeout', (...args) => realSetTimeout(...args).unref());
  test.mock.method(globalThis, 'fetch', async () =>
    Response.json({ token: 'debug-jwt', ttl: '3600s' }),
  );
  const env = {
    ...process.env,
    EXPO_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: 'site-key-123',
    EXPO_PUBLIC_FIREBASE_APP_CHECK_DEBUG_TOKEN: ' TRUE ',
  };
  test.mock.property(process, 'env', env);
  ensureFirebaseAppCheck(firstApp);
  assert.strictEqual(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, true);

  env.EXPO_PUBLIC_FIREBASE_APP_CHECK_DEBUG_TOKEN = 'debug-token-abc';
  ensureFirebaseAppCheck(secondApp);
  assert.strictEqual(browser.FIREBASE_APPCHECK_DEBUG_TOKEN, 'debug-token-abc');
});

it('encodes the bucket and the entire Storage object path', () => {
  assert.equal(
    buildFirebaseStorageMediaUrl('bucket/name', file.storagePath),
    'https://firebasestorage.googleapis.com/v0/b/bucket%2Fname/o/assemblies%2Fhash%20with%20space%2Fmodel.glb?alt=media',
  );
});

it('uses a cloud Storage URL first and retains the local fallback', async (test) => {
  const app = initializeApp({ projectId: 'cloud', storageBucket: 'my-bucket' });
  test.after(() => deleteApp(app));
  assert.deepEqual(resolveAssemblyAssetUrls(file), [
    'https://firebasestorage.googleapis.com/v0/b/my-bucket/o/assemblies%2Fhash%20with%20space%2Fmodel.glb?alt=media',
    '/local.glb',
  ]);
});

it('uses a local URL in emulator mode', async (test) => {
  const app = initializeApp({
    projectId: FIREBASE_EMULATOR_CONFIG.projectId,
    storageBucket: 'local-bucket',
  });
  test.after(() => deleteApp(app));
  assert.deepEqual(resolveAssemblyAssetUrls(file), ['/local.glb']);
});

it('uses a local URL if the cloud app has no bucket configured', async (test) => {
  const app = initializeApp({ projectId: 'cloud' });
  test.after(() => deleteApp(app));
  assert.deepEqual(resolveAssemblyAssetUrls(file), ['/local.glb']);
});

it('preserves absolute asset URLs', () => {
  for (const publicUrl of ['http://localhost/model.glb', 'https://example.test/model.glb']) {
    assert.deepEqual(resolveAssemblyAssetUrls({ ...file, publicUrl }), [publicUrl]);
  }
});

it('configures a loopback Auth domain for the emulator popup', async (t) => {
  const previous = process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS;
  process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS = '1';
  const app = getFirebaseApp();
  t.after(async () => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS;
    else process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS = previous;
    await deleteApp(app);
  });
  assert.equal(app.options.authDomain, '127.0.0.1');
});

it('keeps browser sign-in unavailable when cloud Auth is missing a key or domain', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  for (const options of [{ apiKey: 'cloud-key' }, { authDomain: 'cloud.firebaseapp.com' }]) {
    const app = initializeApp({ projectId: 'cloud', ...options });
    try {
      assert.equal(await loadFirebaseWebAuth(), null);
    } finally {
      await deleteApp(app);
    }
  }
});
