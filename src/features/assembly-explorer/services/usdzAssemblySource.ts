import { type AssemblyNode, type VerifiedProjectAssembly } from '@/shared/domain';
import { resolveAssemblyAssetUrls } from '@/shared/firebase';

function componentKind({ geometry, level }: AssemblyNode): 'group' | 'part' | 'unavailable' {
  if (geometry?.kind === 'unavailable') return 'unavailable';
  return level === 'component' || level === 'subcomponent' ? 'part' : 'group';
}

export function resolveUsdzAssemblySource(
  { manifest, nodes }: VerifiedProjectAssembly,
  origin: string | undefined,
) {
  const file = manifest.files.usdz;
  const urls = resolveAssemblyAssetUrls(file).flatMap((url) => {
    if (/^https?:\/\//.test(url)) return [url];
    return origin === undefined ? [] : [new URL(url, origin).href];
  });

  return {
    urls,
    sha256: file.sha256,
    sizeBytes: file.sizeBytes,
    components: nodes.map((node) => ({
      id: node.id,
      path: node.usdzPrimPath,
      kind: componentKind(node),
    })),
  };
}
