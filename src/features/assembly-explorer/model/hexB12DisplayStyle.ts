import type { AssemblyNode, ComponentId, VerifiedProjectAssembly } from '@/shared/domain';

import type { CadDisplayStyle } from './dualScorpionDisplayStyle';

export type HexB12DisplayStyle = CadDisplayStyle & {
  readonly role: 'shell' | 'acrylic' | 'frame' | 'leg' | 'fastener';
};

type HexB12DisplayNode = Pick<AssemblyNode, 'id' | 'name' | 'level' | 'category'>;

type HexB12DisplayAssembly = Pick<VerifiedProjectAssembly, 'archetypeId'> & {
  readonly nodes: readonly HexB12DisplayNode[];
};

const HEX_B12_STYLES = {
  shell: {
    role: 'shell',
    colorHex: '#D8C9AA',
    metalness: 0.04,
    roughness: 0.78,
    clearcoat: 0.04,
    clearcoatRoughness: 0.75,
    envMapIntensity: 0.16,
    ior: 1.5,
    edgeColorHex: '#9A8B6F',
    edgeOpacity: 0.24,
  },
  acrylic: {
    role: 'acrylic',
    colorHex: '#2C3748',
    metalness: 0.06,
    roughness: 0.28,
    clearcoat: 0.42,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.34,
    ior: 1.49,
    edgeColorHex: '#526582',
    edgeOpacity: 0.32,
  },
  frame: {
    role: 'frame',
    colorHex: '#434C59',
    metalness: 0.08,
    roughness: 0.74,
    clearcoat: 0,
    clearcoatRoughness: 1,
    envMapIntensity: 0.14,
    ior: 1.5,
    edgeColorHex: '#2C333D',
    edgeOpacity: 0.26,
  },
  leg: {
    role: 'leg',
    colorHex: '#B6A587',
    metalness: 0.05,
    roughness: 0.78,
    clearcoat: 0.02,
    clearcoatRoughness: 0.85,
    envMapIntensity: 0.15,
    ior: 1.5,
    edgeColorHex: '#7D6E55',
    edgeOpacity: 0.24,
  },
  fastener: {
    role: 'fastener',
    colorHex: '#525B68',
    metalness: 0.58,
    roughness: 0.42,
    clearcoat: 0.12,
    clearcoatRoughness: 0.3,
    envMapIntensity: 0.35,
    ior: 1.5,
    edgeColorHex: '#333B46',
    edgeOpacity: 0.22,
  },
} satisfies Readonly<Record<HexB12DisplayStyle['role'], HexB12DisplayStyle>>;

const SHELL_NAME_PATTERN = /^(?:top|top plate|bottom|side plate|side plate_mir|face|back plate):/i;
const ACRYLIC_NAME_PATTERN = /acrylic/i;
const LEG_NAME_PATTERN = /^leg_/i;
const FASTENER_NAME_PATTERN = /screw|standoff/i;

function resolveHexB12Role(node: HexB12DisplayNode): HexB12DisplayStyle['role'] | null {
  if (node.level !== 'component') return null;
  if (node.category === 'electronics' || node.category === 'power' || node.category === 'wiring') {
    return null;
  }
  if (FASTENER_NAME_PATTERN.test(node.name)) return 'fastener';
  if (LEG_NAME_PATTERN.test(node.name)) return 'leg';
  if (ACRYLIC_NAME_PATTERN.test(node.name)) return 'acrylic';
  if (SHELL_NAME_PATTERN.test(node.name)) return 'shell';
  return 'frame';
}

export function resolveHexB12DisplayStyles(
  assembly: HexB12DisplayAssembly,
): ReadonlyMap<ComponentId, HexB12DisplayStyle> {
  const styles = new Map<ComponentId, HexB12DisplayStyle>();
  if (assembly.archetypeId !== 'hex_b12_v1') return styles;

  for (const node of assembly.nodes) {
    const role = resolveHexB12Role(node);
    if (role !== null) styles.set(node.id, HEX_B12_STYLES[role]);
  }
  return styles;
}
