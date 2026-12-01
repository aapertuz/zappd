import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getAssemblyValidationFailures } from '../model/parameterControls';
import { getSourceInspectionPresentation } from '../model/sourceInspectionPresentation';
import { type AssemblySceneProps, type InspectionWarningKind } from '../types';

function Warning({
  label,
  title,
  warning,
  messages,
  onDismiss,
}: {
  readonly label: string;
  readonly title: string;
  readonly warning: InspectionWarningKind;
  readonly messages: readonly string[];
  readonly onDismiss: AssemblySceneProps['onDismissWarning'];
}) {
  return (
    <View role="alert" aria-label={label} style={styles.warning}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Close ${label.toLowerCase()}`}
          style={styles.dismiss}
          onPress={() => onDismiss(warning)}>
          <Text style={styles.dismissLabel}>×</Text>
        </Pressable>
      </View>
      {messages.map((message) => (
        <Text key={message} style={styles.message}>
          {message}
        </Text>
      ))}
    </View>
  );
}

export function NativeAssemblyWarnings({
  assembly,
  state,
  onDismissWarning,
}: Pick<AssemblySceneProps, 'assembly' | 'state' | 'onDismissWarning'>) {
  const inspectionPresentation = getSourceInspectionPresentation({
    archetypeId: assembly.archetypeId,
    title: assembly.title,
    sourceLicense: assembly.nodes.find((node) => node.id === assembly.rootNodeId)?.provenance
      .spdxLicense,
  });
  const unavailableCount = assembly.nodes.filter(
    ({ geometry }) => geometry?.kind === 'unavailable',
  ).length;
  const partialInspection =
    !state.dismissedWarnings.partial_inspection &&
    (unavailableCount > 0 ||
      assembly.validation.sourceInspection === true ||
      assembly.nodes.some(({ geometry }) => geometry?.kind === 'visual_only'));

  return (
    <>
      {assembly.verificationStatus === 'unverified' && !state.dismissedWarnings.unverified ? (
        <Warning
          label="Unverified assembly warning"
          title="Unverified assembly"
          warning="unverified"
          messages={[
            'This assembly failed validation checks.',
            ...getAssemblyValidationFailures(assembly.validation),
          ]}
          onDismiss={onDismissWarning}
        />
      ) : null}
      {partialInspection ? (
        <Warning
          label="Partial CAD inspection warning"
          title={
            assembly.archetypeId === 'dual_scorpion_v1'
              ? `Source CAD inspection · ${unavailableCount} motor-case STEP files are unavailable after source topology validation. Engineering remains unverified.`
              : assembly.archetypeId === 'amazinghand_v1'
                ? 'Source CAD inspection · engineering unverified. STEP-backed parts are shown alongside visual-only source STL occurrences.'
                : assembly.archetypeId === 'hex_b12_v1'
                  ? 'Source CAD inspection · engineering unverified. Source STEP occurrences are shown with proposed internal electronics.'
                  : inspectionPresentation.headline
          }
          warning="partial_inspection"
          messages={[]}
          onDismiss={onDismissWarning}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  warning: { gap: 5, padding: 10, borderRadius: 9, backgroundColor: '#2E2113' },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { flex: 1, color: '#F9C774', fontWeight: '600', fontSize: 13 },
  message: { color: '#F9C774', fontSize: 12 },
  dismiss: { paddingHorizontal: 8 },
  dismissLabel: { color: '#F9C774', fontSize: 20, lineHeight: 20 },
});
