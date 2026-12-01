import {
  AMAZINGHAND_ARCHETYPE,
  BUILD_GUIDE_SCHEMA_VERSION,
  DUAL_SCORPION_ARCHETYPE,
  HEX_B12_ARCHETYPE,
  PARAMETRIC_MULTIROTOR_ARCHETYPE,
  POPPY_ARCHETYPE,
  type AssemblyNode,
  type BuildGuide,
  type BuildGuideTrack,
  type ComponentId,
  type Vector3Tuple,
  type VerifiedProjectAssembly,
  getCatalogArchetypeById,
  guideComponentIds,
  parseBuildGuide,
} from '@/shared/domain';

import { reachyGuideNotes } from './reachyGuideNotes';

type GuideStep = BuildGuide['steps'][number];
type PartGroup = BuildGuide['inventory'][number];
type SourceStep = Pick<GuideStep, 'slug' | 'previousSlugs' | 'relationshipIds'> & {
  readonly title: string;
  readonly summary: string;
  readonly componentIds: readonly ComponentId[];
};

const placementPreview =
  'The animation shows the part’s position in the CAD model. Its motion has not been checked for clearance.';

function referencePreview(commercialName: string): string {
  return `This walkthrough shows the source model’s arrangement. ${commercialName}’s assembly sequence and clearances are unverified.`;
}

const rotorPartFamilies = [
  [/^comp_multi_arm_\d+$/, 'Rotor arms'],
  [/^comp_multi_motor_\d+$/, 'Brushless motors'],
  [/^comp_multi_propeller_\d+$/, 'Dual-blade propellers'],
] satisfies readonly (readonly [RegExp, string])[];
type AnimatedPartFamily = readonly [pattern: RegExp, label: string, inventoryId?: string];
const rotorStepSlug = /^step-multi-propeller-\d+$/;
const poppyFasteners =
  /^poppy_1_(?:1_[23]_[47]|[23]_2_4|[6-9]_2_[47]|15_1_4|16_(?:1_[47]|2_4)|17_[34]_4|(?:21|25)_1_[47]|(?:22|26)_(?:2_4|3_[47]))$/;
const hexB12Fasteners = /^hex_b12_m2_x_0_4mm_thread_8mm_long_s_/;

