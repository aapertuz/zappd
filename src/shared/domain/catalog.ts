import { z } from 'zod';

import {
  type AssemblyInstructionStep,
  type AssemblyNode,
  type AssemblyParameter,
  type AssetChecksum,
  type CatalogArchetypeId,
  type ComponentId,
  type ComponentRelationship,
  type GeometryOrigin,
  type ValidationReport,
  type VerificationStatus,
  assemblyInstructionStepSchema,
  assemblyNodeFieldsSchema,
  assemblyParameterSchema,
  canClassifyAsVerified,
  canInspectSourceAssembly,
  componentRelationshipSchema,
  hasVerifiedUpstreamProvenance,
  isAssetChecksum,
  isCatalogArchetypeId,
  isComponentId,
  isGeometryOrigin,
  isVerifiedStatus,
} from './assembly';
import amazingHandSourceCatalog from './catalog/assemblies/amazinghand_v1.json' with { type: 'json' };
import dualScorpionSourceCatalog from './catalog/assemblies/dual_scorpion_v1.json' with { type: 'json' };
import grumpyDeskPetCatalog from './catalog/assemblies/grumpy_desk_pet_v2.json' with { type: 'json' };
import hexB12Catalog from './catalog/assemblies/hex_b12_v1.json' with { type: 'json' };
import openQuadrupedCatalog from './catalog/assemblies/open_quadruped_v1.json' with { type: 'json' };
import roverCatalog from './catalog/assemblies/open_source_rover_v1.json' with { type: 'json' };
import parametricMultirotorCatalog from './catalog/assemblies/parametric_multirotor_v1.json' with { type: 'json' };
import poppyCatalog from './catalog/assemblies/poppy_humanoid_v1.json' with { type: 'json' };
import quadcopterCatalog from './catalog/assemblies/quadcopter_drone_v1.json' with { type: 'json' };
import reachyMiniCatalog from './catalog/assemblies/reachy_mini_v1.json' with { type: 'json' };
import roboticArmCatalog from './catalog/assemblies/robotic_arm_3dof_v1.json' with { type: 'json' };
import iris02Catalog from './catalog/assemblies/robotic_eye_v2.json' with { type: 'json' };

export type CatalogComponentBlueprint = Omit<
  AssemblyNode,
  'provenance' | 'glbNodeName' | 'usdzPrimPath'
> & {
  readonly origin: GeometryOrigin;
  readonly spdxLicense: string;
  readonly sourceUrl: string;
  readonly sourceName: string;
  readonly stepFixtureName: string | null;
  readonly expectedStepSha256?: AssetChecksum;
};

const circuitSourceSchema = z.strictObject({
  url: z.url().startsWith('https://'),
  sha256: z.custom<AssetChecksum>(isAssetChecksum),
});

const circuitLocationSchema = z.strictObject({
  urdfJoint: z.string().min(1),
  driveHornComponentId: z.custom<ComponentId>(isComponentId),
  motorCaseComponentId: z.custom<ComponentId>(isComponentId),
  incomingCableComponentId: z.custom<ComponentId>(isComponentId),
});

const circuitSideComponentsSchema = z.strictObject({
  left: z.custom<ComponentId>(isComponentId),
  right: z.custom<ComponentId>(isComponentId),
});

const followerCircuitSchema = z.strictObject({
  driver: circuitSourceSchema,
  buildGuide: circuitSourceSchema,
  servoModel: z.string().min(1),
  nominalServoVoltageV: z.number().positive(),
  controllerArmIds: circuitSideComponentsSchema,
  proposedLayout: z.strictObject({
    controllerComponentIds: circuitSideComponentsSchema,
    controllerReferenceUrl: z.url().startsWith('https://'),
  }),
  servos: z
    .array(
      z.strictObject({
        busId: z.number().int().positive(),
        driverName: z.string().min(1),
        left: circuitLocationSchema,
        right: circuitLocationSchema,
      }),
    )
    .length(8)
    .refine((servos) => servos.every(({ busId }, index) => busId === index + 1)),
});

export type FollowerCircuit = z.infer<typeof followerCircuitSchema>;

export type CatalogArchetypeDefinition = {
  readonly semantics?: 'documented_assembly' | 'source_inspection';
  readonly archetypeId: CatalogArchetypeId;
  readonly title: string;
  readonly commercialName: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly rootNodeId: ComponentId;
  readonly generationMode?: 'reference_catalog' | 'parametric_family';
  readonly spdxLicense?: string;
  readonly nodes: readonly CatalogComponentBlueprint[];
  readonly relationships: readonly ComponentRelationship[];
  readonly assemblySteps: readonly AssemblyInstructionStep[];
  readonly parameters?: readonly AssemblyParameter[];
  readonly followerCircuit?: FollowerCircuit;
};

const nonEmptyString = z.string().min(1);
const catalogComponentSchema = z.strictObject({
  ...assemblyNodeFieldsSchema.shape,
  origin: z.custom<GeometryOrigin>(isGeometryOrigin),
  spdxLicense: nonEmptyString,
  sourceUrl: nonEmptyString,
  sourceName: nonEmptyString,
  stepFixtureName: nonEmptyString.nullable(),
  expectedStepSha256: z.custom<AssetChecksum>(isAssetChecksum).optional(),
});

