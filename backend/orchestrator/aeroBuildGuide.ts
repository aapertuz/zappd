import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { z } from 'zod';

import {
  getAiProviderDescriptor,
  type AssemblyInstructionStep,
  type AssemblyNode,
  type ComponentId,
  type VerifiedProjectAssembly,
} from '@/shared/domain';
import {
  AERO_X4_BUILD_GUIDE_ID,
  BUILD_GUIDE_SCHEMA_VERSION,
  guideComponentIds,
  parseBuildGuide,
  type BuildGuide,
  type BuildGuideTrack,
} from '@/shared/domain/buildGuide';

import {
  createMultiProviderGenkitInstance,
  listConfiguredAiProviders,
  resolveProviderApiKey,
} from './aiProviders';

const runFile = promisify(execFile);
const cadTrack = z.object({
  axis: z.tuple([z.number(), z.number(), z.number()]),
  approachMeters: z.number().positive(),
  reason: z.string().optional(),
});
const cadReport = z.object({
  paths: z.record(z.string(), z.object({ chosen: cadTrack })),
  footprintsMm: z.record(z.string(), z.tuple([z.number().nonnegative(), z.number().nonnegative()])),
});

type StepPlan = {
  readonly slug: string;
  readonly title: string;
  readonly why: string;
  readonly groups: readonly {
    readonly ids: readonly ComponentId[];
    readonly instruction: string;
  }[];
  readonly source: readonly AssemblyInstructionStep[];
};

type GenerateInput = {
  readonly assembly: VerifiedProjectAssembly;
  readonly step: Uint8Array;
  readonly rawPipelineResult: Uint8Array;
  readonly useGenkit?: boolean;
};

function planSteps(assembly: VerifiedProjectAssembly): StepPlan[] {
  function catalogStep(number: number) {
    const step = assembly.assemblySteps.find(({ id }) => id === `step_quad_${number}`);
    if (step === undefined) throw new Error(`Missing Aero X4 catalog step ${number}`);
    return step;
  }
  const frame = catalogStep(1);
  const arms = catalogStep(2);
  const motors = catalogStep(3);
  const propellers = catalogStep(4);
  const electronics = catalogStep(5);
  const harnesses = catalogStep(6);
  const nodes = new Map(assembly.nodes.map((node) => [node.id, node]));
  const base = frame.componentIds.filter((id) => id === 'comp_base_plate_lower');
  const standoffs = frame.componentIds.filter((id) => !base.includes(id));
  const upper = arms.componentIds.filter((id) => id === 'comp_base_plate_upper');
  const armsOnly = arms.componentIds.filter((id) => !upper.includes(id));
  const battery = electronics.componentIds.filter((id) => id === 'comp_quad_battery_pack');
  const boards = electronics.componentIds.filter((id) => !battery.includes(id));
  const batteryLead = harnesses.componentIds.filter((id) => id === 'comp_quad_cable_battery_esc');
  const otherLeads = harnesses.componentIds.filter((id) => !batteryLead.includes(id));
  const covers = propellers.componentIds.filter((id) => nodes.get(id)?.category === 'fastener');
  const blades = propellers.componentIds.filter((id) => !covers.includes(id));
  return [
    {
      slug: 'frame',
      title: 'Build the lower frame',
      why: 'The lower plate locates the arm roots. The standoff pins space the two chassis plates.',
      groups: [
        { ids: base, instruction: 'Place the lower octagonal chassis plate.' },
        {
          ids: armsOnly,
          instruction: 'Align the four motor arms at the corners of the lower plate.',
        },
        {
          ids: standoffs,
          instruction: 'Position the frame standoff pins at the plate mounting points.',
        },
      ],
      source: [frame, arms],
    },
    {
      slug: 'upper-plate',
      title: 'Close the frame',
      why: 'The upper plate closes the chassis and provides a deck for the flight electronics.',
      groups: [
        { ids: upper, instruction: 'Align the upper plate over the standoff pins and arm roots.' },
      ],
      source: [frame, arms],
    },
    {
      slug: 'motors',
      title: 'Mount the motors',
      why: 'The arm mounts hold the motors at the four corners and align their shafts perpendicular to the chassis.',
      groups: [{ ids: motors.componentIds, instruction: motors.summary }],
      source: [motors],
    },
    {
      slug: 'avionics',
      title: 'Place the flight electronics',
      why: 'The flight controller and receiver handle flight commands. The ESC controls the motors, and the power board supplies the low-voltage modules.',
      groups: [
        {
          ids: boards.slice(0, 2),
          instruction: 'Position the ESC and flight controller over the center of the deck.',
        },
        {
          ids: boards.slice(2),
          instruction:
            'Position the receiver, power board, navigation module, and telemetry beacon on the deck.',
        },
      ],
      source: [electronics],
    },
    {
      slug: 'battery',
      title: 'Place the battery holder',
      why: 'The holder fits beneath the lower plate and carries the modeled battery pack.',
      groups: [{ ids: battery, instruction: 'Locate the battery holder under the lower plate.' }],
      source: [electronics],
    },
    {
      slug: 'wiring',
      title: 'Trace the harnesses',
      why: 'The modeled leads link the power board, flight controller, receiver, motors, and peripheral modules.',
      groups: [
        {
          ids: otherLeads.slice(0, 6),
          instruction: 'Identify the signal connections and motor phase leads.',
        },
        {
          ids: otherLeads.slice(6),
          instruction: 'Identify the power and signal leads linking the onboard modules.',
        },
        {
          ids: batteryLead,
          instruction: 'Trace the modeled battery lead to the power distribution board.',
        },
      ],
      source: [harnesses],
    },
    {
      slug: 'propellers',
      title: 'Show the propellers and covers',
      why: 'The propeller hubs sit on the motor shafts, and the hub covers fit above the propellers.',
      groups: [
        { ids: blades, instruction: 'Align the four propeller hubs with the motor shafts.' },
        { ids: covers, instruction: 'Position each hub cover above its propeller.' },
      ],
      source: [propellers],
    },
  ];
}

