import { useIsFocused, useLocalSearchParams } from 'expo-router';

import { BuildGuideScreen } from '@/features/build-guide';

export default function BuildGuideRoute() {
  const { archetypeId, configuration } = useLocalSearchParams<{
    archetypeId?: string;
    configuration?: string;
  }>();
  const focused = useIsFocused();
  return focused ? (
    <BuildGuideScreen
      key={`${archetypeId}:${configuration}`}
      archetypeId={archetypeId}
      configuration={configuration}
    />
  ) : null;
}
