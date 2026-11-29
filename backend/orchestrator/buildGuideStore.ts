import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';

import type { VerifiedProjectAssembly } from '@/shared/domain';
import {
  AERO_X4_BUILD_GUIDE_ID,
  buildGuideDocumentPath,
  parseBuildGuide,
  type BuildGuide,
} from '@/shared/domain/buildGuide';

const guideDocument = z.object({ guideJson: z.string() });
const leaseDocument = z.strictObject({
  token: z.uuid(),
  expiresAtMs: z.int().positive(),
});

const leaseMs = 240_000;
const maximumGuideJsonBytes = 1_040_000;

type EnsureBuildGuideInput = {
  readonly firestore: Firestore;
  readonly assembly: VerifiedProjectAssembly;
  readonly generate: () => Promise<BuildGuide>;
  readonly pollMs?: number;
};

type GuideWriteResult = {
  readonly action: 'created' | 'reused';
  readonly guideJson: string;
};

export async function ensureAeroX4BuildGuide({
  firestore,
  assembly,
  generate,
  pollMs = 1_000,
}: EnsureBuildGuideInput): Promise<GuideWriteResult> {
  if (assembly.archetypeId !== AERO_X4_BUILD_GUIDE_ID)
    throw new Error('Expected an Aero X4 assembly');

  const documentPath = buildGuideDocumentPath(assembly.manifest.manifestHash);
  const guide = firestore.doc(documentPath);
  const lease = firestore.doc(`buildGuideLeases/${guide.id}`);
  const token = randomUUID();
  const deadline = Date.now() + leaseMs * 2;

  function readExisting(raw: unknown): GuideWriteResult {
    const { guideJson } = guideDocument.parse(raw);
    const parsed: unknown = JSON.parse(guideJson);
    parseBuildGuide(parsed, assembly);
    console.info({ event: 'build_guide.reused', documentPath });
    return { action: 'reused', guideJson };
  }

  const existing = await guide.get();
  if (existing.exists) return readExisting(existing.data());

  while (Date.now() < deadline) {
    const claim = await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(guide);
      if (snapshot.exists) return { kind: 'exists', document: snapshot.data() } as const;

      const leaseSnapshot = await transaction.get(lease);
      const current = leaseDocument.safeParse(leaseSnapshot.data());
      const now = leaseSnapshot.readTime.toMillis();
      if (current.success && current.data.expiresAtMs > now) return { kind: 'busy' } as const;

      transaction.set(lease, { token, expiresAtMs: now + leaseMs });
      return { kind: 'claimed' } as const;
    });
    if (claim.kind === 'exists') return readExisting(claim.document);
    if (claim.kind === 'busy') {
      await delay(pollMs);
      continue;
    }

    try {
      console.info({ event: 'build_guide.generation_started', documentPath });
      const valid = parseBuildGuide(await generate(), assembly);
      const guideJson = JSON.stringify(valid);
      if (Buffer.byteLength(guideJson) > maximumGuideJsonBytes) {
        throw new Error('Build guide JSON exceeds the Firestore document size budget');
      }

      const completion = await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(guide);
        if (snapshot.exists) return { kind: 'exists', document: snapshot.data() } as const;

        const leaseSnapshot = await transaction.get(lease);
        const current = leaseDocument.safeParse(leaseSnapshot.data());
        if (
          !current.success ||
          current.data.token !== token ||
          current.data.expiresAtMs <= leaseSnapshot.readTime.toMillis()
        ) {
          return { kind: 'lost' } as const;
        }

        transaction.create(guide, { guideJson });
        transaction.delete(lease);
        return { kind: 'created' } as const;
      });
      if (completion.kind === 'exists') return readExisting(completion.document);
      if (completion.kind === 'created') {
        console.info({
          event: 'build_guide.created',
          documentPath,
          bytes: Buffer.byteLength(guideJson),
        });
        return { action: 'created', guideJson };
      }
      console.info({ event: 'build_guide.lease_lost', documentPath });
    } catch (error) {
      try {
        await firestore.runTransaction(async (transaction) => {
          const current = leaseDocument.safeParse((await transaction.get(lease)).data());
          if (current.success && current.data.token === token) transaction.delete(lease);
        });
      } catch {
        console.warn({ event: 'build_guide.lease_release_failed', documentPath });
      }
      throw error;
    }
  }
  throw new Error(`Timed out waiting for build guide ${documentPath}`);
}