const batteryDisconnectNote = {
  text: 'Disconnect the battery before installing the propellers.',
  provenance: {
    kind: 'upstream_doc' as const,
    url: 'https://download.ardupilot.org/downloads/wiki/pdf_guides/APM2_Quad_Setup_3.pdf',
  },
};
const safetyNotes: Readonly<Record<string, BuildGuide['steps'][number]['safetyNotes']>> = {
  battery: [
    {
      text: 'Avoid buying or using loose 18650 lithium-ion cells.',
      provenance: {
        kind: 'upstream_doc',
        url: 'https://www.cpsc.gov/Newsroom/News-Releases/2021/CPSC-Issues-Consumer-Safety-Warning-Serious-Injury-or-Death-Can-Occur-if-Lithium-Ion-Battery-Cells-Are-Separated-from-Battery-Packs-and-Used-to-Power-Devices',
      },
    },
  ],
  propellers: [batteryDisconnectNote],
};

const derived = (text: string) => ({ text, provenance: { kind: 'derived_from_spec' as const } });
const upstreamSource = 'https://github.com/AnupAdhikari64/Drone-CAD#info-on-materials--components';
const inventoryFamilies = [
  {
    pattern: /^subcomp_standoff_/,
    id: 'frame-standoffs',
    label: 'Frame standoff pins',
    url: upstreamSource,
  },
  { pattern: /^comp_arm_/, id: 'motor-arms', label: 'Motor arms', url: upstreamSource },
  {
    pattern: /^comp_motor_/,
    id: 'brushless-motors',
    label: 'Brushless motors',
    url: upstreamSource,
  },
  { pattern: /^subcomp_prop_cover_/, id: 'hub-covers', label: 'Hub covers', url: upstreamSource },
  {
    pattern: /^subcomp_prop_/,
    id: 'propellers',
    label: 'Dual-blade propellers',
    url: upstreamSource,
  },
  { pattern: /^comp_quad_cable_motor_/, id: 'motor-phase-leads', label: 'Motor phase leads' },
];

