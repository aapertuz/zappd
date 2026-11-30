import { z } from 'zod';

import type { BuildGuide } from '@/shared/domain';

import { PARTS_SLUG } from './buildTimeline';

const progressDocument = z.strictObject({
  stepSlug: z.string().optional(),
  checkedParts: z.record(z.string(), z.boolean()).optional(),
});

type GuideProgressScope = Pick<BuildGuide, 'inventory' | 'steps'>;

export type BuildGuideProgress = {
  readonly stepSlug: string | undefined;
  readonly checkedParts: ReadonlySet<string>;
};

export type BuildGuideProgressEdit =
  | { readonly kind: 'step'; readonly slug: string }
  | { readonly kind: 'part'; readonly id: string; readonly checked: boolean };

type ProgressWriteStatus = 'pending' | 'saved' | 'failed';
type ProgressWrite = { readonly attempt: symbol; readonly status: ProgressWriteStatus };

export type BuildGuideWrites = ReadonlyMap<string, ProgressWrite>;

export function trackBuildGuideWrite(
  writes: BuildGuideWrites,
  { field, attempt, status }: ProgressWrite & { readonly field: string },
): BuildGuideWrites {
  if (status !== 'pending' && writes.get(field)?.attempt !== attempt) return writes;
  const next = new Map(writes);
  if (status === 'saved') next.delete(field);
  else next.set(field, { attempt, status });
  return next;
}

export type BuildGuideProgressSnapshot =
  | { readonly kind: 'loading' }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'error' }
  | {
      readonly kind: 'ready';
      readonly progress: BuildGuideProgress;
      readonly fromCache: boolean;
      readonly hasPendingWrites: boolean;
    };

export function buildGuideProgressPath({
  uid,
  manifestHash,
  schemaVersion,
}: {
  readonly uid: string;
  readonly manifestHash: BuildGuide['manifestHash'];
  readonly schemaVersion: number;
}): string {
  return `users/${uid}/buildGuideProgress/${manifestHash}-v${schemaVersion}`;
}

export function readBuildGuideProgress(
  guide: GuideProgressScope,
  data: unknown,
): BuildGuideProgress | null {
  const parsed = progressDocument.safeParse(data === undefined ? {} : data);
  if (!parsed.success) return null;

  const { stepSlug, checkedParts } = parsed.data;
  return {
    stepSlug:
      stepSlug === PARTS_SLUG
        ? stepSlug
        : guide.steps.find(
            ({ slug, previousSlugs }) =>
              stepSlug !== undefined && (stepSlug === slug || previousSlugs?.includes(stepSlug)),
          )?.slug,
    checkedParts: new Set(
      guide.inventory.filter(({ id }) => checkedParts?.[id] === true).map(({ id }) => id),
    ),
  };
}

export function buildGuideProgressPatch(guide: GuideProgressScope, edit: BuildGuideProgressEdit) {
  switch (edit.kind) {
    case 'step':
      return edit.slug === PARTS_SLUG || guide.steps.some(({ slug }) => slug === edit.slug)
        ? { stepSlug: edit.slug }
        : null;
    case 'part':
      return guide.inventory.some(({ id }) => id === edit.id)
        ? { checkedParts: { [edit.id]: edit.checked } }
        : null;
  }
}

export function resolveGuideVisitStep({
  selectedStep,
  linkedStep,
  savedStep,
}: {
  readonly selectedStep: string | undefined;
  readonly linkedStep: string | undefined;
  readonly savedStep: string | undefined;
}): string {
  return selectedStep ?? linkedStep ?? savedStep ?? PARTS_SLUG;
}

export function isAccountStepReload({
  navigationType,
  href,
  selectedHref,
}: {
  readonly navigationType: string | undefined;
  readonly href: string;
  readonly selectedHref: string | null;
}): boolean {
  return navigationType === 'reload' && selectedHref === href;
}

export function describeBuildGuideProgress(
  snapshot: BuildGuideProgressSnapshot,
  saveFailed: boolean,
) {
  if (saveFailed) return { message: 'Progress couldn’t be saved.', error: true };
  if (snapshot.kind === 'loading') return { message: 'Loading progress…', error: false };
  if (snapshot.kind === 'waiting') {
    return { message: 'Waiting for a connection to load progress', error: false };
  }
  if (snapshot.kind === 'error') return { message: 'Progress couldn’t be loaded.', error: true };
  if (snapshot.hasPendingWrites) {
    return {
      message: snapshot.fromCache ? 'Changes queued until connected' : 'Saving progress…',
      error: false,
    };
  }
  return {
    message: snapshot.fromCache ? 'Showing cached progress' : 'Progress saved',
    error: false,
  };
}
