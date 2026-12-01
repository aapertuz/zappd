import type { ComponentId, VerifiedProjectAssembly } from '@/shared/domain';

import { resolveAmazingHandDisplayStyles } from './amazingHandDisplayStyle';
import { type CadDisplayStyle, resolveDualScorpionDisplayStyles } from './dualScorpionDisplayStyle';
import { resolveHexB12DisplayStyles } from './hexB12DisplayStyle';

export function resolveAssemblyDisplayStyles(
  assembly: Pick<VerifiedProjectAssembly, 'archetypeId' | 'nodes'>,
): ReadonlyMap<ComponentId, CadDisplayStyle> {
  return new Map<ComponentId, CadDisplayStyle>([
    ...resolveDualScorpionDisplayStyles(assembly),
    ...resolveAmazingHandDisplayStyles(assembly),
    ...resolveHexB12DisplayStyles(assembly),
  ]);
}