function buildInventory(nodes: readonly AssemblyNode[]) {
  const groups = new Map<string, BuildGuide['inventory'][number]>();
  for (const node of nodes) {
    const family = inventoryFamilies.find(({ pattern }) => pattern.test(node.id));
    const id = family?.id ?? node.id.replace(/^(?:sub)?comp_/, '').replaceAll('_', '-');
    const group = groups.get(id);
    if (group !== undefined) {
      group.componentIds.push(node.id);
      group.quantity += 1;
      continue;
    }
    groups.set(id, {
      id,
      label: family?.url
        ? { text: family.label, provenance: { kind: 'upstream_doc', url: family.url } }
        : derived(family?.label ?? node.name),
      componentIds: [node.id],
      quantity: 1,
      quantityProvenance: { kind: 'derived_from_spec' },
    });
  }
  return [...groups.values()];
}

function buildWorkbench(
  nodes: readonly AssemblyNode[],
  inventory: ReturnType<typeof buildInventory>,
  footprints: z.infer<typeof cadReport>['footprintsMm'],
): BuildGuide['workbench'] {
  const gap = 0.012;
  const width = 0.7;
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const placements: BuildGuide['workbench']['placements'] = [];
  let x = gap;
  let z = gap;
  let shelfDepth = 0;
  for (const { componentIds } of inventory) {
    for (const componentId of componentIds) {
      const node = nodesById.get(componentId);
      if (node === undefined) throw new Error(`Unknown inventory component ${componentId}`);
      const [widthMm, depthMm] = footprints[componentId] ?? [
        Math.hypot(...node.dimensionsMm),
        Math.hypot(...node.dimensionsMm),
      ];
      const partWidth = widthMm / 1000;
      const partDepth = depthMm / 1000;
      if (x + partWidth + gap > width) {
        x = gap;
        z += shelfDepth + gap;
        shelfDepth = 0;
      }
      placements.push({
        componentId,
        xMeters: x + partWidth / 2,
        zMeters: z + partDepth / 2,
        rotationDeg: 0,
      });
      x += partWidth + gap;
      shelfDepth = Math.max(shelfDepth, partDepth);
    }
  }
  const depth = z + shelfDepth + gap;
  return {
    widthMeters: width,
    depthMeters: depth,
    placements: placements.map((placement) => ({
      ...placement,
      xMeters: placement.xMeters - width / 2,
      zMeters: placement.zMeters - depth / 2,
    })),
  };
}

export function applyGroundedBuildGuideProse(
  guide: BuildGuide,
  raw: unknown,
  evidence: Readonly<Record<string, readonly string[]>>,
): BuildGuide {
  const result = z.record(z.string(), z.array(z.string()).min(1).max(3)).safeParse(raw);
  if (!result.success) return guide;
  const selections = result.data;
  function withProse(step: BuildGuide['steps'][number]): BuildGuide['steps'][number] {
    const sentences = selections[step.slug];
    const allowed = evidence[step.slug];
    if (
      sentences === undefined ||
      allowed === undefined ||
      new Set(sentences).size !== sentences.length ||
      !sentences.every((sentence) => allowed.includes(sentence))
    )
      return step;
    return { ...step, why: { text: sentences.join(' '), provenance: { kind: 'ai_generated' } } };
  }
  const [first, ...remaining] = guide.steps;
  return { ...guide, steps: [withProse(first), ...remaining.map(withProse)] };
}

async function withOptionalGenkitProse(guide: BuildGuide, assembly: VerifiedProjectAssembly) {
  const [provider] = listConfiguredAiProviders();
  if (provider === undefined) return guide;
  const evidence = Object.fromEntries(
    guide.steps.map((step) => [
      step.slug,
      [
        step.why.text,
        ...assembly.relationships
          .filter(({ id }) => step.relationshipIds.includes(id))
          .map(({ whyConnected }) => whyConnected),
      ],
    ]),
  );
  try {
    const ai = createMultiProviderGenkitInstance({
      geminiApiKey: resolveProviderApiKey('gemini'),
      deepseekApiKey: resolveProviderApiKey('deepseek'),
      openaiApiKey: resolveProviderApiKey('openai'),
    });
    const response = await ai.generate({
      model: getAiProviderDescriptor(provider).modelId,
      prompt: [
        'Select a brief explanation for each Aero X4 animation step from the provided facts.',
        'Return a JSON object keyed by step slug. Each value is an array of one to three exact strings copied from that step.',
        'Omit the step if the facts do not form a coherent explanation.',
        JSON.stringify(evidence),
      ].join('\n'),
      output: { format: 'json' },
      config: { temperature: 0 },
      abortSignal: AbortSignal.timeout(15_000),
    });
    const output: unknown = response.output;
    return applyGroundedBuildGuideProse(guide, output, evidence);
  } catch {
    return guide;
  }
}

