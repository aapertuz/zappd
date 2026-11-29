import { Pressable, StyleSheet, Text, View } from 'react-native';

import { type ComponentId } from '@/shared/domain/assembly';
import { type FollowerCircuit } from '@/shared/domain/catalog';

import {
  FOLLOWER_CONTROLLERS,
  getFollowerCircuitSelection,
} from '../model/dualScorpionFollowerCircuit';

const ARM_NAME = { left: 'Left', right: 'Right' };

type FollowerCircuitControlsProps = {
  readonly circuit: FollowerCircuit;
  readonly selectedComponentId: ComponentId | null;
  readonly onSelectComponent: (id: ComponentId | null) => void;
};

export function FollowerCircuitControls({
  circuit,
  selectedComponentId,
  onSelectComponent,
}: FollowerCircuitControlsProps) {
  const selection = getFollowerCircuitSelection(circuit, selectedComponentId);
  const side = selection?.side ?? 'left';

  return (
    <View style={styles.panel}>
      <Text style={styles.description}>
        Two independent buses · 8 {circuit.nominalServoVoltageV} V {circuit.servoModel} servos per
        arm
      </Text>
      <View style={styles.controls}>
        {FOLLOWER_CONTROLLERS.map((controller) => (
          <Pressable
            key={controller}
            accessibilityRole="button"
            accessibilityState={{
              selected: selection?.kind === 'controller' && selection.side === controller,
            }}
            style={[styles.button, side === controller && styles.activeController]}
            onPress={() => onSelectComponent(circuit.controllerArmIds[controller])}>
            <Text style={styles.buttonText}>{ARM_NAME[controller]} controller</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.description}>{ARM_NAME[side]} bus · servo IDs</Text>
      <View style={styles.controls}>
        {circuit.servos.map((servo) => {
          const selected = selection?.kind === 'servo' && selection.servo === servo;
          const location = servo[side];
          return (
            <Pressable
              key={servo.busId}
              accessibilityRole="button"
              accessibilityLabel={`${ARM_NAME[side]} servo ID ${servo.busId}, ${servo.driverName}`}
              accessibilityState={{ selected }}
              style={[styles.button, selected && styles.selectedServo]}
              onPress={() => onSelectComponent(location.driveHornComponentId)}>
              <Text style={styles.buttonText}>
                ID {servo.busId} · {servo.driverName}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {selection?.kind === 'servo' ? (
        <Text style={styles.description}>
          URDF joint {selection.servo[side].urdfJoint} · highlighted at the drive horn
        </Text>
      ) : null}
      {selection !== undefined ? (
        <Pressable accessibilityRole="button" onPress={() => onSelectComponent(null)}>
          <Text style={styles.clear}>Clear circuit selection</Text>
        </Pressable>
      ) : null}
      <Text style={styles.description}>
        Controller and wiring CAD are unavailable. Servo IDs are addresses. Cable order and
        controller ratings are undocumented here.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 7, marginVertical: 6 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  description: { color: '#eee5d8', fontSize: 12, lineHeight: 16 },
  button: {
    borderWidth: 1,
    borderColor: '#8f7b58',
    borderRadius: 6,
    backgroundColor: '#282218',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  activeController: { borderColor: '#f5c451', backgroundColor: '#49381e' },
  selectedServo: { borderColor: '#7dd3fc', backgroundColor: '#16445a' },
  buttonText: { color: '#fffbeb', fontSize: 12, fontWeight: '600' },
  clear: { color: '#f5c451', fontSize: 12, textDecorationLine: 'underline' },
});
