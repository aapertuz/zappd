import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { it } from 'node:test';

import { buildGuideDocumentPath } from '@/shared/domain/buildGuide';

import { assembly } from '../../../src/shared/firebase/tests/catalogFixture.mjs';
import { applyGroundedBuildGuideProse } from '../aeroBuildGuide.ts';
import { ensureAeroX4BuildGuide } from '../buildGuideStore.ts';
import { fixtureGuide, memoryFirestore } from './buildGuideFixture.mjs';

function newManifest() {
  return {
    ...assembly,
    manifest: { ...assembly.manifest, manifestHash: randomBytes(32).toString('hex') },
  };
}

async function verifyPublishLifecycle(firestore, version, nextVersion) {
  const guidePath = buildGuideDocumentPath(version.manifest.manifestHash);
  const nextGuidePath = buildGuideDocumentPath(nextVersion.manifest.manifestHash);
  let generationCalls = 0;
  const start = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const generate = async () => {
    generationCalls++;
    start.resolve();
    await finish.promise;
    return fixtureGuide(version);
  };

  const first = ensureAeroX4BuildGuide({ firestore, assembly: version, generate, pollMs: 5 });
  await start.promise;
  const concurrent = ensureAeroX4BuildGuide({ firestore, assembly: version, generate, pollMs: 5 });
  assert.equal((await firestore.doc(guidePath).get()).exists, false);
  finish.resolve();
  const [created, competing] = await Promise.all([first, concurrent]);
  const repeated = await ensureAeroX4BuildGuide({ firestore, assembly: version, generate });
  const secondVersion = await ensureAeroX4BuildGuide({
    firestore,
    assembly: nextVersion,
    generate: async () => {
      generationCalls++;
      return fixtureGuide(nextVersion);
    },
  });

  assert.equal(created.action, 'created');
  assert.equal(competing.action, 'reused');
  assert.equal(repeated.action, 'reused');
  assert.equal(secondVersion.action, 'created');
  assert.equal(generationCalls, 2);
  assert.equal(competing.guideJson, created.guideJson);
  assert.equal(repeated.guideJson, created.guideJson);
  assert.notEqual(secondVersion.guideJson, created.guideJson);
  assert.deepEqual((await firestore.doc(guidePath).get()).data(), { guideJson: created.guideJson });
  assert.deepEqual((await firestore.doc(nextGuidePath).get()).data(), {
    guideJson: secondVersion.guideJson,
  });
}

it('generates once for concurrent and repeated publishes and preserves older versions', async () => {
  await verifyPublishLifecycle(memoryFirestore(), assembly, newManifest());
});

it('releases the claim on a generation failure and allows a retry', async () => {
  const firestore = memoryFirestore();
  const input = { firestore, assembly };
  await assert.rejects(
    ensureAeroX4BuildGuide({
      ...input,
      generate: async () => {
        throw new Error('CAD worker failed');
      },
    }),
    /CAD worker failed/,
  );
  const retried = await ensureAeroX4BuildGuide({
    ...input,
    generate: async () => fixtureGuide(assembly),
  });
  assert.equal(retried.action, 'created');
});

it('fences a stale generator after a second publisher takes its lease', async () => {
  const documents = new Map();
  const firestore = memoryFirestore(documents);
  const path = buildGuideDocumentPath(assembly.manifest.manifestHash);
  const leasePath = `buildGuideLeases/${path.split('/').at(-1)}`;
  const start = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const freshStart = Promise.withResolvers();
  const freshFinish = Promise.withResolvers();
  const old = ensureAeroX4BuildGuide({
    firestore,
    assembly,
    pollMs: 5,
    generate: async () => {
      start.resolve();
      await finish.promise;
      return fixtureGuide(assembly, 'Stale content');
    },
  });
  await start.promise;
  documents.set(leasePath, { ...documents.get(leasePath), expiresAtMs: Date.now() - 1 });
  const fresh = ensureAeroX4BuildGuide({
    firestore,
    assembly,
    generate: async () => {
      freshStart.resolve();
      await freshFinish.promise;
      return fixtureGuide(assembly, 'Current content');
    },
  });
  await freshStart.promise;
  finish.resolve();
  assert.equal((await firestore.doc(path).get()).exists, false);
  freshFinish.resolve();
  const [stale, committed] = await Promise.all([old, fresh]);
  assert.equal(stale.action, 'reused');
  assert.equal(committed.action, 'created');
  assert.equal(stale.guideJson, committed.guideJson);
  assert.match(committed.guideJson, /Current content/);
  assert.equal(documents.has(leasePath), false);
});

