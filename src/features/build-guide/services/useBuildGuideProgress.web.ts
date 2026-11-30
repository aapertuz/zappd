import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';

import type { BuildGuide } from '@/shared/domain';
import {
  type FirebaseWebAccount,
  type FirebaseWebAuth,
  getFirebaseEmulatorClients,
  loadFirebaseWebAuth,
} from '@/shared/firebase';

import {
  type BuildGuideProgressEdit,
  type BuildGuideProgressSnapshot,
  type BuildGuideWrites,
  buildGuideProgressPatch,
  buildGuideProgressPath,
  describeBuildGuideProgress,
  readBuildGuideProgress,
  trackBuildGuideWrite,
} from '../model/buildGuideProgress';

type AuthState =
  | { readonly kind: 'loading' | 'unavailable' | 'error' }
  | { readonly kind: 'guest'; readonly auth: FirebaseWebAuth }
  | {
      readonly kind: 'account';
      readonly auth: FirebaseWebAuth;
      readonly account: FirebaseWebAccount;
    };

type AuthAction = 'signing-in' | 'signing-out';

const EMPTY_CHECKED: ReadonlySet<string> = new Set();
const EMPTY_WRITES: BuildGuideWrites = new Map();

function progressReference(guide: BuildGuide, account: FirebaseWebAccount) {
  const { firestore } = getFirebaseEmulatorClients();
  const { manifestHash, schemaVersion } = guide;
  return doc(firestore, buildGuideProgressPath({ uid: account.uid, manifestHash, schemaVersion }));
}

export function useBuildGuideProgress(guide: BuildGuide) {
  const [authState, setAuthState] = useState<AuthState>({ kind: 'loading' });
  const [authAction, setAuthAction] = useState<AuthAction>();
  const [authError, setAuthError] = useState<string>();
  const [guestChecked, setGuestChecked] = useState<ReadonlySet<string>>(EMPTY_CHECKED);
  const [snapshotState, setSnapshotState] = useState<{
    readonly account: FirebaseWebAccount;
    readonly snapshot: BuildGuideProgressSnapshot;
  }>();
  const [writeState, setWriteState] = useState<{
    readonly account: FirebaseWebAccount;
    readonly writes: BuildGuideWrites;
  }>();
  const account = authState.kind === 'account' ? authState.account : null;
  const snapshot: BuildGuideProgressSnapshot =
    snapshotState?.account === account ? snapshotState.snapshot : { kind: 'loading' };

  useEffect(() => {
    let active = true;
    let stopObserving: (() => void) | undefined;

    void loadFirebaseWebAuth()
      .then((auth) => {
        if (!active) return;
        if (auth === null) {
          setAuthState({ kind: 'unavailable' });
          return;
        }
        stopObserving = auth.observe((user) => {
          setAuthError(undefined);
          setAuthState(
            user === null ? { kind: 'guest', auth } : { kind: 'account', auth, account: user },
          );
        });
      })
      .catch(() => {
        if (active) setAuthState({ kind: 'error' });
      });

    return () => {
      active = false;
      stopObserving?.();
    };
  }, []);

  useEffect(() => {
    if (account === null) return;
    const subscriber = account;
    let active = true;
    let hasKnownProgress = false;
    function update(snapshot: BuildGuideProgressSnapshot) {
      if (active && subscriber.isCurrent()) setSnapshotState({ account: subscriber, snapshot });
    }

    const unsubscribe = onSnapshot(
      progressReference(guide, subscriber),
      { includeMetadataChanges: true },
      (value) => {
        const { fromCache, hasPendingWrites } = value.metadata;
        if (!value.exists() && fromCache && !hasKnownProgress) {
          update({ kind: 'waiting' });
          return;
        }
        hasKnownProgress = true;
        const progress = readBuildGuideProgress(guide, value.data());
        update(
          progress === null
            ? { kind: 'error' }
            : { kind: 'ready', progress, fromCache, hasPendingWrites },
        );
      },
      () => update({ kind: 'error' }),
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [account, guide]);

  async function changeAccount() {
    if (authAction !== undefined || (authState.kind !== 'guest' && authState.kind !== 'account'))
      return;

    const { auth } = authState;
    const signingOut = authState.kind === 'account';
    setAuthError(undefined);
    setAuthAction(signingOut ? 'signing-out' : 'signing-in');
    try {
      if (signingOut) await auth.signOut();
      else await auth.signInWithGoogle();
    } catch {
      setAuthError(signingOut ? 'Couldn’t sign out. Try again.' : 'Couldn’t sign in. Try again.');
    } finally {
      setAuthAction(undefined);
    }
  }

  async function saveAccountProgress(edit: BuildGuideProgressEdit) {
    if (account === null || !account.isCurrent() || authAction === 'signing-out') return;
    const patch = buildGuideProgressPatch(guide, edit);
    if (patch === null) return;

    const owner = account;
    const field = edit.kind === 'step' ? 'step' : `part/${edit.id}`;
    const attempt = Symbol(field);
    function updateWrite(status: 'pending' | 'saved' | 'failed') {
      if (!owner.isCurrent()) return;
      setWriteState((current) => ({
        account: owner,
        writes: trackBuildGuideWrite(current?.account === owner ? current.writes : EMPTY_WRITES, {
          field,
          attempt,
          status,
        }),
      }));
    }

    updateWrite('pending');
    try {
      await setDoc(progressReference(guide, owner), patch, { merge: true });
      updateWrite('saved');
    } catch {
      updateWrite('failed');
    }
  }

  const canCheckParts =
    account === null || (snapshot.kind !== 'error' && authAction !== 'signing-out');

  function checkPart(id: string, checked: boolean) {
    if (account === null) {
      setGuestChecked((current) => {
        const next = new Set(current);
        if (checked) next.add(id);
        else next.delete(id);
        return next;
      });
    } else if (canCheckParts) {
      void saveAccountProgress({ kind: 'part', id, checked });
    }
  }

  const readyProgress = snapshot.kind === 'ready' ? snapshot.progress : undefined;
  const saveFailed =
    writeState?.account === account &&
    [...writeState.writes.values()].some(({ status }) => status === 'failed');
  const progressStatus =
    account === null ? undefined : describeBuildGuideProgress(snapshot, saveFailed);
  const canChangeAccount = authState.kind === 'guest' || authState.kind === 'account';

  return {
    account,
    savedStep: readyProgress?.stepSlug,
    checkedParts: account === null ? guestChecked : (readyProgress?.checkedParts ?? EMPTY_CHECKED),
    canCheckParts,
    progressStatus,
    authKind: authState.kind,
    authError,
    accountButton: canChangeAccount
      ? {
          label:
            authAction === 'signing-in'
              ? 'Signing in…'
              : authAction === 'signing-out'
                ? 'Signing out…'
                : account === null
                  ? 'Sign in with Google'
                  : 'Sign out',
          disabled: authAction !== undefined,
          onClick: changeAccount,
        }
      : undefined,
    checkPart,
    saveStep: (slug: string) => void saveAccountProgress({ kind: 'step', slug }),
  };
}
