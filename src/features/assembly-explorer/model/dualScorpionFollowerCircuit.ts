import { type ComponentId, type VerifiedProjectAssembly } from '@/shared/domain/assembly';
import { DUAL_SCORPION_ARCHETYPE, type FollowerCircuit } from '@/shared/domain/catalog';

export const FOLLOWER_CONTROLLERS = ['left', 'right'] as const;

type FollowerController = (typeof FOLLOWER_CONTROLLERS)[number];
type FollowerServo = FollowerCircuit['servos'][number];

type FollowerCircuitSelection =
  | { readonly kind: 'controller'; readonly side: FollowerController }
  | { readonly kind: 'servo'; readonly side: FollowerController; readonly servo: FollowerServo };

export function getDualScorpionFollowerCircuit(archetypeId: string): FollowerCircuit | undefined {
  if (archetypeId === DUAL_SCORPION_ARCHETYPE.archetypeId) {
    return DUAL_SCORPION_ARCHETYPE.followerCircuit;
  }
  return undefined;
}

export function getFollowerCircuitSelection(
  circuit: FollowerCircuit,
  componentId: ComponentId | null,
): FollowerCircuitSelection | undefined {
  for (const side of FOLLOWER_CONTROLLERS) {
    if (
      circuit.proposedLayout.controllerComponentIds[side] === componentId ||
      circuit.controllerArmIds[side] === componentId
    ) {
      return { kind: 'controller', side };
    }
    const servo = circuit.servos.find(
      (entry) =>
        entry[side].driveHornComponentId === componentId ||
        entry[side].motorCaseComponentId === componentId ||
        entry[side].incomingCableComponentId === componentId,
    );
    if (servo !== undefined) return { kind: 'servo', side, servo };
  }
  return undefined;
}

export function getFollowerCircuitHighlightIds(
  assembly: Pick<VerifiedProjectAssembly, 'nodes'>,
  circuit: FollowerCircuit,
  activeComponentId: ComponentId,
): ReadonlySet<ComponentId> {
  const selection = getFollowerCircuitSelection(circuit, activeComponentId);
  if (selection === undefined) return new Set();
  const { side } = selection;
  const servos = selection.kind === 'controller' ? circuit.servos : [selection.servo];
  const cadLocations = new Set(
    servos.flatMap(
      ({ [side]: { driveHornComponentId, motorCaseComponentId, incomingCableComponentId } }) => [
        driveHornComponentId,
        motorCaseComponentId,
        incomingCableComponentId,
      ],
    ),
  );
  if (selection.kind === 'controller') {
    cadLocations.add(circuit.proposedLayout.controllerComponentIds[side]);
  } else {
    const nextServo = circuit.servos[selection.servo.busId];
    if (nextServo !== undefined) cadLocations.add(nextServo[side].incomingCableComponentId);
  }
  return new Set(
    assembly.nodes
      .filter(({ geometry, id }) => geometry?.kind === 'available' && cadLocations.has(id))
      .map(({ id }) => id),
  );
}
