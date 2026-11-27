import type { VerifiedProjectAssembly, ComponentId } from '@/shared/domain';

import type { CadDisplayStyle } from './dualScorpionDisplayStyle';

type AmazingHandStyleCategory =
  'hand_base' | 'hand_frame' | 'finger_parts' | 'linkage_parts' | 'other_parts';

type AmazingHandDisplayNode = Pick<
  VerifiedProjectAssembly['nodes'][number],
  'id' | 'category' | 'level'
>;

type AmazingHandDisplayAssembly = Pick<VerifiedProjectAssembly, 'archetypeId'> & {
  readonly nodes: readonly AmazingHandDisplayNode[];
};

const AMAZING_HAND_STYLE_BY_CATEGORY: Readonly<Record<AmazingHandStyleCategory, CadDisplayStyle>> =
  {
    hand_base: {
      colorHex: '#596c82',
      metalness: 0.04,
      roughness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 1,
      envMapIntensity: 0.12,
      ior: 1.5,
      edgeColorHex: '#475569',
      edgeOpacity: 0.24,
    },
    hand_frame: {
      colorHex: '#337994',
      metalness: 0.04,
      roughness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 1,
      envMapIntensity: 0.12,
      ior: 1.5,
      edgeColorHex: '#35677f',
      edgeOpacity: 0.24,
    },
    finger_parts: {
      colorHex: '#4f7669',
      metalness: 0.04,
      roughness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 1,
      envMapIntensity: 0.12,
      ior: 1.5,
      edgeColorHex: '#466d68',
      edgeOpacity: 0.24,
    },
    linkage_parts: {
      colorHex: '#a77a37',
      metalness: 0.04,
      roughness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 1,
      envMapIntensity: 0.12,
      ior: 1.5,
      edgeColorHex: '#826238',
      edgeOpacity: 0.24,
    },
    other_parts: {
      colorHex: '#63697b',
      metalness: 0.04,
      roughness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 1,
      envMapIntensity: 0.12,
      ior: 1.5,
      edgeColorHex: '#595b6b',
      edgeOpacity: 0.24,
    },
  };

export function resolveAmazingHandDisplayStyles(
  assembly: AmazingHandDisplayAssembly,
): ReadonlyMap<ComponentId, CadDisplayStyle> {
  const styles = new Map<ComponentId, CadDisplayStyle>();
  if (assembly.archetypeId !== 'amazinghand_v1') return styles;

  for (const node of assembly.nodes) {
    if (node.level !== 'component') continue;
    const entry = Object.entries(AMAZING_HAND_STYLE_BY_CATEGORY).find(
      ([category]) => category === node.category,
    );
    if (entry !== undefined) styles.set(node.id, entry[1]);
  }
  return styles;
}
