import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';

import { FIREBASE_EMULATOR_CONFIG } from '../../../shared/firebase/firebaseClient.ts';
import { buildGuideProgressPath } from '../model/buildGuideProgress.ts';

function emulatorClients(testContext) {
  const { projectId, authHost, authPort, firestoreHost, firestorePort } = FIREBASE_EMULATOR_CONFIG;
  const app = initializeApp({ projectId, apiKey: 'local-emulator-api-key' }, randomUUID());
  const auth = getAuth(app);
  const firestore = getFirestore(app);
  connectAuthEmulator(auth, `http://${authHost}:${authPort}`, { disableWarnings: true });
  connectFirestoreEmulator(firestore, firestoreHost, firestorePort);
  testContext.after(() => deleteApp(app));
  return { auth, firestore };
}

test(
  'progress rules isolate accounts, reject malformed records and preserve concurrent fields',
  { skip: process.env.ZAPPD_TEST_BUILD_GUIDE_PROGRESS_EMULATOR !== '1', timeout: 30_000 },
  async (t) => {
    const owner = emulatorClients(t);
    const other = emulatorClients(t);
    const guest = emulatorClients(t);
    const secondDevice = emulatorClients(t);
    const email = `${randomUUID()}@example.test`;
    const password = 'zappd-emulator-test-1';
    const { user } = await createUserWithEmailAndPassword(owner.auth, email, password);
    await Promise.all([
      createUserWithEmailAndPassword(other.auth, `${randomUUID()}@example.test`, password),
      signInWithEmailAndPassword(secondDevice.auth, email, password),
    ]);
    const path = buildGuideProgressPath({
      uid: user.uid,
      manifestHash: 'a'.repeat(64),
      schemaVersion: 1,
    });
    const denied = { code: 'permission-denied' };
    const reference = doc(owner.firestore, path);
    const secondReference = doc(secondDevice.firestore, path);

    await setDoc(reference, { stepSlug: 'frame' }, { merge: true });
    assert.deepEqual((await getDocFromServer(reference)).data(), { stepSlug: 'frame' });

    await Promise.all(
      [guest, other].map(async ({ firestore }) => {
        const blockedReference = doc(firestore, path);
        await assert.rejects(getDocFromServer(blockedReference), denied);
        await assert.rejects(setDoc(blockedReference, { stepSlug: 'motors' }), denied);
      }),
    );

    const invalidRecords = [
      {},
      { uid: user.uid, stepSlug: 'frame' },
      { stepSlug: 'bad step' },
      { stepSlug: 'a'.repeat(75) },
      { checkedParts: [] },
      { checkedParts: { plate: 'yes' } },
      { checkedParts: { 'bad,key': true, plate: true } },
      { checkedParts: { 'bad--key': true } },
      { checkedParts: { ['a'.repeat(75)]: true } },
      {
        checkedParts: Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`part${i}`, true])),
      },
    ];
    for (const record of invalidRecords) await assert.rejects(setDoc(reference, record), denied);
    await assert.rejects(
      setDoc(doc(owner.firestore, `users/${user.uid}/buildGuideProgress/invalid-id`), {
        stepSlug: 'frame',
      }),
      denied,
    );

    await disableNetwork(owner.firestore);
    const local = Promise.withResolvers();
    const stop = onSnapshot(
      reference,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.hasPendingWrites) local.resolve(snapshot);
      },
      local.reject,
    );
    t.after(stop);
    const queued = setDoc(reference, { checkedParts: { 'left-motor': true } }, { merge: true });
    void queued.catch(local.reject);
    const offline = await local.promise;
    assert.equal(offline.metadata.fromCache, true);
    assert.deepEqual(offline.data(), { stepSlug: 'frame', checkedParts: { 'left-motor': true } });
    await setDoc(secondReference, { stepSlug: 'motors' }, { merge: true });
    await setDoc(secondReference, { checkedParts: { 'right-motor': false } }, { merge: true });
    await enableNetwork(owner.firestore);
    await queued;
    assert.deepEqual((await getDocFromServer(reference)).data(), {
      stepSlug: 'motors',
      checkedParts: { 'left-motor': true, 'right-motor': false },
    });
  },
);