const animatedPartFamilies = [
  [/^comp_multi_deck_post_\d+$/, 'Deck standoffs'],
  ...rotorPartFamilies,
  [/^comp_oq_chassis_(?:left|right)$/, 'Chassis rails', 'chassis-rails'],
  [/^comp_oq_(?:front|rear)_shoulder$/, 'Shoulder frames', 'shoulder-frames'],
  [
    /^comp_oq_(?:front|rear)_left(?:_upper|_knee)?_servo$/,
    'Left-leg DS3218MG servos',
    'left-leg-servos',
  ],
  [
    /^comp_oq_(?:front|rear)_right(?:_upper|_knee)?_servo$/,
    'Right-leg DS3218MG servos',
    'right-leg-servos',
  ],
  [/^comp_wheel_bracket_(?:left|right)$/, 'Wheel steering brackets', 'wheel-steering-brackets'],
  [/^comp_steering_servo_(?:left|right)$/, 'Steering servos', 'steering-servos'],
  [/^subcomp_axle_flange_(?:left|right)$/, 'Axle flange couplings', 'axle-flange-couplings'],
  [/^comp_drive_motor_(?:left|right)$/, 'Wheel drive actuators', 'wheel-drive-actuators'],
  [/^comp_reachy_foot_pad_\d+$/, 'Foot pads'],
  [/^comp_reachy_rod_\d+$/, 'Stewart link rods'],
  [/^comp_reachy_upper_ball_\d+$/, 'Upper ball ends'],
  [/^comp_reachy_lower_ball_\d+$/, 'Lower ball ends'],
  [/^comp_reachy_arm_\d+$/, 'Stewart motor arms'],
  [/^comp_reachy_servo_\d+$/, 'Stewart servos'],
  [/^comp_reachy_m12_lens_[lr]$/, 'M12 fisheye lenses', 'm12-fisheye-lenses'],
  [/^comp_reachy_antenna_holder_[lr]$/, 'Antenna holders', 'antenna-holders'],
  [/^comp_reachy_antenna_interface_[lr]$/, 'Antenna interfaces', 'antenna-interfaces'],
  [/^comp_reachy_antenna_servo_[lr]$/, 'Antenna servos', 'antenna-servos'],
  [/^comp_reachy_antenna_body_[lr]$/, 'Antenna bodies', 'antenna-bodies'],
  [/^comp_reachy_antenna_[lr]$/, 'Antennas', 'antennas'],
  [poppyFasteners, 'M2.5 × 8 socket-head screws'],
  [/^poppy_1_28_1[01]$/, 'Speakers'],
  [/^poppy_1_1[89]$/, 'SMPS2Dynamixel interfaces'],
  [/^dual_scorpion_part_joint0_mount_[lr]$/, 'Shoulder mounts', 'dual-scorpion-shoulder-mounts'],
  [
    /^dual_scorpion_part_joint0_motor_mount_[lr]$/,
    'Shoulder motor mounts',
    'dual-scorpion-motor-mounts',
  ],
  [/^dual_scorpion_part_joint8_ee_[lr]$/, 'End-effector grippers', 'dual-scorpion-grippers'],
  [
    /^dual_scorpion_(?:left|right)_follower_controller$/,
    'Proposed follower controllers',
    'dual-scorpion-controllers',
  ],
  [hexB12Fasteners, 'M2 × 8 socket-head screws', 'hex-b12-m2-screws'],
  [/^hex_b12_side_plate(?:_mir)?_1_/, 'Side shell plates', 'hex-b12-side-plates'],
  [/^hex_b12_leg_left_[456]_/, 'Left leg assemblies', 'hex-b12-left-legs'],
  [/^hex_b12_leg_left_[789]_/, 'Right leg assemblies', 'hex-b12-right-legs'],
] satisfies readonly AnimatedPartFamily[];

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

function buildInventory(
  nodes: readonly AssemblyNode[],
  reference: boolean,
  groupRepeatedNamesTogether: boolean,
): PartGroup[] {
  const groups = new Map<RegExp | string, PartGroup>();
  for (const node of nodes) {
    const animatedFamily = animatedPartFamilies.find(([pattern]) => pattern.test(node.id));
    const key = animatedFamily?.[0] ?? (reference ? node.name : node.id);
    const group = groups.get(key);
    if (group !== undefined) {
      group.componentIds.push(node.id);
      group.quantity++;
      continue;
    }
    groups.set(key, {
      id: animatedFamily?.[2] ?? slugify(`part-${node.id}`),
      label: derived(animatedFamily?.[1] ?? node.name),
      componentIds: [node.id],
      quantity: 1,
      quantityProvenance: { kind: 'derived_from_spec' },
      ...(animatedFamily === undefined ? {} : { animateTogether: true }),
    });
  }
  return [...groups.values()].map((group) =>
    groupRepeatedNamesTogether && group.quantity > 1 && group.animateTogether !== true
      ? { ...group, animateTogether: true }
      : group,
  );
}

