import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildGuideProgressPatch,
  buildGuideProgressPath,
  describeBuildGuideProgress,
  isAccountStepReload,
  readBuildGuideProgress,
  resolveGuideVisitStep,
  trackBuildGuideWrite,
} from '../model/buildGuideProgress.ts';

const manifestHash = 'a'.repeat(64);
const guide = {
  steps: [{ slug: 'frame' }, { slug: 'motors' }],
  inventory: [{ id: 'plate' }, { id: 'left-motor' }, { id: 'right-motor' }],
};

test('progress is scoped to one owner, manifest and guide schema version', () => {
  const scope = { uid: 'builder-1', manifestHash, schemaVersion: 1 };
  const path = buildGuideProgressPath(scope);
  assert.equal(path, `users/builder-1/buildGuideProgress/${manifestHash}-v1`);
  assert.notEqual(buildGuideProgressPath({ ...scope, uid: 'builder-2' }), path);
  assert.notEqual(buildGuideProgressPath({ ...scope, manifestHash: 'b'.repeat(64) }), path);
  assert.notEqual(buildGuideProgressPath({ ...scope, schemaVersion: 2 }), path);
});

test('step and checkbox edits write only the selected field and require a guide ID', () => {
  assert.deepEqual(buildGuideProgressPatch(guide, { kind: 'step', slug: 'motors' }), {
    stepSlug: 'motors',
  });
  assert.deepEqual(buildGuideProgressPatch(guide, { kind: 'step', slug: 'parts' }), {
    stepSlug: 'parts',
  });
  assert.deepEqual(
    buildGuideProgressPatch(guide, { kind: 'part', id: 'left-motor', checked: false }),
    { checkedParts: { 'left-motor': false } },
  );
  assert.equal(buildGuideProgressPatch(guide, { kind: 'step', slug: 'wiring' }), null);
  assert.equal(
    buildGuideProgressPatch(guide, { kind: 'part', id: 'unknown', checked: true }),
    null,
  );
});

test('only known steps and checked inventory groups appear from a saved document', () => {
  assert.deepEqual(readBuildGuideProgress(guide, undefined), {
    stepSlug: undefined,
    checkedParts: new Set(),
  });
  assert.deepEqual(
    readBuildGuideProgress(guide, {
      stepSlug: 'older-step',
      checkedParts: { plate: true, 'left-motor': false, 'unknown-part': true },
    }),
    { stepSlug: undefined, checkedParts: new Set(['plate']) },
  );
  assert.equal(readBuildGuideProgress(guide, { checkedParts: { plate: 1 } }), null);
  assert.equal(readBuildGuideProgress(guide, { stepSlug: 2 }), null);
});

test('an entry link wins over saved progress until the visitor chooses a step', () => {
  const entry = { selectedStep: undefined, linkedStep: undefined, savedStep: 'motors' };
  assert.equal(resolveGuideVisitStep(entry), 'motors');
  assert.equal(resolveGuideVisitStep({ ...entry, linkedStep: 'parts' }), 'parts');
  assert.equal(
    resolveGuideVisitStep({ ...entry, linkedStep: 'parts', selectedStep: 'frame' }),
    'frame',
  );
  assert.equal(resolveGuideVisitStep({ ...entry, savedStep: undefined }), 'parts');
});

test('a reloaded account hash does not override another account’s saved step', () => {
  const savedStep = 'motors';
  const hash = 'frame';
  const href = 'https://zappd.test/assemblies/quadcopter_drone_v1/build#frame';
  const routes = [
    { navigationType: 'reload', selectedHref: href, visibleStep: 'motors' },
    {
      navigationType: 'reload',
      selectedHref: href.replace('#frame', '#parts'),
      visibleStep: 'frame',
    },
    { navigationType: 'navigate', selectedHref: href, visibleStep: 'frame' },
    { navigationType: 'reload', selectedHref: null, visibleStep: 'frame' },
  ];
  for (const { navigationType, selectedHref, visibleStep } of routes) {
    const linkedStep = isAccountStepReload({ navigationType, href, selectedHref })
      ? undefined
      : hash;
    assert.equal(
      resolveGuideVisitStep({ savedStep, linkedStep, selectedStep: undefined }),
      visibleStep,
    );
  }
});

test('a successful parts edit leaves a failed step save visible until its retry succeeds', () => {
  const step = { field: 'step', attempt: Symbol('step') };
  const part = { field: 'part/plate', attempt: Symbol('part') };
  const retry = { field: 'step', attempt: Symbol('retry') };
  let writes = trackBuildGuideWrite(new Map(), { ...step, status: 'pending' });
  writes = trackBuildGuideWrite(writes, { ...step, status: 'failed' });
  writes = trackBuildGuideWrite(writes, { ...part, status: 'pending' });
  writes = trackBuildGuideWrite(writes, { ...part, status: 'saved' });
  assert.deepEqual(
    [...writes.values()].map(({ status }) => status),
    ['failed'],
  );
  writes = trackBuildGuideWrite(writes, { ...retry, status: 'pending' });
  writes = trackBuildGuideWrite(writes, { ...step, status: 'failed' });
  assert.deepEqual(
    [...writes.values()].map(({ status }) => status),
    ['pending'],
  );
  writes = trackBuildGuideWrite(writes, { ...retry, status: 'saved' });
  assert.equal(writes.size, 0);
});

test('loading, queued writes, cache and server acknowledgement have distinct messages', () => {
  const ready = {
    kind: 'ready',
    progress: { stepSlug: 'frame', checkedParts: new Set() },
    fromCache: false,
    hasPendingWrites: false,
  };
  assert.equal(describeBuildGuideProgress({ kind: 'loading' }, false).message, 'Loading progress…');
  assert.equal(
    describeBuildGuideProgress({ kind: 'waiting' }, false).message,
    'Waiting for a connection to load progress',
  );
  assert.equal(
    describeBuildGuideProgress({ ...ready, hasPendingWrites: true }, false).message,
    'Saving progress…',
  );
  assert.equal(
    describeBuildGuideProgress({ ...ready, fromCache: true, hasPendingWrites: true }, false)
      .message,
    'Changes queued until connected',
  );
  assert.equal(
    describeBuildGuideProgress({ ...ready, fromCache: true }, false).message,
    'Showing cached progress',
  );
  assert.equal(describeBuildGuideProgress(ready, false).message, 'Progress saved');
  assert.deepEqual(describeBuildGuideProgress({ kind: 'error' }, false), {
    message: 'Progress couldn’t be loaded.',
    error: true,
  });
  assert.deepEqual(describeBuildGuideProgress(ready, true), {
    message: 'Progress couldn’t be saved.',
    error: true,
  });
});
