import { Link, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { CanvasScreen } from '@/features/canvas';
import { resolveRequestedArchetypeId } from '@/features/projects';

export default function AssemblyRoute() {
  const { archetypeId } = useLocalSearchParams<{ archetypeId?: string }>();
  const router = useRouter();
  const focused = useIsFocused();
  const requestedId = resolveRequestedArchetypeId(archetypeId);

  if (requestedId === undefined) {
    return (
      <View style={styles.fallback}>
        <Text style={styles.message}>Assembly unavailable</Text>
        <Link href="/" style={styles.link}>
          Back to assemblies
        </Link>
      </View>
    );
  }

  if (!focused) return null;

  return (
    <CanvasScreen
      key={requestedId}
      initialArchetypeId={requestedId}
      onBackToCatalog={() => router.replace('/')}
      onOpenBuildGuide={(assembly) => {
        const configured = assembly.parameters?.some(
          ({ name, defaultValue }) =>
            (assembly.parameterValues?.[name] ?? defaultValue) !== defaultValue,
        );
        router.push({
          pathname: '/assemblies/[archetypeId]/build',
          params: {
            archetypeId: assembly.archetypeId,
            ...(configured ? { configuration: JSON.stringify(assembly.parameterValues) } : {}),
          },
        });
      }}
    />
  );
}

const styles = StyleSheet.create({
  fallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#08080B',
  },
  message: {
    color: '#FAF6ED',
    fontSize: 20,
  },
  link: {
    color: '#F5C451',
  },
});
