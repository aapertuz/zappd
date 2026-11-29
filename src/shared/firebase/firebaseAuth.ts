import type { FirebaseApp } from 'firebase/app';

import { FIREBASE_EMULATOR_CONFIG, getFirebaseApp, usesFirebaseEmulators } from './firebaseClient';

export type FirebaseWebAccount = {
  readonly uid: string;
  readonly isCurrent: () => boolean;
};

export type FirebaseWebAuth = {
  readonly observe: (onChange: (account: FirebaseWebAccount | null) => void) => () => void;
  readonly signInWithGoogle: () => Promise<void>;
  readonly signOut: () => Promise<void>;
};

let webAuth: Promise<FirebaseWebAuth> | undefined;

async function createWebAuth(app: FirebaseApp, useEmulators: boolean): Promise<FirebaseWebAuth> {
  const {
    GoogleAuthProvider,
    connectAuthEmulator,
    getAuth,
    onAuthStateChanged,
    signInWithPopup,
    signOut,
  } = await import('firebase/auth');
  const auth = getAuth(app);

  if (useEmulators) {
    const { authHost, authPort } = FIREBASE_EMULATOR_CONFIG;
    connectAuthEmulator(auth, `http://${authHost}:${authPort}`, { disableWarnings: true });
  }

  return {
    observe: (onChange) =>
      onAuthStateChanged(auth, (user) =>
        onChange(
          user === null ? null : { uid: user.uid, isCurrent: () => auth.currentUser === user },
        ),
      ),
    signInWithGoogle: async () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    },
    signOut: () => signOut(auth),
  };
}

export async function loadFirebaseWebAuth(): Promise<FirebaseWebAuth | null> {
  if (typeof document === 'undefined') return null;

  const app = getFirebaseApp();
  const useEmulators = usesFirebaseEmulators();
  if (!app.options.apiKey?.trim() || !app.options.authDomain?.trim()) return null;

  webAuth ??= createWebAuth(app, useEmulators);
  return webAuth;
}
