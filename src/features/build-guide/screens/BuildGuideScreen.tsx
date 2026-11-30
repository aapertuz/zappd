import { Link } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

type BuildGuideScreenProps = {
  readonly archetypeId?: string;
  readonly configuration?: string;
};

export function BuildGuideScreen({ archetypeId }: BuildGuideScreenProps) {
  return (
    <View style={styles.page}>
      <Text style={styles.text}>Interactive guides are available on the web.</Text>
      <Link
        dismissTo
        href={
          archetypeId ? { pathname: '/assemblies/[archetypeId]', params: { archetypeId } } : '/'
        }
        style={styles.link}>
        Back to assembly
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 16 },
  text: { color: '#faf6ed', fontSize: 17, textAlign: 'center' },
  link: { color: '#f5c451', fontSize: 15 },
});
