import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { cardioGuideFor, guideFor } from '@/lib/exercise-guides';

/** Step-by-step instructions for one exercise or cardio machine. Opened from any exercise's "How to" button. */
export default function HowToScreen() {
  const params = useLocalSearchParams<{ name?: string; cue?: string; machine?: string }>();
  const guide = params.machine ? cardioGuideFor(params.machine, params.name, params.cue) : guideFor(params.name ?? '', params.cue);
  const video = `https://www.youtube.com/results?search_query=${encodeURIComponent(`how to ${guide.title} proper form`)}`;

  return (
    <Screen footer={<Button label="Done" onPress={() => router.back()} />}>
      <Text style={type.label}>HOW TO DO IT</Text>
      <Text style={type.display} accessibilityRole="header">
        {guide.title}
      </Text>
      <Text style={type.small}>You need: {guide.gear}</Text>

      {/* The start-and-finish picture, for guides that have one. Its box is sized before the picture loads, so nothing below it moves. */}
      {guide.image ? (
        <Image
          source={guide.image}
          style={styles.picture}
          contentFit="contain"
          accessible
          accessibilityLabel={guide.imageAlt?.trim() || `${guide.title}: the start and finish positions.`}
        />
      ) : null}

      <Card>
        <Text style={type.heading}>Steps</Text>
        {guide.steps.map((step, i) => (
          <View key={i} style={styles.step} accessible accessibilityLabel={`Step ${i + 1}. ${step}`}>
            <View style={styles.num}>
              <Text style={styles.numText}>{i + 1}</Text>
            </View>
            <Text style={[type.body, styles.stepText]}>{step}</Text>
          </View>
        ))}
        {guide.general ? (
          <Text style={type.small}>These are general steps for this kind of equipment. The video search below shows this exact move.</Text>
        ) : null}
      </Card>

      <Card>
        <Text style={type.heading}>Form cues</Text>
        {guide.tips.map((tip, i) => (
          <Bullet key={i} color={colors.green} text={tip} />
        ))}
      </Card>

      <Card>
        <Text style={type.heading}>Stay safe</Text>
        {guide.safety.map((tip, i) => (
          <Bullet key={i} color={colors.orange} text={tip} />
        ))}
        <Text style={type.small}>Feeling worked is normal. Sharp pain, dizziness or chest pain means stop.</Text>
      </Card>

      <Button
        label="Watch a video"
        variant="outline"
        accessibilityHint="Opens a YouTube search for this exercise."
        onPress={() => Linking.openURL(video)}
      />
      <Button
        label="Ask Val about this"
        variant="ghost"
        accessibilityHint="Common questions, and a place to ask your own."
        onPress={() => router.push({ pathname: '/ask', params: { exercise: params.name || guide.title } })}
      />
    </Screen>
  );
}

function Bullet({ text, color }: { text: string; color: string }) {
  return (
    <View style={styles.bullet}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[type.body, { flex: 1 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Two frames side by side (start, finish), so twice as wide as it is tall. See docs/exercise-images.md.
  picture: {
    width: '100%',
    aspectRatio: 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bg,
  },
  step: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', paddingVertical: 6 },
  num: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  numText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  stepText: { flex: 1, fontSize: 16, lineHeight: 23, paddingTop: 2 },
  bullet: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
});
