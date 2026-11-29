import { useIsFocused, useLocalSearchParams } from 'expo-router';

import { BuildGuideScreen } from '@/features/build-guide';

export default function BuildGuideRoute() {
  const { archetypeId } = useLocalSearchParams<{ archetypeId?: string }>();
  const focused = useIsFocused();
  return focused ? <BuildGuideScreen archetypeId={archetypeId} /> : null;
}
