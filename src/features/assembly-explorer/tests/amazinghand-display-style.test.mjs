import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';

import { resolveAmazingHandDisplayStyles } from '../model/amazingHandDisplayStyle.ts';

it('styles AmazingHand parts with a muted matte palette', () => {
  const catalog = getCatalogArchetypeById('amazinghand_v1');
  const styles = resolveAmazingHandDisplayStyles(catalog);
  const components = catalog.nodes.filter(({ level }) => level === 'component');
  const styledComponents = components.filter(({ category }) => category !== 'actuator');

  assert.equal(styles.size, styledComponents.length);
  assert.ok(styledComponents.every(({ id }) => styles.has(id)));
  assert.equal(
    styles.get(styledComponents.find(({ category }) => category === 'hand_frame')?.id)?.colorHex,
    '#337994',
  );
  assert.equal(
    styles.get(styledComponents.find(({ category }) => category === 'linkage_parts')?.id)?.colorHex,
    '#a77a37',
  );
  assert.equal(new Set(styles.keys()).size, styles.size);
});

it('does not change display styles for other archetypes', () => {
  const catalog = getCatalogArchetypeById('quadcopter_drone_v1');

  assert.equal(resolveAmazingHandDisplayStyles(catalog).size, 0);
});
