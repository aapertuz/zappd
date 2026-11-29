import {
  BUILD_GUIDE_SCHEMA_VERSION,
  type AssemblyNode,
  type BuildGuide,
  type BuildGuideTrack,
  type ComponentId,
  type VerifiedProjectAssembly,
  getCatalogArchetypeById,
  guideComponentIds,
  parseBuildGuide,
} from '@/shared/domain';

import { reachyGuideNotes } from './reachyGuideNotes';

type GuideStep = BuildGuide['steps'][number];
type PartGroup = BuildGuide['inventory'][number];
type SourceStep = Pick<GuideStep, 'slug' | 'relationshipIds'> & {
  readonly title: string;
  readonly summary: string;
  readonly componentIds: readonly ComponentId[];
};

const placementPreview =
  'The animation shows the part’s position in the CAD model. Its motion has not been checked for clearance.';
const referencePreview =
  'This walkthrough shows the source model’s arrangement. Poppy’s assembly sequence and clearances are unverified.';

const numberedPartFamilies = [
  [/^comp_multi_deck_post_\d+$/, 'Deck standoffs'],
  [/^comp_multi_arm_\d+$/, 'Rotor arms'],
  [/^comp_multi_motor_\d+$/, 'Brushless motors'],
  [/^comp_multi_propeller_\d+$/, 'Dual-blade propellers'],
  [/^comp_reachy_foot_pad_\d+$/, 'Foot pads'],
  [/^comp_reachy_rod_\d+$/, 'Stewart link rods'],
  [/^comp_reachy_upper_ball_\d+$/, 'Upper ball ends'],
  [/^comp_reachy_lower_ball_\d+$/, 'Lower ball ends'],
  [/^comp_reachy_arm_\d+$/, 'Stewart motor arms'],
  [/^comp_reachy_servo_\d+$/, 'Stewart servos'],
] satisfies readonly (readonly [RegExp, string])[];

const poppyRegions = [
  { slug: 'pelvis-and-hips', label: 'Pelvis and hips', roots: [1, 2, 3, 4, 5] },
  { slug: 'legs-and-feet', label: 'Legs and feet', roots: [6, 7, 8, 9, 10, 11] },
  { slug: 'torso', label: 'Torso', roots: [13, 14, 15, 16, 17] },
  { slug: 'left-arm', label: 'Left arm', roots: [20, 21, 22, 23] },
  { slug: 'right-arm', label: 'Right arm', roots: [24, 25, 26, 27] },
  { slug: 'neck-and-head', label: 'Neck and head', roots: [29, 28] },
  { slug: 'electronics-and-wiring', label: 'Electronics and wiring', roots: [12, 18, 19] },
];

function derived(text: string): GuideStep['title'] {
  return { text, provenance: { kind: 'derived_from_spec' } };
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildInventory(nodes: readonly AssemblyNode[], reference: boolean): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  for (const node of nodes) {
    const numberedFamily = numberedPartFamilies.find(([pattern]) => pattern.test(node.id))?.[1];
    const key = numberedFamily ?? (reference ? node.name : node.id);
    const group = groups.get(key);
    if (group !== undefined) {
      group.componentIds.push(node.id);
      group.quantity++;
      continue;
    }
    groups.set(key, {
      id: slugify(`part-${node.id}`),
      label: derived(numberedFamily ?? node.name),
      componentIds: [node.id],
      quantity: 1,
      quantityProvenance: { kind: 'derived_from_spec' },
      ...(numberedFamily === undefined ? {} : { animateTogether: true }),
    });
  }
  return [...groups.values()];
}

function buildWorkbench(
  inventory: readonly PartGroup[],
  nodes: ReadonlyMap<ComponentId, AssemblyNode>,
): BuildGuide['workbench'] {
  const gap = 0.009;
  const footprints = inventory.flatMap(({ componentIds }) =>
    componentIds.map((componentId) => {
      const node = nodes.get(componentId);
      if (node === undefined) throw new Error(`Unknown workbench component ${componentId}`);
      const diameter = Math.max(0.004, Math.hypot(...node.dimensionsMm) / 1000);
      return { componentId, diameter };
    }),
  );
  const totalArea = footprints.reduce((sum, { diameter }) => sum + (diameter + gap) ** 2, 0);
  const widthMeters = Math.max(
    Math.sqrt(totalArea) * 1.2,
    ...footprints.map(({ diameter }) => diameter + 2 * gap),
  );
  let x = gap;
  let z = gap;
  let rowDepth = 0;
  const placements = footprints.map(({ componentId, diameter }) => {
    if (x + diameter + gap > widthMeters) {
      x = gap;
      z += rowDepth + gap;
      rowDepth = 0;
    }
    const placement = {
      componentId,
      xMeters: x + diameter / 2 - widthMeters / 2,
      zMeters: z + diameter / 2,
      rotationDeg: 0,
    };
    x += diameter + gap;
    rowDepth = Math.max(rowDepth, diameter);
    return placement;
  });
  const depthMeters = z + rowDepth + gap;
  return {
    widthMeters,
    depthMeters,
    placements: placements.map((placement) => ({
      ...placement,
      zMeters: placement.zMeters - depthMeters / 2,
    })),
  };
}

