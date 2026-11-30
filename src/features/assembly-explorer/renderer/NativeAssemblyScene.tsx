import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { assemblyHasShellNodes } from '@/shared/domain';

import { LearningCallouts, WhiteboardOverlay } from '@/features/learning';

import { AssemblyParameters } from './AssemblyParameters';
import { FollowerCircuitControls } from '../components/FollowerCircuitControls';
import { getDualScorpionFollowerCircuit } from '../model/dualScorpionFollowerCircuit';
import { computeCircuitComponentIds } from '../model/explorerState';
import { getAssemblyValidationFailures } from '../model/parameterControls';
import { type AssemblySceneProps, type ShellVisibilityMode } from '../types';

const SHELL_LABELS = {
  solid: 'Shell',
  xray: 'Shell x-ray',
  hidden: 'Shell off',
} satisfies Record<ShellVisibilityMode, string>;

export function NativeAssemblyScene({
  assembly,
  state,
  onApplyParameters,
  onSetExplodeFactor,
  onCycleShellVisibility,
  onFocusComponent,
  onSelectComponent,
  onExitPartFocus,
  learningState,
  onDismissLearningAnswer,
  whiteboardState,
  onClearWhiteboard,
  onToggleWhiteboardPause,
  onDismissWarning,
  onToggleIsolate,
}: AssemblySceneProps) {
  const whiteboardActive = whiteboardState.generationState !== 'idle';
  const parts = assembly.nodes.filter(
    (node) => node.level === 'component' || node.level === 'subcomponent',
  );

  const focusedId = state.viewMode.kind === 'part_focus' ? state.viewMode.componentId : null;
  const focusedPart = parts.find(({ id }) => id === focusedId);
  const followerCircuit = getDualScorpionFollowerCircuit(assembly.archetypeId);
  const circuitHighlightIds =
    followerCircuit === undefined
      ? undefined
      : computeCircuitComponentIds(assembly, state.selectedComponentId);
  const canShowAnswer =
    learningState.answer.kind === 'idle' ||
    focusedId === null ||
    learningState.answer.componentId === focusedId;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{assembly.title}</Text>
      <Text style={styles.subtitle}>
        {assembly.verificationStatus} · Explode {Math.round(state.explodeFactor * 100)}%
      </Text>
      <View style={styles.controls}>
        <Pressable style={styles.button} onPress={() => onSetExplodeFactor(0)}>
          <Text style={styles.buttonText}>Collapse</Text>
        </Pressable>
        <Pressable style={styles.button} onPress={() => onSetExplodeFactor(1)}>
          <Text style={styles.buttonText}>Explode 100%</Text>
        </Pressable>
        <Pressable style={styles.button} onPress={onToggleIsolate}>
          <Text style={styles.buttonText}>
            {state.isolatedComponentId !== null ? 'Show All' : 'Isolate'}
          </Text>
        </Pressable>
        {assemblyHasShellNodes(assembly.nodes) ? (
          <Pressable
            accessibilityRole="button"
            style={styles.button}
            onPress={onCycleShellVisibility}>
            <Text style={styles.buttonText}>{SHELL_LABELS[state.shellVisibility]}</Text>
          </Pressable>
        ) : null}
      </View>
      {focusedPart !== undefined ? (
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.button}
            onPress={onExitPartFocus}>
            <Text style={styles.buttonText}>Back</Text>
          </Pressable>
          <Text accessibilityLabel="Focused component" style={styles.partName}>
            {focusedPart.name}
          </Text>
        </View>
      ) : null}
      {assembly.verificationStatus === 'unverified' && !state.dismissedWarnings.unverified ? (
        <View
          accessibilityRole="alert"
          accessibilityLabel="Unverified assembly warning"
          style={styles.warning}>
          <View style={styles.warningHeader}>
            <Text style={[styles.warningText, styles.warningTitle]}>
              Unverified assembly. This assembly failed validation checks.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close unverified assembly warning"
              hitSlop={8}
              style={styles.dismissButton}
              onPress={() => onDismissWarning('unverified')}>
              <Text style={styles.dismissButtonText}>×</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.warningDetails}>
            {getAssemblyValidationFailures(assembly.validation).map((failure) => (
              <Text key={failure} style={styles.warningText}>
                {failure}
              </Text>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {assembly.parameters !== undefined && assembly.parameters.length > 0 ? (
        <AssemblyParameters
          key={assembly.manifest.manifestHash}
          parameters={assembly.parameters}
          state={state}
          onApplyParameters={onApplyParameters}
        />
      ) : null}
      {!whiteboardActive ? (
        <LearningCallouts
          learningState={
            canShowAnswer ? learningState : { ...learningState, answer: { kind: 'idle' } }
          }
          explanationIsOverview={focusedId === null}
          answeringInOverview={focusedId === null}
          onDismissAnswer={onDismissLearningAnswer}
        />
      ) : null}
      <ScrollView contentContainerStyle={styles.list}>
        {followerCircuit === undefined ? null : (
          <View style={styles.warning}>
            <Text accessibilityRole="header" style={styles.circuitTitle}>
              Follower circuit
            </Text>
            <FollowerCircuitControls
              circuit={followerCircuit}
              nodes={assembly.nodes}
              selectedComponentId={state.selectedComponentId}
              onSelectComponent={(componentId) => {
                onExitPartFocus();
                onSelectComponent(componentId);
              }}
            />
          </View>
        )}
        {parts.map((part) => (
          <Pressable
            key={part.id}
            style={[
              styles.partRow,
              circuitHighlightIds?.has(part.id) === true && styles.circuitPartRow,
            ]}
            accessibilityRole="button"
            onPress={() => onFocusComponent(part.id)}>
            <Text style={styles.partName}>{part.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <WhiteboardOverlay
        sessionState={whiteboardState}
        onClear={onClearWhiteboard}
        onTogglePause={onToggleWhiteboardPause}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    gap: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: '#18181b',
  },
  subtitle: {
    fontSize: 13,
    color: '#52525b',
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  button: {
    backgroundColor: '#ffe500',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  buttonText: {
    color: '#18181b',
    fontWeight: '600',
    fontSize: 12,
  },
  warning: {
    gap: 6,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#2e2113',
  },
  warningHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  warningTitle: {
    flex: 1,
  },
  dismissButton: {
    minWidth: 24,
    minHeight: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButtonText: {
    color: '#f9c774',
    fontSize: 18,
    lineHeight: 20,
    fontWeight: '600',
  },
  warningDetails: {
    maxHeight: 88,
  },
  warningText: {
    color: '#f9c774',
    fontSize: 12,
  },
  list: {
    gap: 6,
  },
  circuitTitle: {
    color: '#fffbeb',
    fontSize: 14,
    fontWeight: '600',
  },
  circuitPartRow: {
    backgroundColor: '#e0f2fe',
    borderColor: '#0284c7',
  },
  partRow: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e5e0',
  },
  partName: {
    color: '#18181b',
    fontSize: 13,
  },
});