const catalogArchetypeSchema = z.strictObject({
  semantics: z.enum(['documented_assembly', 'source_inspection']).optional(),
  archetypeId: z.custom<CatalogArchetypeId>(isCatalogArchetypeId),
  title: nonEmptyString,
  commercialName: nonEmptyString,
  summary: nonEmptyString,
  keywords: z.array(nonEmptyString),
  rootNodeId: z.custom<ComponentId>(isComponentId),
  generationMode: z.enum(['reference_catalog', 'parametric_family']).optional(),
  spdxLicense: nonEmptyString.optional(),
  nodes: z.array(catalogComponentSchema),
  relationships: z.array(componentRelationshipSchema.strict()),
  assemblySteps: z.array(assemblyInstructionStepSchema.strict()),
  parameters: z.array(assemblyParameterSchema).optional(),
  followerCircuit: followerCircuitSchema.optional(),
});

export function parseCatalogArchetype(raw: unknown): CatalogArchetypeDefinition {
  return catalogArchetypeSchema.parse(raw);
}

export const IRIS02_ARCHETYPE = parseCatalogArchetype(iris02Catalog);
export const GRUMPY_DESK_PET_ARCHETYPE = parseCatalogArchetype(grumpyDeskPetCatalog);
export const QUADCOPTER_ARCHETYPE = parseCatalogArchetype(quadcopterCatalog);
export const ROBOTIC_ARM_ARCHETYPE = parseCatalogArchetype(roboticArmCatalog);
export const ROVER_ARCHETYPE = parseCatalogArchetype(roverCatalog);
export const OPEN_QUADRUPED_ARCHETYPE = parseCatalogArchetype(openQuadrupedCatalog);
export const PARAMETRIC_MULTIROTOR_ARCHETYPE = parseCatalogArchetype(parametricMultirotorCatalog);
export const REACHY_MINI_ARCHETYPE = parseCatalogArchetype(reachyMiniCatalog);
export const POPPY_ARCHETYPE = parseCatalogArchetype(poppyCatalog);

export const DUAL_SCORPION_ARCHETYPE = parseCatalogArchetype(dualScorpionSourceCatalog);
export const AMAZINGHAND_ARCHETYPE = parseCatalogArchetype(amazingHandSourceCatalog);
export const HEX_B12_ARCHETYPE = parseCatalogArchetype(hexB12Catalog);

export const CATALOG_ARCHETYPES: readonly CatalogArchetypeDefinition[] = [
  QUADCOPTER_ARCHETYPE,
  ROBOTIC_ARM_ARCHETYPE,
  ROVER_ARCHETYPE,
  OPEN_QUADRUPED_ARCHETYPE,
  PARAMETRIC_MULTIROTOR_ARCHETYPE,
  REACHY_MINI_ARCHETYPE,
  POPPY_ARCHETYPE,
  DUAL_SCORPION_ARCHETYPE,
  AMAZINGHAND_ARCHETYPE,
  HEX_B12_ARCHETYPE,
  IRIS02_ARCHETYPE,
  GRUMPY_DESK_PET_ARCHETYPE,
];

export function listCatalogArchetypes(): readonly CatalogArchetypeDefinition[] {
  return CATALOG_ARCHETYPES;
}

export function getCatalogArchetypeById(
  archetypeId: string,
): CatalogArchetypeDefinition | undefined {
  return CATALOG_ARCHETYPES.find((entry) => entry.archetypeId === archetypeId);
}

export function isAllowedProjectAssembly(assembly: {
  readonly archetypeId: string;
  readonly nodes: readonly AssemblyNode[];
  readonly validation: ValidationReport;
  readonly verificationStatus: VerificationStatus;
}): boolean {
  if (
    isVerifiedStatus(assembly.verificationStatus) &&
    canClassifyAsVerified(assembly.validation, assembly.verificationStatus) &&
    hasVerifiedUpstreamProvenance(assembly.nodes, assembly.verificationStatus)
  ) {
    return true;
  }
  return (
    getCatalogArchetypeById(assembly.archetypeId)?.semantics === 'source_inspection' &&
    canInspectSourceAssembly(assembly)
  );
}

export function matchProjectArchetypeFromPrompt(prompt: string): CatalogArchetypeDefinition {
  const normalize = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const normalizedPrompt = ` ${normalize(prompt)} `;
  const matchesKeyword = (keyword: string): boolean =>
    normalizedPrompt.includes(` ${normalize(keyword)} `);

  if (PARAMETRIC_MULTIROTOR_ARCHETYPE.keywords.some(matchesKeyword)) {
    return PARAMETRIC_MULTIROTOR_ARCHETYPE;
  }

  let bestArchetype = QUADCOPTER_ARCHETYPE;
  let bestScore = -1;
  let bestSpecificity = -1;

  for (const candidate of CATALOG_ARCHETYPES) {
    const matchedKeywords = candidate.keywords.filter(matchesKeyword);
    const score = matchedKeywords.length;
    const specificity = Math.max(0, ...matchedKeywords.map((keyword) => normalize(keyword).length));
    if (score > bestScore || (score === bestScore && specificity > bestSpecificity)) {
      bestScore = score;
      bestSpecificity = specificity;
      bestArchetype = candidate;
    }
  }

  return bestArchetype;
}
