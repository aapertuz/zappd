import { z } from 'zod';

import {
  isAssetChecksum,
  isCatalogArchetypeId,
  isComponentId,
  isRelationshipId,
  type AssetChecksum,
  type CatalogArchetypeId,
  type ComponentId,
  type RelationshipId,
  type VerifiedProjectAssembly,
} from './assembly';

export const BUILD_GUIDE_SCHEMA_VERSION = 1;
export const AERO_X4_BUILD_GUIDE_ID = 'quadcopter_drone_v1';

const text = z.string().trim().min(1);
const slug = z
  .string()
  .max(74)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const componentId = z.custom<ComponentId>(isComponentId);
const vector3 = z.tuple([z.number(), z.number(), z.number()]);
const provenance = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('upstream_doc'), url: z.url({ protocol: /^https$/ }) }),
  z.strictObject({ kind: z.literal('derived_from_spec') }),
  z.strictObject({ kind: z.literal('ai_generated') }),
]);

const guideText = z.strictObject({ text, provenance });
const partGroup = z.strictObject({
  id: slug,
  label: guideText,
  componentIds: z.tuple([componentId], componentId),
  quantity: z.int().positive(),
  quantityProvenance: provenance,
  animateTogether: z.literal(true).optional(),
});

export const buildGuideTrackSchema = z.strictObject({
  componentId,
  insertionAxis: vector3.refine(
    (axis) => Math.abs(Math.hypot(...axis) - 1) < 0.001,
    'Insertion axis must be a unit vector',
  ),
  approachMeters: z.number().positive(),
  startMs: z.int().nonnegative(),
  durationMs: z.int().positive(),
  phase: z.enum(['placement', 'fastener']),
  clearance: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('cad_checked') }),
    z.strictObject({ kind: z.literal('illustrative'), reason: text }),
  ]),
});

const substep = z
  .strictObject({
    instruction: guideText,
    tracks: z.tuple([buildGuideTrackSchema], buildGuideTrackSchema),
  })
  .refine(
    ({ tracks }) =>
      tracks.slice(1).every((track, index) => {
        const previous = tracks[index];
        return previous !== undefined && track.startMs >= previous.startMs + previous.durationMs;
      }),
    {
      path: ['tracks'],
      message: 'Insertion tracks must play in CAD validation order without overlap',
    },
  );

const buildStep = z.strictObject({
  slug: slug.refine((value) => value !== 'parts'),
  previousSlugs: z.array(slug.refine((value) => value !== 'parts')).optional(),
  title: guideText,
  why: guideText,
  relationshipIds: z.array(z.custom<RelationshipId>(isRelationshipId)),
  tools: z.array(guideText),
  consumables: z.array(guideText),
  safetyNotes: z.array(guideText),
  focusComponentIds: z.array(componentId).optional(),
  substeps: z.array(substep),
});

export const buildGuideSchema = z.strictObject({
  schemaVersion: z.literal(BUILD_GUIDE_SCHEMA_VERSION),
  archetypeId: z.custom<CatalogArchetypeId>(isCatalogArchetypeId),
  manifestHash: z.custom<AssetChecksum>(isAssetChecksum),
  steps: z.tuple([buildStep], buildStep),
  inventory: z.tuple([partGroup], partGroup),
  workbench: z.strictObject({
    widthMeters: z.number().positive(),
    depthMeters: z.number().positive(),
    placements: z.array(
      z.strictObject({
        componentId,
        xMeters: z.number(),
        zMeters: z.number(),
        rotationDeg: z.number(),
      }),
    ),
  }),
});

export type BuildGuide = z.infer<typeof buildGuideSchema>;
export type BuildGuideTrack = z.infer<typeof buildGuideTrackSchema>;

export function buildGuideDocumentPath(manifestHash: BuildGuide['manifestHash']): string {
  return `buildGuides/${manifestHash}-v${BUILD_GUIDE_SCHEMA_VERSION}`;
}

type SourceAssembly = Pick<
  VerifiedProjectAssembly,
  'archetypeId' | 'manifest' | 'nodes' | 'relationships'
>;

export function guideComponentIds({ nodes }: SourceAssembly): readonly ComponentId[] {
  return nodes
    .filter(
      ({ level, geometry }) =>
        (level === 'component' || level === 'subcomponent') &&
        (geometry === undefined ||
          geometry.kind === 'available' ||
          geometry.kind === 'visual_only'),
    )
    .map(({ id }) => id);
}

function assertUniqueIds<T>(listed: readonly T[], expected: readonly T[], label: string): void {
  const expectedIds = new Set(expected);
  const listedIds = new Set(listed);
  if (
    listedIds.size !== listed.length ||
    listedIds.size !== expectedIds.size ||
    listed.some((id) => !expectedIds.has(id))
  ) {
    throw new Error(`Build guide ${label} must include each physical component exactly once`);
  }
}

export function parseBuildGuide(raw: unknown, assembly: SourceAssembly): BuildGuide {
  const guide = buildGuideSchema.parse(raw);
  if (
    guide.archetypeId !== assembly.archetypeId ||
    guide.manifestHash !== assembly.manifest.manifestHash
  ) {
    throw new Error('Build guide belongs to a different assembly version');
  }
  const expectedIds = guideComponentIds(assembly);
  assertUniqueIds(
    guide.inventory.flatMap(({ componentIds }) => componentIds),
    expectedIds,
    'inventory',
  );
  assertUniqueIds(
    guide.workbench.placements.map(({ componentId }) => componentId),
    expectedIds,
    'workbench',
  );
  assertUniqueIds(
    guide.steps.flatMap(({ substeps }) =>
      substeps.flatMap(({ tracks }) => tracks.map(({ componentId }) => componentId)),
    ),
    expectedIds,
    'steps',
  );
  if (
    new Set(guide.inventory.map(({ id }) => id)).size !== guide.inventory.length ||
    guide.inventory.some(({ quantity, componentIds }) => quantity !== componentIds.length)
  ) {
    throw new Error('Build guide inventory contains duplicate groups or inconsistent quantities');
  }
  const stepSlugs = guide.steps.flatMap(({ slug, previousSlugs }) => [
    slug,
    ...(previousSlugs ?? []),
  ]);
  if (new Set(stepSlugs).size !== stepSlugs.length) {
    throw new Error('Build guide step slugs must be unique');
  }
  const physicalIds = new Set(expectedIds);
  if (
    guide.steps.some(({ focusComponentIds }) =>
      focusComponentIds?.some((id) => !physicalIds.has(id)),
    )
  ) {
    throw new Error('Build guide focuses on a component without geometry');
  }
  const { placements, widthMeters, depthMeters } = guide.workbench;
  if (
    placements.some(
      ({ xMeters, zMeters }) =>
        Math.abs(xMeters) > widthMeters / 2 || Math.abs(zMeters) > depthMeters / 2,
    )
  ) {
    throw new Error('Build guide workbench contains a placement outside its mat');
  }
  const relationshipIds = new Set(assembly.relationships.map(({ id }) => id));
  if (guide.steps.some((step) => step.relationshipIds.some((id) => !relationshipIds.has(id)))) {
    throw new Error('Build guide contains an unknown relationship');
  }
  return guide;
}
