import { Link } from 'expo-router';
import { useEffect, useState } from 'react';

import { AERO_X4_BUILD_GUIDE_ID, type BuildGuide, toCatalogArchetypeId } from '@/shared/domain';

import {
  type LoadedAssemblyBundle,
  loadVerifiedAssemblyByArchetypeId,
} from '@/features/assembly-explorer';

import { GuideWorkspace } from '../components/GuideWorkspace';
import classes from '../components/GuideWorkspace.module.css';
import { cacheBuildGuideBundle, readBuildGuideBundle } from '../services/buildGuideAssetCache';
import { loadBuildGuide } from '../services/loadBuildGuide';

type ScreenState =
  | { readonly kind: 'loading' | 'missing' | 'error' }
  | { readonly kind: 'ready'; readonly bundle: LoadedAssemblyBundle; readonly guide: BuildGuide };

export function BuildGuideScreen({ archetypeId }: { readonly archetypeId?: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const supported = archetypeId === AERO_X4_BUILD_GUIDE_ID;

  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    async function load() {
      try {
        const id = toCatalogArchetypeId(AERO_X4_BUILD_GUIDE_ID);
        const bundle = await loadVerifiedAssemblyByArchetypeId({
          archetypeId: id,
          signal: controller.signal,
        }).catch(() => {
          controller.signal.throwIfAborted();
          return readBuildGuideBundle(id);
        });
        const guide = await loadBuildGuide(bundle.assembly);
        if (guide !== null && !controller.signal.aborted) {
          void cacheBuildGuideBundle(bundle).catch(() => undefined);
        }
        if (!controller.signal.aborted) {
          setState(guide === null ? { kind: 'missing' } : { kind: 'ready', bundle, guide });
        }
      } catch {
        if (!controller.signal.aborted) setState({ kind: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, supported]);

  if (supported && state.kind === 'ready') {
    return (
      <GuideWorkspace
        key={`${state.guide.manifestHash}-v${state.guide.schemaVersion}`}
        bundle={state.bundle}
        guide={state.guide}
      />
    );
  }

  const loading = supported && state.kind === 'loading';
  const title = loading ? 'Loading build guide…' : 'Build guide unavailable';
  const message = !supported
    ? 'This assembly does not have a build guide.'
    : state.kind === 'missing'
      ? 'The guide for this version has not been published yet.'
      : 'The saved guide could not be loaded. Check your connection and try again.';
  return (
    <main className={classes.statusPage}>
      <h1 role="status">{title}</h1>
      {loading ? null : <p>{message}</p>}
      {supported && state.kind === 'error' ? (
        <button
          type="button"
          onClick={() => {
            setState({ kind: 'loading' });
            setAttempt((value) => value + 1);
          }}>
          Try again
        </button>
      ) : null}
      <Link
        dismissTo
        href={supported ? { pathname: '/assemblies/[archetypeId]', params: { archetypeId } } : '/'}
        className={classes.back}>
        <span aria-hidden="true">←</span> {supported ? 'Back to assembly' : 'Back to assemblies'}
      </Link>
    </main>
  );
}