function poppySourceSteps(
  assembly: VerifiedProjectAssembly,
  nodes: readonly AssemblyNode[],
): SourceStep[] {
  const parents = new Map(assembly.nodes.map(({ id, parentId }) => [id, parentId]));
  const regions = new Map(
    poppyRegions.flatMap((region) => region.roots.map((root) => [`poppy_1_${root}`, region.slug])),
  );
  const grouped = new Map<string, ComponentId[]>();
  for (const { id } of nodes) {
    let branch = id;
    let parent = parents.get(branch);
    while (parent != null && parent !== assembly.rootNodeId) {
      branch = parent;
      parent = parents.get(branch);
    }
    const slug = regions.get(branch) ?? 'electronics-and-wiring';
    const group = grouped.get(slug) ?? [];
    group.push(id);
    grouped.set(slug, group);
  }
  return poppyRegions.flatMap(({ slug, label }) => {
    const componentIds = grouped.get(slug);
    if (componentIds === undefined) return [];
    const regionIds = new Set(componentIds);
    return [
      {
        slug,
        title: label,
        summary: `Explore the ${label.toLowerCase()} in the source CAD model.`,
        componentIds,
        relationshipIds: assembly.relationships
          .filter(
            ({ fromComponentId, toComponentId }) =>
              regionIds.has(fromComponentId) || regionIds.has(toComponentId),
          )
          .map(({ id }) => id),
      },
    ];
  });
}

function documentedSourceSteps(assembly: VerifiedProjectAssembly): SourceStep[] {
  return [...assembly.assemblySteps]
    .sort((first, second) => first.order - second.order)
    .map(({ id, title, summary, componentIds, relationshipIds }) => ({
      slug: slugify(id),
      title,
      summary: reachyGuideNotes[id] ?? summary,
      componentIds,
      relationshipIds: [...relationshipIds],
    }));
}

function makeSubsteps(
  nodes: readonly AssemblyNode[],
  families: ReadonlyMap<ComponentId, PartGroup>,
  preview: string,
): GuideStep['substeps'] {
  const substeps: GuideStep['substeps'] = [];
  let previousFamily: PartGroup | undefined;
  for (const node of nodes) {
    const family = families.get(node.id);
    const previous = substeps.at(-1);
    const track: BuildGuideTrack = {
      componentId: node.id,
      insertionAxis: [0, -1, 0],
      approachMeters: Math.min(0.08, Math.max(0.015, Math.hypot(...node.dimensionsMm) / 2000)),
      startMs: 0,
      durationMs: 850,
      phase: 'placement',
      clearance: { kind: 'illustrative', reason: preview },
    };
    const last = previous?.tracks.at(-1);
    if (family?.animateTogether && family === previousFamily && previous && last) {
      previous.tracks.push({ ...track, startMs: last.startMs + last.durationMs });
      previous.instruction = derived(
        `Locate ${previous.tracks.length} ${family.label.text.toLowerCase()}.`,
      );
    } else {
      substeps.push({ instruction: derived(`Locate ${node.name}.`), tracks: [track] });
    }
    previousFamily = family;
  }
  return substeps;
}

export function createCatalogBuildGuide(assembly: VerifiedProjectAssembly): BuildGuide | null {
  const catalog = getCatalogArchetypeById(assembly.archetypeId);
  if (catalog === undefined) return null;
  const reference = catalog.semantics === 'source_inspection';
  const renderable = new Set(guideComponentIds(assembly));
  const nodes = assembly.nodes.filter(({ id }) => renderable.has(id));
  if (nodes.length === 0 || (!reference && assembly.assemblySteps.length === 0)) return null;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inventory = buildInventory(nodes, reference);
  const families = new Map(
    inventory.flatMap((group) => group.componentIds.map((id) => [id, group])),
  );
  const sourceSteps = reference
    ? poppySourceSteps(assembly, nodes)
    : documentedSourceSteps(assembly);
  const assigned = new Set(sourceSteps.flatMap(({ componentIds }) => componentIds));
  const remaining = nodes.filter(({ id }) => !assigned.has(id)).map(({ id }) => id);
  if (remaining.length > 0) {
    sourceSteps.push({
      slug: 'remaining-modeled-parts',
      title: 'Review remaining modeled parts',
      summary: 'Explore parts that the catalog lists outside its recorded assembly sequence.',
      componentIds: remaining,
      relationshipIds: [],
    });
  }

  const installed = new Set<ComponentId>();
  const steps = sourceSteps.map(({ slug, title, summary, componentIds, relationshipIds }) => {
    const focusComponentIds = [...new Set(componentIds.filter((id) => byId.has(id)))];
    const placements = focusComponentIds.flatMap((id) => {
      const node = byId.get(id);
      if (node === undefined || installed.has(id)) return [];
      installed.add(id);
      return [node];
    });
    return {
      slug,
      title: derived(title),
      why: derived(summary),
      relationshipIds,
      focusComponentIds,
      tools: [],
      consumables: [],
      safetyNotes: [],
      substeps: makeSubsteps(placements, families, reference ? referencePreview : placementPreview),
    };
  });
  return parseBuildGuide(
    {
      schemaVersion: BUILD_GUIDE_SCHEMA_VERSION,
      archetypeId: assembly.archetypeId,
      manifestHash: assembly.manifest.manifestHash,
      inventory,
      workbench: buildWorkbench(inventory, byId),
      steps,
    },
    assembly,
  );
}