function rotationRows(degrees: Vector3Tuple): readonly [Vector3Tuple, Vector3Tuple, Vector3Tuple] {
  const rx = (degrees[0] * Math.PI) / 180;
  const ry = (degrees[1] * Math.PI) / 180;
  const rz = (degrees[2] * Math.PI) / 180;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  return [
    [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
    [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
    [-sy, sx * cy, cx * cy],
  ];
}

function restingFootprintMeters(node: AssemblyNode): {
  readonly width: number;
  readonly depth: number;
} {
  const dx = Math.max(0.004, node.dimensionsMm[0] / 1000);
  const dy = Math.max(0.004, node.dimensionsMm[1] / 1000);
  const dz = Math.max(0.004, node.dimensionsMm[2] / 1000);
  if (node.restRotationDeg === undefined) {
    return { width: dx, depth: dz };
  }
  const [rowX, , rowZ] = rotationRows(node.restRotationDeg);
  const width = Math.abs(rowX[0]) * dx + Math.abs(rowX[1]) * dy + Math.abs(rowX[2]) * dz;
  const depth = Math.abs(rowZ[0]) * dx + Math.abs(rowZ[1]) * dy + Math.abs(rowZ[2]) * dz;
  return { width: Math.max(0.004, width), depth: Math.max(0.004, depth) };
}

type FootprintItem = {
  readonly componentId: ComponentId;
  readonly width: number;
  readonly depth: number;
};

type FootprintGroup = {
  readonly items: readonly FootprintItem[];
  readonly totalWidth: number;
  readonly maxDepth: number;
  readonly order: number;
};

function buildWorkbench(
  inventory: readonly PartGroup[],
  nodes: ReadonlyMap<ComponentId, AssemblyNode>,
): BuildGuide['workbench'] {
  const rawItems: FootprintItem[] = [];
  const rawGroups = inventory.map(({ componentIds }, order) => {
    const items = componentIds.map((componentId) => {
      const node = nodes.get(componentId);
      if (node === undefined) throw new Error(`Unknown workbench component ${componentId}`);
      const item = { componentId, ...restingFootprintMeters(node) };
      rawItems.push(item);
      return item;
    });
    return { items, order };
  });

  const sortedSpans = rawItems
    .map(({ width, depth }) => Math.max(width, depth))
    .sort((first, second) => first - second);
  const medianSpan = sortedSpans[Math.floor(sortedSpans.length / 2)] ?? 0.03;
  const columnGap = Math.max(0.01, Math.min(0.024, medianSpan * 0.34));
  const innerGap = Math.max(0.006, Math.min(0.014, columnGap * 0.6));
  const rowGap = Math.max(0.016, Math.min(0.036, medianSpan * 0.56));
  const margin = Math.max(0.018, rowGap * 0.9);

  const groups: FootprintGroup[] = rawGroups.map(({ items, order }) => ({
    items,
    totalWidth:
      items.reduce((sum, { width }) => sum + width, 0) + Math.max(0, items.length - 1) * innerGap,
    maxDepth: Math.max(...items.map(({ depth }) => depth)),
    order,
  }));

  groups.sort(
    (first, second) =>
      second.maxDepth - first.maxDepth ||
      second.totalWidth - first.totalWidth ||
      first.order - second.order,
  );

  const paddedArea = groups.reduce(
    (sum, { totalWidth, maxDepth }) => sum + (totalWidth + columnGap) * (maxDepth + rowGap),
    0,
  );
  const maxItemWidth = Math.max(...rawItems.map(({ width }) => width), 0.01);
  const targetWidth = Math.max(
    Math.sqrt(paddedArea * 1.32) + 2 * margin,
    maxItemWidth + 2 * margin,
  );

  type PlacedRow = {
    readonly items: {
      readonly componentId: ComponentId;
      readonly x: number;
      readonly width: number;
    }[];
    readonly depth: number;
    readonly top: number;
    readonly width: number;
  };

  const rows: PlacedRow[] = [];
  let cursorX = margin;
  let cursorZ = margin;
  let currentDepth = 0;
  let currentItems: {
    readonly componentId: ComponentId;
    readonly x: number;
    readonly width: number;
  }[] = [];

  function commitRow() {
    const last = currentItems.at(-1);
    if (last === undefined) return;
    rows.push({
      items: currentItems,
      depth: currentDepth,
      top: cursorZ,
      width: last.x + last.width + margin,
    });
    cursorZ += currentDepth + rowGap;
    cursorX = margin;
    currentDepth = 0;
    currentItems = [];
  }

  for (const group of groups) {
    if (
      currentItems.length > 0 &&
      group.totalWidth + 2 * margin <= targetWidth &&
      cursorX + group.totalWidth + margin > targetWidth
    ) {
      commitRow();
    }
    for (const [index, item] of group.items.entries()) {
      const gapBefore = index === 0 ? 0 : innerGap;
      if (currentItems.length > 0 && cursorX + gapBefore + item.width + margin > targetWidth) {
        commitRow();
      } else {
        cursorX += gapBefore;
      }
      currentItems.push({ componentId: item.componentId, x: cursorX, width: item.width });
      cursorX += item.width;
      currentDepth = Math.max(currentDepth, item.depth);
    }
    cursorX += columnGap;
  }
  commitRow();

  const widthMeters = Math.max(...rows.map(({ width }) => width), maxItemWidth + 2 * margin);
  const lastRow = rows[rows.length - 1];
  const depthMeters = lastRow === undefined ? 2 * margin : lastRow.top + lastRow.depth + margin;

  const placements = rows.flatMap((row) => {
    const rowOffset = (widthMeters - row.width) / 2;
    const zMeters = row.top + row.depth / 2 - depthMeters / 2;
    return row.items.map(({ componentId, x, width }) => ({
      componentId,
      xMeters: x + rowOffset + width / 2 - widthMeters / 2,
      zMeters,
      rotationDeg: 0,
    }));
  });

  return { widthMeters, depthMeters, placements };
}

function regionStepsFromBuckets(
  assembly: VerifiedProjectAssembly,
  regions: readonly { readonly slug: string; readonly label: string }[],
  grouped: ReadonlyMap<string, readonly ComponentId[]>,
  trailingIds?: (ids: readonly ComponentId[]) => readonly ComponentId[],
): SourceStep[] {
  return regions.flatMap(({ slug, label }) => {
    const rawIds = grouped.get(slug);
    if (rawIds === undefined || rawIds.length === 0) return [];
    const componentIds = trailingIds === undefined ? [...rawIds] : [...trailingIds(rawIds)];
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
  return regionStepsFromBuckets(assembly, poppyRegions, grouped, (ids) => [
    ...ids.filter((id) => !poppyFasteners.test(id)),
    ...ids.filter((id) => poppyFasteners.test(id)),
  ]);
}

function dualScorpionSourceSteps(
  assembly: VerifiedProjectAssembly,
  nodes: readonly AssemblyNode[],
): SourceStep[] {
  const parents = new Map(assembly.nodes.map(({ id, parentId }) => [id, parentId]));
  const regions = [
    { slug: 'base-and-torso', label: 'Base and torso frame' },
    { slug: 'left-arm', label: 'Left arm' },
    { slug: 'right-arm', label: 'Right arm' },
    { slug: 'grippers', label: 'Grippers' },
    { slug: 'electronics-and-wiring', label: 'Electronics and wiring' },
  ] as const;
  const grouped = new Map<string, ComponentId[]>();
  for (const node of nodes) {
    let slug = 'base-and-torso';
    if (
      node.category === 'electronics' ||
      node.category === 'power' ||
      node.category === 'wiring'
    ) {
      slug = 'electronics-and-wiring';
    } else if (/^dual_scorpion_part_joint8_ee_[lr]$/.test(node.id)) {
      slug = 'grippers';
    } else {
      let branch = node.id;
      let parent = parents.get(branch);
      while (parent != null && parent !== assembly.rootNodeId) {
        branch = parent;
        parent = parents.get(branch);
      }
      if (branch === 'dual_scorpion_left_arm') slug = 'left-arm';
      else if (branch === 'dual_scorpion_right_arm') slug = 'right-arm';
    }
    const bucket = grouped.get(slug) ?? [];
    bucket.push(node.id);
    grouped.set(slug, bucket);
  }
  return regionStepsFromBuckets(assembly, regions, grouped);
}

function amazingHandSourceSteps(
  assembly: VerifiedProjectAssembly,
  nodes: readonly AssemblyNode[],
): SourceStep[] {
  const regions = [
    { slug: 'wrist-and-palm', label: 'Wrist and palm frame' },
    { slug: 'servos-and-horns', label: 'Servos and horns' },
    { slug: 'linkages-and-hardware', label: 'Linkages and hardware' },
    { slug: 'fingers-and-shells', label: 'Fingers and shells' },
    { slug: 'electronics-and-wiring', label: 'Electronics and wiring' },
  ] as const;
  const grouped = new Map<string, ComponentId[]>();
  for (const node of nodes) {
    const meshName = String(node.specifications.sourceMeshName ?? '');
    let slug: (typeof regions)[number]['slug'] = 'linkages-and-hardware';
    if (
      node.category === 'electronics' ||
      node.category === 'power' ||
      node.category === 'wiring'
    ) {
      slug = 'electronics-and-wiring';
    } else if (node.category === 'hand_base' || node.category === 'hand_frame') {
      slug = 'wrist-and-palm';
    } else if (node.category === 'finger_parts') {
      slug = 'fingers-and-shells';
    } else if (
      meshName === 'scs0009' ||
      meshName === 'custom_servo_horn' ||
      meshName === 'bushing_0608_04'
    ) {
      slug = 'servos-and-horns';
    }
    const bucket = grouped.get(slug) ?? [];
    bucket.push(node.id);
    grouped.set(slug, bucket);
  }
  return regionStepsFromBuckets(assembly, regions, grouped, (ids) => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return [...ids].sort((first, second) => {
      const a = byId.get(first)?.name ?? first;
      const b = byId.get(second)?.name ?? second;
      return a.localeCompare(b);
    });
  });
}

function hexB12SourceSteps(
  assembly: VerifiedProjectAssembly,
  nodes: readonly AssemblyNode[],
): SourceStep[] {
  const regions = [
    { slug: 'center-frame', label: 'Center frame and mounting tray' },
    { slug: 'left-legs', label: 'Left legs' },
    { slug: 'right-legs', label: 'Right legs' },
    { slug: 'electronics-and-wiring', label: 'Electronics and wiring' },
    { slug: 'body-shell-and-fasteners', label: 'Body shell and fasteners' },
  ] as const;
  const grouped = new Map<string, ComponentId[]>();
  for (const node of nodes) {
    let slug: (typeof regions)[number]['slug'] = 'center-frame';
    if (
      node.category === 'electronics' ||
      node.category === 'power' ||
      node.category === 'wiring'
    ) {
      slug = 'electronics-and-wiring';
    } else if (/^hex_b12_leg_left_[456]_/.test(node.id)) {
      slug = 'left-legs';
    } else if (/^hex_b12_leg_left_[789]_/.test(node.id)) {
      slug = 'right-legs';
    } else if (
      hexB12Fasteners.test(node.id) ||
      node.enclosureRole === 'shell' ||
      /^(?:top|top plate|side plate|side plate_mir|face|back plate):/i.test(node.name)
    ) {
      slug = 'body-shell-and-fasteners';
    }
    const bucket = grouped.get(slug) ?? [];
    bucket.push(node.id);
    grouped.set(slug, bucket);
  }
  return regionStepsFromBuckets(assembly, regions, grouped, (ids) => [
    ...ids.filter((id) => !hexB12Fasteners.test(id)),
    ...ids.filter((id) => hexB12Fasteners.test(id)),
  ]);
}

function sourceInspectionSteps(
  assembly: VerifiedProjectAssembly,
  nodes: readonly AssemblyNode[],
): SourceStep[] {
  switch (assembly.archetypeId) {
    case POPPY_ARCHETYPE.archetypeId:
      return poppySourceSteps(assembly, nodes);
    case DUAL_SCORPION_ARCHETYPE.archetypeId:
      return dualScorpionSourceSteps(assembly, nodes);
    case AMAZINGHAND_ARCHETYPE.archetypeId:
      return amazingHandSourceSteps(assembly, nodes);
    case HEX_B12_ARCHETYPE.archetypeId:
      return hexB12SourceSteps(assembly, nodes);
    default:
      return [
        {
          slug: 'source-components',
          title: 'Source components',
          summary: 'Explore the components in the source CAD model.',
          componentIds: nodes.map(({ id }) => id),
          relationshipIds: assembly.relationships.map(({ id }) => id),
        },
      ];
  }
}

function mergeRotorSteps(sourceSteps: readonly SourceStep[]): SourceStep[] {
  const runs: { rotor: boolean; steps: [SourceStep, ...SourceStep[]] }[] = [];
  for (const step of sourceSteps) {
    const rotor = rotorStepSlug.test(step.slug);
    const previous = runs.at(-1);
    if (rotor && previous?.rotor) {
      previous.steps.push(step);
    } else {
      runs.push({ rotor, steps: [step] });
    }
  }
  return runs.map(({ steps }) => {
    const [first] = steps;
    if (steps.length === 1) return first;
    const componentIds = steps.flatMap((step) => step.componentIds);
    const rotorOrder = (id: ComponentId) => {
      const index = rotorPartFamilies.findIndex(([pattern]) => pattern.test(id));
      return index === -1 ? rotorPartFamilies.length : index;
    };
    return {
      ...first,
      previousSlugs: steps.slice(1).map(({ slug }) => slug),
      title: 'Install the rotor assemblies',
      summary: 'Attach the arms to the lower deck, mount the motors, and fit the propellers.',
      componentIds: componentIds.sort((first, second) => rotorOrder(first) - rotorOrder(second)),
      relationshipIds: [...new Set(steps.flatMap((step) => step.relationshipIds))],
    };
  });
}

function documentedSourceSteps(assembly: VerifiedProjectAssembly): SourceStep[] {
  const sourceSteps = [...assembly.assemblySteps]
    .sort((first, second) => first.order - second.order)
    .map(({ id, title, summary, componentIds, relationshipIds }) => ({
      slug: slugify(id),
      title,
      summary: reachyGuideNotes[id] ?? summary,
      componentIds,
      relationshipIds: [...relationshipIds],
    }));
  return assembly.archetypeId === PARAMETRIC_MULTIROTOR_ARCHETYPE.archetypeId
    ? mergeRotorSteps(sourceSteps)
    : sourceSteps;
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
      const label = family.label.text.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
      previous.instruction = derived(`Locate ${previous.tracks.length} ${label}.`);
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
  const inventory = buildInventory(
    nodes,
    reference,
    assembly.archetypeId === AMAZINGHAND_ARCHETYPE.archetypeId,
  );
  const families = new Map(
    inventory.flatMap((group) => group.componentIds.map((id) => [id, group])),
  );
  const sourceSteps = reference
    ? sourceInspectionSteps(assembly, nodes)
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

  const preview = reference ? referencePreview(catalog.commercialName) : placementPreview;
  const installed = new Set<ComponentId>();
  const steps = sourceSteps.map(
    ({ slug, previousSlugs, title, summary, componentIds, relationshipIds }) => {
      const focusComponentIds = [...new Set(componentIds.filter((id) => byId.has(id)))];
      const placements = focusComponentIds.flatMap((id) => {
        const node = byId.get(id);
        if (node === undefined || installed.has(id)) return [];
        installed.add(id);
        return [node];
      });
      return {
        slug,
        previousSlugs,
        title: derived(title),
        why: derived(summary),
        relationshipIds,
        focusComponentIds,
        tools: [],
        consumables: [],
        safetyNotes: [],
        substeps: makeSubsteps(placements, families, preview),
      };
    },
  );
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
