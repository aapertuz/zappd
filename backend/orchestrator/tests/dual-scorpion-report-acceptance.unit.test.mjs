import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'node:test';

import { getCatalogArchetypeById } from '@/shared/domain';

import { matchesVerifiedCatalogExport, parseCadWorkerPayload } from '../cadExports.ts';

const fixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'dual-scorpion-pipeline-result.json',
);
const exportedResult = JSON.parse(readFileSync(fixturePath, 'utf8'));
const archetype = getCatalogArchetypeById('dual_scorpion_v1');

it('rejects the cached source payload without reports and accepts the measured export', () => {
  const missingReports = {
    ...exportedResult,
    validation: { ...exportedResult.validation },
  };
  delete missingReports.validation.sourceInterferenceReport;
  delete missingReports.validation.engineeringReport;

  assert.equal(
    matchesVerifiedCatalogExport(parseCadWorkerPayload(missingReports, archetype), archetype),
    false,
  );
  assert.equal(
    matchesVerifiedCatalogExport(parseCadWorkerPayload(exportedResult, archetype), archetype),
    true,
  );
});

it('rejects stale source exports with missing controller geometry or a different circuit', () => {
  const staleGeometry = {
    ...exportedResult,
    nodes: exportedResult.nodes.filter((node) => node.provenance.origin === 'open_step_catalog'),
    relationships: [],
  };
  const staleCircuit = { ...exportedResult, relationships: [] };
  for (const stale of [staleGeometry, staleCircuit]) {
    assert.equal(
      matchesVerifiedCatalogExport(parseCadWorkerPayload(stale, archetype), archetype),
      false,
    );
  }
});

it('keeps the measured electronics geometry inspectable with unverified electrical limits', () => {
  const payload = parseCadWorkerPayload(exportedResult, archetype);
  const electronics = payload.nodes.filter((node) =>
    ['electronics', 'wiring'].includes(node.category),
  );
  assert.equal(electronics.length, 18);
  assert.equal(payload.validation.electricalValid, false);
  assert.equal(payload.validation.connectivityValid, false);
  const componentIds = new Set(electronics.map((node) => node.id));
  for (const node of electronics) {
    assert.ok(payload.glbNodeIds.includes(node.id));
    assert.ok(payload.usdzPrimPaths.includes(node.usdzPrimPath));
  }
  const report = payload.validation.sourceInterferenceReport;
  assert.ok(report);
  assert.equal(report.unresolvedPairCount, 0);
  assert.ok(
    report.pairs.every(
      (pair) =>
        pair.status === 'contact_or_below_threshold' ||
        pair.componentIds.every((id) => !componentIds.has(id)),
    ),
  );
});
