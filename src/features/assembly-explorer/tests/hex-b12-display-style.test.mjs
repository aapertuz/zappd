import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';

import { resolveAssemblyDisplayStyles } from '../model/assemblyDisplayStyle.ts';
import { resolveHexB12DisplayStyles } from '../model/hexB12DisplayStyle.ts';

it('styles HEX-B12 structural parts while leaving electronics and wiring untouched', () => {
  const catalog = getCatalogArchetypeById('hex_b12_v1');
  const styles = resolveHexB12DisplayStyles(catalog);
  const components = catalog.nodes.filter(({ level }) => level === 'component');
  const structural = components.filter(
    ({ category }) => category !== 'electronics' && category !== 'power' && category !== 'wiring',
  );
  const electrical = components.filter(
    ({ category }) => category === 'electronics' || category === 'power' || category === 'wiring',
  );

  assert.equal(styles.size, structural.length);
  assert.ok(structural.every(({ id }) => styles.has(id)));
  assert.ok(electrical.length > 0);
  assert.ok(electrical.every(({ id }) => !styles.has(id)));
  assert.equal(styles.get(structural.find(({ name }) => /^top:1$/i.test(name))?.id)?.role, 'shell');
  assert.equal(
    styles.get(structural.find(({ name }) => /acrylic/i.test(name))?.id)?.role,
    'acrylic',
  );
  assert.equal(styles.get(structural.find(({ name }) => /^leg_/i.test(name))?.id)?.role, 'leg');
  assert.deepEqual(resolveAssemblyDisplayStyles(catalog), styles);
});

it('does not apply HEX-B12 display styles to other archetypes', () => {
  const catalog = getCatalogArchetypeById('quadcopter_drone_v1');

  assert.equal(resolveHexB12DisplayStyles(catalog).size, 0);
});
