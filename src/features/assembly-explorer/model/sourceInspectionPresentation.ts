export function getSourceInspectionPresentation({
  archetypeId,
  title,
  sourceLicense,
}: {
  readonly archetypeId: string;
  readonly title: string;
  readonly sourceLicense: string | undefined;
}) {
  return {
    headline:
      archetypeId === 'poppy_humanoid_v1'
        ? 'Partial CAD inspection · engineering unverified. Head shell is visual only; two thighs are surfaces.'
        : 'Partial CAD inspection · engineering unverified. See failed validation checks for visual-only or unavailable source geometry.',
    sourceLabel: sourceLicense === undefined ? title : `${title} · ${sourceLicense} · Source CAD`,
  };
}