it('applies only Genkit prose that exactly matches the provided evidence', () => {
  const guide = fixtureGuide(assembly);
  const evidence = { frame: ['The pins hold the plates apart.'] };
  const rejected = applyGroundedBuildGuideProse(
    guide,
    { frame: ['Use a 5 mm hex key.'] },
    evidence,
  );
  assert.deepEqual(rejected, guide);
  const grounded = applyGroundedBuildGuideProse(guide, { frame: evidence.frame }, evidence);
  assert.deepEqual(grounded.steps[0].why, {
    text: evidence.frame[0],
    provenance: { kind: 'ai_generated' },
  });
  assert.deepEqual(grounded.steps[0].tools, []);
});

const localEmulator = /^(127\.0\.0\.1|localhost):\d+$/.test(
  process.env.FIRESTORE_EMULATOR_HOST ?? '',
);

it(
  'performs the immutable publish lifecycle on loopback Firestore',
  { skip: !localEmulator },
  async () => {
    const { initializeApp, deleteApp } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = initializeApp({ projectId: 'zappd-local-emulator' }, 'aero-guide-test');
    try {
      const firestore = getFirestore(app);
      await verifyPublishLifecycle(firestore, newManifest(), newManifest());
    } finally {
      await deleteApp(app);
    }
  },
);

it(
  'allows exact guide reads and blocks guide writes and lease reads',
  { skip: !localEmulator },
  async () => {
    const { initializeApp: initializeAdmin, deleteApp: deleteAdmin } =
      await import('firebase-admin/app');
    const { getFirestore: getAdminFirestore } = await import('firebase-admin/firestore');
    const { initializeApp, deleteApp } = await import('firebase/app');
    const {
      collection,
      connectFirestoreEmulator,
      doc,
      getFirestore,
      getDocFromServer,
      getDocsFromServer,
      setDoc,
      terminate,
    } = await import('firebase/firestore');
    const version = newManifest();
    const guidePath = buildGuideDocumentPath(version.manifest.manifestHash);
    const projectId = 'zappd-local-emulator';
    const admin = initializeAdmin({ projectId }, 'aero-guide-rules-admin');
    const app = initializeApp({ projectId }, 'aero-guide-rules-client');
    const client = getFirestore(app);
    const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
    connectFirestoreEmulator(client, host, Number(port));

    try {
      const result = await ensureAeroX4BuildGuide({
        firestore: getAdminFirestore(admin),
        assembly: version,
        generate: async () => fixtureGuide(version),
      });
      const ref = doc(client, guidePath);
      const guide = await getDocFromServer(ref);
      assert.equal(guide.get('guideJson'), result.guideJson);
      await assert.rejects(setDoc(ref, { guideJson: '{}' }), { code: 'permission-denied' });
      await assert.rejects(getDocsFromServer(collection(client, 'buildGuides')), {
        code: 'permission-denied',
      });
      const lease = doc(client, `buildGuideLeases/${ref.id}`);
      await assert.rejects(getDocFromServer(lease), { code: 'permission-denied' });
    } finally {
      await terminate(client);
      await deleteApp(app);
      await deleteAdmin(admin);
    }
  },
);
