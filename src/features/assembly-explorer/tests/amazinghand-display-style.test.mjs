import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';

import { resolveAmazingHandDisplayStyles } from '../model/amazingHandDisplayStyle.ts';

it('styles AmazingHand parts with a muted matte palette', () => {
  const catalog = getCatalogArchetypeById('amazinghand_v1');
  const styles = resolveAmazingHandDisplayStyles(catalog);

  assert.equal(styles.get('amazinghand_part_amazing_hand_parts_r_hand_plate')?.colorHex, '#337994');
  assert.equal(styles.get('amazinghand_part_amazing_hand_parts_r_palm_shell')?.roughness, 0.82);
  assert.equal(styles.get('amazinghand_part_balljoint_rod_spacer')?.colorHex, '#a77a37');
  assert.equal(styles.size, 20);
});

it('does not change display styles for other archetypes', () => {
  const catalog = getCatalogArchetypeById('quadcopter_drone_v1');

  assert.equal(resolveAmazingHandDisplayStyles(catalog).size, 0);
});