function relationshipIdsForStep(
  plan: StepPlan,
  assembly: VerifiedProjectAssembly,
  stepIds: readonly ComponentId[],
) {
  const ids = new Set(plan.source.flatMap(({ relationshipIds }) => relationshipIds));
  return assembly.relationships
    .filter(
      ({ id, fromComponentId, toComponentId }) =>
        ids.has(id) &&
        (plan.slug === 'wiring' ||
          stepIds.includes(fromComponentId) ||
          stepIds.includes(toComponentId)),
    )
    .map(({ id }) => id);
}

export async function generateAeroX4BuildGuide({
  assembly,
  step,
  rawPipelineResult,
  useGenkit = false,
}: GenerateInput): Promise<BuildGuide> {
  if (assembly.archetypeId !== AERO_X4_BUILD_GUIDE_ID)
    throw new Error('Expected an Aero X4 assembly');
  const expected = new Set(guideComponentIds(assembly));
  const nodes = assembly.nodes.filter(({ id }) => expected.has(id));
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const plans = planSteps(assembly);
  const order = plans.flatMap(({ groups }) => groups.flatMap(({ ids }) => ids));
  if (
    order.length !== expected.size ||
    new Set(order).size !== expected.size ||
    !order.every((id) => expected.has(id))
  ) {
    throw new Error(
      'Aero X4 guide plan must contain every physical assembly component exactly once',
    );
  }

  const directory = await mkdtemp(path.join(tmpdir(), 'aero-build-guide-'));
  try {
    const stepPath = path.join(directory, 'model.step');
    const pipelinePath = path.join(directory, 'pipeline_result.json');
    const orderPath = path.join(directory, 'order.json');
    await Promise.all([
      writeFile(stepPath, step),
      writeFile(pipelinePath, rawPipelineResult),
      writeFile(orderPath, JSON.stringify(order)),
    ]);
    const { stdout } = await runFile(
      path.resolve('backend/.venv/bin/python'),
      [path.resolve('backend/cad_worker/aero_build_guide.py'), stepPath, pipelinePath, orderPath],
      { timeout: 180_000, maxBuffer: 1_048_576 },
    );
    const raw: unknown = JSON.parse(stdout);
    const report = cadReport.parse(raw);
    const inventory = buildInventory(nodes);
    const guide = parseBuildGuide(
      {
        schemaVersion: BUILD_GUIDE_SCHEMA_VERSION,
        archetypeId: assembly.archetypeId,
        manifestHash: assembly.manifest.manifestHash,
        inventory,
        workbench: buildWorkbench(nodes, inventory, report.footprintsMm),
        steps: plans.map((plan) => ({
          slug: plan.slug,
          title: derived(plan.title),
          why: derived(plan.why),
          relationshipIds: relationshipIdsForStep(
            plan,
            assembly,
            plan.groups.flatMap(({ ids }) => ids),
          ),
          tools: [],
          consumables: [],
          safetyNotes: safetyNotes[plan.slug] ?? [],
          substeps: plan.groups
            .filter(({ ids }) => ids.length > 0)
            .map(({ ids, instruction }) => ({
              instruction: derived(instruction),
              tracks: ids.map((componentId, index): BuildGuideTrack => {
                const cad = report.paths[componentId]?.chosen;
                if (cad === undefined)
                  throw new Error(`Missing path evaluation for ${componentId}`);
                return {
                  componentId,
                  insertionAxis: cad.axis,
                  approachMeters: cad.approachMeters,
                  startMs: index * 400,
                  durationMs: 400,
                  phase:
                    nodesById.get(componentId)?.category === 'fastener' ? 'fastener' : 'placement',
                  clearance:
                    cad.reason === undefined
                      ? { kind: 'cad_checked' }
                      : { kind: 'illustrative', reason: cad.reason },
                };
              }),
            })),
        })),
      },
      assembly,
    );
    return useGenkit ? withOptionalGenkitProse(guide, assembly) : guide;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
