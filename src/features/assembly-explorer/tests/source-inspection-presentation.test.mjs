import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getSourceInspectionPresentation } from '../model/sourceInspectionPresentation.ts';

test('AmazingHand inspection uses its own title and license without Poppy-specific claims', () => {
  const notice = getSourceInspectionPresentation({
    archetypeId: 'amazinghand_v1',
    title: 'AmazingHand',
    sourceLicense: 'CC-BY-4.0',
  });
  assert.equal(notice.sourceLabel, 'AmazingHand · CC-BY-4.0 · Source CAD');
  assert.match(notice.headline, /engineering unverified/);
  assert.doesNotMatch(notice.headline, /Head shell|thighs|Poppy/);
});

test('Poppy inspection retains its specific source geometry limitations', () => {
  const notice = getSourceInspectionPresentation({
    archetypeId: 'poppy_humanoid_v1',
    title: 'Poppy Humanoid',
    sourceLicense: 'CC-BY-SA-4.0',
  });
  assert.match(notice.headline, /Head shell is visual only; two thighs are surfaces/);
  assert.match(notice.sourceLabel, /CC-BY-SA-4.0/);
});
