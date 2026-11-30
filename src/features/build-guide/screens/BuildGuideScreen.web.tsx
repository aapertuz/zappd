import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { z } from 'zod';

import { type BuildGuide, getCatalogArchetypeById } from '@/shared/domain';

import {
  type LoadedAssemblyBundle,
  loadVerifiedAssemblyByArchetypeId,
  peekConfiguredAssemblyBundle,
  rebuildAssemblyForParameters,
} from '@/features/assembly-explorer';

import { GuideWorkspace } from '../components/GuideWorkspace';
import classes from '../components/GuideWorkspace.module.css';
import { cacheBuildGuideBundle, readBuildGuideBundle } from '../services/buildGuideAssetCache';
import { loadBuildGuide } from '../services/loadBuildGuide';

type ScreenState =
  | { readonly kind: 'loading' | 'missing' | 'error' }
  | { readonly kind: 'ready'; readonly bundle: LoadedAssemblyBundle; readonly guide: BuildGuide };

const configurationSchema = z.record(z.string(), z.number());

export function BuildGuideScreen({
  archetypeId,
  configuration,
}: {
  readonly archetypeId?: string;
  readonly configuration?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const catalog = archetypeId === undefined ? undefined : getCatalogArchetypeById(archetypeId);

  useEffect(() => {
    if (catalog === undefined) return;
    const controller = new AbortController();
    const id = catalog.archetypeId;
    const { signal } = controller;

    async function loadBundle(): Promise<LoadedAssemblyBundle> {
      if (configuration === undefined) {
        return loadVerifiedAssemblyByArchetypeId({ archetypeId: id, signal }).catch(() => {
          signal.throwIfAborted();
          return readBuildGuideBundle(id);
        });
      }
      if (!catalog?.parameters?.length || configuration.length > 512) {
        throw new Error('Invalid build guide configuration');
      }
      const parameterValues = configurationSchema.parse(JSON.parse(configuration));
      if (
        Object.keys(parameterValues).some(
          (key) => !catalog.parameters?.some(({ name }) => name === key),
        )
      ) {
        throw new Error('Unknown build guide parameter');
      }
      const activeBundle = peekConfiguredAssemblyBundle(id, parameterValues);
      if (activeBundle !== undefined) return activeBundle;
      const cached = await readBuildGuideBundle(id, configuration).catch(() => null);
      signal.throwIfAborted();
      if (cached !== null) return cached;
      const { assembly } = await loadVerifiedAssemblyByArchetypeId({ archetypeId: id, signal });
      return rebuildAssemblyForParameters({ assembly, parameterValues, signal });
    }

    async function load() {
      try {
        const bundle = await loadBundle();
        signal.throwIfAborted();
        const guide = await loadBuildGuide(bundle.assembly);
        if (signal.aborted) return;
        if (guide !== null) {
          void cacheBuildGuideBundle(bundle, configuration).catch(() => undefined);
        }
        setState(guide === null ? { kind: 'missing' } : { kind: 'ready', bundle, guide });
      } catch {
        if (!signal.aborted) setState({ kind: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, catalog, configuration]);

  if (state.kind === 'ready') {
    return (
      <GuideWorkspace
        key={`${state.guide.manifestHash}-v${state.guide.schemaVersion}`}
        bundle={state.bundle}
        guide={state.guide}
      />
    );
  }

  const loading = catalog !== undefined && state.kind === 'loading';
  const title = loading ? 'Loading build guide…' : 'Build guide unavailable';
  const message =
    catalog === undefined
      ? 'This assembly does not have a build guide.'
      : state.kind === 'missing'
        ? 'The guide for this version has not been published yet.'
        : 'The saved guide could not be loaded. Check your connection and try again.';
  return (
    <main className={classes.statusPage}>
      <h1 role="status">{title}</h1>
      {loading ? null : <p>{message}</p>}
      {catalog !== undefined && state.kind === 'error' ? (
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
        href={
          catalog === undefined
            ? '/'
            : {
                pathname: '/assemblies/[archetypeId]',
                params: { archetypeId: catalog.archetypeId },
              }
        }
        className={classes.back}>
        <span aria-hidden="true">←</span>{' '}
        {catalog === undefined ? 'Back to assemblies' : 'Back to assembly'}
      </Link>
    </main>
  );
}
