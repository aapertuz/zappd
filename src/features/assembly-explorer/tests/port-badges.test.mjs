import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getCatalogArchetypeById } from '../../../shared/domain/catalog.ts';
import { layoutPortBadges, selectVisiblePortBadges } from '../model/portBadges.ts';

describe('portBadges', () => {
  const grumpy = getCatalogArchetypeById('grumpy_desk_pet_v2');

  it('shows no port badges in default overview and hides all when wiring is hidden', () => {
    assert.ok(grumpy);
    assert.deepEqual(
      selectVisiblePortBadges(grumpy.nodes, {
        focusedComponentId: null,
        selectedComponentId: null,
        wiringVisibility: 'auto',
      }),
      [],
    );
    assert.deepEqual(
      selectVisiblePortBadges(grumpy.nodes, {
        focusedComponentId: 'comp_uno',
        selectedComponentId: 'comp_uno',
        wiringVisibility: 'hide',
      }),
      [],
    );
  });

  it('selects Uno and compact breadboard port labels when focused', () => {
    assert.ok(grumpy);
    const unoBadges = selectVisiblePortBadges(grumpy.nodes, {
      focusedComponentId: 'comp_uno',
      selectedComponentId: 'comp_uno',
      wiringVisibility: 'auto',
    });
    assert.deepEqual(
      unoBadges.map(({ label }) => label),
      ['Power 5V', 'Digital D9', 'Digital D10', 'Digital GND', 'Digital D6', 'Power GND'],
    );

    const breadboardBadges = selectVisiblePortBadges(grumpy.nodes, {
      focusedComponentId: 'comp_breadboard',
      selectedComponentId: 'comp_breadboard',
      wiringVisibility: 'auto',
    });
    assert.deepEqual(
      breadboardBadges.map(({ label }) => label),
      ['a10', 'd10', 'a11', 'c11', 'i12', 'j12'],
    );
  });

  it('shows all assembly ports in overview when wiring visibility is shown', () => {
    assert.ok(grumpy);
    const allBadges = selectVisiblePortBadges(grumpy.nodes, {
      focusedComponentId: null,
      selectedComponentId: null,
      wiringVisibility: 'show',
    });
    assert.equal(allBadges.length, 20);
  });

  it('lays out clustered port anchors without overlapping badges', () => {
    const placed = layoutPortBadges(
      [
        { key: 'a', anchorX: 400, anchorY: 300, width: 72, height: 22 },
        { key: 'b', anchorX: 408, anchorY: 300, width: 72, height: 22 },
        { key: 'c', anchorX: 416, anchorY: 300, width: 72, height: 22 },
        { key: 'd', anchorX: 424, anchorY: 300, width: 72, height: 22 },
      ],
      { width: 1280, height: 800 },
      [],
    );
    assert.equal(placed.length, 4);
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i];
      assert.ok(a.labelX >= 10 && a.labelX + a.width <= 1270);
      assert.ok(a.labelY >= 10 && a.labelY + a.height <= 790);
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j];
        const overlapsX = a.labelX < b.labelX + b.width && a.labelX + a.width > b.labelX;
        const overlapsY = a.labelY < b.labelY + b.height && a.labelY + a.height > b.labelY;
        assert.equal(overlapsX && overlapsY, false);
      }
    }
  });
});
